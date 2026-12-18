// AUD-11: parâmetros inventados não furam o cache da CDN (/api/imagem e /api/dados).
// Roda com: node --test   (sem rede: as recusas acontecem antes de qualquer consulta)
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../api/_lib/paginas.mjs"; // carrega o SITE_SHARED (IMAGEM_VERSAO)
import { consultaImagemOk, GET as imagemGET } from "../../api/imagem.mjs";
import { GET as dadosGET } from "../../api/dados.mjs";

const v = globalThis.SITE_SHARED.IMAGEM_VERSAO;
const ok = (s) => consultaImagemOk(new URLSearchParams(s));

test("AUD-11: /api/imagem aceita só o que o site gera", () => {
  assert.ok(ok(`palavra=2026-12-01&v=${v}`));
  assert.ok(ok(`biblia=joao%2F3%2F16&v=${v}`));
  assert.ok(ok(`biblia=joao%2F3%2F16&formato=story&v=${v}`));
  assert.ok(ok("palavra=2026-12-01")); // links antigos sem v continuam
  assert.ok(!ok(`palavra=2026-12-01&v=${v}&x=1`), "parâmetro a mais");
  assert.ok(!ok("palavra=2026-12-01&v=999"), "versão que não existe");
  assert.ok(!ok("palavra=2026-12-01&v=01"), "zero à esquerda (mais um endereço para a mesma imagem)");
  assert.ok(!ok("palavra=2026-12-01&v=0"));
  assert.ok(!ok(`palavra=2026-12-01&palavra=2026-12-02&v=${v}`), "repetido");
  assert.ok(!ok(`palavra=2026-12-01&biblia=joao%2F3%2F16`), "os dois juntos");
  assert.ok(!ok("formato=story"), "nenhum dos dois");
  assert.ok(!ok("palavra=2026-12-01&formato=gif"), "formato que não existe");
});

test("AUD-11: /api/imagem com parâmetro inventado responde 404 sem desenhar", async () => {
  const r = await imagemGET(new Request(`https://x.test/api/imagem?palavra=2026-12-01&v=${v}&lixo=${Math.random()}`));
  assert.equal(r.status, 404);
});

test("AUD-11: /api/dados recusa parâmetro que não seja ?o=ao-vivo (recusa guardada 1 h)", async () => {
  for (const q of ["?x=1", "?o=ao-vivo&x=1", "?o=outra", "?O=ao-vivo"]) {
    const r = await dadosGET(new Request(`https://x.test/api/dados${q}`));
    assert.equal(r.status, 400, q);
    assert.match(r.headers.get("Cache-Control"), /s-maxage=3600/);
  }
});
