// Lote 9 (SEO): endereços inválidos dão 404, prévias próprias de hino, livro, episódio
// e notícia, descrição curta do versículo e o conteúdo mínimo no HTML.
// Sem rede: o banco é um fetch de mentira (só leitura, como o site).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { metaDaRota, aplicarMeta, lerShell, conteudoServidor, capaPrevia } from "../../api/_lib/paginas.mjs";

const S = globalThis.SITE_SHARED;
const UUID_LIVRO = "11111111-2222-4333-8444-555555555555";
const UUID_EP = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CAPA = "https://rtludbkopxbhiwlwycid.supabase.co/storage/v1/object/public/images/news/1_abc.jpg";

// Banco de mentira: responde pelo nome da tabela e pelo filtro.
const fetchOriginal = globalThis.fetch;
const pedidos = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  pedidos.push(u);
  const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } });
  if (u.includes("/rest/v1/news?") && u.includes("slug=eq.culto-de-natal"))
    return json([{ title: "Culto de Natal", summary: "Venha celebrar", slug: "culto-de-natal", published_at: "2026-12-10T12:00:00Z", source_url: "", cover_image: CAPA }]);
  if (u.includes("/rest/v1/library_books?") && u.includes(UUID_LIVRO)) return json([{ id: UUID_LIVRO, title: "Cristianismo Puro e Simples", author: "C. S. Lewis", synopsis: "Clássico." }]);
  if (u.includes("/rest/v1/podcasts?") && u.includes(UUID_EP))
    return json([{ title: "Fé que move", description: "Mensagem sobre a fé.", episode_number: 7, cover_url: "https://d3t3ozftmdmh3i.cloudfront.net/x/y/7941613/capa.jpg", published_at: "2026-11-01T00:00:00Z" }]);
  if (u.includes("/rest/v1/ebd_quarters?") && u.includes("year=eq.2026") && u.includes("quarter=eq.4"))
    return json([{ id: "q1", year: 2026, quarter: 4, magazine: "Adultos", theme: "Tema" }]);
  if (u.includes("/rest/v1/ebd_lessons?") && u.includes("number=eq.1&")) return json([{ title: "Lição um", number: 1, golden_ref: "João 3:16" }]);
  return json([]);
};
after(() => (globalThis.fetch = fetchOriginal));

const status = async (rota) => (await metaDaRota(rota)).status;

test("AUD-46: sub-rotas inválidas e endereço quebrado dão 404 com noindex", async () => {
  for (const rota of [
    "/cultos/xyz",
    "/sobre/abc",
    "/eventos/1",
    "/videos/x",
    "/harpa/9999",
    "/harpa/0",
    "/harpa/abc",
    "/ebd/xyz",
    "/ebd/2026/4/adultos/99",
    "/ebd/2025/1/adultos",
    "/ebd/2026/4/adultos/1/extra",
    "/biblia/livro-que-nao-existe/99",
    "/biblia/joao/99",
    "/biblioteca/nao-e-id",
    `/biblioteca/${UUID_EP}`,
    "/podcast/123",
    `/podcast/${UUID_LIVRO}`,
    "/noticias/nao-existe",
    "/biblia/%E0%A4%A",
  ]) {
    const m = await metaDaRota(rota);
    assert.equal(m.status, 404, rota);
    assert.equal(m.noindex, true, rota);
  }
});

test("AUD-46: sub-rotas legítimas continuam 200", async () => {
  for (const rota of ["/", "/cultos", "/harpa", "/harpa/15", "/ebd", "/ebd/atual", "/ebd/2026/4/adultos", "/ebd/2026/4/adultos/1", "/palavra/2026-02-31", "/doacoes/missoes", "/departamentos/jovens", "/biblioteca", "/podcast"]) {
    assert.equal(await status(rota), 200, rota);
  }
  // Mesma página: o endereço oficial é o da página.
  assert.equal((await metaDaRota("/doacoes/missoes")).canonical, "https://www.adbelemparquealvim.org.br/doacoes");
  assert.equal((await metaDaRota("/departamentos/jovens")).canonical, "https://www.adbelemparquealvim.org.br/departamentos");
  assert.equal((await metaDaRota("/ebd/atual")).canonical, "https://www.adbelemparquealvim.org.br/ebd");
});

test("AUD-97: capítulo só com algarismos e versículo que existe", async () => {
  for (const rota of ["/biblia/joao/3.5", "/biblia/joao/3e1", "/biblia/joao/03x", "/biblia/joao/3/999", "/biblia/joao/3/0"]) {
    assert.equal(await status(rota), 404, rota);
  }
  assert.equal((await metaDaRota("/biblia/joao/3/999")).title, "João 3: versículo não encontrado");
  assert.equal(await status("/biblia/joao/3/36"), 200);
});

test("Bíblia: nome ou abreviação abre o livro, com o endereço oficial", async () => {
  for (const [rota, titulo, path] of [
    ["/biblia/Jo%C3%A3o/3/16", "João 3:16", "/biblia/joao/3/16"],
    ["/biblia/sl/23", "Salmos 23", "/biblia/salmos/23"],
    ["/biblia/salmo/23/1", "Salmos 23:1", "/biblia/salmos/23/1"],
    ["/biblia/1cor/13/4-7", "1 Coríntios 13:4-7", "/biblia/1-corintios/13/4-7"],
    ["/biblia/j%C3%B3/1", "Jó 1", "/biblia/jo/1"],
    ["/biblia/joao", "João", "/biblia/joao"],
  ]) {
    const m = await metaDaRota(rota);
    assert.equal(m.status, 200, rota);
    assert.equal(m.title, titulo, rota);
    assert.equal(m.path, path, rota);
  }
  // No endereço, "jo" é o slug de Jó (o site faz igual: o slug vem antes do apelido).
  assert.equal((await metaDaRota("/biblia/jo/1")).title, "Jó 1");
});

test("AUD-110: descrição do versículo começa pela referência e é curta", async () => {
  const m = await metaDaRota("/biblia/salmos/119/105-112");
  assert.ok(m.description.startsWith("Salmos 119:105-112: "), m.description);
  assert.ok(m.description.length <= 170, `${m.description.length} caracteres`);
  assert.ok(!m.description.includes("[Nun]") && !m.description.includes("Nun :"), "sem o título hebraico");
});

test("AUD-47: hino, livro e episódio com título e descrição próprios", async () => {
  const hinos = JSON.parse(readFileSync(new URL("../../data/harpa/indice.json", import.meta.url), "utf8")).hinos;
  const h = await metaDaRota("/harpa/15");
  assert.equal(h.title, `Hino 15 — ${hinos[14]}`);
  assert.match(h.description, /^Hino 15 da Harpa Cristã: /);
  assert.equal((await metaDaRota("/harpa/015")).path, "/harpa/15");

  const l = await metaDaRota(`/biblioteca/${UUID_LIVRO}`);
  assert.equal(l.title, "Cristianismo Puro e Simples — Biblioteca dos Jovens");
  assert.match(l.description, /de C\. S\. Lewis/);

  const p = await metaDaRota(`/podcast/${UUID_EP}`);
  assert.equal(p.title, "Fé que move — Podcast");
  assert.match(p.imagem, /\/_vercel\/image\?url=https%3A%2F%2Fd3t3ozftmdmh3i\.cloudfront\.net%2F.*&w=640&q=70$/);
});

test("AUD-47: notícia usa a capa (reduzida) e vira artigo com data", async () => {
  const m = await metaDaRota("/noticias/culto-de-natal");
  assert.equal(m.status, 200);
  assert.equal(m.imagem, `https://www.adbelemparquealvim.org.br/_vercel/image?url=${encodeURIComponent(CAPA)}&w=640&q=70`);
  const html = aplicarMeta(await lerShell(), m);
  assert.ok(html.includes('<meta property="og:type" content="article" />'));
  assert.ok(html.includes('<meta property="article:published_time" content="2026-12-10T12:00:00.000Z" />'));
  assert.ok(html.includes(`<meta property="og:image" content="${m.imagem.replace(/&/g, "&amp;")}" />`));
  assert.ok(html.includes('<meta property="og:image:alt" content="Culto de Natal" />'));
  // A capa reduzida não é 1200×630 nem tem tipo conhecido: sem essas metas.
  assert.ok(!html.includes("og:image:width") && !html.includes("og:image:type"), "sem tamanho/tipo da imagem padrão");
  assert.equal((html.match(/property="og:image"/g) || []).length, 1);
});

test("imagem do versículo mantém tipo e tamanho; página comum fica com a imagem padrão", async () => {
  const shell = await lerShell();
  const v = aplicarMeta(shell, await metaDaRota("/biblia/joao/3/16"));
  assert.ok(v.includes('<meta property="og:image:type" content="image/jpeg" />'));
  assert.ok(v.includes('<meta property="og:image:width" content="1200" />'));
  assert.ok(v.includes('<meta property="og:image:height" content="630" />'));
  assert.equal((v.match(/property="og:image:alt"/g) || []).length, 1);
  const c = aplicarMeta(shell, await metaDaRota("/cultos"));
  assert.ok(c.includes("/assets/img/og-image.jpg") && c.includes('<meta property="og:image:alt" content="Brasão'));
  assert.ok(c.includes('<meta property="og:type" content="website" />'));
});

test("capaPrevia: só https; endereços conhecidos passam pelo redutor", () => {
  assert.equal(capaPrevia("http://x.com/a.jpg"), "");
  assert.equal(capaPrevia("javascript:alert(1)"), "");
  assert.equal(capaPrevia(""), "");
  assert.equal(capaPrevia("https://exemplo.com/a.jpg"), "https://exemplo.com/a.jpg");
  assert.match(capaPrevia(CAPA), /^https:\/\/www\.adbelemparquealvim\.org\.br\/_vercel\/image\?url=/);
  assert.equal(capaPrevia(CAPA.replace(".jpg", ".gif")), CAPA.replace(".jpg", ".gif"), "GIF não passa pelo redutor");
});

test("AUD-109: o HTML traz título, descrição e links da página", async () => {
  const shell = await lerShell();
  // O bloco fixo do index.html é o mesmo que o servidor gera para a página inicial.
  const home = conteudoServidor({ title: "", description: S.ROUTE_META.home[1] });
  assert.ok(shell.includes(`<!--servidor-->${home}<!--/servidor-->`), "index.html desatualizado: gere o bloco de novo com conteudoServidor");
  const html = aplicarMeta(shell, await metaDaRota("/harpa/15"));
  assert.match(html, /<div id="siteRoot" aria-busy="true"><!--servidor--><div class="pagina-servidor"><h1>Hino 15 — /);
  assert.ok(html.includes('<a href="/biblia">Bíblia</a>'));
  // Texto do banco/endereço entra com escape.
  const x = aplicarMeta(shell, { title: "<img src=x onerror=alert(1)>", description: "a & b", path: "/x" });
  assert.ok(x.includes("<h1>&lt;img src=x onerror=alert(1)&gt;</h1>"));
  assert.ok(!x.includes("<img src=x"));
});

test("AUD-118: textos da página inicial iguais aos do site", async () => {
  const shell = await lerShell();
  assert.ok(shell.includes(`<meta name="description" content="${S.ROUTE_META.home[1]}" />`));
  assert.ok(shell.includes(`<meta property="og:description" content="${S.ROUTE_META.home[1]}" />`));
  assert.ok(shell.includes('"@id": "https://www.adbelemparquealvim.org.br/#igreja"'), "Church fixo com @id (AUD-108)");
});
