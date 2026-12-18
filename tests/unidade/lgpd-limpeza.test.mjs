// Limpeza diária da LGPD (private.lgpd_limpeza, AUD-15): apaga o que venceu, guarda o resto,
// anota em rotina_status; e o alerta diário avisa quando ela para de rodar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarBanco } from "../banco/montar.mjs";
import { problemas } from "../../api/_lib/rotina.mjs";

test("AUD-15: apaga só o que passou do prazo e anota a rodada", async () => {
  const db = await montarBanco();
  const conta = async (t) => (await db.query(`select count(*)::int n from ${t}`)).rows[0].n;
  await db.exec(`
    insert into private.contato_envios (ip_hash, em) values ('a', now() - interval '2 days'), ('b', now() - interval '1 hour');
    insert into private.biblioteca_pedido_ip (ip_hash, em) values ('a', now() - interval '2 days'), ('b', now() - interval '1 hour');
    insert into private.auditoria (em, tabela, acao) values (now() - interval '13 months', 'x', 'INSERT'), (now() - interval '1 month', 'x', 'INSERT');
    insert into private.pregacao_envio (nome, video_id, expira) values ('velho.mp3', 'v1', now() - interval '3 days'), ('novo.mp3', 'v2', now() + interval '1 hour');
  `);
  const { rows } = await db.query("select private.lgpd_limpeza() as r");
  assert.match(rows[0].r, /1 IPs do contato, 1 IPs da biblioteca, 1 vales da pregação, 1 registros da auditoria/);
  assert.equal(await conta("private.contato_envios"), 1);
  assert.equal(await conta("private.biblioteca_pedido_ip"), 1);
  assert.equal(await conta("private.auditoria where tabela = 'x'"), 1);
  assert.equal(await conta("private.pregacao_envio"), 1);
  const st = (await db.query("select ok, falhas from private.rotina_status where tarefa = 'lgpd'")).rows[0];
  assert.deepEqual(st, { ok: true, falhas: 0 });
  const job = (await db.query("select command from cron.job where jobname = 'lgpd-limpeza-diaria'")).rows[0];
  assert.equal(job.command, "select private.lgpd_limpeza();");
  await db.close();
});

test("AUD-16 e AUD-72: pedidos abertos parados e leitores inativos têm prazo", async () => {
  const db = await montarBanco();
  const conta = async (t) => (await db.query(`select count(*)::int n from ${t}`)).rows[0].n;
  const L = "11111111-0000-0000-0000-00000000000";
  await db.exec(`
    insert into public.library_books (id, title) values ('${L}b', 'Livro');
    -- pedidos: aberto parado há 7 meses (sai), aberto mexido há 1 mês (fica), na fila há 7 meses (sai)
    insert into public.library_requests (book_id, name, status, updated_at) values
      ('${L}b', 'Parado', 'novo', now() - interval '7 months'),
      ('${L}b', 'Recente', 'novo', now() - interval '1 month'),
      ('${L}b', 'Fila velha', 'fila', now() - interval '7 months');
    -- leitores: 1 inativo com histórico velho (sai com o histórico), 2 com devolução recente (fica),
    -- 3 com livro na mão desde 2023 (fica), 4 cadastrado há 3 anos sem nunca pegar livro (sai),
    -- 5 cadastro novo (fica)
    insert into public.library_readers (id, name, created_at, updated_at) values
      ('${L}1', 'Inativo', now() - interval '3 years', now() - interval '3 years'),
      ('${L}2', 'Devolveu agora', now() - interval '3 years', now() - interval '3 years'),
      ('${L}3', 'Com o livro', now() - interval '3 years', now() - interval '3 years'),
      ('${L}4', 'Nunca pegou', now() - interval '3 years', now() - interval '3 years'),
      ('${L}5', 'Novo', now(), now());
    insert into public.library_loans (book_id, reader_id, loaned_on, due_on, returned_on) values
      ('${L}b', '${L}1', current_date - 1000, current_date - 986, current_date - 980),
      ('${L}b', '${L}1', current_date - 900, current_date - 886, current_date - 880),
      ('${L}b', '${L}2', current_date - 1000, current_date - 986, current_date - 980),
      ('${L}b', '${L}2', current_date - 40, current_date - 26, current_date - 20),
      ('${L}b', '${L}3', current_date - 1000, current_date - 986, null);
  `);
  const { rows } = await db.query("select private.lgpd_limpeza() as r");
  assert.match(rows[0].r, /2 abertos e parados, 2 leitores inativos \(2 empréstimos\)/);
  assert.deepEqual((await db.query("select name from public.library_requests order by name")).rows.map((x) => x.name), ["Recente"]);
  assert.deepEqual((await db.query("select name from public.library_readers order by name")).rows.map((x) => x.name), ["Com o livro", "Devolveu agora", "Novo"]);
  assert.equal(await conta("public.library_loans"), 3);
  // de novo: nada mais sai
  assert.match((await db.query("select private.lgpd_limpeza() as r")).rows[0].r, /0 abertos e parados, 0 leitores inativos \(0 empréstimos\)/);
  await db.close();
});

test("AUD-15: alerta quando a limpeza fica mais de 2 dias sem rodar", () => {
  const agora = new Date("2026-12-18T12:00:00Z");
  const ok = problemas({ rotinas: { lgpd: { ok: true, falhas: 0, em: "2026-12-18T07:30:00Z", detalhe: "" } } }, agora);
  assert.ok(!ok.some((x) => x.chave.startsWith("rotina-lgpd")));
  const parada = problemas({ rotinas: { lgpd: { ok: true, falhas: 0, em: "2026-12-15T07:30:00Z", detalhe: "" } } }, agora);
  assert.ok(parada.some((x) => x.chave === "rotina-lgpd-parada" && /Limpeza diária da LGPD/.test(x.titulo)));
});
