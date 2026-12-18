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

test("AUD-15: alerta quando a limpeza fica mais de 2 dias sem rodar", () => {
  const agora = new Date("2026-12-18T12:00:00Z");
  const ok = problemas({ rotinas: { lgpd: { ok: true, falhas: 0, em: "2026-12-18T07:30:00Z", detalhe: "" } } }, agora);
  assert.ok(!ok.some((x) => x.chave.startsWith("rotina-lgpd")));
  const parada = problemas({ rotinas: { lgpd: { ok: true, falhas: 0, em: "2026-12-15T07:30:00Z", detalhe: "" } } }, agora);
  assert.ok(parada.some((x) => x.chave === "rotina-lgpd-parada" && /Limpeza diária da LGPD/.test(x.titulo)));
});
