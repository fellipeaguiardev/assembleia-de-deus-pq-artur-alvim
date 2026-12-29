// ============================================================
// Títulos e descrições das páginas no HTML servido (preview do WhatsApp,
// Facebook e Google, que não rodam o JavaScript do site).
// ------------------------------------------------------------
// metaDaRota(caminho) devolve { title, description, path, canonical,
// noindex, status, imagem… } e aplicarMeta(html, meta) troca só estas tags
// do index.html: <title>, description, og:*, canonical (com escape de HTML) e
// o bloco <!--servidor--> com o título e a descrição (para quem não roda JS).
// O resto da página é o mesmo de sempre.
//
// - /biblia/<livro>/<capítulo>[/<versículos>] e /palavra: texto da Bíblia
//   Livre (data/bible/blivre), sem banco. Com versículo (e na Palavra
//   Diária), a og:image é a imagem do próprio versículo (api/imagem.mjs).
// - /harpa/<n>: data/harpa/indice.json (só número e título).
// - /noticias/<slug>, /biblioteca/<id>, /podcast/<id>, /eventos e /ebd/…:
//   Supabase com a chave publicável, só leitura (o RLS mostra só o que é público).
// - Endereço inválido dentro de uma página que existe (/cultos/xyz, /harpa/9999,
//   livro ou lição que não existem, "%" quebrado): 404 + noindex (AUD-46).
// - Demais rotas: ROUTE_META de js/compartilhado.js (o mesmo do navegador).
// - Rota que o site não conhece: status 404, mesma página "não encontrada".
// ============================================================
import { readFile } from "node:fs/promises";
import "../../js/compartilhado.js";
import { SITE_URL } from "./site.mjs";
import { SUPABASE_URL, SUPABASE_KEY } from "./fonte.mjs";

const S = globalThis.SITE_SHARED;
const RAIZ = new URL("../../", import.meta.url);
const TEMPO_BANCO_MS = 1500;

export const escAttr = S.esc; // js/compartilhado.js (AUD-112)
const limpa = (s) =>
  String(s ?? "")
    .replace(/[[\]]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1") // "interesses , não" (espaço que sobra no arquivo) → "interesses, não"
    .trim();
export const truncate = (s, n) => {
  const t = limpa(s);
  return t.length > n ? t.slice(0, n).trimEnd() + "…" : t;
};
const semAcento = (s) => S.semAcento(s).toLowerCase().trim();

// ---------- Bíblia (arquivos do próprio site) ----------
let indice = null;
async function bibliaIndice() {
  indice ||= JSON.parse(await readFile(new URL("data/bible/blivre/index.json", RAIZ), "utf8"));
  return indice;
}
// Salmo 119: a Bíblia Livre traz a letra hebraica no versículo ("[Nun] :Tua palavra…").
// É título, não texto: sai, como no site (splitVerseHeading em js/bible.js).
const CABECALHO_HEBRAICO = /^\s*\[(Álefe|Bete|Guímel|Dálete|Hê|Vau|Záin|Hete|Tete|Iode|Cafe|Lâmede|Mem|Nun|Sâmeque|Áin|Pê|Tsadê|Cofe|Rexe|Xin|Tau)\]\s*:\s*/;
const semCabecalho = (t) => (t == null ? t : String(t).replace(CABECALHO_HEBRAICO, ""));
const livros = new Map();
async function bibliaLivro(code) {
  if (!/^[0-9A-Z]{3}$/.test(code)) throw new Error("livro inválido");
  if (!livros.has(code)) livros.set(code, JSON.parse(await readFile(new URL(`data/bible/blivre/${code}.json`, RAIZ), "utf8")));
  return livros.get(code);
}
// "16", "16-18", "16,18" → [16, 17, 18] (igual ao parseVerseSpec de js/bible.js)
function versiculos(spec, max) {
  const out = new Set();
  String(spec || "")
    .split(",")
    .forEach((part) => {
      const [a, b] = part.split("-").map((n) => parseInt(n, 10));
      if (!a) return;
      for (let v = a; v <= Math.min(b || a, max); v++) out.add(v);
    });
  return [...out];
}

// [16,17,18,20] → "16-18,20" (igual ao compactVerseList de js/bible.js): a grafia
// única de uma lista de versículos (N-09).
export function versiculosCompactos(nums) {
  const out = [];
  [...nums].sort((a, b) => a - b).forEach((n) => {
    const ult = out[out.length - 1];
    if (ult && n === ult[1] + 1) ult[1] = n;
    else out.push([n, n]);
  });
  return out.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(",");
}

// Imagem do versículo (api/imagem.mjs). A versão do desenho (js/compartilhado.js)
// vai no endereço: mudou o desenho, o WhatsApp e a Vercel não reaproveitam a antiga.
const imagemUrl = (q) => `${SITE_URL}/api/imagem?${q}&v=${S.IMAGEM_VERSAO}`;

// { texto, referencia, cap, spec } de /biblia/<slug>/<cap>/<versículos>, ou null.
// cap e spec voltam na grafia única ("03" → 3, "16-16" → "16", "18,16" → "16,18"):
// o /api/imagem redireciona as outras grafias para ela (N-09).
export async function versiculoDaBiblia(slug, capStr, spec) {
  const idx = await bibliaIndice();
  const book = idx.books.find((b) => b.slug === slug);
  const cap = Number(capStr);
  if (!book || !cap || cap > book.chapters || !spec) return null;
  const texto = (await bibliaLivro(book.code)).chapters[cap - 1] || [];
  const vs = versiculos(spec, texto.length).sort((a, b) => a - b);
  if (!vs.length) return null;
  const unica = versiculosCompactos(vs);
  return { texto: limpa(vs.map((v) => semCabecalho(texto[v - 1])).join(" ")), referencia: `${book.name} ${cap}:${unica}`, cap, spec: unica };
}

// { texto, referencia, iso } da Palavra Diária do dia (nunca de um dia futuro).
export async function versiculoDaPalavra(param) {
  const iso = S.palavraDia(param); // data inválida (2026-02-31), antiga ou futura: hoje (AUD-99)
  const r = await refPorNome(S.palavraRefFor(iso));
  if (!r) return null;
  const texto = (await bibliaLivro(r.book.code)).chapters[r.cap - 1] || [];
  return { texto: limpa(versiculos(r.spec, texto.length).map((v) => semCabecalho(texto[v - 1])).join(" ")), referencia: `${r.book.name} ${r.cap}:${r.spec}`, iso };
}

// Versículos só no formato que o próprio site gera: "16", "16-18", "16,18-20".
// Qualquer outra coisa (texto livre, "$`"…) é endereço inválido: 404, nunca
// vira título nem prévia do WhatsApp com o domínio da igreja. (js/compartilhado.js)
export const SPEC_OK = S.SPEC_OK;

// Endereço que o site não tem: 404 e fora do Google (AUD-46).
const naoAchou = (title, base) => ({ title, description: S.ROUTE_META[base]?.[1] || S.ROUTE_META.home[1], noindex: true, status: 404 });

// Imagem da Bíblia/Palavra (api/imagem.mjs): sempre JPEG de 1200×630.
const IMAGEM_VERSICULO = { imagemTipo: "image/jpeg", imagemTamanho: [1200, 630] };

async function metaBiblia(param) {
  const nao = naoAchou("Passagem não encontrada", "biblia");
  const [slug, capStr, spec, ...resto] = String(param || "").split("/");
  if (resto.length || (spec !== undefined && !SPEC_OK.test(spec))) return nao;
  if (!slug) return { title: S.ROUTE_META.biblia[0], description: S.ROUTE_META.biblia[1] };
  const idx = await bibliaIndice();
  // Abreviação ou nome ("jo", "salmo", "1cor"): o navegador troca o endereço para o
  // oficial; aqui a página já sai com o endereço oficial (canonical). Livro que não
  // existe: 404.
  const book = idx.books.find((b) => b.slug === slug) || S.livroPorNome(idx.books, slug);
  if (!book) return nao;
  const oficial = { path: `/biblia/${book.slug}${capStr ? "/" + capStr : ""}${spec ? "/" + spec : ""}` };
  if (!capStr) return { title: book.name, description: `Leia o livro de ${book.name} na Bíblia (${book.chapters} capítulos).`, ...oficial };
  // Capítulo só com algarismos ("3.5" não é o capítulo 3) e que exista no livro (AUD-97).
  const cap = /^\d{1,3}$/.test(capStr) ? Number(capStr) : 0;
  if (!cap || cap > book.chapters) return nao;
  const texto = (await bibliaLivro(book.code)).chapters[cap - 1] || [];
  const vs = versiculos(spec, texto.length).sort((a, b) => a - b);
  // Versículo que não existe no capítulo (/biblia/joao/3/99): o site mostra o capítulo
  // com um aviso; para o Google e a prévia, é 404 (antes saía o texto do versículo 1).
  if (spec && !vs.length) return { ...nao, title: `${book.name} ${cap}: versículo não encontrado` };
  const corpo = vs.length ? vs.map((v) => semCabecalho(texto[v - 1])).join(" ") : semCabecalho(texto.find((t) => t != null)) || "";
  // Grafia única dos versículos ("016" → "16", "18,16" → "16,18"): é a mesma do
  // /api/imagem, então a prévia não passa por redirecionamento (N-09).
  const unica = versiculosCompactos(vs);
  const ref = `${book.name} ${cap}${vs.length ? ":" + unica : ""}`;
  const imagem = vs.length
    ? { imagem: imagemUrl(`biblia=${encodeURIComponent(`${book.slug}/${cap}/${unica}`)}`), imagemAlt: `${ref}: ${truncate(corpo, 180)}`, ...IMAGEM_VERSICULO }
    : {};
  // Descrição curta (o Google corta perto de 155): a referência primeiro (AUD-110).
  return { title: ref, description: `${ref}: ${truncate(corpo, 130)} (Bíblia Livre)`, ...oficial, ...imagem };
}

// ---------- Harpa Cristã (data/harpa/indice.json: só número e título) ----------
let harpa = null;
async function harpaHinos() {
  harpa ||= JSON.parse(await readFile(new URL("data/harpa/indice.json", RAIZ), "utf8")).hinos;
  return harpa;
}

async function metaHarpa(param) {
  if (!param) return { title: S.ROUTE_META.harpa[0], description: S.ROUTE_META.harpa[1] };
  const hinos = await harpaHinos();
  const n = /^\d{1,3}$/.test(param) ? Number(param) : 0;
  const t = n >= 1 && hinos[n - 1];
  if (!t) return naoAchou("Hino não encontrado", "harpa");
  // Os mesmos textos do navegador (js/harpa.js).
  return { title: `Hino ${n} — ${t}`, description: `Hino ${n} da Harpa Cristã: ${t}. Ouça e encontre a letra.`, path: `/harpa/${n}` };
}

// ---------- Plano de leitura (PLANOS, em js/compartilhado.js) ----------
function metaPlano(param) {
  if (!param) return { title: S.ROUTE_META.plano[0], description: S.ROUTE_META.plano[1] };
  const p = S.PLANOS.find((x) => x.id === param);
  // Os mesmos textos do navegador (js/plano.js).
  return p ? { title: p.nome, description: p.descricao } : naoAchou("Plano não encontrado", "plano");
}

// "Salmos 23:1" → { book, cap, spec } usando os nomes do index.json
async function refPorNome(ref) {
  const m = String(ref).match(/^(.+?)\s+(\d+):(\d+(?:-\d+)?)$/);
  if (!m) return null;
  const idx = await bibliaIndice();
  const book = idx.books.find((b) => semAcento(b.name) === semAcento(m[1]));
  return book ? { book, cap: Number(m[2]), spec: m[3] } : null;
}

async function metaPalavra(param) {
  const hoje = S.spToday();
  const iso = S.palavraDia(param, hoje); // data inválida (2026-02-31), antiga ou futura: hoje (AUD-99)
  const r = await refPorNome(S.palavraRefFor(iso));
  if (!r) return { title: S.ROUTE_META.palavra[0], description: S.ROUTE_META.palavra[1] };
  const texto = (await bibliaLivro(r.book.code)).chapters[r.cap - 1] || [];
  const corpo = versiculos(r.spec, texto.length).map((v) => semCabecalho(texto[v - 1])).join(" ");
  const ref = `${r.book.name} ${r.cap}:${r.spec}`;
  const dataLonga = new Date(iso + "T12:00:00Z").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
  return {
    title: iso === hoje ? "Palavra Diária" : `Palavra de ${dataLonga}`,
    description: `${ref} — ${truncate(corpo, 180)} (Bíblia Livre)`,
    path: iso === hoje ? "/palavra" : `/palavra/${iso}`,
    imagem: imagemUrl(`palavra=${iso}`),
    imagemAlt: `Palavra Diária, ${ref}: ${truncate(corpo, 180)}`,
    ...IMAGEM_VERSICULO,
  };
}

// ---------- Supabase (só leitura, chave publicável, RLS) ----------
async function ler(tabela, query) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabela}?${query}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Accept: "application/json" },
    signal: AbortSignal.timeout(TEMPO_BANCO_MS),
  });
  if (!res.ok) throw new Error(`${tabela}: HTTP ${res.status}`);
  return res.json();
}
const enc = encodeURIComponent;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Capa enviada pelo painel (Supabase) ou do podcast: passa pelo redutor da Vercel
// (640 px, os mesmos endereços de vercel.json → images.remotePatterns): a prévia
// do WhatsApp não baixa a foto original de vários MB. Outro endereço https: como está.
const CAPA_REDUZIDA = [
  ["rtludbkopxbhiwlwycid.supabase.co", "/storage/v1/object/public/images/"],
  ["d3t3ozftmdmh3i.cloudfront.net", "/7941613/"],
];
export function capaPrevia(url) {
  let u;
  try {
    u = new URL(String(url || ""));
  } catch {
    return "";
  }
  if (u.protocol !== "https:") return "";
  if (CAPA_REDUZIDA.some(([h, p]) => u.hostname === h && u.pathname.includes(p)) && !/\.(svg|gif)$/i.test(u.pathname)) {
    return `${SITE_URL}/_vercel/image?url=${encodeURIComponent(u.href)}&w=640&q=70`;
  }
  return u.href;
}

async function metaNoticia(slug) {
  const [n] = await ler("news", `select=title,summary,content,slug,published_at,source_url,cover_image&slug=eq.${enc(slug)}&limit=1`);
  if (!n || (n.published_at && new Date(n.published_at) > new Date())) return naoAchou("Notícia não encontrada", "noticias");
  const desc = truncate(n.summary || n.content, 160) || S.ROUTE_META.noticias[1];
  const sede = /^https:\/\/ad\.org\.br\//.test(n.source_url || "") ? n.source_url : "";
  // A capa da própria notícia na prévia, e "artigo" com a data (AUD-47).
  const capa = sede ? "" : capaPrevia(n.cover_image);
  return {
    title: n.title,
    description: desc,
    ...(sede ? { canonical: sede } : {}),
    ...(capa ? { imagem: capa, imagemAlt: n.title } : {}),
    ogType: "article",
    ...(n.published_at ? { publicado: n.published_at } : {}),
  };
}

async function metaBiblioteca(id) {
  if (!id) return { title: S.ROUTE_META.biblioteca[0], description: S.ROUTE_META.biblioteca[1] };
  const [b] = UUID.test(id) ? await ler("library_books", `select=id,title,author,synopsis&id=eq.${enc(id)}&visible=eq.true&limit=1`) : [];
  if (!b) return naoAchou("Livro não encontrado", "biblioteca");
  // Os mesmos textos do navegador (js/biblioteca.js).
  return { title: `${b.title} — Biblioteca dos Jovens`, description: truncate(`${b.title}${b.author ? ", de " + b.author : ""}. ${b.synopsis || ""}`, 155) };
}

async function metaPodcast(id) {
  if (!id) return { title: S.ROUTE_META.podcast[0], description: S.ROUTE_META.podcast[1] };
  const [p] = UUID.test(id)
    ? await ler("podcasts", `select=title,description,episode_number,cover_url,published_at&id=eq.${enc(id)}&status=eq.Publicado&limit=1`)
    : [];
  if (!p || (p.published_at && new Date(p.published_at) > new Date())) return naoAchou("Episódio não encontrado", "podcast");
  const capa = capaPrevia(p.cover_url);
  return {
    title: `${p.title} — Podcast`,
    description: truncate(p.description, 155) || `Episódio ${p.episode_number} do podcast da AD Belém - Parque Artur Alvim.`,
    ...(capa ? { imagem: capa, imagemAlt: p.title } : {}),
  };
}

async function metaEventos() {
  const hoje = S.spToday();
  const evs = await ler("events", `select=name,date&active=eq.true&date=gte.${hoje}&order=date.asc&limit=3`).catch(() => []);
  if (!evs.length) return { title: S.ROUTE_META.eventos[0], description: S.ROUTE_META.eventos[1] };
  const dia = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return { title: S.ROUTE_META.eventos[0], description: truncate(`Próximos eventos: ${evs.map((e) => `${e.name} (${dia(e.date)})`).join(", ")}. AD Belém - Parque Artur Alvim.`, 200) };
}

async function metaEbd(param) {
  const padrao = { title: S.ROUTE_META.ebd[0], description: S.ROUTE_META.ebd[1] };
  if (!param) return padrao;
  // /ebd/atual leva à lição da semana (o navegador troca o endereço): é a página da EBD.
  if (param === "atual") return { ...padrao, canonical: `${SITE_URL}/ebd` };
  const nao = naoAchou("Lição não encontrada", "ebd");
  const [ano, tri, revista, num, ...resto] = String(param || "").split("/");
  if (resto.length || !/^\d{4}$/.test(ano || "") || !/^[1-4]$/.test(tri || "") || !/^[a-z0-9-]{1,40}$/.test(revista || "")) return nao;
  if (num !== undefined && !/^\d{1,2}$/.test(num)) return nao;
  const [q] = await ler("ebd_quarters", `select=id,year,quarter,magazine,theme&year=eq.${ano}&quarter=eq.${tri}&magazine_slug=eq.${enc(revista)}&limit=1`);
  if (!q) return nao;
  const rotulo = `${q.quarter}º Trimestre de ${q.year}`;
  if (!/^\d{1,2}$/.test(num || "")) {
    return { title: `EBD — ${rotulo}`, description: q.theme ? `${q.theme} — lições da Escola Bíblica Dominical (${q.magazine}).` : S.ROUTE_META.ebd[1] };
  }
  const [l] = await ler("ebd_lessons", `select=title,number,golden_ref&quarter_id=eq.${enc(q.id)}&number=eq.${Number(num)}&limit=1`);
  if (!l) return nao;
  const titulo = l.title || `Lição ${l.number}`;
  return {
    title: `${titulo} — EBD`,
    description: `Lição ${l.number} (${rotulo}, ${q.magazine}): ${l.golden_ref ? "texto áureo " + l.golden_ref + ". " : ""}Referências e perguntas para estudo.`,
  };
}

// ---------- Escolha por rota ----------
// Endereço com "%" quebrado (/biblia/%E0): malformado, vira "não encontrada" (AUD-46).
export function separarRota(caminho) {
  let path = String(caminho || "/").split(/[?#]/)[0];
  let malformado = false;
  try {
    path = decodeURIComponent(path);
  } catch {
    malformado = true;
  }
  path = "/" + path.replace(/^\/+|\/+$/g, "");
  const partes = path.slice(1).split("/");
  const base = partes[0] || "home";
  return { path, base, param: partes.slice(1).join("/"), malformado };
}

// Páginas que não têm nada depois do nome: /cultos/xyz é "não encontrada" (AUD-46).
const SEM_SUBPAGINA = new Set(["home", "cultos", "videos", "eventos", "sobre", "primeira-visita", "oracao", "privacidade"]);
// Com algo depois que é a mesma página: /doacoes/<finalidade> rola até a finalidade e
// /departamentos/<x> (links antigos de /ministerios/<x>) mostra a lista. O endereço
// oficial é o da página.
const MESMA_PAGINA = new Set(["doacoes", "departamentos"]);

const NAO_ENCONTRADA = { title: "Página não encontrada", description: S.ROUTE_META.home[1], noindex: true, status: 404 };

export async function metaDaRota(caminho) {
  const { path, base, param, malformado } = separarRota(caminho);
  if (malformado || !S.ROUTE_BASES.includes(base) || (param && SEM_SUBPAGINA.has(base))) return { path, ...NAO_ENCONTRADA };
  let m;
  if (base === "biblia") m = await metaBiblia(param);
  else if (base === "palavra") m = await metaPalavra(param);
  else if (base === "noticias" && param) m = await metaNoticia(param);
  else if (base === "eventos") m = await metaEventos();
  else if (base === "ebd") m = await metaEbd(param);
  else if (base === "harpa") m = await metaHarpa(param);
  else if (base === "plano") m = metaPlano(param);
  else if (base === "biblioteca") m = await metaBiblioteca(param);
  else if (base === "podcast") m = await metaPodcast(param);
  else if (base === "admin") m = { title: "Painel", description: S.ROUTE_META.home[1], noindex: true };
  else if (MESMA_PAGINA.has(base) && param) m = { title: S.ROUTE_META[base][0], description: S.ROUTE_META[base][1], canonical: `${SITE_URL}/${base}` };
  else m = { title: S.ROUTE_META[base][0], description: S.ROUTE_META[base][1] };
  return { path, status: 200, noindex: false, ...m };
}

// ---------- Conteúdo mínimo no HTML (AUD-109) ----------
// Quem lê só o HTML (Bing, robôs de IA, leitores de prévia) recebe o título, a descrição
// e os links das páginas principais. O site (js/site.js) troca este bloco pela página
// de verdade ao montar; enquanto isso ele fica por baixo da abertura (#splash).
const LINKS_SERVIDOR = ["cultos", "biblia", "palavra", "plano", "harpa", "ebd", "videos", "eventos", "noticias", "podcast", "sobre", "primeira-visita", "departamentos", "doacoes", "oracao"];
export function conteudoServidor(meta) {
  const h1 = meta.title || S.HOME_TITLE.replace(/ \| .*$/, "");
  const links = LINKS_SERVIDOR.map((b) => `<li><a href="/${b}">${escAttr(S.ROUTE_META[b][0])}</a></li>`).join("");
  return `<div class="pagina-servidor"><h1>${escAttr(h1)}</h1><p>${escAttr(meta.description)}</p><nav aria-label="Páginas do site"><ul>${links}</ul></nav></div>`;
}
const BLOCO_SERVIDOR = /<!--servidor-->[\s\S]*?<!--\/servidor-->/;

// ---------- Troca das tags no index.html ----------
// A troca é sempre por FUNÇÃO: com texto, o JavaScript interpretaria "$`", "$&"
// e "$'" vindos do endereço ou do banco e copiaria pedaços do HTML para dentro da tag.
const troca = (html, re, novo) => html.replace(re, () => novo);

export function aplicarMeta(html, meta) {
  const title = meta.title ? `${meta.title} | ${S.SITE_NAME}` : S.HOME_TITLE;
  const url = SITE_URL + (meta.path === "/" ? "/" : String(meta.path || "/").replace(/\/+$/, ""));
  const canonical = meta.canonical || url;
  const d = escAttr(meta.description);
  let out = html;
  out = troca(out, /<title>[^<]*<\/title>/, `<title>${escAttr(title)}</title>`);
  out = troca(out, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/, `<meta name="description" content="${d}" />`);
  out = troca(out, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${escAttr(canonical)}" />`);
  out = troca(out, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${escAttr(title)}" />`);
  out = troca(out, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${d}" />`);
  out = troca(out, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${escAttr(url)}" />`);
  if (meta.noindex) out = troca(out, /<\/title>/, `</title>\n    <meta name="robots" content="noindex" />`);
  // Imagem própria da página (versículo, capa da notícia ou do episódio): troca o bloco
  // da og:image padrão inteiro. Tipo e tamanho só quando se sabe (a do versículo é JPEG
  // 1200×630; a capa reduzida, não): metas erradas fazem o WhatsApp cortar a imagem.
  if (meta.imagem) {
    const [w, h] = meta.imagemTamanho || [];
    const bloco = [
      `<meta property="og:image" content="${escAttr(meta.imagem)}" />`,
      meta.imagemTipo && `<meta property="og:image:type" content="${escAttr(meta.imagemTipo)}" />`,
      w && `<meta property="og:image:width" content="${w}" />`,
      h && `<meta property="og:image:height" content="${h}" />`,
      `<meta property="og:image:alt" content="${escAttr(meta.imagemAlt || title)}" />`,
    ]
      .filter(Boolean)
      .join("\n    ");
    out = troca(out, /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>(\s*<meta\s+property="og:image:[a-z]+"\s+content="[^"]*"\s*\/?>)*/, bloco);
  }
  // Notícia: "artigo" com a data de publicação (AUD-47).
  if (meta.ogType === "article") {
    const quando = new Date(meta.publicado || "");
    out = troca(
      out,
      /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/,
      `<meta property="og:type" content="article" />` + (isNaN(quando) ? "" : `\n    <meta property="article:published_time" content="${quando.toISOString()}" />`),
    );
  }
  out = troca(out, BLOCO_SERVIDOR, `<!--servidor-->${conteudoServidor(meta)}<!--/servidor-->`);
  return out;
}

let shell = null;
export async function lerShell() {
  shell ||= await readFile(new URL("index.html", RAIZ), "utf8");
  return shell;
}
