// Storage: cada pasta só aceita o tipo de arquivo dela (AUD-55), testado no banco local.
// As funções de "é admin?" são trocadas por uma chave de teste, para não depender da
// confirmação por e-mail do painel.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { montarBanco } from "../banco/montar.mjs";

let db;
before(async () => {
  db = await montarBanco();
  await db.exec(`
    insert into storage.buckets (id, name, public) values ('images', 'images', true) on conflict do nothing;
    create or replace function public.is_site_admin() returns boolean language sql stable as
      $$ select coalesce(current_setting('teste.papel', true), '') = 'total' $$;
    create or replace function public.is_library_admin() returns boolean language sql stable as
      $$ select coalesce(current_setting('teste.papel', true), '') in ('total', 'biblioteca') $$;
  `);
});
after(() => db?.close());

async function envia(papel, nome) {
  await db.exec(`set teste.papel = '${papel}'; set role authenticated;`);
  try {
    await db.query("insert into storage.objects (bucket_id, name) values ('images', $1)", [nome]);
    return true;
  } catch (e) {
    if (/row-level security/i.test(e.message)) return false;
    throw e;
  } finally {
    await db.exec("reset role;");
  }
}

test("admin: imagem em qualquer pasta, áudio só em podcasts/audio", async () => {
  assert.equal(await envia("total", "eventos/1_a.jpg"), true);
  assert.equal(await envia("total", "ministries/abc/1_a.webp"), true);
  assert.equal(await envia("total", "podcasts/audio/1_a.mp3"), true);
  assert.equal(await envia("total", "podcasts/1_capa.png"), true);
  assert.equal(await envia("total", "eventos/1_a.mp3"), false, "áudio fora de podcasts/audio");
  assert.equal(await envia("total", "podcasts/audio/1_a.jpg"), false, "imagem na pasta de áudio");
  assert.equal(await envia("total", "eventos/1_a.svg"), false, "svg pode levar script");
  assert.equal(await envia("total", "eventos/1_a.html"), false);
  assert.equal(await envia("total", "eventos/semponto"), false);
});

test("biblioteca: só imagem, só em biblioteca/", async () => {
  assert.equal(await envia("biblioteca", "biblioteca/1_capa.jpg"), true);
  assert.equal(await envia("biblioteca", "biblioteca/1_capa.html"), false);
  assert.equal(await envia("biblioteca", "eventos/1_a.jpg"), false);
  assert.equal(await envia("biblioteca", "podcasts/audio/1_a.mp3"), false);
});

test("quem não é admin não envia nada", async () => {
  assert.equal(await envia("", "eventos/1_a.jpg"), false);
});
