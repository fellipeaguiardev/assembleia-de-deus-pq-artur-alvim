// "Quero este livro" (public.library_request) no banco local: não revela pedidos de
// outros, limita por endereço (com sal) e por livro. AUD-04, AUD-56, AUD-57.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";

let db;
const LIVRO = "11111111-1111-1111-1111-111111111111";
const OUTRO = "22222222-2222-2222-2222-222222222222";

before(async () => {
  db = await montarBanco();
  await db.exec(`insert into public.library_books (id, title, visible) values ('${LIVRO}', 'Livro A', true), ('${OUTRO}', 'Livro B', true);`);
});
after(() => db?.close());

// Chama a função como o PostgREST chamaria, com os cabeçalhos da requisição.
async function pedir({ livro = LIVRO, nome = "Maria Teste", tel = "11988887777", ip = "200.1.2.3", xff, trap = "" } = {}) {
  const hdr = {};
  if (ip) hdr["cf-connecting-ip"] = ip;
  if (xff) hdr["x-forwarded-for"] = xff;
  await db.query("select set_config('request.headers', $1, false)", [JSON.stringify(hdr)]);
  try {
    const { rows } = await db.query("select public.library_request($1, $2, $3, '', $4) as r", [livro, nome, tel, trap]);
    return rows[0].r;
  } catch (e) {
    return { erro: e.message };
  }
}
const pedidosAbertos = async (livro = LIVRO) =>
  (await db.query("select count(*)::int n from public.library_requests where book_id = $1 and status in ('novo','fila','avisado')", [livro])).rows[0].n;
const limparIps = () => db.exec("delete from private.biblioteca_pedido_ip; delete from public.library_requests;");

test("AUD-04: pedido repetido responde igual a um pedido novo (sem revelar)", async () => {
  await limparIps();
  const novo = await pedir({ ip: "200.1.1.1" });
  assert.deepEqual(novo, { ok: true, kind: "emprestimo" });
  const repetido = await pedir({ ip: "200.1.1.2" });
  assert.deepEqual(repetido, novo, "mesma resposta: não dá para saber que já existia");
  assert.equal(await pedidosAbertos(), 1, "não duplica");
  // Outra pessoa pedindo o mesmo livro entra na fila
  const outra = await pedir({ tel: "11977776666", nome: "João Teste", ip: "200.1.1.3" });
  assert.deepEqual(outra, { ok: true, kind: "fila" });
});

test("AUD-04/57: limite por endereço vem antes e conta também o repetido (5 por hora)", async () => {
  await limparIps();
  await pedir({ ip: "201.0.0.9" }); // 1 (novo)
  for (let i = 0; i < 4; i++) assert.equal((await pedir({ ip: "201.0.0.9" })).ok, true); // 2..5 (repetidos)
  const sexto = await pedir({ ip: "201.0.0.9", tel: "11955554444" });
  assert.match(sexto.erro, /LIB_LIMITE/);
});

test("AUD-57: x-forwarded-for não engana o limite; IPv6 conta pela rede /64", async () => {
  await limparIps();
  for (let i = 0; i < 5; i++) await pedir({ ip: "201.0.0.10", xff: `9.9.9.${i}`, tel: `119000000${10 + i}` });
  assert.match((await pedir({ ip: "201.0.0.10", xff: "8.8.8.8", tel: "11900000099" })).erro, /LIB_LIMITE/);
  await limparIps();
  for (let i = 0; i < 5; i++) await pedir({ ip: `2804:14c:5b1:a0b0::${i + 1}`, tel: `119100000${10 + i}` });
  assert.match((await pedir({ ip: "2804:14c:5b1:a0b0::ff", tel: "11910000099" })).erro, /LIB_LIMITE/, "mesma rede /64");
});

test("AUD-56: o código do IP tem sal (não é o SHA-256 do IP)", async () => {
  await limparIps();
  await pedir({ ip: "203.0.113.7" });
  const { rows } = await db.query("select ip_hash from private.biblioteca_pedido_ip");
  assert.equal(rows.length, 1);
  const semSal = createHash("sha256").update("203.0.113.7").digest("hex");
  assert.notEqual(rows[0].ip_hash, semSal);
  assert.match(rows[0].ip_hash, /^[0-9a-f]{64}$/);
});

test("AUD-57: limite por livro (10 por hora) não trava os outros livros", async () => {
  await limparIps();
  for (let i = 0; i < 10; i++) assert.equal((await pedir({ ip: `198.51.100.${i}`, tel: `119200000${10 + i}` })).ok, true);
  assert.match((await pedir({ ip: "198.51.100.200", tel: "11920000099" })).erro, /LIB_LIMITE/);
  assert.equal((await pedir({ livro: OUTRO, ip: "198.51.100.201", tel: "11920000098" })).ok, true, "outro livro continua aceitando");
});

test("robô (campo invisível) recebe ok sem gravar; telefone e nome continuam validados", async () => {
  await limparIps();
  assert.deepEqual(await pedir({ trap: "x" }), { ok: true, kind: "emprestimo" });
  assert.equal(await pedidosAbertos(), 0);
  assert.match((await pedir({ tel: "123" })).erro, /LIB_TELEFONE/);
  assert.match((await pedir({ nome: "A" })).erro, /LIB_NOME/);
});

test("4 pedidos em aberto por telefone continua valendo", async () => {
  await limparIps();
  await db.exec(`insert into public.library_books (id, title, visible) select gen_random_uuid(), 'Extra ' || g, true from generate_series(1, 5) g;`);
  const { rows } = await db.query("select id from public.library_books where title like 'Extra %' order by title");
  for (let i = 0; i < 4; i++) assert.equal((await pedir({ livro: rows[i].id, ip: `192.0.2.${i}` })).ok, true);
  assert.match((await pedir({ livro: rows[4].id, ip: "192.0.2.99" })).erro, /LIB_MUITOS/);
});
