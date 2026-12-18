// Travas no banco local: livro emprestado não sai (AUD-76) e notícia publicada sem data
// continua visível (AUD-77).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { montarBanco } from "../banco/montar.mjs";

let db;
before(async () => {
  db = await montarBanco();
});
after(() => db?.close());

test("AUD-76: livro com empréstimo em aberto não pode ser excluído", async () => {
  await db.exec(`
    insert into public.library_books (id, title, visible) values
      ('aaaaaaaa-0000-0000-0000-000000000001', 'Emprestado', true),
      ('aaaaaaaa-0000-0000-0000-000000000002', 'Devolvido', true);
    insert into public.library_readers (id, name) values ('bbbbbbbb-0000-0000-0000-000000000001', 'Leitor');
    insert into public.library_loans (book_id, reader_id, due_on) values ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', current_date + 7);
    insert into public.library_loans (book_id, reader_id, due_on, returned_on) values ('aaaaaaaa-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', current_date, current_date);
  `);
  await assert.rejects(db.query("delete from public.library_books where id = 'aaaaaaaa-0000-0000-0000-000000000001'"), /LIB_EMPRESTADO/);
  // devolvido: sai, junto com o histórico (como o painel avisa)
  await db.query("delete from public.library_books where id = 'aaaaaaaa-0000-0000-0000-000000000002'");
  const n = (await db.query("select count(*)::int n from public.library_loans where book_id = 'aaaaaaaa-0000-0000-0000-000000000002'")).rows[0].n;
  assert.equal(n, 0);
});

test("AUD-77: notícia publicada sem data aparece pela data de criação", async () => {
  await db.exec(`
    insert into public.news (title, slug, published, published_at, created_at) values
      ('Sem data, criada hoje', 'sem-data', true, null, now()),
      ('Sem data, criada há 30 dias', 'velha', true, null, now() - interval '30 days');
  `);
  // Como visitante (anon), pela regra de leitura
  await db.exec("set role anon;");
  const { rows } = await db.query("select slug from public.news order by slug");
  await db.exec("reset role;");
  assert.deepEqual(rows.map((r) => r.slug), ["sem-data"], "a de hoje aparece; a de 30 dias já venceu (7 dias)");
});
