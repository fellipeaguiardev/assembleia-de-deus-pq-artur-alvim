// Quem vigia as rotinas, no banco local (AUD-24, AUD-25, AUD-26, AUD-84):
// saúde sem detalhes, registro do YouTube só para a edge function, pregações
// esperando e revista da EBD sem trimestre no painel do resumo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { montarBanco, rodarArquivo } from "../banco/montar.mjs";

const ROTINA = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
const hex = (t) => createHash("sha256").update(t).digest("hex");
let db;

before(async () => {
  db = await montarBanco();
  await db.query("insert into private.rotina_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(ROTINA)]);
});
after(() => db?.close());

const painel = async () => (await db.query("select public.rotina_painel($1) p", [ROTINA])).rows[0].p;

test("saúde: só ok e horas, das rotinas da lista, e pede a chave", async () => {
  await db.exec(`
    insert into private.rotina_status (tarefa, ok, detalhe, em, falhas) values
      ('alertas', true, 'nada a avisar', now() - interval '3 hours', 0),
      ('ebd', false, 'adultos 1º/2027: sumário sem lições', now(), 2),
      ('contato', true, 'enviado', now(), 0),
      ('alerta', true, 'abc', now(), 0)
    on conflict (tarefa) do update set ok = excluded.ok, detalhe = excluded.detalhe, em = excluded.em, falhas = excluded.falhas;`);
  const s = (await db.query("select public.rotina_saude($1) s", [ROTINA])).rows[0].s;
  assert.deepEqual(s.alertas, { ok: true, horas: 3 });
  assert.deepEqual(s.ebd, { ok: false, horas: 0 });
  assert.equal(s.contato, undefined, "o formulário de contato não aparece");
  assert.equal(s.alerta, undefined, "a assinatura do alerta não aparece");
  assert.ok(!JSON.stringify(s).includes("sumário"), "sem detalhe");
  await assert.rejects(db.query("select public.rotina_saude('chave-errada-mas-com-mais-de-32-caracteres!!')"), /ROTINA_CHAVE/);
});

test("YouTube: anota falhas seguidas e zera no acerto; visitante e admin não chamam", async () => {
  await db.query("select public.youtube_registrar(false, 'feed respondeu 500')");
  await db.query("select public.youtube_registrar(false, 'feed respondeu 500')");
  let r = (await db.query("select ok, falhas, detalhe from private.rotina_status where tarefa = 'youtube'")).rows[0];
  assert.deepEqual(r, { ok: false, falhas: 2, detalhe: "feed respondeu 500" });
  await db.query("select public.youtube_registrar(true, '15 no feed, 0 novos')");
  r = (await db.query("select ok, falhas from private.rotina_status where tarefa = 'youtube'")).rows[0];
  assert.deepEqual(r, { ok: true, falhas: 0 });
  const { rows } = await db.query(`select
    has_function_privilege('anon', 'public.youtube_registrar(boolean,text)', 'execute') a,
    has_function_privilege('authenticated', 'public.youtube_registrar(boolean,text)', 'execute') b,
    has_function_privilege('service_role', 'public.youtube_registrar(boolean,text)', 'execute') c`);
  assert.deepEqual(rows[0], { a: false, b: false, c: true });
});

test("painel: pregações esperando (conferir, erro, rascunho) e não as publicadas", async () => {
  await db.exec(`
    insert into public.podcasts (id, title, status, episode_number) values
      ('00000000-0000-0000-0000-0000000000a1', 'Rascunho', 'Rascunho', 901),
      ('00000000-0000-0000-0000-0000000000a2', 'No ar', 'Publicado', 902);
    insert into public.pregacoes (video_id, titulo, culto_em, status, episodio) values
      ('aaaaaaaaaa1', 'Culto de domingo', now() - interval '2 days', 'pronta', '00000000-0000-0000-0000-0000000000a1'),
      ('aaaaaaaaaa2', 'Culto de quarta', now() - interval '5 days', 'conferir', null),
      ('aaaaaaaaaa3', 'Culto de sexta', now() - interval '3 days', 'erro', null),
      ('aaaaaaaaaa4', 'Culto publicado', now() - interval '9 days', 'pronta', '00000000-0000-0000-0000-0000000000a2'),
      ('aaaaaaaaaa5', 'Sem pregação', now() - interval '1 days', 'ignorar', null);`);
  const p = await painel();
  assert.deepEqual(
    p.pregacoes_esperando.map((x) => [x.titulo, x.situacao]),
    [["Culto de quarta", "conferir"], ["Culto de sexta", "erro"], ["Culto de domingo", "rascunho"]],
  );
});

test("painel: revista marcada sem trimestre no domingo aparece; com trimestre, some", async () => {
  await db.exec(`insert into public.settings (id, data) values ('main', '{"ebdSync":{"magazines":["adultos","jovens"]}}')
    on conflict (id) do update set data = excluded.data;`);
  let p = await painel();
  assert.deepEqual(p.ebd_sem_trimestre, ["adultos", "jovens"]);
  await db.query(
    `insert into public.ebd_quarters (year, quarter, magazine, magazine_slug, theme, start_date, lesson_count, visible)
     values (2026, 4, 'Adultos', 'adultos', 'Teste', ($1::date - 14), 13, true)`,
    [p.domingo],
  );
  p = await painel();
  assert.deepEqual(p.ebd_sem_trimestre, ["jovens"]);
  // importação desligada no painel: ninguém espera o trimestre automático
  await db.exec(`update public.settings set data = '{"ebdSync":{"enabled":false,"magazines":["jovens"]}}' where id = 'main';`);
  assert.deepEqual((await painel()).ebd_sem_trimestre, []);
});

test("rodar o arquivo de novo não muda nada", async () => {
  const antes = await painel();
  await rodarArquivo(db, "20261218233000_rotina_vigia.sql");
  assert.deepEqual(await painel(), antes);
});
