/* ============================================================
   CORE — dados padrão, estado, helpers, tema e persistência
   ============================================================ */

function uid() {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const defaultData = {
  theme: {
    primary: "#003399",
    secondary: "#032154",
    accent: "#86abca",
    background: "#F7F8FC",
    text: "#171B24",
    radius: 18,
    fontHeading: "Fraunces",
    fontBody: "Inter",
    mode: "claro",
    introTagline: "Você é bem-vindo aqui", // frase que surge letra por letra na abertura
  },
  church: {
    // Iguais ao banco: aparecem quando o banco e a cópia guardada falham (AUD-105).
    name: "AD Belém - Pq. Artur Alvim",
    address: "R. Maria Eugênia Celso, 85 - Parque Artur Alvim, São Paulo - SP, 03568-050",
    phone: "", // preenchido no painel (Igreja & redes)
    whatsapp: "",
    instagramUrl: "https://instagram.com/adparquealvim",
    youtubeUrl: "https://youtube.com/@ADParqueArturAlvim",
    facebookUrl: "https://facebook.com/Adparquealvim",
    mapsUrl: "https://maps.app.goo.gl/DFs4ZSPeF1dMwKzz6",
    liveChannelId: "",
    liveJuntarMin: 60, // live que começa até N min depois do fim da anterior é a próxima parte do culto
    privacyEmail: "",
  },
  hero: {
    eyebrow: "Você é bem-vindo aqui",
    title: "Uma igreja para você",
    subtitle:
      "Venha fazer parte da nossa família. Um lugar de fé, acolhimento e comunidade — para todas as fases da vida.",
    image: "", // foto de fundo opcional (enviada no painel)
  },
  // A ordem aqui é a ordem padrão da Home. Seções que ainda não existirem
  // na configuração salva são encaixadas logo depois da seção anterior.
  homeSections: [
    // Só o essencial fica ligado; o resto continua nas páginas próprias e pode
    // ser religado no painel (Página inicial → Seções).
    { id: "nextService", name: "Próximo culto", enabled: true },
    { id: "announcements", name: "Avisos", enabled: true },
    { id: "palavra", name: "Palavra Diária", enabled: true },
    { id: "ebd", name: "EBD — lição da semana", enabled: true },
    { id: "latestVideo", name: "Última transmissão", enabled: true },
    { id: "shortcuts", name: "Acesso rápido (Bíblia, oração, visita, eventos)", enabled: true },
    { id: "bible", name: "Leia a Bíblia", enabled: false },
    { id: "events", name: "Eventos", enabled: false },
    { id: "firstVisit", name: "Primeira visita", enabled: false },
    { id: "news", name: "Notícias", enabled: false },
    { id: "about", name: "Sobre a igreja", enabled: false },
    { id: "ministries", name: "Departamentos", enabled: false },
    { id: "podcast", name: "Podcast", enabled: false },
    { id: "social", name: "Redes sociais", enabled: false },
    { id: "prayer", name: "Pedido de oração", enabled: false },
    { id: "location", name: "Localização", enabled: false },
    { id: "donations", name: "Doações", enabled: false },
  ],
  services: [
    {
      id: uid(),
      day: "Domingo",
      items: [
        { time: "09:00", name: "Escola Bíblica Dominical", monthly: { week: 3, name: "Ceia do Senhor", moveTo: { day: "Terça-feira", time: "19:30" } } },
        { time: "18:00", name: "Culto da Família" },
      ],
    },
    { id: uid(), day: "Terça-feira", items: [{ time: "19:30", name: "Culto de Ensino" }] },
    { id: uid(), day: "Quinta-feira", items: [{ time: "19:30", name: "Culto Público" }] },
  ],
  events: [],
  videos: [],
  announcements: [],
  ministries: [],
  about: {
    // Textos institucionais vêm do painel (Sobre a igreja); aqui ficam vazios
    // para nunca exibir conteúdo inventado se o banco não responder.
    history: "",
    mission: "",
    vision: "",
    values: [],
    pastor: "",
    faith: "", // declaração de fé aprovada pela igreja
    leaders: [], // [{ name, role }]
    milestones: [], // linha do tempo: [{ year, title, text, image, imageAlt }]
  },
  // Página "Sua primeira visita" (cada bloco só aparece se preenchido no painel).
  firstVisit: { intro: "", expect: "", kids: "", accessibility: "", directions: "" },
  // EBD: importação automática do sumário (Painel → EBD). Lida também pela
  // função diária da Vercel (api/rotina/[tarefa].mjs, /api/rotina/ebd).
  ebdSync: { enabled: true, magazines: ["adultos"], autoPublish: false },
  // EBD: aviso da equipe no topo da página da EBD e na página inicial (Painel → EBD),
  // ex.: recesso de fim de ano. "ate" (AAAA-MM-DD, opcional): a partir desse dia o aviso some sozinho.
  // "pausa": enquanto o aviso está no ar, some o cartão "Próxima lição"/"Lição de hoje".
  ebdAviso: { ativo: true, texto: "A EBD está em recesso de fim de ano e volta em janeiro. Até lá, continue firme na Palavra!", ate: "2027-01-03", pausa: true },
  // Cultos em datas especiais (Painel → Cultos): mudancasDeCulto, mais abaixo.
  cultosDatas: [],
  // Biblioteca dos Jovens (Painel → Biblioteca). Regras vindas da planilha da
  // biblioteca; os números são usados pelo painel ao emprestar e renovar.
  library: {
    title: "Biblioteca dos Jovens",
    intro: "Livros de teologia, história, filosofia e literatura para emprestar. A biblioteca é cuidada pelos Jovens, mas está aberta a todos.",
    loanDays: 14,
    renewDays: 7,
    maxRenewals: 2,
    maxBooks: 2,
    rules: [
      { t: "Pedidos", d: "Os pedidos podem ser feitos aqui no site, no botão “Quero este livro”, ou diretamente com os jovens: Carol (secretária dos Jovens), Danilo (mídia) e Thiago (mídia)." },
      { t: "Quantidade de livros", d: "Cada pessoa pode retirar até 2 livros por vez." },
      { t: "Prazo de empréstimo", d: "O prazo de empréstimo é de 14 dias a partir da data da retirada." },
      { t: "Renovação", d: "Se o livro não estiver em atraso e não houver pessoas na fila de espera, o empréstimo pode ser renovado por mais 7 dias, com limite de até 2 renovações. A renovação deve ser pedida diretamente ao responsável pela biblioteca." },
      { t: "Atraso na devolução", d: "Em caso de atraso, a pessoa fica suspensa de novos empréstimos por um período igual ao número de dias de atraso." },
      { t: "Dias de retirada e devolução", d: "As retiradas e devoluções são feitas nos dias de culto oficial." },
      { t: "Conservação do livro", d: "Quem pega o livro é responsável pela conservação dele durante o empréstimo." },
      { t: "Danos ou perda", d: "Em caso de perda ou dano significativo, a pessoa deve repor o mesmo livro ou outro equivalente, conforme orientação do responsável pela biblioteca." },
      { t: "Reserva de livros", d: "Se um livro estiver emprestado, é possível entrar na fila de espera para o próximo empréstimo." },
    ],
  },
  // Podcast "Parque Cast" (Spotify for Creators). O feed RSS é público e é de onde
  // o painel importa os episódios (Painel → Podcast → Importar do Spotify).
  podcastFeed: {
    rssUrl: "https://anchor.fm/s/2fee8714/podcast/rss",
    spotifyUrl: "https://open.spotify.com/show/4rorZwpZxBQuAg2jRd4w5v",
  },
  socials: {
    instagram: { enabled: true },
    youtube: { enabled: true },
    facebook: { enabled: true },
    whatsapp: { enabled: true },
  },
  donations: {
    enabled: true,
    title: "Ofertas e Doações",
    intro:
      "Sua contribuição ajuda nossa igreja a cuidar de pessoas, realizar projetos e anunciar o Evangelho.",
  },
  donationTypes: [],
  news: [],
  podcasts: [],
};

/* ---------- PIX e CNPJ ----------
   Chave de teste ("44444", "aaaa"…) não aparece no site: o visitante tentaria
   contribuir para uma chave que não existe. Formatos aceitos pelo Banco Central:
   CPF, CNPJ, e-mail, celular e chave aleatória. */
const onlyDigits = SITE_SHARED.soDigitos;

function validCPF(v) {
  const d = onlyDigits(v);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  for (const n of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(d[n])) return false;
  }
  return true;
}

function validCNPJ(v) {
  const d = onlyDigits(v);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const digit = (len) => {
    let sum = 0;
    let w = len - 7;
    for (let i = 0; i < len; i++) {
      sum += Number(d[i]) * w--;
      if (w < 2) w = 9;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return digit(12) === Number(d[12]) && digit(13) === Number(d[13]);
}

const formatCNPJ = (v) => onlyDigits(v).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

// Retorna { type, key } com a chave no formato do PIX, ou null se não for válida.
function parsePixKey(raw) {
  const k = String(raw ?? "").trim();
  if (!k) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return { type: "aleatória", key: k.toLowerCase() };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(k)) return { type: "e-mail", key: k.toLowerCase() };
  const digits = onlyDigits(k);
  const phoneLike = /^[\d\s()+.-]+$/.test(k);
  if (phoneLike && k.startsWith("+55") && /^55[1-9]{2}9?\d{8}$/.test(digits)) return { type: "celular", key: "+" + digits };
  if (validCNPJ(k)) return { type: "CNPJ", key: digits };
  if (validCPF(k)) return { type: "CPF", key: digits };
  if (phoneLike && /^[1-9]{2}9\d{8}$/.test(digits)) return { type: "celular", key: "+55" + digits };
  return null;
}

// Chaves que só existem no JSON de "settings". As demais (eventos, vídeos,
// notícias, tipos de doação...) têm tabela própria e não devem ser duplicadas no JSON:
// uma cópia dos tipos de doação continuaria pública mesmo com o tipo desativado (AUD-121).
const SETTINGS_KEYS = [
  "theme",
  "church",
  "hero",
  "homeSections",
  "about",
  "socials",
  "donations",
  "firstVisit",
  "ebdSync",
  "ebdAviso",
  "cultosDatas",
  "library",
  "podcastFeed",
];

let data = structuredClone(defaultData);
let storageReady = false;

/* ============================================================
   HELPERS — escape e URLs seguras
   ============================================================ */

// Escapa texto para HTML e atributos. Use sempre que o valor vier do banco.
function esc(s) {
  return SITE_SHARED.esc(s); // a mesma das funções do servidor (js/compartilhado.js)
}

// Aceita apenas links http(s), mailto, tel e âncoras internas.
function safeUrl(url) {
  // O navegador ignora TAB e quebra de linha dentro do link: "/<TAB>/site.com" viraria
  // "//site.com" (externo). Tira os caracteres de controle antes de conferir (AUD-67).
  const u = String(url ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!u) return "";
  if (/^(https?:|mailto:|tel:)/i.test(u) || u.startsWith("#")) return u;
  if (u.startsWith("/") && !u.startsWith("//") && !u.startsWith("/\\")) return u; // "//site.com" é externo
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(u)) return "https://" + u;
  return "";
}

// URL pronta para usar dentro de href="...".
function href(url, fallback = "#") {
  return esc(safeUrl(url) || fallback);
}

// background-image seguro dentro de style="...".
function bgImage(url) {
  const u = safeUrl(url);
  if (!u) return "";
  const clean = u.replace(/["'()\\\s<>]/g, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"));
  return `background-image:url(&quot;${esc(clean)}&quot;)`;
}

// Capas grandes (as do podcast têm 1–2 MB) passam pelo redimensionador da
// Vercel (vercel.json → "images"; grátis até 5 mil por mês, cada capa é
// redimensionada uma vez e fica em cache). Vale em qualquer domínio publicado
// na Vercel (vercel.app ou o domínio próprio); só no computador (localhost),
// onde o redutor não existe, usa o original.
const THUMB_HOSTS = {
  "d3t3ozftmdmh3i.cloudfront.net": "/7941613/", // capas do podcast
  "rtludbkopxbhiwlwycid.supabase.co": "/storage/v1/object/public/images/",
  "covers.openlibrary.org": "/b/id/", // capas de livros achadas na internet
  "books.google.com": "/books/content",
};
const THUMB_LOCAL = /^\/api\/capa-livro\/[\w-]+\.jpg$/; // capas de livros que vieram da planilha
const THUMB_WIDTHS = [160, 320, 640];
const THUMB_OFF = /^(localhost|127\.0\.0\.1|\[::1\])?$/; // rodando no computador (ou arquivo aberto direto)
function imgThumb(url, width = 320) {
  const u = safeUrl(url);
  if (!u || THUMB_OFF.test(location.hostname)) return u;
  if (u.startsWith("/")) {
    if (!THUMB_LOCAL.test(u)) return u;
    const w = THUMB_WIDTHS.find((n) => n >= width) || 640;
    return `/_vercel/image?url=${encodeURIComponent(u)}&w=${w}&q=70`;
  }
  try {
    const x = new URL(u);
    const path = THUMB_HOSTS[x.hostname];
    if (x.protocol !== "https:" || !path || !x.pathname.includes(path) || /\.(svg|gif)$/i.test(x.pathname)) return u;
  } catch {
    return u;
  }
  const w = THUMB_WIDTHS.find((n) => n >= width) || 640;
  return `/_vercel/image?url=${encodeURIComponent(u)}&w=${w}&q=70`;
}

function slugify(v) {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function normalizeText(v) {
  return SITE_SHARED.semAcento(v).toLowerCase().trim();
}

function truncate(s, n) {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n).trimEnd() + "…" : t;
}

/* ============================================================
   HELPERS — datas (sempre no fuso local, não em UTC)
   ============================================================ */
function localISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parseISODate(iso) {
  if (!iso) return null;
  const d = new Date(String(iso).length <= 10 ? iso + "T00:00:00" : iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtDate(iso) {
  const d = parseISODate(iso);
  return d ? d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "") : "";
}

function fmtDateFull(iso) {
  const d = parseISODate(iso);
  return d
    ? d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })
    : "";
}

function fmtDateLong(v) {
  const d = parseISODate(v);
  return d ? d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }) : "";
}

function fmtTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/* ============================================================
   HELPERS — YouTube / Spotify
   ============================================================ */
function ytId(url) {
  if (!url) return "";
  url = String(url).trim();
  const m = url.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/live\/|\/shorts\/)([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{10,12}$/.test(url)) return url;
  return "";
}

function ytThumb(url, tam = "hqdefault") {
  const id = ytId(url);
  return id ? `https://img.youtube.com/vi/${id}/${tam}.jpg` : "";
}

// Miniatura como <img> (e não fundo): se o vídeo saiu do ar, o YouTube devolve 404 ou
// uma imagem cinza de 120 px; aí a imagem some e fica a cor do cartão com o ▶ (AUD-101).
// Na lista de vídeos (lista: true): a miniatura 320×180 (mqdefault, ~1/3 do peso) e a
// 480×360 só onde a tela pede (srcset); "cedo": as primeiras da tela não esperam (AUD-40).
function ytThumbImg(url, { lista = false, cedo = false } = {}) {
  const src = ytThumb(url, lista ? "mqdefault" : "hqdefault");
  const set = lista
    ? ` srcset="${esc(src)} 320w, ${esc(ytThumb(url))} 480w" sizes="(max-width: 600px) 92vw, (max-width: 900px) 46vw, 380px"`
    : "";
  return src
    ? `<img class="thumb-img" src="${esc(src)}"${set} alt="" ${cedo ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" data-onload="thumbPequenaSome(this)" data-onerror="this.remove()">`
    : "";
}
// Miniatura "não encontrada" do YouTube (120 px de largura): some e fica o fundo.
function thumbPequenaSome(img) {
  if (img.naturalWidth <= 120) img.remove();
}

function spotifyEmbed(url) {
  const m = String(url || "").match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(episode|track|show|playlist|album)\/([A-Za-z0-9]+)/);
  return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}?utm_source=generator` : "";
}

/* ============================================================
   CONTEÚDO DERIVADO
   ============================================================ */
function activeAnnouncements() {
  const today = localISO();
  return (data.announcements || []).filter(
    (a) => (!a.startDate || a.startDate <= today) && (!a.endDate || a.endDate >= today),
  );
}

function upcomingEvents() {
  const today = SITE_SHARED.spToday(); // "hoje" em Brasília, não no fuso do aparelho (AUD-37)
  return (data.events || [])
    // O de ontem à noite continua até acabar, mesmo depois da meia-noite.
    .filter((e) => e.active !== false && e.date && (e.date >= today || (horaMinuto(e.time) && !eventoAcabou(e))))
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
}

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

function weekdayIndex(day) {
  const n = normalizeText(day);
  return WEEKDAYS.findIndex((w) => n.startsWith(w));
}

/* ---------- Troca mensal num horário fixo ----------
   Um horário pode mudar de nome numa semana do mês. Ex.: Domingo 09:00
   "Escola Bíblica Dominical", mas no 3º domingo "Ceia do Senhor".
   Nessa semana, o conteúdo normal pode ir para outro horário: a lição da EBD
   é dada no Culto de Ensino da terça seguinte (moveTo aponta para esse horário).
   Fica no próprio item da programação:
     { time, name, monthly: { week: 3, name, moveTo: { day, time } } }
   (editável no painel, aba Cultos). */
const weekOfMonth = (date) => Math.ceil(date.getDate() / 7); // dias 1–7 = 1º, 8–14 = 2º…
const isEbdService = (name) => /escola b[ií]blica|\bebd\b/i.test(name || "");

function monthlyRule(item) {
  const m = item?.monthly;
  const week = Number(m?.week);
  if (!m || !String(m.name || "").trim() || !(week >= 1 && week <= 5)) return null;
  const moveTo = m.moveTo?.day ? { day: String(m.moveTo.day), time: String(m.moveTo.time || "") } : null;
  return { week, name: String(m.name).trim(), moveTo };
}

// Horário (da programação) que recebe o conteúdo normal na semana da troca.
function monthlyMoveTarget(m) {
  if (!m?.moveTo) return null;
  const d = (data.services || []).find((x) => x.day === m.moveTo.day);
  const it = d?.items?.find((i) => i.time === m.moveTo.time);
  return it && weekdayIndex(d.day) >= 0 ? { day: d.day, time: it.time, name: it.name } : null;
}

// Dias entre o horário trocado e o que recebe o conteúdo (terça após o domingo = 2).
const moveOffset = (fromDay, toDay) => (weekdayIndex(toDay) - weekdayIndex(fromDay) + 7) % 7 || 7;

// Quais horários mandam o conteúdo para este (ex.: Terça 19:30 ← EBD do 3º domingo).
function movedSources(day, item) {
  const out = [];
  (data.services || []).forEach((s) => {
    if (weekdayIndex(s.day) < 0) return;
    (s.items || []).forEach((src) => {
      const m = monthlyRule(src);
      const to = monthlyMoveTarget(m);
      if (src !== item && to && to.day === day && to.time === item.time) out.push({ src, rule: m, day: s.day });
    });
  });
  return out;
}

// Naquela data este horário recebe o conteúdo de outro? Devolve o nome do original.
function movedInto(day, item, date) {
  for (const s of movedSources(day, item)) {
    const from = new Date(date);
    from.setDate(from.getDate() - moveOffset(s.day, day));
    if (isEbdService(s.src.name) && ebdEmPausa(localISO(date))) continue; // recesso: não há lição
    if (weekOfMonth(from) === s.rule.week) return s.src.name;
  }
  return "";
}

/* ---------- Aviso e recesso da EBD (Painel → EBD) ----------
   Com "pausa" marcada, enquanto o aviso está no ar não há aula: o site não mostra a
   EBD como próximo culto, nem "com a lição da EBD" no culto que receberia a lição. */
function ebdAvisoTexto(today = SITE_SHARED.spToday()) {
  const a = data.ebdAviso || {};
  const texto = String(a.texto || "").trim();
  if (!a.ativo || !texto) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(a.ate || "") && today >= a.ate) return "";
  return texto;
}
const ebdEmPausa = (dia) => !!ebdAvisoTexto(dia) && data.ebdAviso?.pausa !== false;
// "em recesso, volta em 03/01" (sem data para voltar: "em recesso")
function ebdRecessoNota() {
  if (!ebdEmPausa()) return "";
  const [, m, d] = /^\d{4}-(\d{2})-(\d{2})$/.exec(data.ebdAviso.ate || "") || [];
  return d ? `em recesso, volta em ${d}/${m}` : "em recesso";
}

const movedLabel = (name) => (isEbdService(name) ? "a lição da EBD" : name);

// O aviso "na terça após o 3º domingo do mês, com a lição da EBD" só aparece
// quando vale: do dia seguinte ao da troca até o fim do dia do horário que
// recebe o conteúdo, no horário de Brasília. Ex.: 3º domingo no dia 15 →
// aparece na segunda 16 e na terça 17 (até 23:59) e some na quarta.
function movedNoteActive(day, s, hoje = SITE_SHARED.spToday()) {
  const diaDaSemana = (iso) => new Date(iso + "T12:00:00Z").getUTCDay();
  const somaDias = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const alvo = somaDias(hoje, (weekdayIndex(day) - diaDaSemana(hoje) + 7) % 7); // o próximo "day" (hoje conta)
  const origem = somaDias(alvo, -moveOffset(s.day, day)); // o domingo da troca
  return origem < hoje && weekOfMonth(new Date(origem + "T12:00:00")) === s.rule.week;
}

// Nome do culto naquela data, já com a troca mensal.
function serviceNameOn(item, date) {
  const m = monthlyRule(item);
  return m && weekOfMonth(date) === m.week ? m.name : item.name;
}

// "3º domingo", "1ª terça-feira"… (domingo e sábado são masculinos).
const isMaleDay = (day) => /^(domingo|s[áa]bado)/.test(normalizeText(day));
function nthWeekdayLabel(week, day) {
  return `${week}${isMaleDay(day) ? "º" : "ª"} ${String(day || "").toLowerCase()}`;
}
// "na terça", "no domingo"
const onWeekday = (day) => `${isMaleDay(day) ? "no" : "na"} ${String(day || "").split("-")[0].toLowerCase()}`;

// Linhas para mostrar a programação de um dia: o horário normal e, se houver,
// a troca do mês como uma linha à parte.
function serviceLines(d) {
  const lines = [];
  (d.items || []).forEach((it) => {
    const m = monthlyRule(it);
    const extra = movedSources(d.day, it)
      .filter((s) => movedNoteActive(d.day, s) && !(isEbdService(s.src.name) && ebdEmPausa()))
      .map((s) => `${onWeekday(d.day)} após o ${nthWeekdayLabel(s.rule.week, s.day)} do mês, com ${movedLabel(s.src.name)}`)
      .join("; ");
    // No recesso não há aula em nenhum domingo: a exceção da troca do mês não precisa aparecer.
    const recesso = isEbdService(it.name) ? ebdRecessoNota() : "";
    lines.push({ item: it, time: it.time, name: it.name, note: recesso || (m ? `exceto no ${nthWeekdayLabel(m.week, d.day)} do mês` : ""), extra });
    if (m) lines.push({ item: it, time: it.time, name: m.name, note: `${nthWeekdayLabel(m.week, d.day)} do mês`, monthly: true });
  });
  return lines;
}

/* ---------- Horário de Brasília (AUD-37) ----------
   Os horários dos cultos e eventos são de Brasília. Quem abre o site em outro
   fuso (Lisboa, Manaus…) precisa ver o mesmo "Hoje · 19:00" e o mesmo "Acontecendo
   agora" que quem está em São Paulo. O Brasil não tem horário de verão desde 2019. */
const SP_FUSO = "America/Sao_Paulo";
const spISO = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: SP_FUSO }).format(date);
const spInstante = (iso, hhmm) => new Date(`${iso}T${hhmm}:00-03:00`);
const somaDiasISO = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const diaSemanaISO = (iso) => new Date(iso + "T12:00:00Z").getUTCDay();
// "19:00", "19h", "19h30" → "19:00"/"19:30"; texto sem horário → null
function horaMinuto(t) {
  const m = String(t || "").trim().match(/^(\d{1,2})(?:[:h](\d{2}))?/i);
  if (!m || +m[1] > 23 || +(m[2] || 0) > 59) return null;
  return `${m[1].padStart(2, "0")}:${m[2] || "00"}`;
}
// Data e hora de Brasília como texto (para o cartão), em qualquer fuso do aparelho.
const spFormata = (date, opts) => date.toLocaleDateString("pt-BR", { timeZone: SP_FUSO, ...opts });

/* ---------- Mudanças em datas especiais (Painel → Cultos) ----------
   Um dia fora do normal, sem mexer na programação da semana:
     { id, data: "2026-12-31", tipo, culto, nome, hora, confirmar, recado, aviso }
   - tipo "cancela": naquele dia não tem o culto das "culto" (ex.: "19:30");
   - tipo "muda": o culto das "culto" muda de nome e/ou de horário, ou só ganha um
     recado (nome e hora vazios = os de sempre; sem nada preenchido, não conta);
   - tipo "extra": um culto a mais.
   aviso: { em, titulo, texto } = a última notificação no celular (só o painel usa).
   confirmar: true = "horário a confirmar". Passou o dia, some do site sozinha. */
const mudancaCompleta = (m) => {
  const tem = (k) => !!String(m?.[k] || "").trim();
  if (m?.tipo === "extra") return tem("nome");
  return !!m && tem("culto") && (m.tipo === "cancela" || tem("nome") || tem("hora") || tem("recado") || m.confirmar === true);
};
function mudancasDeCulto(de = SITE_SHARED.spToday(), dias = 60) {
  const ate = somaDiasISO(de, dias);
  return (Array.isArray(data.cultosDatas) ? data.cultosDatas : [])
    .filter((m) => m && /^\d{4}-\d{2}-\d{2}$/.test(m.data || "") && m.data >= de && m.data <= ate && mudancaCompleta(m))
    .sort((a, b) => a.data.localeCompare(b.data) || String(a.hora || "99").localeCompare(String(b.hora || "99")));
}

/* ---------- Quanto dura ----------
   Culto da semana: 1h30. Culto de domingo e qualquer evento: 2 h. Evento é o da aba
   Eventos e, nas datas especiais, o culto a mais e o que troca de nome (ex.: Culto da
   Virada no lugar do Culto Público). "duration" (em minutos, campo opcional nos dados)
   vale mais que a regra. Usam: o cartão da página inicial e "Adicionar à agenda". */
const EVENTO_MINUTOS = 120;
const minutosValidos = (v) => {
  const n = Math.round(Number(v));
  return n > 0 && n <= 24 * 60 ? n : 0;
};
const cultoMinutos = (day, item) => minutosValidos(item?.duration) || (weekdayIndex(day) === 0 ? 120 : 90);
// Na noite de 31/12 (a partir das 20:00), o culto vai pelo menos até a meia-noite.
function minutosDaNoite(dia, hora) {
  const hm = horaMinuto(hora);
  if (!hm || hm < "20:00" || !String(dia || "").endsWith("-12-31")) return EVENTO_MINUTOS;
  const [h, m] = hm.split(":").map(Number);
  return Math.max(EVENTO_MINUTOS, 24 * 60 - h * 60 - m);
}
const eventoMinutos = (ev) => minutosValidos(ev?.duration) || minutosDaNoite(ev?.date, ev?.time);

// Os cultos de um dia do calendário (AAAA-MM-DD), já com a troca do mês, o recesso da
// EBD e as mudanças da data. Quem foi cancelado vem com cancelado: true.
function cultosDoDia(dia) {
  const civil = new Date(dia + "T12:00:00"); // só para "que semana do mês é" (dia do calendário)
  const mudancas = mudancasDeCulto(dia, 0);
  const out = [];
  for (const d of data.services || []) {
    if (weekdayIndex(d.day) !== diaSemanaISO(dia)) continue;
    for (const it of d.items || []) {
      const hm = horaMinuto(it.time);
      if (!hm) continue;
      const normal = serviceNameOn(it, civil);
      const m = mudancas.find((x) => x.tipo !== "extra" && x.culto === it.time);
      const c = { hm, name: normal, baseName: it.name, monthly: normal !== it.name, time: it.time, day: d.day, with: movedInto(d.day, it, civil), minutos: cultoMinutos(d.day, it) };
      if (m?.tipo === "cancela") Object.assign(c, { cancelado: true, mudanca: m });
      else if (m) {
        const novo = m.confirmar ? null : horaMinuto(m.hora) || hm;
        Object.assign(c, { name: String(m.nome || "").trim() || normal, normal, hm: novo, time: novo || "", mudanca: m });
        if (c.name !== normal) c.minutos = minutosDaNoite(dia, novo);
      }
      else if (isEbdService(normal) && ebdEmPausa(dia)) continue; // recesso: não tem aula
      out.push(c);
    }
  }
  for (const m of mudancas.filter((x) => x.tipo === "extra")) {
    const novo = m.confirmar ? null : horaMinuto(m.hora);
    out.push({ hm: novo, name: m.nome.trim(), baseName: m.nome.trim(), monthly: false, time: novo || "", day: "", with: "", minutos: minutosDaNoite(dia, novo), mudanca: m });
  }
  return out;
}

// "Culto da Virada às 22:00 (no lugar de Culto Público, 19:30)."
function mudancaTexto(m) {
  const c = cultosDoDia(m.data).find((x) => x.mudanca === m);
  if (!c) return "";
  const recado = String(m.recado || "").trim();
  const fim = recado ? ` ${recado}` : "";
  if (c.cancelado) return `não haverá ${c.name} (${c.time}).${fim}`;
  const hora = c.hm ? `às ${c.hm}` : "com horário a confirmar";
  if (m.tipo === "extra") return `${c.name} ${hora}.${fim}`;
  if (c.name !== c.normal) return `${c.name} ${hora} (no lugar de ${c.normal}, ${m.culto}).${fim}`;
  return `${c.name} ${hora}${!c.hm || c.hm === horaMinuto(m.culto) ? "" : `, e não às ${m.culto}`}.${fim}`;
}
// "Quinta-feira, 31/12"
const mudancaDia = (m) => capitalize(spFormata(spInstante(m.data, "12:00"), { weekday: "long", day: "2-digit", month: "2-digit" }));

// Próximo culto: o primeiro dos próximos 60 dias que ainda não acabou. Começa em ontem
// por causa do culto que passa da meia-noite.
function nextScheduledService(now = new Date()) {
  const hoje = spISO(now);
  for (let k = -1; k <= 60; k++) {
    const dia = somaDiasISO(hoje, k);
    const lista = cultosDoDia(dia)
      .filter((c) => !c.cancelado)
      // sem horário ainda: fica depois dos outros do dia (e só até o fim do dia)
      .map(({ hm, ...c }) => ({ ...c, date: spInstante(dia, hm || "23:59"), minutos: hm ? c.minutos : 0, aConfirmar: !hm }))
      .filter((c) => c.date.getTime() + c.minutos * 60000 > now.getTime())
      .sort((a, b) => a.date - b.date);
    if (lista.length) return lista[0];
  }
  return null;
}

// Evento com horário que já acabou não é o "próximo" (AUD-36).
function eventoInstante(ev) {
  return spInstante(ev.date, horaMinuto(ev.time) || "23:59");
}
function eventoAcabou(ev, now = Date.now()) {
  return !!horaMinuto(ev.time) && eventoInstante(ev).getTime() + eventoMinutos(ev) * 60000 <= now;
}

// O que mostrar no card "Próximo culto": o que acontecer primeiro,
// um evento cadastrado ou o próximo culto da programação.
function nextHighlight() {
  const ev = upcomingEvents().find((e) => !eventoAcabou(e));
  const svc = nextScheduledService();
  const evDate = ev ? eventoInstante(ev) : null;
  if (ev && (!svc || evDate <= svc.date)) {
    // Sem "local", mostra o endereço (AUD-96)
    return { kind: "event", date: evDate, minutos: eventoMinutos(ev), title: ev.name, time: ev.time, location: ev.location || ev.address, ev };
  }
  if (svc) {
    return {
      kind: "service",
      date: svc.date,
      minutos: svc.minutos,
      title: svc.name,
      baseName: svc.baseName,
      monthly: svc.monthly,
      with: svc.with,
      mudanca: svc.mudanca,
      aConfirmar: svc.aConfirmar,
      time: svc.time,
      day: svc.day,
      location: data.church.name,
    };
  }
  return null;
}

function relativeDayLabel(date) {
  const hoje = SITE_SHARED.spToday();
  const dia = spISO(date);
  if (dia === hoje) return "Hoje";
  if (dia === somaDiasISO(hoje, 1)) return "Amanhã";
  return spFormata(date, { weekday: "long" });
}

/* ============================================================
   ÍCONES (SVG inline, traço herdando a cor do texto)
   ============================================================ */
const ICONS = {
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-10 6L2 7"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  phone:
    '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" fill="currentColor" stroke="none"/>',
  pause:
    '<rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  arrowBack: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  external: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  acessibilidade: '<circle cx="12" cy="4.6" r="1.9"/><path d="M4.5 8.6c2.5.8 5 1.2 7.5 1.2s5-.4 7.5-1.2"/><path d="M12 9.8v4.6"/><path d="m8.6 21 3.4-6.6 3.4 6.6"/>',
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>',
  back15: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  fwd15: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  headphones:
    '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  live: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  school: '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  sunrise: '<path d="M12 2v6"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
  skipPrev: '<path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/>',
  skipNext: '<path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/>',
  sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  image:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  camera:
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  instagram:
    '<rect width="20" height="20" x="2" y="2" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><path d="M17.5 6.5h.01"/>',
  youtube:
    '<path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17"/><path d="m10 15 5-3-5-3z"/>',
  facebook: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  whatsapp:
    '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.2A8.5 8.5 0 1 1 21 11.5z"/><path d="M9 9.5c.5 2.2 2.3 4 4.5 4.5l1-1.2 2 .9-.4 1.6c-3.6.3-7.6-3.7-7.3-7.3l1.6-.4.9 2z"/>',
  spotify:
    '<circle cx="12" cy="12" r="10"/><path d="M7.5 9c3.2-1 6.8-.7 9.5.9"/><path d="M8 12.2c2.6-.8 5.4-.5 7.6.8"/><path d="M8.6 15.2c2-.5 4-.3 5.7.6"/>',
};

function icon(name, size = 18, extraClass = "") {
  const body = ICONS[name];
  if (!body) return "";
  return `<svg class="ic ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/* ============================================================
   TEMA
   ============================================================ */
// Fontes: Fraunces e Inter vêm de /assets/fonts (sem contato com o Google, como
// diz a política de privacidade). Outro nome escolhido no painel usa a fonte do
// próprio aparelho, se ele tiver (ex.: Georgia, Arial); senão, a reserva abaixo.
function applyTheme() {
  const r = document.documentElement.style;
  const t = data.theme;
  r.setProperty("--c-primary", t.primary);
  r.setProperty("--c-secondary", t.secondary);
  r.setProperty("--c-accent", t.accent);
  r.setProperty("--c-bg", t.background);
  r.setProperty("--c-text", t.text);
  r.setProperty("--radius", (Number(t.radius) || 0) + "px");
  r.setProperty("--font-heading", `'${t.fontHeading}', Georgia, serif`);
  r.setProperty("--font-body", `'${t.fontBody}', system-ui, sans-serif`);
  // Guarda as cores para a tela de abertura já nascer com elas na próxima visita.
  try {
    localStorage.setItem(
      "site-theme",
      JSON.stringify({ primary: t.primary, secondary: t.secondary, accent: t.accent, background: t.background, tagline: t.introTagline }),
    );
  } catch {}
}

/* ============================================================
   TOAST (global — funciona no site e no painel)
   ============================================================ */
let toastTimer = null;

function showToast(msg, type = "info") {
  let t = document.getElementById("appToast");
  if (!t) {
    t = document.createElement("div");
    t.id = "appToast";
    t.className = "toast";
    t.setAttribute("role", "status");
    t.setAttribute("aria-live", "polite");
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.dataset.type = type;
  t.classList.add("show");
  clearTimeout(toastTimer);
  // Fica na tela o tempo de ler com calma: mais texto, mais tempo (mínimo 3 s).
  toastTimer = setTimeout(() => t.classList.remove("show"), Math.max(3000, msg.length * 75));
}

/* ============================================================
   CARREGAMENTO
   ============================================================ */
// Insere seções novas (ex.: "news", "podcast") que não existiam quando a
// configuração foi salva, logo depois da seção que vem antes delas no padrão.
function mergeHomeSections(saved) {
  if (!Array.isArray(saved) || !saved.length) return structuredClone(defaultData.homeSections);
  const result = saved.filter((s) => s && s.id);
  defaultData.homeSections.forEach((def, i) => {
    if (result.some((s) => s.id === def.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = result.findIndex((s) => s.id === defaultData.homeSections[j].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    result.splice(at, 0, { ...def });
  });
  return result;
}

// As configurações (SETTINGS_KEYS) como estão no banco, completadas com o padrão do que falta.
function settingsComPadrao(saved) {
  const out = {};
  for (const k of SETTINGS_KEYS) {
    if (k === "homeSections") out[k] = mergeHomeSections(saved[k]);
    else if (Array.isArray(defaultData[k])) out[k] = Array.isArray(saved[k]) ? saved[k] : [];
    else out[k] = { ...structuredClone(defaultData[k]), ...(saved[k] || {}) };
  }
  return out;
}

const mapEvent = (ev) => ({ ...ev, mapsUrl: ev.maps_url || ev.mapsUrl || "", active: ev.active !== false });
const mapVideo = (v) => ({
  ...v,
  youtubeUrl: v.youtube_url || v.youtubeUrl || "",
  youtube_id: v.youtube_id || ytId(v.youtube_url || v.youtubeUrl) || null,
  source: v.source || "manual",
  culto: v.culto || null, // lives do mesmo culto (a transmissão caiu): agruparPartes
  parte: v.parte || null,
});
const mapService = (s) => ({ id: s.id, day: s.day || "", items: s.items || [] });
// Segunda → Domingo; o que não é dia da semana (ex.: "Novo dia") vai para o fim.
const serviceOrder = (d) => {
  const i = weekdayIndex(d.day);
  return i < 0 ? 99 : (i + 6) % 7;
};
const byWeekday = (a, b) => serviceOrder(a) - serviceOrder(b);
const mapAnnouncement = (a) => ({
  id: a.id,
  text: a.text || "",
  priority: a.priority || "média",
  color: a.color || "#E3A857",
  link: a.link || "",
  startDate: a.start_date || "",
  endDate: a.end_date || "",
});
const mapMinistry = (m) => ({
  id: m.id,
  name: m.name || m.title || "",
  description: m.description || "",
  image: m.image || "",
  responsible: m.responsible || "",
  instagram: m.instagram || "",
  whatsapp: m.whatsapp || "",
});
const mapNews = (n) => ({
  id: n.id,
  title: n.title || "",
  slug: n.slug || "",
  summary: n.summary || "",
  content: n.content || "",
  cover_image: n.cover_image || "",
  // Datas gravadas pelo painel como dia (AAAA-MM-DD); evita o deslocamento de fuso do UTC.
  published_at: String(n.published_at || n.created_at || "").slice(0, 10),
  author: n.author || "",
  featured: n.featured === true,
  published: n.published !== false,
  created_at: n.created_at || "",
  // Notícia trazida do site da sede (api/noticias-sede.mjs): só título, data,
  // resumo e o link para ler lá. Descartada = escondida e não volta.
  sourceId: n.source_id || "",
  sourceUrl: n.source_url || "",
  sourceName: n.source_name || "",
  dismissed: n.dismissed === true,
  // Último dia no site ("Fica no site até"); vazio = 1 semana depois da data da notícia.
  expires_at: n.expires_at ? String(n.expires_at).slice(0, 10) : "",
});

/* ---------- Validade das notícias ----------
   A notícia sai do site depois do último dia (não é apagada: fica no painel como
   "Expirada"). O banco faz a mesma conta na regra de leitura dos visitantes
   (supabase/migrations/20261117120000_noticias_validade.sql). */
const NOTICIA_DIAS_PADRAO = 7;
function noticiaUltimoDia(n) {
  if (n.expires_at) return n.expires_at;
  const base = String(n.published_at || n.created_at || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return "";
  return new Date(Date.parse(base + "T12:00:00Z") + NOTICIA_DIAS_PADRAO * 864e5).toISOString().slice(0, 10);
}
const noticiaVencida = (n) => {
  const fim = noticiaUltimoDia(n);
  return !!fim && fim < SITE_SHARED.spToday();
};
const mapPodcast = (p) => ({
  id: p.id,
  title: p.title || "",
  description: p.description || "",
  episode_number: p.episode_number ?? "",
  cover_url: p.cover_url || "",
  audio_url: p.audio_url || "",
  spotify_url: p.spotify_url || "",
  youtube_url: p.youtube_url || "",
  published_at: p.published_at || "",
  status: p.status || "Rascunho",
  created_at: p.created_at || "",
});
const mapDonationType = (d) => ({
  id: d.id,
  name: d.name || "",
  slug: d.slug || "",
  description: d.description || "",
  pix_key: d.pix_key || "",
  pix_name: d.pix_name || "",
  pix_city: d.pix_city || "SAO PAULO",
  cnpj: d.cnpj || "",
  qr_code_url: d.qr_code_url || "",
  active: d.active !== false,
  sort_order: d.sort_order || 0,
});

const db = (table) => supabaseClient.from(table);

// Leitor de tela: frase curta na região de status (#srStatus, fora do #siteRoot)
// quando um conteúdo grande termina de carregar (ex.: "João 3 carregado").
function announce(text) {
  const el = document.getElementById("srStatus");
  if (!el) return;
  el.textContent = "";
  setTimeout(() => (el.textContent = text), 80); // mesmo texto de novo também é lido
}

/* ---------- Painel sob demanda ----------
   O código do painel (js/admin*.js e css/admin.css, ~200 KB) só é baixado
   quando alguém abre /admin. Os scripts rodam na ordem da lista (admin.js
   primeiro); o painel só aparece depois que o CSS dele chegou. */
/* ---------- Estatísticas de visitas (Vercel Web Analytics) ----------
   Sem cookies e sem nada guardado no aparelho. Só liga quando
   APP_CONFIG.ANALYTICS_SCRIPT tem o caminho do script e o site está no
   endereço de APP_CONFIG.SITE_URL (o computador e os endereços de teste da
   Vercel ficam de fora). Nunca conta o painel: aberto direto em /admin, o
   script nem carrega; indo do site para o painel, a visita é descartada.
   O endereço vai sem "?…" e sem "#…". Navegador com "não rastrear" (Do Not
   Track ou Global Privacy Control) não envia nada. */
const ADMIN_PATH = /^\/admin(\/|$)/;
function loadAnalytics() {
  const src = window.APP_CONFIG.ANALYTICS_SCRIPT;
  if (!src || window.va) return;
  let host = "";
  try {
    host = new URL(window.APP_CONFIG.SITE_URL).hostname;
  } catch {}
  if (location.hostname !== host || ADMIN_PATH.test(location.pathname)) return;
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1") return;
  window.va = function () {
    (window.vaq = window.vaq || []).push(arguments);
  };
  window.va("beforeSend", (event) => {
    try {
      const u = new URL(event.url);
      return ADMIN_PATH.test(u.pathname) ? null : { ...event, url: u.origin + u.pathname };
    } catch {
      return null;
    }
  });
  const s = document.createElement("script");
  s.defer = true;
  s.src = src;
  document.head.appendChild(s);
}

const ADMIN_ASSETS = {
  css: "/css/admin.css",
  js: ["/js/admin.js", "/js/admin-ebd.js", "/js/admin-biblioteca.js", "/js/admin-podcast.js"],
};
let adminAssetsLoading = null;
const adminLoaded = () => typeof window.renderAdmin === "function";
const isAdminOpen = () => document.getElementById("adminRoot")?.classList.contains("open") === true;

function loadAdminAssets() {
  if (adminLoaded()) return Promise.resolve();
  adminAssetsLoading ||= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = ADMIN_ASSETS.css;
    const cssReady = new Promise((ok) => {
      css.onload = ok;
      css.onerror = ok; // sem o CSS o painel fica feio, mas funciona
    });
    document.head.appendChild(css);
    const scripts = ADMIN_ASSETS.js.map((src) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = false; // executa na ordem em que foi inserido
      return s;
    });
    const jsReady = new Promise((ok, fail) => {
      scripts[scripts.length - 1].onload = ok;
      scripts.forEach((s) => (s.onerror = () => fail(new Error(`Não foi possível carregar ${s.src}`))));
    });
    scripts.forEach((s) => document.body.appendChild(s));
    Promise.all([cssReady, jsReady]).then(resolve, (e) => {
      adminAssetsLoading = null; // deixa tentar de novo
      reject(e);
    });
  });
  return adminAssetsLoading;
}

// Sem internet, /admin mostra "O painel precisa de internet" no lugar da página
// inicial (AUD-88). O código do painel não fica guardado no aparelho, de propósito.
let painelSemRede = false;

async function openAdminRoute() {
  try {
    if (navigator.onLine === false) throw new Error("sem internet");
    await loadAdminAssets();
  } catch (e) {
    console.error("Painel:", e);
    painelSemRede = true;
    if (currentRoute() === "admin") renderSite();
    return;
  }
  painelSemRede = false;
  if (currentRoute() === "admin") openAdmin();
}

/* ---------- Listas que só crescem (vídeos, podcast, notícias) ----------
   A primeira carga (página inicial, cópia offline) pede só as colunas que o
   site usa e os itens mais recentes. A lista completa vem quando a pessoa
   abre a página dela (/videos, /podcast, /noticias): ensureFullList. O painel
   recebe tudo, inclusive rascunhos, em loadAdminOnlyData. */
const LIST_QUERIES = {
  videos: {
    cols: "id,title,youtube_url,youtube_id,category,date,description,source,created_at,culto,parte",
    first: 12, // a "Última transmissão" e a próxima live agendada
    map: (rows) => rows.map(mapVideo),
    query: (q) => q.eq("hidden", false).order("date", { ascending: false }).order("created_at", { ascending: false }),
  },
  podcasts: {
    cols: "id,title,description,episode_number,cover_url,audio_url,spotify_url,youtube_url,published_at,status,created_at",
    first: 8, // destaque + episódios recentes da home
    map: (rows) => rows.map(mapPodcast),
    query: (q) => q.eq("status", "Publicado").order("published_at", { ascending: false }),
  },
  news: {
    cols: "id,title,slug,summary,content,cover_image,published_at,author,featured,published,created_at,source_id,source_url,source_name,dismissed,expires_at",
    first: 20,
    map: (rows) => rows.map(mapNews),
    query: (q) => q.eq("published", true).order("published_at", { ascending: false }),
  },
};
const FULL_LIST_BY_ROUTE = { videos: "videos", podcast: "podcasts", noticias: "news" };
const fullLists = new Set(); // listas que já vieram completas nesta visita
const fullListPending = {};

function listQuery(table, full) {
  const c = LIST_QUERIES[table];
  const q = c.query(db(table).select(c.cols));
  return full ? q : q.limit(c.first);
}

// Lista completa de uma página; devolve true quando estiver em data[table].
function ensureFullList(table) {
  if (!LIST_QUERIES[table] || fullLists.has(table)) return Promise.resolve(true);
  fullListPending[table] ||= listQuery(table, true)
    .then(({ data: rows, error }) => {
      if (error || !rows) {
        if (error) console.warn(`[Supabase] ${table} (lista completa):`, error.message);
        return false;
      }
      data[table] = LIST_QUERIES[table].map(rows);
      fullLists.add(table);
      saveSnapshot();
      return true;
    })
    .catch(() => false)
    .finally(() => delete fullListPending[table]);
  return fullListPending[table];
}

// Pacote dos dados públicos (api/dados.mjs). Em qualquer endereço publicado (o
// domínio da igreja e o antigo da Vercel); no computador (npx serve) não há as
// funções de api/, e o config.local.json pode apontar para outro banco.
const USA_DADOS_EM_CACHE = !IS_LOCALHOST;

let pacoteDados = null; // o último pacote (a Lição da semana da home também sai dele: js/ebd.js)

async function dadosEmCache() {
  if (!USA_DADOS_EM_CACHE) return null;
  try {
    const opcoes = typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(4000) } : {};
    const res = await fetch("/api/dados", opcoes);
    if (!res.ok) return null;
    const pacote = await res.json();
    return pacote && typeof pacote === "object" && pacote.services ? pacote : null;
  } catch {
    return null; // lento ou fora do ar: o site consulta o Supabase direto
  }
}

/* O pacote pode ser uma cópia antiga: depois de 1 min, a Vercel entrega a que tem, na hora, e só
   então renova (AUD-43). Ninguém espera, mas quem abrisse o site pelo aviso "o culto mudou" veria
   o horário de antes. Com mais de 2 min de idade, o site pede de novo logo em seguida e, se algo
   mudou, a página se atualiza sozinha. */
const PACOTE_VELHO_MS = 2 * 60000;
const PAGINAS_QUE_SE_ATUALIZAM = ["home", "cultos", "eventos", "noticias", "videos", "podcast"];

// Com uma janela ou o menu aberto, ou com algo escrito num campo, a página fica como está.
const podeTrocarPagina = () =>
  PAGINAS_QUE_SE_ATUALIZAM.includes(currentRoute()) &&
  !document.querySelector("[data-modal], #mobileMenu.open") &&
  ![...document.querySelectorAll("#siteRoot input, #siteRoot textarea")].some((c) => c === document.activeElement || (c.type !== "checkbox" && c.value));

async function atualizarPacoteVelho(pacote, buscar = dadosEmCache, espera = 2500) {
  if (!(Date.now() - Date.parse(pacote?.geradoEm || "") > PACOTE_VELHO_MS)) return;
  let novo = null;
  for (let i = 0; i < 3 && (!novo || novo.geradoEm === pacote.geradoEm); i++) {
    await new Promise((ok) => setTimeout(ok, espera)); // o tempo de a Vercel renovar
    novo = await buscar();
  }
  const conteudo = (p) => JSON.stringify({ ...p, geradoEm: "" });
  if (novo && conteudo(novo) !== conteudo(pacote) && podeTrocarPagina()) await loadData(novo);
}

// pronto: um pacote que já veio (atualizarPacoteVelho); sem ele, busca.
async function loadData(pronto = null) {
  // Sem conexão: abre na hora com a última cópia salva. (A biblioteca do
  // Supabase tentaria de novo por vários segundos antes de desistir.)
  if (navigator.onLine === false && hasSnapshot()) {
    restoreSnapshot();
    settingsBase = copiaSettings();
    storageReady = true;
    applyTheme();
    renderSite();
    // Quando a internet voltar, atualiza — exceto no meio de uma leitura da Bíblia.
    window.addEventListener("online", () => routeBase(currentRoute()) !== "biblia" && loadData(), { once: true });
    return;
  }
  try {
    // Aberto direto em /videos, /podcast ou /noticias: essa lista já vem completa.
    fullLists.clear();
    const fullNow = FULL_LIST_BY_ROUTE[routeBase(currentRoute())];
    const today = localISO();
    const yesterday = localISO(new Date(Date.now() - 864e5));
    // O que todo visitante pede igual vem num pacote só, do cache da Vercel
    // (/api/dados, 1 min): o Supabase não recebe 9 consultas por visita. Se o
    // pacote falhar (ou faltar alguma parte), faz a consulta direta de sempre.
    const pacote = (pacoteDados = pronto || (await dadosEmCache()));
    const doPacote = (chave, consulta) => (pacote?.[chave] && !pacote[chave].error ? Promise.resolve(pacote[chave]) : consulta());
    const lista = (tabela, chave) => (fullNow === tabela ? listQuery(tabela, true) : doPacote(chave, () => listQuery(tabela, false)));
    const [settings, events, videos, services, announcements, ministries, news, donationTypes, podcasts] =
      await Promise.all([
        doPacote("settings", () => db("settings").select("data").eq("id", "main").maybeSingle()),
        // Eventos e avisos que já passaram não aparecem no site (o painel carrega todos).
        doPacote("events", () => db("events").select("*").gte("date", yesterday).order("date", { ascending: true })),
        lista("videos", "videos"),
        doPacote("services", () => db("services").select("*")),
        doPacote("announcements", () => db("announcements").select("*").or(`end_date.is.null,end_date.gte.${today}`)),
        doPacote("ministries", () => db("ministries").select("*")),
        lista("news", "news"),
        doPacote("donationTypes", () => db("donation_types").select("*").order("sort_order", { ascending: true })),
        lista("podcasts", "podcasts"),
      ]);
    if (fullNow && !{ videos, news, podcasts }[fullNow].error) fullLists.add(fullNow);

    const log = (label, res) => res.error && console.warn(`[Supabase] ${label}:`, res.error.message);
    log("settings", settings);
    log("events", events);
    log("videos", videos);
    log("services", services);
    log("announcements", announcements);
    log("ministries", ministries);
    log("news", news);
    log("donation_types", donationTypes);
    log("podcasts", podcasts);

    const saved = settings.data?.data;
    if (saved) {
      data = {
        ...structuredClone(defaultData),
        ...settingsComPadrao(saved),
        // Cópia antiga (até 12/2026): só se a tabela falhar, e só os tipos ativos
        donationTypes: (saved.donationTypes || []).filter((t) => t && t.active !== false),
        // Usados só se a tabela correspondente falhar ao carregar.
        services: saved.services || defaultData.services,
        events: saved.events || [],
        videos: saved.videos || [],
        announcements: saved.announcements || [],
        ministries: saved.ministries || [],
        news: saved.news || [],
      };
    }

    if (events.data) data.events = events.data.map(mapEvent);
    else data.events = (data.events || []).map(mapEvent);
    // Vídeos ocultados no painel não aparecem (e não voltam na sincronização).
    if (videos.data) data.videos = videos.data.map(mapVideo);
    else data.videos = (data.videos || []).map(mapVideo);
    if (services.data) data.services = services.data.map(mapService).sort(byWeekday);
    if (announcements.data) data.announcements = announcements.data.map(mapAnnouncement);
    if (ministries.data) data.ministries = ministries.data.map(mapMinistry);
    if (news.data) data.news = news.data.map(mapNews);
    if (podcasts.data) data.podcasts = podcasts.data.map(mapPodcast);
    if (donationTypes.data) data.donationTypes = donationTypes.data.map(mapDonationType);

    const results = [settings, events, videos, services, announcements, ministries, news, donationTypes, podcasts];
    if (results.every((r) => r.error)) restoreSnapshot();
    else saveSnapshot();
  } catch (error) {
    console.error("Erro ao conectar com o Supabase:", error);
    restoreSnapshot();
  }

  settingsBase = copiaSettings();
  storageReady = true;
  applyTheme();
  renderSite();
  if (!pronto) atualizarPacoteVelho(pacoteDados);
}

/* ---------- Cópia local para abrir sem internet ----------
   Guarda só o conteúdo público (o que qualquer visitante já vê).
   Quando todas as consultas falham (sem conexão), o site usa a
   última cópia em vez dos dados de exemplo. */
const SNAPSHOT_KEY = "site-data-cache";
const SNAPSHOT_KEYS = [...SETTINGS_KEYS, "donationTypes", "services", "events", "videos", "announcements", "ministries", "news", "podcasts"];

// Junta a lista nova com a da cópia anterior (o que a pessoa já viu continua
// disponível sem internet, mesmo que a página inicial traga só os recentes).
function mergeSeen(fresh, old, cap, sortKey) {
  const ids = new Set((fresh || []).map((x) => String(x.id)));
  const all = [...(fresh || []), ...(old || []).filter((x) => x && !ids.has(String(x.id)))];
  if (sortKey) all.sort((a, b) => String(b[sortKey] || "").localeCompare(String(a[sortKey] || "")));
  return all.slice(0, cap);
}

function saveSnapshot() {
  try {
    let old = {};
    try {
      old = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || "null")?.data || {};
    } catch {}
    const snap = {};
    SNAPSHOT_KEYS.forEach((k) => (snap[k] = data[k]));
    snap.videos = mergeSeen(data.videos, old.videos, 300, "date");
    snap.news = mergeSeen((data.news || []).filter((n) => n.published !== false && !n.dismissed), old.news, 80, "published_at");
    snap.podcasts = mergeSeen((data.podcasts || []).filter((p) => normalizeText(p.status) === "publicado"), old.podcasts, 200, "published_at");
    const json = JSON.stringify({ at: new Date().toISOString(), data: snap });
    if (json.length < 1_500_000) localStorage.setItem(SNAPSHOT_KEY, json);
  } catch {}
}

function hasSnapshot() {
  try {
    return Boolean(localStorage.getItem(SNAPSHOT_KEY));
  } catch {
    return false;
  }
}

// "Você está sem internet. Mostrando as informações de 18/12, às 21:40." (AUD-116)
function textoSemInternet(at) {
  const d = new Date(at || "");
  if (isNaN(d)) return "Você está sem internet. Mostrando as últimas informações salvas.";
  const tz = { timeZone: "America/Sao_Paulo" };
  const dia = d.toLocaleDateString("pt-BR", { ...tz, day: "2-digit", month: "2-digit" });
  const hora = d.toLocaleTimeString("pt-BR", { ...tz, hour: "2-digit", minute: "2-digit" });
  return `Você está sem internet. Mostrando as informações de ${dia}, às ${hora}.`;
}

function restoreSnapshot() {
  try {
    const snap = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || "null");
    if (!snap?.data) return;
    data = { ...structuredClone(defaultData), ...snap.data, homeSections: mergeHomeSections(snap.data.homeSections) };
    if (currentRoute() !== "admin") setTimeout(() => showToast(textoSemInternet(snap.at)), 1200);
  } catch {}
}

// Depois do login, recarrega o que o visitante comum não enxerga e as listas
// inteiras (rascunhos de notícias e podcasts, ofertas inativas, todos os
// vídeos, eventos e avisos, inclusive os que já passaram).
async function loadAdminOnlyData() {
  const [news, podcasts, donationTypes, videos, events, announcements] = await Promise.all([
    db("news").select("*").order("published_at", { ascending: false }),
    db("podcasts").select("*").order("published_at", { ascending: false }),
    db("donation_types").select("*").order("sort_order", { ascending: true }),
    db("videos").select("*").eq("hidden", false).order("date", { ascending: false }).order("created_at", { ascending: false }),
    db("events").select("*").order("date", { ascending: true }),
    db("announcements").select("*"),
  ]);
  if (news.data) data.news = news.data.map(mapNews);
  if (podcasts.data) data.podcasts = podcasts.data.map(mapPodcast);
  if (donationTypes.data) data.donationTypes = donationTypes.data.map(mapDonationType);
  if (videos.data) data.videos = videos.data.map(mapVideo);
  if (events.data) data.events = events.data.map(mapEvent);
  if (announcements.data) data.announcements = announcements.data.map(mapAnnouncement);
  // O painel já tem as listas completas: o site não troca pelas versões só publicadas.
  [news.data && "news", podcasts.data && "podcasts", videos.data && "videos"].filter(Boolean).forEach((t) => fullLists.add(t));
}

// O site abre com o pacote de /api/dados, que pode ser uma cópia de horas atrás (AUD-43).
// Depois do login, o painel relê do banco as configurações e a programação dos cultos.
async function loadAdminSettings() {
  const [settings, services] = await Promise.all([
    db("settings").select("data").eq("id", "main").maybeSingle(),
    db("services").select("*"),
  ]);
  if (settings.data?.data) {
    Object.assign(data, settingsComPadrao(settings.data.data));
    settingsBase = copiaSettings();
    applyTheme();
  }
  if (services.data) data.services = services.data.map(mapService).sort(byWeekday);
}

/* ============================================================
   SALVAR CONFIGURAÇÕES (tabela settings)
   ------------------------------------------------------------
   As configurações são um JSON só, numa linha só. Com duas pessoas no painel, ou uma aba
   aberta desde ontem, mandar o JSON inteiro da tela apagaria o que a outra mudou. Por isso
   a gravação lê a linha na hora e junta três versões: como estava quando esta tela leu
   (settingsBase), como está na tela e como está no banco. Só entra o que mudou aqui; se as
   duas mexeram no mesmo campo, vale quem salvou por último.
   ============================================================ */
function settingsPayload() {
  const out = {};
  SETTINGS_KEYS.forEach((k) => (out[k] = data[k]));
  return out;
}

const copiaSettings = () => JSON.parse(JSON.stringify(settingsPayload()));
let settingsBase = {};

const ehObjeto = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const temId = (v) => Array.isArray(v) && v.every((x) => ehObjeto(x) && x.id != null);

// Mesmo conteúdo, sem ligar para a ordem dos campos (o Postgres reordena o jsonb).
function mesmoConteudo(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const campos = Object.keys(a);
  return campos.length === Object.keys(b).length && campos.every((k) => k in b && mesmoConteudo(a[k], b[k]));
}

// undefined = o campo (ou o item da lista) não existe nessa versão; devolvido, ele sai.
function juntarMudancas(base, tela, banco) {
  if (mesmoConteudo(tela, base)) return banco; // aqui ninguém mexeu
  if (mesmoConteudo(banco, base)) return tela; // só aqui mexeram
  if (ehObjeto(tela) && ehObjeto(banco)) {
    const de = ehObjeto(base) ? base : {};
    const campos = new Set([...Object.keys(banco), ...Object.keys(tela)]);
    return Object.fromEntries([...campos].map((k) => [k, juntarMudancas(de[k], tela[k], banco[k])]).filter(([, v]) => v !== undefined));
  }
  if (temId(tela) && temId(banco) && temId(base)) {
    const [b, t, d] = [base, tela, banco].map((lista) => new Map(lista.map((x) => [x.id, x])));
    const ordem = (lista) => lista.map((x) => x.id).filter((id) => b.has(id) && t.has(id));
    const mudeiAOrdem = !mesmoConteudo(ordem(tela), ordem(base));
    const ids = new Set((mudeiAOrdem ? [...tela, ...banco] : [...banco, ...tela]).map((x) => x.id));
    return [...ids].map((id) => juntarMudancas(b.get(id), t.get(id), d.get(id))).filter((x) => x !== undefined);
  }
  return tela; // o mesmo campo (ou uma lista sem id) mudou nos dois lados
}

// Devolve { error } ou { novidades }: true se o banco tinha mudanças que esta tela não mostra.
async function gravarSettings() {
  const tela = copiaSettings();
  const lido = await db("settings").select("data").eq("id", "main").maybeSingle();
  if (lido.error) return { error: lido.error };
  const junto = juntarMudancas(settingsBase, tela, settingsComPadrao(lido.data?.data || {}));
  const { error } = await db("settings").upsert({ id: "main", data: junto }, { onConflict: "id" });
  if (error) return { error };
  settingsBase = tela; // e não "junto": o que veio de fora não está na tela, e não pode parecer apagado aqui
  return { novidades: !mesmoConteudo(junto, tela) };
}

async function salvarSettings(silencioso) {
  try {
    if (!(await adminEnsureAccess())) return;
    const { error, novidades } = await gravarSettings();
    if (error) throw error;
    if (!silencioso) showToast(novidades ? "Alterações salvas. O painel também foi mudado em outro aparelho: recarregue a página para ver." : "Alterações salvas", "success");
  } catch (e) {
    console.error("Erro ao salvar configurações:", e);
    showToast("Erro ao salvar. Verifique sua conexão.", "error");
  }
}

let saveTimer = null;
let gravando = Promise.resolve(); // uma gravação de cada vez, na ordem

// Aplica a mudança na tela e salva as configurações com debounce.
// rerenderAdmin: true só quando a estrutura do painel muda (ex.: reordenar).
// silencioso: true não mostra "Alterações salvas" (o erro ao salvar aparece sempre).
function persist({ rerenderAdmin = false, silencioso = false } = {}) {
  applyTheme();
  renderSite();
  if (rerenderAdmin && isAdminOpen()) renderAdmin();

  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => (gravando = gravando.then(() => salvarSettings(silencioso))), 500);
}

/* ============================================================
   UPLOAD PARA O STORAGE
   ============================================================ */
// Tipos e tamanhos aceitos — evita subir arquivos errados ou enormes por engano.
const UPLOAD_RULES = {
  image: { types: ["image/jpeg", "image/png", "image/webp", "image/gif"], maxMB: 8, label: "imagem (JPG, PNG, WEBP ou GIF)" },
  audio: { types: ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/ogg", "audio/wav"], maxMB: 50, label: "áudio (MP3, M4A, AAC, OGG ou WAV)" },
};
const UPLOAD_EXT = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
  "audio/aac": "aac", "audio/ogg": "ogg", "audio/wav": "wav",
};

function uploadError(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

// Foto enviada pelo painel com mais de 1600 px no lado maior: reduz no próprio aparelho
// antes de enviar (uma foto de celular de 4–8 MB vira ~300–600 KB). PNG continua PNG
// (logos com fundo transparente); JPG e WEBP viram JPG. GIF (pode ser animado) e fotos
// menores vão como estão. Se a redução falhar ou não ficar menor, vai o original (AUD-45).
const IMAGEM_LADO_MAX = 1600;
async function reduzirParaEnvio(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file);
    const escala = IMAGEM_LADO_MAX / Math.max(bmp.width, bmp.height);
    if (escala >= 1) {
      bmp.close?.();
      return file;
    }
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(bmp.width * escala));
    cv.height = Math.max(1, Math.round(bmp.height * escala));
    const ctx = cv.getContext("2d");
    const png = file.type === "image/png";
    if (!png) {
      ctx.fillStyle = "#fff"; // WEBP com transparência vira fundo branco no JPG
      ctx.fillRect(0, 0, cv.width, cv.height);
    }
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    bmp.close?.();
    const tipo = png ? "image/png" : "image/jpeg";
    const blob = await new Promise((ok) => cv.toBlob(ok, tipo, 0.86));
    if (!blob || blob.type !== tipo || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + (png ? ".png" : ".jpg"), { type: tipo });
  } catch {
    return file;
  }
}

async function uploadFile(file, folder) {
  const rule = UPLOAD_RULES[folder.includes("audio") ? "audio" : "image"];
  if (!rule.types.includes(file.type)) throw uploadError(`Arquivo inválido: envie uma ${rule.label}.`);
  if (rule === UPLOAD_RULES.image) file = await reduzirParaEnvio(file);
  if (file.size > rule.maxMB * 1024 * 1024) throw uploadError(`Arquivo grande demais: o limite é ${rule.maxMB} MB.`);
  // A extensão vem do tipo do arquivo, não do nome: o banco só aceita jpg/png/webp/gif
  // (e áudio em podcasts/audio), e "foto.JPEG.exe" ou um nome sem ponto não passariam (AUD-55)
  const ext = UPLOAD_EXT[file.type];
  const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const bucket = window.APP_CONFIG.STORAGE_BUCKET;
  if (!(await adminEnsureAccess())) throw uploadError("Confirme o acesso ao painel pelo e-mail e envie de novo.");
  const { error } = await supabaseClient.storage
    .from(bucket)
    // Cada envio tem nome novo (data + sorteio): o arquivo nunca muda e pode ficar 1 ano em cache.
    .upload(path, file, { cacheControl: "31536000", upsert: false, contentType: file.type || undefined });
  if (error) throw error;
  return supabaseClient.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
