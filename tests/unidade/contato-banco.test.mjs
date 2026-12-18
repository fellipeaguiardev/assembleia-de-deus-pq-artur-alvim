// Formulário de contato no banco local (AUD-12): vaga devolvida quando o e-mail
// não sai, falha anotada para o alerta e chave própria do formulário.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";

const ROTINA = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
const CONTATO = "chave-de-teste-do-formulario-com-mais-de-32-caracteres";
const hex = (t) => createHash("sha256").update(t).digest("hex");
const IP = hex("10.0.0.1");
let db;

before(async () => {
  db = await montarBanco();
  await db.query("insert into private.rotina_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(ROTINA)]);
});
after(() => db?.close());

const pode = async (chave, ip = IP) => (await db.query("select public.contato_pode_enviar($1, $2) r", [chave, ip])).rows[0].r;
const liberar = (chave, ip = IP) => db.query("select public.contato_liberar($1, $2)", [chave, ip]);
const registrar = (chave, ok, det = "") => db.query("select public.contato_registrar($1, $2, $3)", [chave, ok, det]);
const estado = async () => (await db.query("select ok, falhas, detalhe from private.rotina_status where tarefa = 'contato'")).rows[0];

test("sem a chave do formulário, a das rotinas continua valendo", async () => {
  assert.equal(await pode(ROTINA), "ok");
  await assert.rejects(pode(CONTATO), /ROTINA_CHAVE/);
  await db.query("insert into private.contato_key (key_hash) values ($1) on conflict do nothing", [hex(CONTATO)]);
  assert.equal(await pode(CONTATO), "ok");
  await assert.rejects(pode("chave-errada-mas-com-mais-de-32-caracteres!!"), /ROTINA_CHAVE/);
  await db.exec("delete from private.contato_envios;");
});

test("e-mail que não saiu devolve a vaga: 3 falhas seguidas não trancam a pessoa", async () => {
  for (let i = 0; i < 5; i++) {
    assert.equal(await pode(ROTINA), "ok", `tentativa ${i + 1}`);
    await liberar(ROTINA);
  }
  for (let i = 0; i < 3; i++) assert.equal(await pode(ROTINA), "ok");
  assert.equal(await pode(ROTINA), "ip", "envios que saíram continuam contando");
  // liberar só mexe no endereço dele
  const outro = hex("10.0.0.2");
  assert.equal(await pode(ROTINA, outro), "ok");
  await liberar(ROTINA, IP);
  assert.equal((await db.query("select count(*)::int n from private.contato_envios where ip_hash = $1", [outro])).rows[0].n, 1);
  await assert.rejects(liberar("chave-errada-mas-com-mais-de-32-caracteres!!"), /ROTINA_CHAVE/);
});

test("anotar: falhas seguidas contam, um envio certo zera", async () => {
  await registrar(ROTINA, false, "o Resend recusou (HTTP 500)");
  await registrar(CONTATO, false, "o Resend recusou (HTTP 500)");
  assert.deepEqual(await estado(), { ok: false, falhas: 2, detalhe: "o Resend recusou (HTTP 500)" });
  await registrar(ROTINA, true);
  assert.equal((await estado()).falhas, 0);
  await assert.rejects(registrar("chave-errada-mas-com-mais-de-32-caracteres!!", true), /ROTINA_CHAVE/);
});

test("visitante não lê a tabela das chaves nem chama as funções privadas", async () => {
  const { rows } = await db.query(`select has_table_privilege('anon', 'private.contato_key', 'select') t,
    has_function_privilege('anon', 'private.contato_key_ok(text)', 'execute') f`);
  assert.deepEqual(rows[0], { t: false, f: false });
});
