// AUD-11: parâmetros inventados não furam o cache da CDN (/api/imagem e /api/dados).
// Roda com: node --test   (sem rede: as recusas acontecem antes de qualquer consulta)
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../api/_lib/paginas.mjs"; // carrega o SITE_SHARED (IMAGEM_VERSAO)
import { consultaImagemOk, GET as imagemGET } from "../../api/imagem.mjs";
import { GET as dadosGET } from "../../api/dados.mjs";
import { GET as capaGET } from "../../api/capa-livro/[arquivo].mjs";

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

// N-09: cada grafia do mesmo versículo era desenhada de novo. Agora as outras
// grafias redirecionam (301, guardado na CDN) para a única, sem desenhar; o que
// nem é grafia do site dá 404.
const imagem = (q) => imagemGET(new Request(`https://x.test/api/imagem?${q}`));
const destino = (r) => decodeURIComponent(new URL(r.headers.get("Location")).search);

test("N-09: outra grafia do mesmo versículo redireciona para a única, sem desenhar", async () => {
  const casos = [
    [`biblia=joao/3/016&v=${v}`, `?biblia=joao/3/16&v=${v}`],
    [`biblia=joao/03/16&v=${v}`, `?biblia=joao/3/16&v=${v}`],
    [`biblia=joao/3/16-16&v=${v}`, `?biblia=joao/3/16&v=${v}`],
    [`biblia=joao/3/16,16,16&v=${v}`, `?biblia=joao/3/16&v=${v}`],
    [`biblia=joao/3/18,16-17&formato=story&v=${v}`, `?biblia=joao/3/16-18&formato=story&v=${v}`],
    [`biblia=joao/3/16,17&v=${v}`, `?biblia=joao/3/16-17&v=${v}`],
    [`biblia=joao/3/16-99&v=${v}`, `?biblia=joao/3/16-36&v=${v}`], // passa do fim do capítulo
    [`v=${v}&biblia=joao%2F3%2F16`, `?biblia=joao/3/16&v=${v}`], // ordem dos parâmetros
    [`formato=story&palavra=2026-12-01`, `?palavra=2026-12-01&formato=story`],
  ];
  for (const [q, certo] of casos) {
    const r = await imagem(q);
    assert.equal(r.status, 301, q);
    assert.equal(destino(r), certo, q);
    assert.match(r.headers.get("Cache-Control"), /s-maxage=31536000/, q);
    assert.equal(new URL(r.headers.get("Location")).pathname, "/api/imagem", q);
  }
  // o destino já está na grafia única: não redireciona de novo (sem vaivém)
  const r = await imagem(`biblia=joao%2F3%2F16-18&formato=story&v=${v}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  assert.match(r.headers.get("Content-Disposition"), /joao-3-16-18-status\.jpg/);
});

test("N-09: grafia que o site nunca gera e Palavra de antes de 2020 dão 404", async () => {
  for (const q of [`biblia=joao/3/16,&v=${v}`, `biblia=joao/3/0016-0016&v=${v}`, `biblia=joao/3/,16&v=${v}`, `palavra=1901-01-01&v=${v}`, `palavra=2019-12-31`]) {
    assert.equal((await imagem(q)).status, 404, q);
  }
});

test("N-09: /api/capa-livro aceita só o endereço que o banco grava (sem consultar o banco nas recusas)", async () => {
  const id = "0b6f3c2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
  const original = globalThis.fetch;
  let chamou = 0;
  globalThis.fetch = async () => {
    chamou++;
    throw new Error("não devia chamar o banco");
  };
  try {
    for (const p of [`${id}.jpg`, `${id}-1.jpg`, `${id}-123456789012345.jpg`, `${id}-20261207120000.jpg?x=1`, `${id.toUpperCase()}-20261207120000.jpg`, `${id}-20261207120000.png`]) {
      const r = await capaGET(new Request(`https://x.test/api/capa-livro/${p}`));
      assert.equal(r.status, 404, p);
      assert.match(r.headers.get("Cache-Control"), /s-maxage=86400/, p);
    }
    // parâmetro inventado, também junto do "arquivo" que a Vercel põe, ou "arquivo" diferente do caminho
    for (const q of [`?arquivo=${id}-20261207120000.jpg&x=1`, `?arquivo=${id}-20261207120001.jpg`, `?arquivo=${id}-20261207120000.jpg&arquivo=outro`]) {
      const r = await capaGET(new Request(`https://x.test/api/capa-livro/${id}-20261207120000.jpg${q}`));
      assert.equal(r.status, 404, q);
    }
    assert.equal(chamou, 0);
    // o formato certo vai ao banco (aqui o fetch falso falha: 503, não guardado),
    // com ou sem o "?arquivo=" que a Vercel acrescenta nas rotas [arquivo]
    const r = await capaGET(new Request(`https://x.test/api/capa-livro/${id}-20261207120000.jpg`));
    assert.equal(chamou, 1);
    assert.equal(r.status, 503);
    const r2 = await capaGET(new Request(`https://x.test/api/capa-livro/${id}-20261207120000.jpg?arquivo=${id}-20261207120000.jpg`));
    assert.equal(chamou, 2);
    assert.equal(r2.status, 503);
  } finally {
    globalThis.fetch = original;
  }
});
