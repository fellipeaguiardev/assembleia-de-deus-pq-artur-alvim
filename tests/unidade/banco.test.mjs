// Banco: baseline + migrations rodam do zero num Postgres local (PGlite), e as
// migrations novas (a partir de 18/12/2026) podem rodar duas vezes sem mudar nada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarBanco, rodarArquivo, listarMigrations, foto } from "../banco/montar.mjs";

// Migrations escritas depois da auditoria seguem a regra: rodar de novo não muda nada.
// (As antigas não: o cabeçalho delas avisa para não rodar de novo. Ver AUD-13.)
const NOVAS = listarMigrations().filter((f) => f >= "20261218");

test("baseline e todas as migrations rodam do zero, na ordem", async () => {
  const db = await montarBanco();
  const { rows } = await db.query("select count(*)::int n from pg_tables where schemaname in ('public','private')");
  assert.ok(rows[0].n >= 30, `tabelas: ${rows[0].n}`);
  await db.close();
});

test("cada migration nova termina com um select de Conferir", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { MIGRATIONS } = await import("../banco/montar.mjs");
  for (const f of NOVAS) {
    const sql = fs.readFileSync(path.join(MIGRATIONS, f), "utf8");
    assert.match(sql, /--\s*-+\s*Conferir\s*-+[\s\S]*select[\s\S]*;\s*$/i, `${f}: falta o bloco "Conferir" no fim`);
    assert.ok(!/\b[0-9a-f]{64}\b/.test(sql), `${f}: não grave hash de chave em migration (AUD-53)`);
  }
});

test("migrations novas rodam duas vezes sem mudar nada", { skip: NOVAS.length ? false : "ainda não há migrations novas" }, async () => {
  const db = await montarBanco();
  const antes = await foto(db);
  for (const f of NOVAS) await rodarArquivo(db, f);
  const depois = await foto(db);
  assert.equal(depois, antes, "a segunda rodada mudou o banco");
  await db.close();
});

test("N-18: visitante e logado sem TRUNCATE, TRIGGER e REFERENCES; o logado continua lendo e gravando", async () => {
  const db = await montarBanco();
  const { rows } = await db.query(`select table_name, grantee, privilege_type from information_schema.role_table_grants
                                    where table_schema = 'public' and grantee in ('anon', 'authenticated')
                                      and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')`);
  assert.deepEqual(rows, []);
  const r = (await db.query("select has_table_privilege('authenticated', 'public.videos', 'select, insert, update, delete') ok")).rows[0];
  assert.equal(r.ok, true);
  await db.close();
});

// N-07: colar UMA migration nova de novo, sozinha, sobre o banco completo. Ou ela não
// muda nada, ou o cabeçalho dela avisa "NÃO cole de novo sozinha" e lista as que
// consertam; colando essas em seguida, o banco volta a ser o mesmo. Quando uma
// migration nova trocar uma função de outra mais antiga, este teste aponta qual
// cabeçalho precisa do aviso.
test("N-07: cada migration nova colada sozinha não muda nada, ou avisa quais colar em seguida", { skip: NOVAS.length ? false : "sem migrations novas" }, async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { MIGRATIONS } = await import("../banco/montar.mjs");
  const db = await montarBanco();
  const base = await foto(db);
  const problemas = [];
  for (const f of NOVAS) {
    const sql = fs.readFileSync(path.join(MIGRATIONS, f), "utf8");
    const aviso = /NÃO cole de novo sozinha[\s\S]*?nesta ordem:\n((?:--\s+\d{14}_[a-z0-9_]+\.sql\n)+)/.exec(sql);
    const depois = aviso ? [...aviso[1].matchAll(/\d{14}_[a-z0-9_]+\.sql/g)].map((m) => m[0]) : [];
    await rodarArquivo(db, f);
    const sozinha = await foto(db);
    for (const g of depois) await rodarArquivo(db, g);
    const final = await foto(db);
    if (final !== base) problemas.push(`${f}: ${aviso ? "a lista do aviso não conserta tudo" : "muda o banco e não tem o aviso \"NÃO cole de novo sozinha\""}`);
    else if (aviso && sozinha === base) problemas.push(`${f}: tem o aviso, mas colada sozinha não muda nada (tire o aviso)`);
    if (final !== base) for (const g of NOVAS.filter((x) => x > f)) await rodarArquivo(db, g); // volta ao banco completo
  }
  await db.close();
  assert.deepEqual(problemas, []);
});
