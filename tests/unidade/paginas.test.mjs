// Metas das páginas (api/_lib/paginas.mjs): título, prévia do WhatsApp e status.
// Roda com: node --test   (sem rede: só a Bíblia, que vem dos arquivos do site)
import { test } from "node:test";
import assert from "node:assert/strict";
import { metaDaRota, aplicarMeta, lerShell, SPEC_OK } from "../../api/_lib/paginas.mjs";

const contar = (s, sub) => s.split(sub).length - 1;
// O próprio endereço continua (com escape) só no canonical e no og:url, que não aparecem na
// tela nem como texto da prévia. Fora deles, o texto do endereço não pode aparecer.
const semEndereco = (html) => html.replace(/<link rel="canonical"[^>]*>|<meta property="og:url"[^>]*>/g, "");

test("AUD-01: texto livre nos versículos não vira título (404, sem indexar)", async () => {
  const m = await metaDaRota("/biblia/joao/3/16%20TEXTO%20INVENTADO%20o%20PIX%20mudou");
  assert.equal(m.status, 404);
  assert.equal(m.noindex, true);
  assert.equal(m.title, "Passagem não encontrada");
  const html = aplicarMeta(await lerShell(), m);
  assert.ok(!semEndereco(html).includes("INVENTADO"));
  assert.ok(html.includes('<meta name="robots" content="noindex" />'));
});

test("AUD-01: padrões $ do replace não copiam o HTML (endereço e banco)", async () => {
  const shell = await lerShell();
  // Pelo endereço: /biblia/joao/3/16$`X → 404, página do tamanho normal
  const m = await metaDaRota("/biblia/joao/3/16$%60MARCADOR");
  assert.equal(m.status, 404);
  const html = aplicarMeta(shell, m);
  assert.equal(contar(html.toLowerCase(), "<!doctype"), 1);
  assert.ok(!semEndereco(html).includes("MARCADOR"));
  // Rota desconhecida com $ (o caminho entra no og:url)
  const m404 = await metaDaRota("/naoexiste$%60X$&Y$'Z");
  const h404 = aplicarMeta(shell, m404);
  assert.equal(m404.status, 404);
  assert.equal(contar(h404.toLowerCase(), "<!doctype"), 1);
  assert.ok(h404.length < shell.length + 1000, "a página não pode crescer com cópias do HTML");
  // Título vindo do banco (notícia, lição) com os mesmos padrões
  const hBanco = aplicarMeta(shell, { title: "Aviso $` $& $' fim", description: "desc $` $&", path: "/noticias/x" });
  assert.equal(contar(hBanco.toLowerCase(), "<!doctype"), 1);
  assert.ok(hBanco.includes("<title>Aviso $` $&amp; $&#39; fim | "), "o texto entra literal (só com escape de HTML)");
});

test("versículos válidos continuam funcionando", async () => {
  for (const [rota, titulo] of [
    ["/biblia/joao/3/16", "João 3:16"],
    ["/biblia/joao/3/16-18", "João 3:16-18"],
    ["/biblia/joao/3/16,18-20", "João 3:16,18-20"],
    ["/biblia/joao/3", "João 3"],
    ["/biblia/joao", "João"],
  ]) {
    const m = await metaDaRota(rota);
    assert.equal(m.status, 200, rota);
    assert.equal(m.title, titulo, rota);
  }
  const m = await metaDaRota("/biblia/joao/3/16");
  assert.match(m.imagem, /\/api\/imagem\?biblia=joao%2F3%2F16&v=/);
});

test("SPEC_OK aceita só o formato do site", () => {
  for (const ok of ["1", "16", "16-18", "16,18", "1-3,5,7-9"]) assert.ok(SPEC_OK.test(ok), ok);
  for (const ruim of ["", "16 x", "16$`", "a", "16--18", "16,", ",16", "1234", "16-18-20", "<b>"]) assert.ok(!SPEC_OK.test(ruim), ruim);
});

test("partes extras depois dos versículos dão 404", async () => {
  const m = await metaDaRota("/biblia/joao/3/16/qualquer-coisa");
  assert.equal(m.status, 404);
});

test("AUD-99: Palavra Diária com data inexistente usa a de hoje, sem erro", async () => {
  const hoje = globalThis.SITE_SHARED.spToday();
  const ontem = new Date(Date.parse(hoje + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  assert.equal((await metaDaRota("/palavra")).title, "Palavra Diária");
  assert.equal((await metaDaRota("/palavra/2026-02-31")).title, "Palavra Diária");
  assert.equal((await metaDaRota("/palavra/0000-00-00")).title, "Palavra Diária");
  assert.match((await metaDaRota(`/palavra/${ontem}`)).title, /^Palavra de \d{2} de /);
});
