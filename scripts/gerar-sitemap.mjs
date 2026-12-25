// ============================================================
// Gera o sitemap.xml na hora de publicar (scripts/publicar.sh) — AUD-48.
//
//   node scripts/gerar-sitemap.mjs <arquivo de saída>
//
// Entra tudo que tem página própria e pode aparecer no Google:
//   - as páginas principais (ROUTE_META de js/compartilhado.js);
//   - os 66 livros e os 1.189 capítulos da Bíblia (data/bible/blivre);
//   - os 640 hinos da Harpa (data/harpa/indice.json);
//   - do banco, só leitura com a chave pública (o RLS mostra só o que é público):
//     notícias da igreja, trimestres e lições da EBD publicadas, livros da
//     Biblioteca e episódios do podcast.
// "lastmod" só onde a data é real (a última alteração no banco); nas outras
// páginas fica sem data, em vez de uma data inventada. Se o banco não responder,
// o sitemap sai só com as páginas fixas, a Bíblia e a Harpa (a publicação segue).
// O domínio é o padrão; o publicar.sh troca depois, se SITE_URL for outra.
// ============================================================
import { readFileSync, writeFileSync } from "node:fs";
import "../js/compartilhado.js";
import { SUPABASE_URL, SUPABASE_KEY } from "../api/_lib/fonte.mjs";

const S = globalThis.SITE_SHARED;
const SITE = "https://www.adbelemparquealvim.org.br";
const RAIZ = new URL("../", import.meta.url);
const saida = process.argv[2];
if (!saida) {
  console.error("Uso: node scripts/gerar-sitemap.mjs <arquivo de saída>");
  process.exit(1);
}

const lerJson = (p) => JSON.parse(readFileSync(new URL(p, RAIZ), "utf8"));
const urls = []; // [caminho, lastmod?]
const add = (caminho, lastmod) => urls.push([caminho, lastmod]);

// Páginas principais (o painel não entra).
add("/");
for (const base of Object.keys(S.ROUTE_META)) if (base !== "home") add("/" + base);

// Bíblia: livro e capítulos.
for (const b of lerJson("data/bible/blivre/index.json").books) {
  add(`/biblia/${b.slug}`);
  for (let c = 1; c <= b.chapters; c++) add(`/biblia/${b.slug}/${c}`);
}

// Planos de leitura.
for (const p of S.PLANOS) add(`/plano/${p.id}`);

// Harpa.
lerJson("data/harpa/indice.json").hinos.forEach((_, i) => add(`/harpa/${i + 1}`));

// Banco (só leitura, chave pública).
async function ler(tabela, query) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabela}?${query}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`${tabela}: HTTP ${res.status}`);
  return res.json();
}
const dia = (iso) => (iso && !isNaN(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 10) : undefined);
const agora = Date.now();
const jaSaiu = (iso) => !iso || Date.parse(iso) <= agora;

const partes = await Promise.allSettled([
  // Notícias da igreja (as copiadas da sede apontam para o site da sede: não entram).
  ler("news", "select=slug,published_at,updated_at,source_url&published=eq.true&order=published_at.desc&limit=1000").then((rs) =>
    rs.filter((n) => n.slug && jaSaiu(n.published_at) && !/^https:\/\/ad\.org\.br\//.test(n.source_url || "")).forEach((n) => add(`/noticias/${encodeURIComponent(n.slug)}`, dia(n.updated_at))),
  ),
  // EBD: trimestres visíveis e as lições publicadas deles.
  Promise.all([
    ler("ebd_quarters", "select=id,year,quarter,magazine_slug,visible&visible=eq.true&limit=500"),
    ler("ebd_lessons", "select=quarter_id,number,status,publish_at,updated_at&status=eq.publicado&limit=5000"),
  ]).then(([qs, ls]) => {
    const porId = new Map(qs.map((q) => [q.id, q]));
    const caminho = (q) => `/ebd/${q.year}/${q.quarter}/${encodeURIComponent(q.magazine_slug)}`;
    qs.forEach((q) => add(caminho(q)));
    ls.filter((l) => porId.has(l.quarter_id) && jaSaiu(l.publish_at)).forEach((l) => add(`${caminho(porId.get(l.quarter_id))}/${l.number}`, dia(l.updated_at)));
  }),
  ler("library_books", "select=id,updated_at&visible=eq.true&limit=5000").then((rs) => rs.forEach((b) => add(`/biblioteca/${b.id}`, dia(b.updated_at)))),
  ler("podcasts", "select=id,published_at,updated_at&status=eq.Publicado&limit=2000").then((rs) =>
    rs.filter((p) => jaSaiu(p.published_at)).forEach((p) => add(`/podcast/${p.id}`, dia(p.updated_at))),
  ),
]);
const falhas = partes.filter((p) => p.status === "rejected").map((p) => p.reason?.message || String(p.reason));
if (falhas.length) console.warn("Sitemap: parte do banco ficou de fora:", falhas.join("; "));

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const vistos = new Set();
const linhas = urls
  .filter(([c]) => !vistos.has(c) && vistos.add(c))
  .map(([c, lastmod]) => `  <url><loc>${esc(SITE + c)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`);
writeFileSync(saida, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${linhas.join("\n")}\n</urlset>\n`);
console.log(`Sitemap: ${linhas.length} endereços${falhas.length ? " (sem parte do banco)" : ""}.`);
