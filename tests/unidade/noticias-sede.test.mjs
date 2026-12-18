// Notícias da sede (api/_lib/noticias-sede.mjs), com o site da sede de mentira (sem rede).
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoLimpo, lerNoticiasSede } from "../../api/_lib/noticias-sede.mjs";

const agora = new Date("2026-12-18T12:00:00Z");
const post = (id, titulo, extra = {}) => ({ id, date: "2026-12-10T10:00:00", title: { rendered: titulo }, link: `https://ad.org.br/n${id}`, excerpt: { rendered: "Resumo." }, ...extra });
const sede = (corpo, url = "https://ad.org.br/wp-json/wp/v2/posts") => async () => Object.defineProperty(new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo)), "url", { value: url });

test("AUD-66: entidade fora do Unicode vira nada (antes derrubava tudo)", () => {
  assert.equal(textoLimpo("a&#99999999;b &#x41; &#233; &#0;"), "ab A é");
});

test("AUD-66: uma notícia com entidade inválida não leva as outras junto", async () => {
  const r = await lerNoticiasSede({ agora, fetchImpl: sede([post(1, "Batismo &#99999999; na sede"), post(2, "Santa Ceia na sede")]) });
  assert.deepEqual(r.map((x) => [x.source_id, x.entra]), [["adbelem:1", true], ["adbelem:2", true]]);
  assert.equal(r[0].title, "Batismo na sede");
});

test("AUD-66: item estranho é descartado, os outros continuam", async () => {
  const r = await lerNoticiasSede({ agora, fetchImpl: sede([null, 7, post(3, "Congresso de jovens")]) });
  assert.equal(r.length, 3);
  assert.equal(r.filter((x) => x.entra).length, 1);
});

test("AUD-66: redirecionou para fora da sede ou resposta que não é lista → erro claro", async () => {
  await assert.rejects(lerNoticiasSede({ agora, fetchImpl: sede([], "https://outro.example/posts") }), /redirecionou/);
  await assert.rejects(lerNoticiasSede({ agora, fetchImpl: sede("<html>") }), /inesperada/);
  await assert.rejects(lerNoticiasSede({ agora, fetchImpl: sede("x".repeat(2_000_001)) }), /grande demais/);
});
