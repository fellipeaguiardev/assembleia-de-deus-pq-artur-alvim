// Entrada no painel (AUD-05 e AUD-58), no banco local: "Não fui eu" trava a conta por
// 6 horas, o freio conta por rede e "Sair" encerra a liberação da sessão.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";

const CHAVE = "chave-de-teste-do-painel-com-mais-de-32-caracteres";
const USER = "11111111-0000-0000-0000-000000000001";
const hex = (t) => createHash("sha256").update(t).digest("hex");
let db;

before(async () => {
  db = await montarBanco();
  await db.query("insert into private.admin_access_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(CHAVE)]);
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values ('${USER}', 'admin@exemplo.invalid', now());
    insert into public.admins (user_id, papel) values ('${USER}', 'total');
  `);
});
after(() => db?.close());

async function pede(rede, sessao = randomUUID()) {
  const { rows } = await db.query("select public.admin_access_request($1, $2, $3, $4, $5::jsonb) r", [
    CHAVE, USER, sessao, hex(randomUUID()), JSON.stringify(rede ? { rede } : {}),
  ]);
  return { ...rows[0].r, sessao };
}
const limpa = () => db.exec("delete from private.admin_access;");

test("freio: 6 por hora na mesma rede, mas outra rede ainda consegue", async () => {
  await limpa();
  for (let i = 0; i < 6; i++) assert.equal((await pede("rede-a")).status, "pendente");
  assert.equal((await pede("rede-a")).motivo, "limite");
  assert.equal((await pede("rede-b")).status, "pendente", "o dono, de outra rede, não fica trancado");
});

test("freio: teto de 20 por hora por conta", async () => {
  await limpa();
  for (let i = 0; i < 20; i++) assert.equal((await pede(`rede-${i}`)).status, "pendente");
  assert.equal((await pede("rede-nova")).motivo, "limite");
});

test("'Não fui eu' trava novos pedidos por 6 horas", async () => {
  await limpa();
  const token = randomUUID();
  await db.query("select public.admin_access_request($1, $2, $3, $4, '{}'::jsonb)", [CHAVE, USER, randomUUID(), hex(token)]);
  const d = (await db.query("select public.admin_access_decide($1, $2, false) r", [CHAVE, hex(token)])).rows[0].r;
  assert.equal(d.status, "negado");
  assert.equal((await pede("rede-x")).motivo, "bloqueado");
  // passadas 6 horas, volta a poder pedir
  await db.exec("update private.admin_access set decided_at = now() - interval '7 hours' where status = 'negado';");
  assert.equal((await pede("rede-x")).status, "pendente");
});

test("'Sair' encerra a liberação da sessão na hora", async () => {
  await limpa();
  const token = randomUUID();
  const sessao = randomUUID();
  await db.query("select public.admin_access_request($1, $2, $3, $4, '{}'::jsonb)", [CHAVE, USER, sessao, hex(token)]);
  await db.query("select public.admin_access_decide($1, $2, true)", [CHAVE, hex(token)]);
  await db.exec(`select set_config('teste.uid', '${USER}', false), set_config('teste.jwt', '{"session_id":"${sessao}"}', false);`);
  await db.exec("set role authenticated;");
  const antes = (await db.query("select public.admin_session_status() s")).rows[0].s;
  await db.query("select public.admin_encerrar()");
  const depois = (await db.query("select public.admin_session_status() s")).rows[0].s;
  await db.exec("reset role; select set_config('teste.uid', '', false), set_config('teste.jwt', '', false);");
  assert.equal(antes, "permitido");
  assert.equal(depois, "encerrado");
});

// N-16: uma entrada liberada antes (por engano) não continua gravando depois do "Não fui eu".
async function statusDaSessao(sessao) {
  await db.exec(`select set_config('teste.uid', '${USER}', false), set_config('teste.jwt', '{"session_id":"${sessao}"}', false);`);
  await db.exec("set role authenticated;");
  try {
    return (await db.query("select public.admin_session_status() s")).rows[0].s;
  } finally {
    await db.exec("reset role; select set_config('teste.uid', '', false), set_config('teste.jwt', '', false);");
  }
}

test("N-16: 'Não fui eu' encerra as outras entradas abertas da conta", async () => {
  await limpa();
  const [tA, tB, tC] = [randomUUID(), randomUUID(), randomUUID()];
  const [sA, sB, sC] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [s, t] of [[sA, tA], [sB, tB], [sC, tC]]) await db.query("select public.admin_access_request($1, $2, $3, $4, '{}'::jsonb)", [CHAVE, USER, s, hex(t)]);
  await db.query("select public.admin_access_decide($1, $2, true)", [CHAVE, hex(tA)]); // liberada por engano
  assert.equal(await statusDaSessao(sA), "permitido");
  const d = (await db.query("select public.admin_access_decide($1, $2, false) r", [CHAVE, hex(tB)])).rows[0].r;
  assert.equal(d.status, "negado");
  assert.equal(d.encerradas, 2, "a liberada e a que esperava");
  assert.equal(await statusDaSessao(sA), "encerrado", "a liberada antes não grava mais");
  // durante a trava, "Liberar" no e-mail da terceira entrada também não passa
  const c = (await db.query("select public.admin_access_decide($1, $2, true) r", [CHAVE, hex(tC)])).rows[0].r;
  assert.equal(c.ok, false);
  assert.equal(c.status ?? c.motivo, "encerrado");
  // e a sessão A, pedindo de novo, encontra a conta travada
  assert.equal((await pede("rede-a", sA)).motivo, "bloqueado");
});

test("N-16: 'Liberar' durante a trava é recusado", async () => {
  await limpa();
  const [tA, tB] = [randomUUID(), randomUUID()];
  await db.query("select public.admin_access_request($1, $2, $3, $4, '{}'::jsonb)", [CHAVE, USER, randomUUID(), hex(tA)]);
  await db.query("select public.admin_access_decide($1, $2, false)", [CHAVE, hex(tA)]);
  // pedido que entrou "por fora" da trava (ex.: criado antes do Não fui eu e ainda pendente)
  await db.query("insert into private.admin_access (user_id, session_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '20 minutes')", [USER, randomUUID(), hex(tB)]);
  const r = (await db.query("select public.admin_access_decide($1, $2, true) r", [CHAVE, hex(tB)])).rows[0].r;
  assert.deepEqual([r.ok, r.motivo], [false, "bloqueado"]);
});
