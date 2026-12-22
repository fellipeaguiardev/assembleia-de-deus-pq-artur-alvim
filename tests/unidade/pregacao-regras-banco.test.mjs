// Regras da pregação (2ª auditoria, Lote 3: N-12, N-13, N-14 e N-54), no banco
// local. As gravações do painel usam o portão de verdade (entrarNoPainel, N-36):
// conta de admin, liberação pelo e-mail e o papel authenticated. Assim, uma regra
// da tabela que chame função sem permissão para o painel aparece aqui (lição do N-01).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { montarBanco, entrarNoPainel } from "../banco/montar.mjs";

let db;
const CHAVE = randomBytes(32).toString("hex");
const id11 = (c) => c.repeat(11);
const T = (lista) => JSON.stringify(lista);

before(async () => {
  db = await montarBanco();
  await db.query("update private.pregacao_key set key_hash = $1 where id = 1", [createHash("sha256").update(CHAVE).digest("hex")]);
});
after(() => db?.close());

// Grava como a equipe no painel e sai, mesmo se der erro.
async function comoPainel(fn) {
  const sair = await entrarNoPainel(db);
  try {
    return await fn();
  } finally {
    await sair();
  }
}

test("N-36: o portão de verdade deixa o painel gravar e o visitante não", async () => {
  await comoPainel(async () => {
    assert.equal((await db.query("select public.is_site_admin() a")).rows[0].a, true);
    await db.query("insert into public.pregacoes (video_id, titulo, status, inicio) values ($1, 'Teste', 'fila', 100)", [id11("A")]);
  });
  await db.exec("set role anon;");
  try {
    await assert.rejects(db.query("update public.pregacoes set pregador = 'x' where video_id = $1 returning 1", [id11("A")]).then((r) => {
      if (!r.rows.length) throw new Error("nada gravado");
    }));
  } finally {
    await db.exec("reset role;");
  }
});

test("N-01 + N-13/N-14: painel grava trechos certos; partes, emendas e trechos errados são recusados", async () => {
  const [v, w] = [id11("B"), id11("C")];
  await comoPainel(async () => {
    await db.query("insert into public.pregacoes (video_id, titulo, status, inicio) values ($1, 'Teste', 'fila', 100)", [v]);
    await db.query("update public.pregacoes set trechos = $2::jsonb, partes = $3, emendas = $4 where video_id = $1", [
      v, T([{ video: v, inicio: 100, fim: 900 }, { video: w, inicio: 0, fim: 600 }]), [v, w], [800],
    ]);
    const upd = (col, valor, tipo) => db.query(`update public.pregacoes set ${col} = $2::${tipo} where video_id = $1`, [v, valor]);
    // N-13: item nulo, vazio ou com vírgula em partes; nulo em emendas
    await assert.rejects(upd("partes", [v, null], "text[]"), /pregacoes_partes_check/);
    await assert.rejects(upd("partes", [""], "text[]"), /pregacoes_partes_check/);
    await assert.rejects(upd("partes", [`${v},${w}`], "text[]"), /pregacoes_partes_check/);
    await assert.rejects(upd("emendas", [10, null], "int[]"), /pregacoes_emendas_check/);
    // N-14: trechos 1 e 3 da mesma live que se sobrepõem, com outra parte no meio
    await assert.rejects(
      upd("trechos", T([{ video: v, inicio: 100, fim: 900 }, { video: w, inicio: 0, fim: 60 }, { video: v, inicio: 500, fim: 1200 }]), "jsonb"),
      /pregacoes_trechos_check/,
    );
    // N-55: o tempo vai até 24 h, como a duração da live
    await assert.rejects(upd("trechos", T([{ video: v, inicio: 100, fim: 86401 }]), "jsonb"), /pregacoes_trechos_check/);
    await assert.rejects(upd("trechos", T([{ video: v, inicio: 86401 }]), "jsonb"), /pregacoes_trechos_check/);
    await upd("trechos", T([{ video: v, inicio: 100, fim: 86400 }]), "jsonb");
    // N-14: trecho de uma live que não é parte deste culto
    await assert.rejects(upd("trechos", T([{ video: v, inicio: 100, fim: 900 }, { video: id11("Z"), inicio: 0 }]), "jsonb"), /pregacoes_trechos_partes_check/);
    // ordem certa, sem sobreposição: passa
    await upd("trechos", T([{ video: v, inicio: 100, fim: 300 }, { video: w, inicio: 0, fim: 60 }, { video: v, inicio: 500, fim: 1200 }]), "jsonb");
  });
});

test("N-13/N-14: pregacao_salvar (programa) recusa partes com nulo e trechos fora das partes", async () => {
  const salvar = (video, dados) => db.query("select public.pregacao_salvar($1, $2, $3::jsonb) s", [CHAVE, video, JSON.stringify(dados)]);
  const v = id11("D");
  await assert.rejects(salvar(v, { partes: [v, null], trechos: [{ video: v, inicio: 10 }], confianca: "alta" }), /PREGACAO_PARTES/);
  await assert.rejects(
    salvar(v, { partes: [v, id11("E")], trechos: [{ video: v, inicio: 10, fim: 50 }, { video: id11("F"), inicio: 0 }], confianca: "alta" }),
    /PREGACAO_TRECHOS/,
  );
  const ok = await salvar(v, { partes: [v, id11("E")], trechos: [{ video: v, inicio: 10, fim: 50 }, { video: id11("E"), inicio: 0 }], confianca: "alta" });
  assert.equal(ok.rows[0].s, "fila");
});

test("N-54: sem a chave, o erro é sempre de chave (mesmo com horário inválido)", async () => {
  await assert.rejects(
    db.query("select public.pregacao_salvar($1, $2, $3::jsonb)", ["chave-errada", id11("G"), JSON.stringify({ inicio: "abc" })]),
    /PREGACAO_CHAVE/,
  );
});

test("N-12: o áudio só pode vir do Storage deste projeto", async () => {
  const v = id11("H");
  await db.query("insert into public.pregacoes (video_id, titulo, culto_em, inicio, status) values ($1, 'Culto', now(), 60, 'fila')", [v]);
  const nome = (await db.query("select public.pregacao_vale($1, $2) n", [CHAVE, v])).rows[0].n;
  const publicar = (url, emendas = []) => db.query("select public.pregacao_publicar($1, $2, $3, $4, $5::int[])", [CHAVE, v, nome, url, emendas]);
  await assert.rejects(publicar(`https://outroprojeto123.supabase.co/storage/v1/object/public/images/${nome}`), /PREGACAO_URL/);
  await assert.rejects(publicar(`https://rtludbkopxbhiwlwycid.supabase.co/storage/v1/object/public/images/${nome}`, [10, null]), /PREGACAO_EMENDAS/);
  await publicar(`https://rtludbkopxbhiwlwycid.supabase.co/storage/v1/object/public/images/${nome}`, [10]);
  assert.equal((await db.query("select status from public.pregacoes where video_id = $1", [v])).rows[0].status, "pronta");
});
