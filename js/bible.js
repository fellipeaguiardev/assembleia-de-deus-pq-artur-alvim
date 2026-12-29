/* ============================================================
   BÍBLIA — leitor integrado (Bíblia Livre, CC BY 4.0 Brasil)
   ------------------------------------------------------------
   O texto fica em /data/bible/blivre/<LIVRO>.json (um arquivo por
   livro, gerado a partir do eBible.org, sem alterações no texto).
   Endereços:
     /biblia                      biblioteca de livros
     /biblia/joao                 capítulos de João
     /biblia/joao/3               leitura de João 3
     /biblia/joao/3/16-18         leitura com os versículos destacados
   ============================================================ */

const BIBLE_TRANSLATIONS = {
  blivre: { name: "Bíblia Livre", short: "BLIVRE", base: "/data/bible/blivre" },
};
const BIBLE = { id: "blivre", index: null, bySlug: new Map(), byCode: new Map(), aliases: new Map(), files: new Map() };

/* ---------- Outras versões ----------
   ARC, ARA, NVI, NTLH, BKJ… têm direitos autorais das editoras (SBB,
   Biblica, BV Books, Abba Press…). O site não copia esses textos: até 3
   delas vêm da API.Bible, com licença (veja "Versões pela API.Bible"
   abaixo), e as outras abrem no Bíblia Online, que publica essas versões
   com autorização. A Bíblia Livre (CC BY) continua sendo a principal. */
const BIBLE_OTHER_VERSIONS = [
  ["arc", "ARC", "Almeida Revista e Corrigida"],
  ["ara", "ARA", "Almeida Revista e Atualizada"],
  ["nvi", "NVI", "Nova Versão Internacional"],
  ["ntlh", "NTLH", "Nova Tradução na Linguagem de Hoje"],
  ["bkj", "BKJ", "Bíblia King James Fiel 1611"],
  ["naa", "NAA", "Nova Almeida Atualizada"],
  ["nvt", "NVT", "Nova Versão Transformadora"],
  ["acf", "ACF", "Almeida Corrigida Fiel"],
  ["kja", "KJA", "King James Atualizada"],
];
// Endereço de cada livro no Bíblia Online, na ordem dos 66 livros.
const BIBLIA_ONLINE_BOOKS = "gn ex lv nm dt js jz rt 1sm 2sm 1rs 2rs 1cr 2cr ed ne et jó sl pv ec ct is jr lm ez dn os jl am ob jn mq na hc sf ag zc ml mt mc lc jo atos rm 1co 2co gl ef fp cl 1ts 2ts 1tm 2tm tt fm hb tg 1pe 2pe 1jo 2jo 3jo jd ap".split(" ");

function otherVersionUrl(v, book, chapter, verses = "") {
  const first = String(verses).split(",")[0]; // "16-18,20" → "16-18"
  return `https://www.bibliaonline.com.br/${v}/${encodeURIComponent(BIBLIA_ONLINE_BOOKS[book.order])}/${chapter}${first ? "/" + first : ""}`;
}

function rememberBibleVersion(v) {
  saveBiblePrefs({ ...biblePrefs(), ver: v });
}

/* ---------- Versões pela API.Bible ----------
   Plano grátis e não comercial da API.Bible (api/_lib/biblia-api.mjs). Os
   termos pedem, e o site faz, só nessas versões:
   - nada de "Ouvir", imagem para status, copiar ou compartilhar o texto (o
     texto não pode virar áudio nem imagem, e a cópia tem de ser dificultada);
     o link da passagem continua;
   - sem leitura offline: o capítulo vem do servidor a cada vez (o service
     worker não guarda /api/);
   - aviso de direitos autorais, site da editora e link para a API.Bible em
     toda página;
   - impressão bloqueada;
   - contagem anônima de leituras (FUMS): uma imagem de 1 pixel pedida a
     fums.api.bible com o código da resposta e dois números sorteados (aparelho
     e sessão), sem cookies e sem nada que identifique a pessoa.
   A escolha da versão fica neste navegador (biblePrefs().versao). Se a versão
   não abrir (sem internet, limite do dia), o capítulo abre na Bíblia Livre. */
let bibleApiVersoesP = null;
function bibleVersoesApi() {
  bibleApiVersoesP ||= fetch("/api/dados?o=biblia-versoes")
    .then((r) => (r.ok ? r.json() : { versoes: [] }))
    .then((d) => (Array.isArray(d?.versoes) ? d.versoes.filter((v) => /^[A-Z]{2,5}$/.test(v?.sigla || "")) : []))
    .catch(() => {
      bibleApiVersoesP = null;
      return [];
    });
  return bibleApiVersoesP;
}

async function bibleCapituloApi(sigla, code, chapter) {
  const r = await fetch(`/api/dados?o=biblia&v=${encodeURIComponent(sigla)}&c=${encodeURIComponent(code)}.${chapter}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  if (!Array.isArray(d?.blocos) || !d.blocos.some((b) => b.n)) throw new Error("capítulo vazio");
  return d;
}

function bibleFumsId(store, key) {
  try {
    let id = store.getItem(key);
    if (!id) store.setItem(key, (id = crypto.randomUUID()));
    return id;
  } catch {
    return crypto.randomUUID?.() || String(Math.random()).slice(2);
  }
}

function bibleFums(token) {
  if (!token || IS_LOCALHOST) return;
  const q = new URLSearchParams({ t: token, dId: bibleFumsId(localStorage, "fums-d"), sId: bibleFumsId(sessionStorage, "fums-s") });
  const img = new Image();
  img.referrerPolicy = "no-referrer";
  img.src = `https://fums.api.bible/f3?${q}`;
}

function bibleEscolherVersao(sigla) {
  const p = biblePrefs();
  if (sigla) p.versao = sigla;
  else delete p.versao;
  saveBiblePrefs(p);
  closeModal();
  initBibleView(routeParam(currentRoute()));
}

// fromSelection: usa os versículos marcados; senão, o capítulo (ou o trecho do endereço).
async function openBibleVersions(fromSelection = false) {
  const root = document.getElementById("bibleRoot");
  const book = BIBLE.byCode.get(root?.dataset.book);
  if (!book) return;
  const chapter = Number(root.dataset.chapter);
  const spec = fromSelection ? compactVerseList(selectedVerses().map((s) => s.n)) : root.dataset.verses || "";
  const label = `${book.name} ${chapter}${spec ? ":" + spec : ""}`;
  const last = biblePrefs().ver;
  const noSite = await bibleVersoesApi();
  const atual = root.dataset.versao || "";
  const siglasNoSite = new Set(noSite.map((v) => v.sigla));
  const list = [...BIBLE_OTHER_VERSIONS].filter(([, abbr]) => !siglasNoSite.has(abbr)).sort((a, b) => (b[0] === last) - (a[0] === last));
  const aqui = [{ sigla: "", nome: "Bíblia Livre", abbr: "BLIVRE" }, ...noSite.map((v) => ({ ...v, abbr: v.sigla }))];
  openModal(
    `<div class="modal-pad bible-versions">
      <span class="eyebrow">Ler em outra versão</span>
      <h2>${esc(label)}</h2>
      ${
        noSite.length
          ? `<p class="bible-versions-lead">Aqui no site:</p>
      <div class="bible-versions-list">
        ${aqui
          .map(
            (v) =>
              `<button class="bible-version" type="button" data-onclick="bibleEscolherVersao('${esc(v.sigla)}')"${v.sigla === atual ? ' aria-current="true"' : ""}><b>${esc(v.abbr)}</b><span>${esc(v.nome)}${v.sigla === atual ? "<small>Você está lendo esta</small>" : ""}</span></button>`,
          )
          .join("")}
      </div>
      <p class="bible-versions-lead">Em outro site:</p>`
          : ""
      }
      <p class="bible-versions-lead">Escolha a versão. A passagem abre no site <strong>Bíblia Online</strong>, que publica estas traduções com autorização das editoras.</p>
      <div class="bible-versions-list">
        ${list
          .map(
            ([id, abbr, name]) =>
              `<a class="bible-version" href="${esc(otherVersionUrl(id, book, chapter, spec))}" target="_blank" rel="noopener" data-onclick="rememberBibleVersion('${id}')"><b>${abbr}</b><span>${esc(name)}${id === last ? "<small>Última que você usou</small>" : ""}</span>${icon("external", 15)}</a>`,
          )
          .join("")}
      </div>
      <p class="bible-versions-note">${
        noSite.length
          ? `A Bíblia Livre tem licença livre e funciona sem internet. ${noSite.map((v) => v.sigla).join(", ")} vêm da API.Bible, com autorização das editoras, e precisam de internet.`
          : "Aqui no site o texto é o da Bíblia Livre, de licença livre. As outras versões têm direitos autorais das editoras e, por isso, não são copiadas para cá."
      }</p>
    </div>`,
    { label: "Ler em outra versão" },
  );
}
const BIBLE_PREFS_KEY = "bible-prefs";
const BIBLE_LAST_KEY = "bible-last";
const BIBLE_SIZES = [16, 17.5, 19, 21, 23, 26];

const bibleBase = () => BIBLE_TRANSLATIONS[BIBLE.id].base;
const plainKey = SITE_SHARED.chaveLivro;

let bibleIndexPromise = null;

function bibleIndex() {
  if (BIBLE.index) return Promise.resolve(BIBLE.index);
  bibleIndexPromise ||= fetch(`${bibleBase()}/index.json`)
    .then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then((idx) => {
      BIBLE.index = idx;
      idx.books.forEach((b, i) => {
        b.order = i;
        BIBLE.bySlug.set(b.slug, b);
        BIBLE.byCode.set(b.code, b);
        [b.slug, b.name, b.abbr, b.code].forEach((k) => BIBLE.aliases.set(plainKey(k), b));
      });
      // Apelidos comuns (js/compartilhado.js, os mesmos do servidor). "Jo" é João; Jó só com acento ("Jó") ou "job".
      Object.entries(SITE_SHARED.LIVRO_APELIDOS).forEach(([k, code]) => BIBLE.aliases.set(k, BIBLE.byCode.get(code)));
      return idx;
    })
    .catch((e) => {
      bibleIndexPromise = null;
      throw e;
    });
  return bibleIndexPromise;
}

function bibleBook(code) {
  if (!BIBLE.files.has(code)) {
    const p = fetch(`${bibleBase()}/${code}.json`)
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .catch((e) => {
        BIBLE.files.delete(code);
        throw e;
      });
    BIBLE.files.set(code, p);
  }
  return BIBLE.files.get(code);
}

/* ---------- Subtítulos de seção ----------
   /data/bible/titulos/<LIVRO>.json: [[capítulo, versículo, "título"], ...].
   Não fazem parte do texto bíblico: foram traduzidos para o site a partir dos
   subtítulos da Berean Standard Bible (domínio público). A numeração dos
   versículos é a mesma da Bíblia Livre. Se o arquivo não carregar (sem internet,
   por exemplo), o capítulo abre normalmente, só sem os subtítulos. */
const BIBLE_TITLES_BASE = "/data/bible/titulos";
const bibleTitleFiles = new Map();

function bibleTitles(code) {
  if (!bibleTitleFiles.has(code)) {
    const p = fetch(`${BIBLE_TITLES_BASE}/${code}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => {
        bibleTitleFiles.delete(code);
        return [];
      });
    bibleTitleFiles.set(code, p);
  }
  return bibleTitleFiles.get(code);
}

function findBook(name) {
  const raw = String(name ?? "").trim().toLowerCase().replace(/[\s.]/g, "");
  if (raw === "jó") return BIBLE.byCode.get("JOB");
  return BIBLE.aliases.get(plainKey(name)) || null;
}

/* ---------- Referências: "João 3:16-18,20", "1 Jo 4.8", "Jo 3 16", "Sl 23" ---------- */
// O que a pessoa digita na busca, arrumado: "I Coríntios" / "1ª Coríntios" → "1 Coríntios".
function normalizeBibleQuery(text) {
  return String(text ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(i{1,3})[\s.]+(?=\D)/i, (_, r) => `${r.length} `)
    .replace(/^([1-3])\s*[ªº°]\s*/, "$1 ");
}

// Separa livro, capítulo e versículos, sem conferir se o capítulo existe.
// Versículos: "16", "16-18", "16-18,20"; entre capítulo e versículo vale ":", ".", "," ou espaço.
function splitBibleRef(text) {
  const m = normalizeBibleQuery(text).match(/^((?:[1-3]\s*)?[^\d:.,]+?)\s*(\d+)(?:(?:\s*[:.,]\s*|\s+)(\d[\d\sa-c,–—-]*))?$/i);
  if (!m) return null;
  const book = findBook(m[1]);
  if (!book) return null;
  let verses = "";
  if (m[3]) {
    const spec = m[3]
      .replace(/(\d)[a-c](?=$|[\s,–—-])/gi, "$1") // "Fp 1.27a" (meio versículo) → versículo inteiro
      .replace(/\s*([,–—-])\s*/g, "$1")
      .replace(/[–—]/g, "-")
      .replace(/,+$/, "");
    if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(spec)) return null;
    // Intervalo ao contrário ("18-16") vira "16-18"; versículo 0 não existe. Nenhum
    // capítulo passa de 176 versículos (Salmo 119): 200 basta como limite.
    verses = compactVerseList([
      ...new Set(
        spec.split(",").flatMap((part) => {
          const [a, b = a] = part.split("-").map(Number);
          const lo = Math.max(1, Math.min(a, b));
          const hi = Math.min(200, Math.max(a, b));
          return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
        }),
      ),
    ]);
  }
  return { book, chapter: Number(m[2]), verses };
}

// Só funciona depois de bibleIndex() carregar. Retorna null se não reconhecer
// ou se o capítulo não existir no livro.
function parseBibleRef(text) {
  const r = splitBibleRef(text);
  if (!r || !r.chapter || r.chapter > r.book.chapters) return null;
  const [from = null, to = from] = (r.verses.split(",")[0] || "").split("-").filter(Boolean).map(Number);
  return { ...r, from, to };
}

function bibleRefPath(ref) {
  if (!ref) return "/biblia";
  const v = ref.verses || (ref.from ? `${ref.from}${ref.to && ref.to !== ref.from ? "-" + ref.to : ""}` : "");
  return `/biblia/${ref.book.slug}/${ref.chapter}${v ? "/" + v : ""}`;
}

/* ---------- Preferências e "onde parei" (só neste navegador) ---------- */
function biblePrefs() {
  try {
    return { size: 2, theme: "claro", ...JSON.parse(localStorage.getItem(BIBLE_PREFS_KEY) || "{}") };
  } catch {
    return { size: 2, theme: "claro" };
  }
}

function saveBiblePrefs(p) {
  try {
    localStorage.setItem(BIBLE_PREFS_KEY, JSON.stringify(p));
  } catch {}
}

function bibleLastRead() {
  try {
    const l = JSON.parse(localStorage.getItem(BIBLE_LAST_KEY) || "null");
    return l && l.slug && l.chapter ? l : null;
  } catch {
    return null;
  }
}

/* ============================================================
   PÁGINAS
   ============================================================ */
// A página é montada em duas etapas: primeiro o "esqueleto" (sincrono, para o
// roteador), depois o conteúdo, quando o arquivo do livro chega.
function biblePageHTML(param) {
  return `<section class="bible-page" id="bibleRoot">
    <div class="container bible-loading"><span class="sr-only" role="status">Carregando…</span>
      <div class="bible-skel bible-skel-title"></div>
      <div class="bible-skel"></div><div class="bible-skel"></div><div class="bible-skel short"></div>
    </div>
  </section>`;
}

let bibleViewToken = 0;

async function initBibleView(param) {
  const token = ++bibleViewToken;
  const root = document.getElementById("bibleRoot");
  if (!root) return;
  const [slug, chapterStr, verses] = String(param || "").split("/");
  try {
    await bibleIndex();
    if (token !== bibleViewToken) return; // usuário já navegou para outra página
    if (!slug) return renderBibleLibrary(root);
    const book = BIBLE.bySlug.get(slug) || findBook(slug);
    if (!book) return renderBibleNotFound(root);
    if (book.slug !== slug) return navigateTo(`/biblia/${book.slug}${chapterStr ? "/" + chapterStr : ""}${verses ? "/" + verses : ""}`, { replace: true });
    if (!chapterStr) return renderBibleBook(root, book);
    // Capítulo só com algarismos: "3.5", "3e1" ou "03x" não abrem o capítulo 3 (AUD-97).
    const chapter = /^\d{1,3}$/.test(chapterStr) ? Number(chapterStr) : 0;
    if (!chapter || chapter > book.chapters) return renderBibleNotFound(root, book);
    const sigla = biblePrefs().versao;
    let falhou = "";
    if (sigla) {
      try {
        const api = await bibleCapituloApi(sigla, book.code, chapter);
        if (token !== bibleViewToken) return;
        return renderBibleChapter(root, book, chapter, [], verses, [], api);
      } catch (e) {
        console.warn("Bíblia (API.Bible):", e.message);
        if (token !== bibleViewToken) return;
        falhou = sigla;
      }
    }
    const [data, titulos] = await Promise.all([bibleBook(book.code), bibleTitles(book.code)]);
    if (token !== bibleViewToken) return;
    const doCapitulo = (Array.isArray(titulos) ? titulos : []).filter((t) => t[0] === chapter);
    renderBibleChapter(root, book, chapter, data.chapters[chapter - 1] || [], verses, doCapitulo, null, falhou);
  } catch (e) {
    console.error("Bíblia:", e);
    if (token !== bibleViewToken) return;
    listenContentFailed(); // "Modo ouvir": o próximo capítulo não abriu, então não continua depois
    root.innerHTML = `<div class="container">${emptyState(
      "book",
      "Não foi possível abrir a Bíblia agora",
      navigator.onLine ? "Tente novamente em instantes." : "Você está sem internet. Os capítulos que você já leu continuam disponíveis.",
      `<button class="btn btn-primary btn-sm" type="button" data-onclick="initBibleView(routeParam(currentRoute()))">Tentar de novo</button>`,
    )}</div>`;
  }
}

function bibleCreditHTML(comTitulos = false) {
  const idx = BIBLE.index;
  return `<p class="bible-credit">Texto bíblico: <strong>${esc(idx?.name || "Bíblia Livre")}</strong> (${esc(idx?.short || "BLIVRE")}),
    © 2018 Diego Santos, Mario Sérgio e Marco Teles, atualizada a partir da tradução de 1819 de João Ferreira de Almeida.
    Uso livre pela <a href="https://creativecommons.org/licenses/by/4.0/deed.pt-br" target="_blank" rel="noopener">licença CC BY 4.0</a> ·
    <a href="${esc(idx?.source || "https://ebible.org/porbr2018/")}" target="_blank" rel="noopener">fonte</a>.</p>
  ${
    comTitulos
      ? `<p class="bible-credit">Os subtítulos não fazem parte do texto bíblico: servem para guiar a leitura e foram traduzidos da
    <a href="https://berean.bible/" target="_blank" rel="noopener">Berean Standard Bible</a> (domínio público).
    <button class="bible-tit-toggle" type="button" data-onclick="bibleToggleTitles()">${biblePrefs().titulos === false ? "Mostrar subtítulos" : "Esconder subtítulos"}</button></p>`
      : ""
  }`;
}

function bibleCreditApiHTML(api) {
  const temTitulos = api.blocos.some((b) => b.t);
  return `<p class="bible-credit">Texto bíblico: <strong>${esc(api.nome)}</strong> (${esc(api.sigla)}). ${esc(api.copyright || "Todos os direitos reservados.")}
    ${api.site ? `<a href="${esc(api.site)}" target="_blank" rel="noopener">Site da editora</a> · ` : ""}Texto fornecido pela <a href="https://api.bible" target="_blank" rel="noopener">API.Bible</a>.
    Por causa dos direitos autorais, esta versão não pode ser copiada, impressa, ouvida em voz alta nem virar imagem aqui no site. Para isso, use a
    <button class="bible-tit-toggle" type="button" data-onclick="bibleEscolherVersao('')">Bíblia Livre</button>.</p>
  ${
    temTitulos
      ? `<p class="bible-credit">Os subtítulos não fazem parte do texto bíblico.
    <button class="bible-tit-toggle" type="button" data-onclick="bibleToggleTitles()">${biblePrefs().titulos === false ? "Mostrar subtítulos" : "Esconder subtítulos"}</button></p>`
      : ""
  }`;
}

function bibleSearchHTML() {
  return `<form class="bible-search" role="search" data-onsubmit="bibleSearch(event)">
    ${icon("search", 18)}
    <label class="sr-only" for="bibleSearchInput">Buscar livro ou referência</label>
    <input id="bibleSearchInput" type="search" autocomplete="off" placeholder="Livro ou referência — ex.: João 3:16, Sl 23" data-oninput="filterBibleBooks(this.value)">
    <button class="btn btn-primary btn-sm" type="submit">Abrir</button>
  </form>
  <p class="bible-search-error" id="bibleSearchError" role="alert" hidden></p>`;
}

function renderBibleLibrary(root) {
  setMeta("Bíblia", ROUTE_META.biblia[1], "/biblia");
  const last = bibleLastRead();
  const books = BIBLE.index.books;
  const group = (t, title) => `
    <section class="bible-testament" data-testament="${t}">
      <h2>${title}</h2>
      <div class="bible-books" data-stagger>
        ${books
          .filter((b) => b.testament === t)
          .map((b) => `<a class="bible-book" href="/biblia/${b.slug}" data-key="${esc(plainKey(b.name) + " " + plainKey(b.abbr))}"><strong>${esc(b.name)}</strong><span>${b.chapters} ${b.chapters === 1 ? "capítulo" : "capítulos"}</span></a>`)
          .join("")}
      </div>
    </section>`;
  root.innerHTML = `
    <div class="bible-hero">
      <div class="container">
        <span class="eyebrow">Palavra de Deus</span>
        <h1>Bíblia Sagrada</h1>
        <p class="lead">Leia a Bíblia completa, de graça, com leitura confortável no celular. Em cada capítulo, toque em “Outras versões” para abrir a mesma passagem na ARC, ARA, NVI, NTLH, BKJ e outras.</p>
        ${bibleSearchHTML()}
        ${
          last
            ? `<a class="bible-continue" href="/biblia/${esc(last.slug)}/${Number(last.chapter)}">${icon("book", 18)}<span>Continuar de onde parei<strong>${esc(last.name)} ${Number(last.chapter)}</strong></span>${icon("arrow", 16)}</a>`
            : ""
        }
      </div>
    </div>
    <div class="container bible-library">
      ${planoConviteHTML()}
      ${group("AT", "Antigo Testamento")}
      ${group("NT", "Novo Testamento")}
      <p class="bible-empty-filter" id="bibleNoBooks" hidden>Nenhum livro com esse nome. Para abrir uma passagem, digite a referência e toque em “Abrir”.</p>
      ${bibleCreditHTML()}
    </div>`;
  initReveal(root);
  settleTop();
}

function filterBibleBooks(value) {
  // Só o nome do livro: "1 Co 13" → "1co", "Jo 3 16" → "jo", "II Reis" → "2reis".
  const q = plainKey(normalizeBibleQuery(value)).replace(/^([1-3]?\D*)\d.*$/, "$1");
  let shown = 0;
  document.querySelectorAll(".bible-book").forEach((a) => {
    const on = !q || a.dataset.key.includes(q);
    a.hidden = !on;
    if (on) shown++;
  });
  document.querySelectorAll(".bible-testament").forEach((sec) => {
    sec.hidden = ![...sec.querySelectorAll(".bible-book")].some((a) => !a.hidden);
  });
  const none = document.getElementById("bibleNoBooks");
  if (none) none.hidden = shown > 0;
}

function bibleSearch(e) {
  e.preventDefault();
  const input = document.getElementById("bibleSearchInput");
  const err = document.getElementById("bibleSearchError");
  const value = input.value.trim();
  if (!value) return input.focus();
  const ref = parseBibleRef(value);
  if (ref) return navigateTo(bibleRefPath(ref));
  const book = findBook(normalizeBibleQuery(value));
  if (book) return navigateTo(`/biblia/${book.slug}`);
  // O livro existe, mas não esse capítulo: diz quantos capítulos ele tem.
  const fora = splitBibleRef(value);
  err.textContent = fora
    ? `${fora.book.name} tem ${fora.book.chapters} ${fora.book.chapters === 1 ? "capítulo" : "capítulos"}. Confira o número e tente de novo.`
    : `Não encontrei “${value}”. Tente, por exemplo: João 3:16, Salmos 23 ou Rm 8.`;
  err.hidden = false;
}

function renderBibleBook(root, book) {
  setMeta(book.name, `Leia o livro de ${book.name} na Bíblia (${book.chapters} capítulos).`, `/biblia/${book.slug}`);
  announce(`${book.name} carregado: escolha o capítulo`);
  root.innerHTML = `
    <div class="container bible-book-page">
      <a class="back-link" href="/biblia">${icon("arrowBack", 16)} Todos os livros</a>
      <header class="bible-book-head" data-reveal>
        <span class="eyebrow">${book.testament === "AT" ? "Antigo Testamento" : "Novo Testamento"}</span>
        <h1>${esc(book.name)}</h1>
        <p>${book.chapters} ${book.chapters === 1 ? "capítulo" : "capítulos"}. Escolha um para começar a leitura.</p>
      </header>
      <nav class="bible-chapters" aria-label="Capítulos de ${esc(book.name)}" data-stagger>
        ${Array.from({ length: book.chapters }, (_, i) => `<a href="/biblia/${book.slug}/${i + 1}">${i + 1}</a>`).join("")}
      </nav>
      ${bibleCreditHTML()}
    </div>`;
  initReveal(root);
  settleTop();
}

function renderBibleNotFound(root, book) {
  setMeta("Passagem não encontrada", ROUTE_META.biblia[1], location.pathname, { noindex: true });
  announce("Passagem não encontrada");
  listenContentFailed();
  root.innerHTML = `<div class="container">${emptyState(
    "book",
    "Passagem não encontrada",
    book ? `${book.name} tem ${book.chapters} ${book.chapters === 1 ? "capítulo" : "capítulos"}.` : "Confira o nome do livro e tente de novo.",
    `<a class="btn btn-primary btn-sm" href="${book ? `/biblia/${book.slug}` : "/biblia"}">${book ? `Ver capítulos de ${esc(book.name)}` : "Ver todos os livros"}</a>`,
    "h1", // a página fica com um título (h1) para o leitor de tela
  )}</div>`;
}

// Converte "16-18" ou "16" em um conjunto de números de versículo.
function parseVerseSpec(spec, max) {
  const out = new Set();
  String(spec || "")
    .split(",")
    .forEach((part) => {
      const [a, b] = part.split("-").map((n) => parseInt(n, 10));
      if (!a) return;
      for (let v = a; v <= Math.min(b || a, max); v++) out.add(v);
    });
  return out;
}

function neighborChapter(book, chapter, dir) {
  const books = BIBLE.index.books;
  if (dir < 0) {
    if (chapter > 1) return { book, chapter: chapter - 1 };
    const prev = books[book.order - 1];
    return prev ? { book: prev, chapter: prev.chapters } : null;
  }
  if (chapter < book.chapters) return { book, chapter: chapter + 1 };
  const next = books[book.order + 1];
  return next ? { book: next, chapter: 1 } : null;
}

// api: capítulo de uma versão da API.Bible ({ sigla, nome, copyright, site, blocos, fums }), ou null.
// falhou: sigla da versão que não abriu (mostra a Bíblia Livre com um aviso).
function renderBibleChapter(root, book, chapter, verses, verseSpec, titulos = [], api = null, falhou = "") {
  const prefs = biblePrefs();
  if (api) {
    // Na versão da API, "verses" vira a lista pela numeração dela (o último número manda).
    verses = [];
    for (const b of api.blocos) if (b.n) verses[b.n - 1] = b.x;
  }
  // versículo → subtítulos que começam nele
  const tituloPorVerso = new Map();
  for (const [, v, t] of titulos) tituloPorVerso.set(v, [...(tituloPorVerso.get(v) || []), t]);
  // Versículo que não existe no capítulo (ou escrito fora do formato): mostra o capítulo
  // com um aviso, e a página não vai para o Google (o servidor responde 404, AUD-97).
  const highlight = SITE_SHARED.SPEC_OK.test(verseSpec || "") ? parseVerseSpec(verseSpec, verses.length) : new Set();
  const versoFaltando = !!verseSpec && !highlight.size;
  const prev = neighborChapter(book, chapter, -1);
  const next = neighborChapter(book, chapter, 1);
  const first = [...highlight][0];
  setMeta(
    `${book.name} ${chapter}${first ? ":" + verseSpec : ""}`,
    truncate(verses[(first || 1) - 1] || "", 155),
    `/biblia/${book.slug}/${chapter}${verseSpec ? "/" + verseSpec : ""}`,
    { noindex: versoFaltando },
  );
  announce(`${book.name} ${chapter} carregado`);
  try {
    localStorage.setItem(BIBLE_LAST_KEY, JSON.stringify({ slug: book.slug, name: book.name, chapter, at: new Date().toISOString() }));
  } catch {}

  const navLink = (n, dir) =>
    n
      ? `<a class="bible-nav-link ${dir}" href="/biblia/${n.book.slug}/${n.chapter}">${dir === "prev" ? icon("left", 18) : ""}<span><small>${dir === "prev" ? "Anterior" : "Próximo"}</small>${esc(n.book.name)} ${n.chapter}</span>${dir === "next" ? icon("right", 18) : ""}</a>`
      : "<span></span>";

  // Atalho "Ler na NVI": a ARC já abre aqui no site (API.Bible); a NVI só no Bíblia Online
  // (a licença da Biblica não serve para o site).
  root.innerHTML = `
    <div class="bible-reader${api ? " bible-protegida" : ""}" data-theme="${prefs.theme === "escuro" ? "escuro" : "claro"}"${prefs.titulos === false ? ' data-titulos="nao"' : ""} style="--bible-size:${BIBLE_SIZES[prefs.size] || 19}px">
      <div class="bible-bar">
        <div class="container bible-bar-inner">
          <a class="bible-title-btn" href="/biblia/${book.slug}" aria-label="${esc(book.name)} ${chapter}, escolher outro capítulo">${esc(book.name)} ${chapter} ${icon("grid", 15)}</a>
          <div class="bible-bar-actions">
            ${prev ? `<a class="icon-btn" href="/biblia/${prev.book.slug}/${prev.chapter}" aria-label="Capítulo anterior">${icon("left", 18)}</a>` : ""}
            ${next ? `<a class="icon-btn" href="/biblia/${next.book.slug}/${next.chapter}" aria-label="Próximo capítulo">${icon("right", 18)}</a>` : ""}
            ${api ? "" : listenButtonHTML("icon")}
            <button class="icon-btn bible-size-btn" type="button" data-onclick="bibleFont(-1)" aria-label="Diminuir a letra">A<small>−</small></button>
            <button class="icon-btn bible-size-btn" type="button" data-onclick="bibleFont(1)" aria-label="Aumentar a letra">A<small>+</small></button>
            <button class="icon-btn" type="button" data-onclick="bibleTheme()" aria-label="Alternar tema escuro" aria-pressed="${prefs.theme === "escuro"}">${icon(prefs.theme === "escuro" ? "sun" : "moon", 17)}</button>
          </div>
        </div>
      </div>
      <article class="container bible-text"${api ? "" : ` data-listen-root data-listen-title="${esc(book.name)} ${chapter}"${next ? ` data-listen-next="/biblia/${next.book.slug}/${next.chapter}"` : ""}`}>
        <h1 class="bible-chapter-title"${api ? "" : ` data-listen data-listen-text="${esc(book.name)}, capítulo ${chapter}."`}><span>${esc(book.name)}</span> ${chapter}</h1>
        ${falhou ? `<p class="bible-aviso" role="status">${icon("book", 16)} <span>Não foi possível abrir a ${esc(falhou)} agora. Abaixo, o capítulo na Bíblia Livre.</span></p>` : ""}
        ${versoFaltando ? `<p class="bible-aviso" role="status">${icon("book", 16)} <span>Versículo não encontrado: ${esc(book.name)} ${chapter} vai do versículo 1 ao ${verses.length}. Veja o capítulo inteiro abaixo.</span></p>` : ""}
        <div class="bible-ver-row">
          <span class="bible-ver-current">Versão: <strong>${api ? `${esc(api.nome)} (${esc(api.sigla)})` : "Bíblia Livre"}</strong></span>
          ${api ? `<button class="bible-ver-btn" type="button" data-onclick="bibleEscolherVersao('')">${icon("book", 15)} Voltar à Bíblia Livre</button>` : ""}
          <a class="bible-ver-btn" href="${esc(otherVersionUrl("nvi", book, chapter, verseSpec || ""))}" target="_blank" rel="noopener" data-onclick="rememberBibleVersion('nvi')" aria-label="Ler na NVI (Nova Versão Internacional): ${esc(book.name)} ${chapter}, abre o site Bíblia Online">${icon("external", 15)} Ler na NVI</a>
          <button class="bible-ver-btn" type="button" data-onclick="openBibleVersions()">${icon("book", 15)} Outras versões <small class="bible-ver-siglas">ARA · NVI · NTLH</small></button>
        </div>
        ${api ? `<p class="bible-print-aviso">A ${esc(api.sigla)} não pode ser impressa por causa dos direitos autorais. Para imprimir, troque para a Bíblia Livre.</p>` : ""}
        <p class="bible-verses" data-onclick="toggleVerse(event)" data-onkeydown="toggleVerseTecla(event)">
          ${
            api
              ? api.blocos
                  .map((b) =>
                    b.t
                      ? `<span class="bible-sec" role="heading" aria-level="2">${esc(b.t)}</span>`
                      : `<span class="v${highlight.has(b.n) ? " hl" : ""}" id="v${b.n}" data-v="${b.n}" role="button" tabindex="0" aria-pressed="false"><sup>${b.n}</sup>${esc(b.x)}</span> `,
                  )
                  .join("")
              : verses
            .map((t, i) => {
              if (t == null) return "";
              const { heading, text } = splitVerseHeading(t);
              const secoes = (tituloPorVerso.get(i + 1) || []).map((s) => `<span class="bible-sec" role="heading" aria-level="2">${esc(s)}</span>`).join("");
              return `${secoes}${heading ? `<span class="bible-ps-letter" role="heading" aria-level="2">${esc(heading)}</span>` : ""}<span class="v${highlight.has(i + 1) ? " hl" : ""}" id="v${i + 1}" data-v="${i + 1}" data-listen role="button" tabindex="0" aria-pressed="false"><sup>${i + 1}</sup>${esc(text)}</span> `;
            })
            .join("")
          }
        </p>
        <div id="planoLeitor">${planoLeitorHTML(`${book.code}.${chapter}`)}</div>
        <nav class="bible-nav" aria-label="Capítulos">${navLink(prev, "prev")}${navLink(next, "next")}</nav>
        ${api ? bibleCreditApiHTML(api) : bibleCreditHTML(titulos.length > 0)}
      </article>
      <div class="bible-selection" id="bibleSelection" role="region" aria-label="Versículos selecionados">
        <span class="bible-sel-label" id="bibleSelLabel"></span>
        <div class="bible-sel-actions">
          ${
            api
              ? `<button type="button" data-onclick="bibleSelectionAction('link')" aria-label="Copiar link" aria-keyshortcuts="Alt+C">${icon("link", 16)}<span>Link</span></button>`
              : `<button type="button" data-onclick="bibleSelectionAction('copy')" aria-label="Copiar" aria-keyshortcuts="Alt+C">${icon("copy", 16)}<span>Copiar</span></button>
          <button type="button" data-onclick="bibleSelectionAction('share')" aria-label="Compartilhar">${icon("share", 16)}<span>Compartilhar</span></button>
          <button type="button" data-onclick="bibleSelectionAction('link')" aria-label="Copiar link">${icon("link", 16)}<span>Link</span></button>
          ${IS_LOCALHOST ? "" : `<button type="button" data-onclick="bibleSelectionAction('image')" aria-label="Imagem para status">${icon("image", 16)}<span>Imagem</span></button>`}`
          }
          <button type="button" data-onclick="openBibleVersions(true)" aria-label="Versões: ler em outra versão">${icon("book", 16)}<span>Versões</span></button>
          <button type="button" data-onclick="clearVerseSelection()" aria-label="Limpar seleção">${icon("x", 16)}</button>
        </div>
      </div>
    </div>`;

  root.dataset.book = book.code;
  root.dataset.chapter = String(chapter);
  root.dataset.verses = verseSpec || "";
  root.dataset.versao = api ? api.sigla : "";
  if (api) bibleFums(api.fums);
  else bibleVersoesApi().then((vs) => {
    // Botão "Outras versões": mostra as siglas que abrem aqui no site, quando houver.
    const el = root.querySelector(".bible-ver-siglas");
    if (el && vs.length && root.dataset.chapter === String(chapter)) el.textContent = vs.map((v) => v.sigla).join(" · ");
  });
  if (first) {
    requestAnimationFrame(() => {
      const alvo = document.getElementById("v" + first);
      alvo?.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" });
      focusRouteStart(alvo); // leitor de tela: começa pelo versículo do link
    });
  } else {
    settleTop();
  }
  if (api) listenContentFailed(); // versão sem "Ouvir": a continuação para aqui
  else listenContentReady(); // "Modo ouvir": continua no próximo capítulo, se estava tocando
}

/* ---------- Seleção de versículos ----------
   Teclado: Enter/Espaço marca o versículo; Alt+C vai para a barra de ações
   (e volta ao versículo); Esc limpa a seleção. O leitor de tela ouve o que
   foi selecionado e o atalho, porque a barra fica no fim da ordem do Tab. */
let bibleUltimoVerso = null; // versículo marcado por último: o foco volta para ele

// Enter ou espaço num versículo (teclado) marca como o toque.
function toggleVerseTecla(e) {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  toggleVerse(e);
}

function toggleVerse(e) {
  const v = e.target.closest(".v");
  if (!v) return;
  const on = !v.classList.contains("sel");
  const abria = !document.querySelector(".bible-verses .v.sel");
  v.classList.toggle("sel", on);
  v.setAttribute("aria-pressed", String(on));
  bibleUltimoVerso = v;
  updateVerseSelection();
  const label = document.getElementById("bibleSelLabel")?.textContent;
  if (!selectedVerses().length) announce("Seleção limpa");
  else if (abria) {
    const acoes = document.querySelector(".bible-protegida") ? "Link e Versões" : "Copiar, Compartilhar e Link";
    announce(
      e.type === "keydown"
        ? `Selecionado: ${label}. Alt+C vai para ${acoes}. Esc limpa a seleção.`
        : `Selecionado: ${label}. ${acoes} ficam na barra no fim da página.`,
    );
  }
  else announce(`Selecionado: ${label}`);
}

function bibleSelectionKeys(e) {
  const bar = document.getElementById("bibleSelection");
  if (!bar?.classList.contains("open") || e.defaultPrevented) return;
  // Janela, foto ampliada ou menu aberto: o Esc é deles (js/site.js).
  if (document.querySelector("[data-modal]") || document.getElementById("photoLightbox") || document.body.classList.contains("mobile-menu-open")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    clearVerseSelection();
  } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyC") {
    e.preventDefault();
    if (bar.contains(document.activeElement)) bibleFocoNoVerso();
    else bar.querySelector("button")?.focus();
  }
}
document.addEventListener("keydown", bibleSelectionKeys);

function bibleFocoNoVerso() {
  const v = bibleUltimoVerso?.isConnected ? bibleUltimoVerso : document.querySelector(".bible-verses .v.sel");
  v?.focus();
}

function selectedVerses() {
  return [...document.querySelectorAll(".bible-verses .v.sel")].map((el) => ({ n: Number(el.dataset.v), text: el.textContent.replace(/^\d+/, "").trim() }));
}

// [16,17,18,20] → "16-18,20"
function compactVerseList(nums) {
  const out = [];
  nums.sort((a, b) => a - b).forEach((n) => {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  });
  return out.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(",");
}

function updateVerseSelection() {
  const sel = selectedVerses();
  const bar = document.getElementById("bibleSelection");
  if (!bar) return;
  bar.classList.toggle("open", sel.length > 0);
  if (sel.length) {
    const root = document.getElementById("bibleRoot");
    const book = BIBLE.byCode.get(root.dataset.book);
    document.getElementById("bibleSelLabel").textContent = `${book.name} ${root.dataset.chapter}:${compactVerseList(sel.map((s) => s.n))}`;
  }
}

function clearVerseSelection() {
  const bar = document.getElementById("bibleSelection");
  const doBotao = !!bar?.contains(document.activeElement); // a barra some: o foco não pode sumir junto
  if (doBotao) bibleFocoNoVerso();
  document.querySelectorAll(".bible-verses .v.sel").forEach((v) => {
    v.classList.remove("sel");
    v.setAttribute("aria-pressed", "false");
  });
  updateVerseSelection();
  announce("Seleção limpa");
}

async function bibleSelectionAction(kind) {
  const sel = selectedVerses();
  if (!sel.length) return;
  const root = document.getElementById("bibleRoot");
  const book = BIBLE.byCode.get(root.dataset.book);
  const spec = compactVerseList(sel.map((s) => s.n));
  const label = `${book.name} ${root.dataset.chapter}:${spec}`;
  const url = `${location.origin}/biblia/${book.slug}/${root.dataset.chapter}/${spec}`;
  if (root.dataset.versao && kind !== "link") return; // versão da API.Bible: só o link
  const text = `${sel.map((s) => (sel.length > 1 ? `${s.n} ${s.text}` : s.text)).join(" ")}\n— ${label} (BLIVRE)`;
  if (kind === "image") return abrirImagemVersiculo(`biblia=${encodeURIComponent(`${book.slug}/${root.dataset.chapter}/${spec}`)}`, label);
  try {
    if (kind === "copy") {
      await copyText(text);
      showToast("Versículos copiados!", "success");
    } else if (kind === "link") {
      await copyText(url);
      showToast("Link copiado!", "success");
    } else {
      await compartilhar({ title: label, text, url, fallback: "whatsapp" }); // js/site.js (AUD-100)
    }
  } catch (e) {
    if (e?.name !== "AbortError") showToast("Não foi possível concluir.", "error");
  }
}

/* ---------- Letra e tema ---------- */
function bibleFont(delta) {
  const p = biblePrefs();
  p.size = Math.max(0, Math.min(BIBLE_SIZES.length - 1, (p.size ?? 2) + delta));
  saveBiblePrefs(p);
  document.querySelector(".bible-reader")?.style.setProperty("--bible-size", BIBLE_SIZES[p.size] + "px");
}

function bibleTheme() {
  const p = biblePrefs();
  p.theme = p.theme === "escuro" ? "claro" : "escuro";
  saveBiblePrefs(p);
  const reader = document.querySelector(".bible-reader");
  if (!reader) return;
  reader.dataset.theme = p.theme;
  const btn = reader.querySelector('[data-onclick="bibleTheme()"]');
  btn.setAttribute("aria-pressed", String(p.theme === "escuro"));
  btn.innerHTML = icon(p.theme === "escuro" ? "sun" : "moon", 17);
}

// Mostra ou esconde os subtítulos de seção (fica guardado neste navegador).
function bibleToggleTitles() {
  const p = biblePrefs();
  p.titulos = p.titulos === false;
  saveBiblePrefs(p);
  const reader = document.querySelector(".bible-reader");
  if (!reader) return;
  if (p.titulos) delete reader.dataset.titulos;
  else reader.dataset.titulos = "nao";
  const btn = reader.querySelector(".bible-tit-toggle");
  if (btn) btn.textContent = p.titulos ? "Esconder subtítulos" : "Mostrar subtítulos";
  announce(p.titulos ? "Subtítulos visíveis" : "Subtítulos escondidos");
}

/* ---------- Seção da página inicial ---------- */
function bibleHomeHTML() {
  const last = bibleLastRead();
  const picks = [
    ["Salmos 23", "/biblia/salmos/23"],
    ["João 1", "/biblia/joao/1"],
    ["Romanos 8", "/biblia/romanos/8"],
    ["Provérbios 3", "/biblia/proverbios/3"],
  ];
  return `
  <section class="block tight bible-home">
    <div class="container bible-home-card" data-reveal>
      <div class="bible-home-copy">
        <span class="eyebrow">Palavra de Deus</span>
        <h2>Leia a Bíblia</h2>
        <p>A Bíblia completa no site, gratuita e com leitura confortável no celular.</p>
      </div>
      <div class="bible-home-actions">
        ${
          last
            ? `<a class="btn btn-primary" href="/biblia/${esc(last.slug)}/${Number(last.chapter)}">${icon("book", 16)} Continuar: ${esc(last.name)} ${Number(last.chapter)}</a>`
            : `<a class="btn btn-primary" href="/biblia">${icon("book", 16)} Abrir a Bíblia</a>`
        }
        <div class="bible-picks">${picks.map(([l, h]) => `<a class="bible-pick" href="${h}">${l}</a>`).join("")}</div>
      </div>
    </div>
  </section>`;
}

/* ============================================================
   REFERÊNCIAS EM LISTA — usadas pela EBD e pela Palavra Diária
   Aceita "Jo 3.16", "João 3:16-18", "Rm 8.28,29", "1 Co 13", "Fp 1.27a",
   "Mt 5.1-12; 6.1-4" (o livro se repete quando é omitido).
   Só funciona depois de bibleIndex() carregar.
   ============================================================ */
function parseRefList(text) {
  const out = [];
  let lastBook = null;
  String(text ?? "")
    .split(/\s*;\s*/)
    .filter(Boolean)
    .forEach((part) => {
      const m = part
        .trim()
        .replace(/[.,;:\s]+$/, "")
        .replace(/(\d)[a-c](?=$|[\s,–-])/gi, "$1") // "Fp 1.27a" (meio versículo) → versículo inteiro
        .match(/^((?:[1-3]\s*)?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ.\s]*?)?\s*(\d+)(?:\s*[:.]\s*([\d\s,–-]+))?$/);
      if (!m) return;
      const book = m[1] ? findBook(m[1]) : lastBook;
      if (!book) return;
      lastBook = book;
      const chapter = Number(m[2]);
      if (!chapter || chapter > book.chapters) return;
      const verses = (m[3] || "").replace(/\s+/g, "").replace(/–/g, "-").replace(/^,+|,+$/g, "");
      if (verses && !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(verses)) return;
      out.push({ book, chapter, verses });
    });
  return out;
}

const refLabel = (r) => `${r.book.name} ${r.chapter}${r.verses ? ":" + r.verses : ""}`;
const refPath = (r) => `/biblia/${r.book.slug}/${r.chapter}${r.verses ? "/" + r.verses : ""}`;
const refListLabel = (refs) => refs.map(refLabel).join("; ");

// Como a referência deve ser falada no "Modo ouvir" (evita "3:16" virar horário).
function refSpoken(r) {
  if (!r.verses) return `${r.book.name}, capítulo ${r.chapter}`;
  const v = r.verses.replace(/-/g, " a ").replace(/,/g, " e ");
  const plural = /[-,]/.test(r.verses);
  return `${r.book.name}, capítulo ${r.chapter}, ${plural ? "versículos" : "versículo"} ${v}`;
}

// Versículos de uma referência: [{ n, text }]. Sem versículos, o capítulo inteiro.
async function refVerses(r) {
  const data = await bibleBook(r.book.code);
  const chapter = data.chapters[r.chapter - 1] || [];
  const wanted = r.verses ? parseVerseSpec(r.verses, chapter.length) : null;
  return chapter
    .map((text, i) => ({ n: i + 1, text: text == null ? null : splitVerseHeading(text).text }))
    .filter((v) => v.text != null && (!wanted || wanted.has(v.n)));
}

// Salmo 119: cada bloco de 8 versículos começa com uma letra hebraica, que a
// Bíblia Livre traz no próprio versículo ("[Nun] :Tua palavra…"). É um título,
// não parte do texto. Só estas 22 letras ([Ela]:, [Dizendo]: etc. são texto).
const HEBREW_HEADING = /^\s*\[(Álefe|Bete|Guímel|Dálete|Hê|Vau|Záin|Hete|Tete|Iode|Cafe|Lâmede|Mem|Nun|Sâmeque|Áin|Pê|Tsadê|Cofe|Rexe|Xin|Tau)\]\s*:\s*/;
function splitVerseHeading(text) {
  const m = HEBREW_HEADING.exec(text || "");
  return m ? { heading: m[1], text: text.slice(m[0].length) } : { heading: "", text };
}

/* ============================================================
   PALAVRA DIÁRIA — um versículo por dia
   ------------------------------------------------------------
   Lista fixa de referências bíblicas, a mesma para todos, que
   muda à meia-noite (horário de Brasília). O texto vem da Bíblia
   Livre; nada é gerado automaticamente. Quando a igreja publicar
   devocionais revisados, eles entram aqui.
   ============================================================ */
// Lista, data de Brasília e escolha do dia: js/compartilhado.js (o servidor usa as mesmas).

const { PALAVRA_REFS, spToday, palavraDia, palavraRefFor } = SITE_SHARED;
const isoAddDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

async function palavraFor(iso) {
  await bibleIndex();
  const [ref] = parseRefList(palavraRefFor(iso));
  const verses = await refVerses(ref);
  return { iso, ref, verses, text: verses.map((v) => v.text).join(" ").replace(/[[\]]/g, "") };
}

function palavraPageHTML() {
  return `<section class="palavra-page" id="palavraRoot">
    <div class="container narrow bible-loading"><span class="sr-only" role="status">Carregando…</span><div class="bible-skel bible-skel-title"></div><div class="bible-skel"></div><div class="bible-skel short"></div></div>
  </section>`;
}

async function initPalavraView(param) {
  const root = document.getElementById("palavraRoot");
  if (!root) return;
  const today = spToday();
  // Data que não existe (2026-02-31, 0000-00-00) ou do futuro: mostra a de hoje.
  const iso = palavraDia(param, today);
  try {
    const p = await palavraFor(iso);
    if (!document.body.contains(root)) return;
    const isToday = iso === today;
    setMeta(isToday ? "Palavra Diária" : `Palavra de ${fmtDateLong(iso)}`, `${refLabel(p.ref)} — ${truncate(p.text, 140)}`, isToday ? "/palavra" : `/palavra/${iso}`);
    announce(`Palavra Diária carregada: ${refLabel(p.ref)}`);
    const prevDays = Array.from({ length: 6 }, (_, i) => isoAddDays(today, -(i + 1)));
    root.innerHTML = `
      <div class="palavra-hero">
        <div class="container narrow" data-listen-root data-listen-title="Palavra Diária">
          <h1 class="sr-only">Palavra Diária${isToday ? "" : ` de ${esc(fmtDateLong(iso))}`}</h1>
          <span class="eyebrow">${icon("sunrise", 15)} Palavra Diária · ${esc(fmtDateFull(iso))}</span>
          <blockquote class="palavra-verse" data-listen data-listen-text="${esc(`${refSpoken(p.ref)}. ${p.text}`)}">
            <p>${esc(p.text)}</p>
            <footer><a href="${refPath(p.ref)}">${esc(refLabel(p.ref))}</a> <span>· Bíblia Livre</span></footer>
          </blockquote>
          <div class="palavra-actions">
            ${listenButtonHTML()}
            <button class="btn btn-ghost btn-sm" type="button" data-onclick="sharePalavra()">${icon("share", 15)} Compartilhar</button>
            ${IS_LOCALHOST ? "" : `<button class="btn btn-ghost btn-sm" type="button" data-onclick="abrirImagemVersiculo('palavra=${iso}', ${esc(JSON.stringify(refLabel(p.ref)))})">${icon("image", 15)} Imagem</button>`}
            <a class="btn btn-ghost btn-sm" href="/biblia/${p.ref.book.slug}/${p.ref.chapter}">${icon("book", 15)} Ler o capítulo</a>
          </div>
        </div>
      </div>
      <div class="container narrow palavra-more">
        <h2>Dias anteriores</h2>
        <ul class="palavra-days">
          ${prevDays
            .map((d) => {
              const [r] = parseRefList(palavraRefFor(d));
              return `<li><a href="/palavra/${d}"${d === iso ? ' aria-current="page"' : ""}><span>${esc(fmtDate(d))}</span><strong>${esc(r ? refLabel(r) : palavraRefFor(d))}</strong>${icon("right", 15)}</a></li>`;
            })
            .join("")}
        </ul>
        ${installHintHTML()}
        ${bibleCreditHTML()}
      </div>`;
    root.dataset.share = `${p.text}\n— ${refLabel(p.ref)} (Bíblia Livre)`;
    settleTop();
    listenContentReady();
  } catch (e) {
    console.error("Palavra Diária:", e);
    root.innerHTML = `<div class="container">${emptyState("book", "Não foi possível abrir a Palavra agora", navigator.onLine ? "Tente novamente em instantes." : "Você está sem internet.", `<button class="btn btn-primary btn-sm" type="button" data-onclick="initPalavraView(routeParam(currentRoute()))">Tentar de novo</button>`)}</div>`;
  }
}

/* ---------- Imagem do versículo (status/stories) ----------
   A imagem vem de /api/imagem (o mesmo desenho da prévia do WhatsApp, no
   formato 1080×1920). Abre numa janela com a prévia; o arquivo é baixado
   enquanto a pessoa olha, e "Compartilhar" já envia a imagem pronta (no
   iPhone o compartilhamento precisa sair direto do toque). */
let imagemVersiculo = null; // { file, url }

function abrirImagemVersiculo(query, referencia) {
  const url = `/api/imagem?${query}&formato=story&v=${SITE_SHARED.IMAGEM_VERSAO}`;
  const nome = `${String(referencia).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "versiculo"}.jpg`;
  imagemVersiculo = { file: null, url, nome };
  const podeCompartilhar = typeof navigator.canShare === "function";
  openModal(
    `<div class="modal-pad versiculo-imagem">
      <span class="eyebrow">${icon("image", 14)} Imagem para status e stories</span>
      <h3>${esc(referencia)}</h3>
      <img src="${url}" alt="Imagem com o texto de ${esc(referencia)}" width="1080" height="1920" decoding="async" data-onerror="this.closest('.versiculo-imagem').classList.add('falhou')">
      <p class="versiculo-imagem-erro">Não foi possível gerar a imagem agora. Tente de novo em instantes.</p>
      <div class="modal-actions">
        ${podeCompartilhar ? `<button class="btn btn-primary btn-sm" type="button" id="imgVersoShare" data-onclick="compartilharImagemVersiculo()" disabled>${icon("share", 15)} Compartilhar</button>` : ""}
        <a class="btn ${podeCompartilhar ? "btn-ghost" : "btn-primary"} btn-sm" href="${url}" download="${esc(nome)}">${icon("down", 15)} Baixar</a>
      </div>
    </div>`,
    { label: `Imagem de ${referencia}` },
  );
  if (!podeCompartilhar) return;
  fetch(url)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((blob) => {
      if (imagemVersiculo?.url !== url) return;
      const file = new File([blob], nome, { type: "image/jpeg" });
      if (!navigator.canShare({ files: [file] })) return document.getElementById("imgVersoShare")?.remove();
      imagemVersiculo.file = file;
      const b = document.getElementById("imgVersoShare");
      if (b) b.disabled = false;
    })
    .catch(() => document.getElementById("imgVersoShare")?.remove());
}

async function compartilharImagemVersiculo() {
  const file = imagemVersiculo?.file;
  if (!file) return;
  try {
    await navigator.share({ files: [file] });
  } catch (e) {
    if (e?.name !== "AbortError") showToast("Não deu para compartilhar: use “Baixar”.", "error");
  }
}

async function sharePalavra() {
  const root = document.getElementById("palavraRoot");
  const text = root?.dataset.share || "";
  const url = location.origin + location.pathname;
  return compartilhar({ title: "Palavra Diária", text, url, fallback: "whatsapp" }); // js/site.js (AUD-100)
}

// Seção da página inicial: o espaço já nasce reservado e o versículo entra em seguida.
function palavraHomeHTML() {
  return `
  <section class="block tight palavra-home">
    <a class="container palavra-home-card" href="/palavra" id="palavraHome" data-reveal>
      <span class="eyebrow">${icon("sunrise", 15)} Palavra Diária</span>
      <p class="palavra-home-text"><span class="bible-skel"></span><span class="bible-skel short"></span></p>
      <span class="palavra-home-ref">&nbsp;</span>
    </a>
  </section>
  <section class="block tight plano-home" id="planoHome" hidden></section>`; // js/plano.js: só para quem começou um plano
}

async function initPalavraHome() {
  const el = document.getElementById("palavraHome");
  if (!el) return;
  try {
    const hoje = spToday();
    // O pacote do /api/dados já traz o versículo de hoje: sem baixar o livro inteiro (AUD-42).
    // Pacote de ontem (cópia antiga logo depois da meia-noite) ou sem ele: lê do livro.
    const pronta = typeof pacoteDados !== "undefined" && pacoteDados?.palavra?.iso === hoje && pacoteDados.palavra.texto;
    let p;
    if (pronta) {
      await bibleIndex();
      p = { ref: parseRefList(palavraRefFor(hoje))[0], text: String(pronta) };
    } else p = await palavraFor(hoje);
    if (!document.body.contains(el) || !p.ref) return;
    el.querySelector(".palavra-home-text").textContent = `“${p.text}”`;
    el.querySelector(".palavra-home-ref").innerHTML = `${esc(refLabel(p.ref))} ${icon("arrow", 14)}`;
  } catch {
    el.closest("section")?.remove();
  }
}
