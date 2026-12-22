// Resumo da pregação (Gemini → banco → episódio) e lembrete de pregação parada.
// Banco local (PGlite), Gemini de mentira; nenhum e-mail sai.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { montarBanco, entrarNoPainel } from "../banco/montar.mjs";
import { limparResumo, limparPregacao, juntarTrechos, juntarAnalises, acharPregacao } from "../../api/_lib/pregacao.mjs";
import { pregacoesParaLembrar, emailLembrete, emailPregacao } from "../../api/_lib/rotina.mjs";

const V = "AAAAAAAAAAA";
const RESUMO = { texto: "Deus molda a vida.", versiculos: ["Isaías 64:8"], perguntas: ["O que aprendemos?"] };

test("limparResumo: corta, tira vazios e repetidos; sem texto é null", () => {
  assert.equal(limparResumo({ resumo: "  ", versiculos: ["Jo 3:16"] }), null);
  assert.equal(limparResumo(undefined), null);
  const r = limparResumo({ resumo: " a\n b ", versiculos: ["Jo 3:16", "Jo 3:16", "", 5, ...Array.from({ length: 9 }, (_, k) => `Sl ${k + 1}`)], perguntas: "lixo" });
  assert.equal(r.texto, "a b");
  assert.equal(r.versiculos.length, 6);
  assert.equal(r.versiculos[1], "Sl 1");
  assert.deepEqual(r.perguntas, []);
  assert.equal(limparResumo({ resumo: "x".repeat(5000) }).texto.length, 1200);
});

test("o resumo passa pela análise de um vídeo, das partes juntas e das partes separadas", async () => {
  const bruto = { duracao_video: "1:30:00", inicio: "0:40:00", fim: "1:20:00", confianca: "alta", resumo: RESUMO.texto, versiculos: RESUMO.versiculos, perguntas: RESUMO.perguntas };
  const um = limparPregacao(bruto);
  assert.deepEqual(um.resumo, RESUMO);
  assert.equal(limparPregacao({ ...bruto, inicio: "" }).resumo, null, "sem pregação, sem resumo");
  assert.equal(juntarTrechos({ partes: [V], trechos: [], resumo: RESUMO }).resumo, null);
  assert.deepEqual(juntarAnalises([V, "BBBBBBBBBBB"], [um, null]).resumo, RESUMO);
  const resposta = { duracoes: ["1:00:00", "1:00:00"], trechos: [{ parte: 2, inicio: "0:05:00", fim: "0:50:00" }], confianca: "alta", resumo: RESUMO.texto, versiculos: RESUMO.versiculos, perguntas: RESUMO.perguntas };
  const log = console.log;
  console.log = () => {};
  try {
    const r = await acharPregacao({ videos: [V, "BBBBBBBBBBB"], chave: "x", fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(resposta) }] } }] })) });
    assert.deepEqual(r.resumo, RESUMO);
  } finally {
    console.log = log;
  }
});

test("lembrete: sai com 2 dias, repete só na sexta, e o link abre a live no painel", () => {
  const x = (desde, mais = {}) => ({ video_id: V, titulo: "Culto <b>", culto_em: "2026-12-20T21:00:00Z", situacao: "rascunho", episodio: "O Vaso", desde, ...mais });
  const em = (iso) => new Date(`${iso}T12:10:00Z`); // 09:10 em Brasília
  const domingo = x("2026-12-21T02:00:00Z"); // domingo 20/12, 23:00 em Brasília
  assert.equal(pregacoesParaLembrar([domingo], em("2026-12-21")).length, 0);
  assert.equal(pregacoesParaLembrar([domingo], em("2026-12-22")).length, 1); // terça: 2 dias
  assert.equal(pregacoesParaLembrar([domingo], em("2026-12-23")).length, 0);
  assert.equal(pregacoesParaLembrar([domingo], em("2026-12-25")).length, 1); // sexta
  assert.equal(pregacoesParaLembrar([x("2026-12-25T10:00:00Z")], em("2026-12-25")).length, 0); // sexta, mas é de hoje
  assert.deepEqual(pregacoesParaLembrar([{ desde: null }, { desde: "lixo" }, null], em("2026-12-25")), []);
  const e = emailLembrete(pregacoesParaLembrar([domingo, x("2026-12-10T10:00:00Z", { episodio: "", situacao: "conferir" })], em("2026-12-25")));
  assert.match(e.subject, /2 pregações esperando/);
  assert.match(e.html, /\/admin\?pregacao=AAAAAAAAAAA/);
  assert.match(e.html, /Culto &lt;b&gt;/);
  assert.match(e.text, /O Vaso \(20\/12\): o áudio está pronto: ouça e publique\. Parada há 5 dias\./);
  assert.match(emailLembrete([{ ...domingo, video_id: "x\"y", dias: 2 }]).html, /\/admin"/); // id estranho não entra no link
});

test("e-mail de conferir traz o resumo e o link direto", () => {
  const e = emailPregacao({ video_id: V, titulo: "Culto", status: "pronta", episodio_status: "Rascunho", episodio_titulo: "T", pregador: "P", inicio: 1, fim: 2000, resumo: { texto: "Um <i>resumo</i>." } });
  assert.match(e.html, /Um &lt;i&gt;resumo&lt;\/i&gt;\./);
  assert.match(e.text, /Resumo feito pelo Gemini/);
  assert.match(e.html, /\/admin\?pregacao=AAAAAAAAAAA/);
});

/* ---------- Banco ---------- */
let db;
const PREG = "preg_chave-de-teste-do-programa-da-pregacao";
const ROT = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
const hex = (t) => createHash("sha256").update(t).digest("hex");
before(async () => {
  db = await montarBanco();
  await db.query("update private.pregacao_key set key_hash = $1 where id = 1", [hex(PREG)]);
  await db.query("insert into private.rotina_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(ROT)]);
});
after(() => db?.close());
const gravar = async (r, chave = PREG) => (await db.query("select public.pregacao_resumo_gravar($1, $2, $3::jsonb) r", [chave, V, JSON.stringify(r)])).rows[0].r;

test("banco: o programa grava o resumo, a equipe corrige, e o episódio acompanha", async () => {
  const ep = (await db.query("insert into public.podcasts (title, status, episode_number) values ('T', 'Rascunho', 0) returning id")).rows[0].id;
  const doEpisodio = async () => (await db.query("select resumo from public.podcasts where id = $1", [ep])).rows[0].resumo;
  await db.query("insert into public.pregacoes (video_id, titulo, inicio, status) values ($1, 'Culto', 10, 'fila')", [V]);
  assert.equal(await gravar(RESUMO), true);
  await db.query("update public.pregacoes set episodio = $2, status = 'pronta' where video_id = $1", [V, ep]); // como pregacao_publicar
  assert.deepEqual(await doEpisodio(), RESUMO);
  const sair = await entrarNoPainel(db);
  try {
    await db.query("update public.pregacoes set resumo = $2::jsonb where video_id = $1", [V, JSON.stringify({ ...RESUMO, texto: "Corrigido." })]);
    await assert.rejects(db.query("update public.pregacoes set resumo = '{\"texto\":\"\"}'::jsonb where video_id = $1", [V]), /pregacoes_resumo_check/);
  } finally {
    await sair();
  }
  assert.equal((await doEpisodio()).texto, "Corrigido.");
  assert.equal(await gravar(RESUMO), false, "não troca o que já existe");
  await assert.rejects(gravar({ ...RESUMO, extra: 1 }), /PREGACAO_RESUMO/);
  await assert.rejects(gravar({ ...RESUMO, versiculos: [1] }), /PREGACAO_RESUMO/);
  await assert.rejects(gravar(RESUMO, "errada"), /PREGACAO_CHAVE/);
});

test("banco: pregações paradas só com a chave das rotinas", async () => {
  const { rows } = await db.query("select public.rotina_pregacoes_paradas($1) r", [ROT]);
  assert.equal(rows[0].r.length, 1);
  assert.deepEqual([rows[0].r[0].video_id, rows[0].r[0].situacao, rows[0].r[0].episodio], [V, "rascunho", "T"]);
  await assert.rejects(db.query("select public.rotina_pregacoes_paradas('x')"), /ROTINA_CHAVE/);
  await db.query("update public.podcasts set status = 'Publicado'");
  assert.deepEqual((await db.query("select public.rotina_pregacoes_paradas($1) r", [ROT])).rows[0].r, []);
});
