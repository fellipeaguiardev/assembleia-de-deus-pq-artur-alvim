// N-09: /api/pagina recebe os parâmetros do endereço original (?q=, ?fbclid=…), e
// cada endereço novo fura o cache da CDN. Com a memória de 5 min, o mesmo caminho
// não consulta o banco de novo. Sem rede: o banco é um fetch falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GET, esquecerMemoria } from "../../api/pagina.mjs";

test("N-09: o mesmo caminho com parâmetros diferentes consulta o banco uma vez só", async () => {
  const original = globalThis.fetch;
  let consultas = 0;
  globalThis.fetch = async () => {
    consultas++;
    return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  esquecerMemoria();
  try {
    const pede = (q) => GET(new Request(`https://x.test/api/pagina?${q}`));
    const r1 = await pede("caminho=/noticias/nao-existe&fbclid=1");
    assert.equal(r1.status, 404);
    const depois1 = consultas;
    assert.ok(depois1 > 0, "a notícia é procurada no banco");
    const r2 = await pede("caminho=/noticias/nao-existe&fbclid=2");
    const r3 = await pede("caminho=/noticias/nao-existe&utm_source=whatsapp");
    assert.equal(r2.status, 404);
    assert.equal(r3.status, 404);
    assert.equal(consultas, depois1, "parâmetro novo não consulta o banco de novo");
    assert.equal(await r2.text(), await (await pede("caminho=/noticias/nao-existe")).text());
    // outro caminho consulta normalmente
    await pede("caminho=/noticias/outra");
    assert.ok(consultas > depois1);
  } finally {
    globalThis.fetch = original;
    esquecerMemoria();
  }
});
