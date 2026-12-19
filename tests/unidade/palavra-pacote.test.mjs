// Palavra Diária pronta no pacote do /api/dados (AUD-42): texto igual ao que o site
// mostra (sem o título hebraico do Salmo 119) e cache longo do pacote (AUD-43).
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../js/compartilhado.js";
import { versiculoDaPalavra, versiculoDaBiblia } from "../../api/_lib/paginas.mjs";

const S = globalThis.SITE_SHARED;
const menos = (iso, d) => new Date(Date.parse(iso + "T12:00:00Z") - d * 864e5).toISOString().slice(0, 10);

test("AUD-42: Salmo 119:105 sem o título hebraico, na Palavra e no versículo avulso", async () => {
  const hoje = S.spToday();
  const dia = Array.from({ length: S.PALAVRA_REFS.length }, (_, i) => menos(hoje, i)).find((d) => S.palavraRefFor(d) === "Salmos 119:105");
  const p = await versiculoDaPalavra(dia);
  assert.equal(p.iso, dia);
  assert.match(p.texto, /^Tua palavra é lâmpada para meus pés/);
  assert.match((await versiculoDaBiblia("salmos", "119", "105")).texto, /^Tua palavra/);
});

test("AUD-42/43: /api/dados traz { iso, texto } de hoje e guarda a cópia por até 1 dia renovando", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("[]", { status: 200 });
  try {
    const { GET } = await import("../../api/dados.mjs?palavra-1");
    const r = await GET(new Request("https://x.test/api/dados"));
    const j = await r.json();
    assert.equal(j.palavra.iso, S.spToday());
    assert.ok(j.palavra.texto.length > 10);
    assert.match(r.headers.get("cache-control"), /s-maxage=60, stale-while-revalidate=86400/);
  } finally {
    globalThis.fetch = original;
  }
});
