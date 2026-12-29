/* ============================================================
   Service worker — deixa o site abrir sem internet (PWA)
   ------------------------------------------------------------
   - Páginas, CSS e JS: tenta a rede primeiro (sempre a versão
     mais nova). Sem internet, ou se a rede passar de 3 s (sinal
     fraco), usa a cópia guardada e deixa a resposta da rede
     atualizar o cache por trás; nos 15 s seguintes os outros
     arquivos já vêm da cópia, sem esperar de novo.
   - Todas as páginas usam UMA cópia só do index.html (o conteúdo
     de cada endereço é montado pelo JS).
   - Imagens, fontes e texto da Bíblia (/data/): usa a cópia
     guardada e atualiza por trás (perguntando ao servidor se mudou,
     sem esperar os 7 dias do cache do navegador). Cada capítulo lido
     fica disponível offline.
   - Supabase, formulário e outros sites: nunca passa por aqui.
   CACHE_VERSION é carimbado pelo scripts/publicar.sh a cada versão.
   Dois caches (AUD-39):
   - CACHE_VERSION: o "esqueleto" (SHELL). Instalação tudo-ou-nada: se um
     arquivo falhar, o navegador fica com a versão anterior inteira e
     tenta de novo depois. A versão anterior só sai quando a nova está
     completa.
   - CONTEUDO: capítulos, subtítulos, imagens e fontes que a pessoa abriu.
     Sobrevive às publicações (antes, cada publicação apagava a Bíblia
     guardada). Se o formato de /data/ mudar um dia, troque -v1 por -v2.
   ============================================================ */
const CACHE_VERSION = "adbelem-v13-2026-10-11";
const CONTEUDO = "adbelem-conteudo-v1";
const CONTEUDO_MAX_IMAGENS = 150; // fora de /data/: as mais antigas saem
// Endereço antigo (…vercel.app): as páginas de lá redirecionam para o domínio
// próprio (vercel.json), menos este arquivo, para que o app instalado por lá
// receba esta versão. Nele o service worker não guarda nada: apaga as cópias,
// se desliga e recarrega as abas, que então seguem o redirect.
const ENDERECO_ANTIGO = self.location.hostname === "assembleia-de-deus-pq-artur-alvim.vercel.app";
const SHELL = [
  "/index.html",
  "/manifest.webmanifest",
  "/css/fonts.css",
  "/assets/fonts/inter-latin.woff2",
  "/assets/fonts/fraunces-latin.woff2",
  "/css/base.css",
  "/css/intro.css",
  "/css/site.css",
  "/css/podcast.css",
  "/css/extras.css",
  "/css/bible.css",
  "/css/ebd.css",
  "/css/harpa.css",
  "/css/plano.css",
  "/css/biblioteca.css",
  "/css/escuro.css",
  "/vendor/supabase.js",
  "/vendor/qrcode.js",
  "/js/intro.js",
  "/js/config.js",
  "/js/compartilhado.js",
  "/js/acoes.js",
  "/js/core.js",
  "/js/site.js",
  "/js/podcast.js",
  "/js/privacy.js",
  "/js/extras.js",
  "/js/bible.js",
  "/js/listen.js",
  "/js/ebd.js",
  "/js/harpa.js",
  "/js/plano-dados.js",
  "/js/plano.js",
  "/js/biblioteca.js",
  "/js/acessibilidade.js",
  "/js/notificacoes.js",
  "/js/main.js",
  "/data/bible/blivre/index.json",
  "/data/harpa/indice.json",
  "/assets/img/brasao.svg",
  "/assets/img/favicon-48.png",
  "/assets/img/favicon-96.png",
  "/assets/img/icon-192.png",
];

self.addEventListener("install", (event) => {
  if (ENDERECO_ANTIGO) return event.waitUntil(self.skipWaiting());
  // Tudo ou nada, e direto do servidor (cache: "reload"), não da cópia de 7 dias do navegador.
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" }))))
      // falhou: não deixa um esqueleto pela metade guardado (a versão anterior continua valendo)
      .catch((e) => caches.delete(CACHE_VERSION).then(() => Promise.reject(e)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  if (ENDERECO_ANTIGO) {
    return event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .then(() => self.registration.unregister())
        .then(() => self.clients.matchAll({ type: "window" }))
        .then((abas) => Promise.all(abas.map((a) => a.navigate(a.url).catch(() => {})))),
    );
  }
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== CONTEUDO).map((k) => caches.delete(k))))
      // Navegação começa a baixar enquanto o service worker acorda (celular simples, AUD-116).
      .then(() => self.registration.navigationPreload?.enable().catch(() => {}))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (ENDERECO_ANTIGO) return; // (ver ENDERECO_ANTIGO): tudo direto da rede
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  // Funções do servidor e pedidos com login nunca passam pelo cache.
  if (url.pathname.startsWith("/api/") || url.pathname === "/version.json" || req.headers.has("authorization")) return;
  // Configuração local (só no computador) nunca fica guardada.
  if (url.pathname.startsWith("/js/config.local")) return;
  // Scripts da própria Vercel (estatísticas de visitas, em /_vercel/ ou num caminho
  // próprio do projeto): fora de /js e /vendor, nada de cache.
  if (sameOrigin && (url.pathname.startsWith("/_vercel/") || (req.destination === "script" && !/^\/(js|vendor)\//.test(url.pathname)))) return;

  if (sameOrigin && (req.destination === "image" || req.destination === "font" || url.pathname.startsWith("/data/"))) {
    event.respondWith(cacheFirst(req, event));
  } else if (sameOrigin) {
    event.respondWith(networkFirst(req, event));
  }
  // Demais origens (Supabase, YouTube, Spotify, Maps…): o navegador cuida normalmente.
});

const NETWORK_TIMEOUT_MS = 3000;
const SHELL_KEY = "/index.html"; // a cópia única que todas as navegações gravam e leem
// Depois que um pedido passa dos 3 s, os próximos (CSS, JS da mesma página…) não
// esperam de novo: por 15 s usam a cópia na hora, e a rede atualiza por trás.
const SLOW_WINDOW_MS = 15000;
let slowUntil = 0;

async function networkFirst(req, event) {
  const cache = await caches.open(CACHE_VERSION);
  const key = req.mode === "navigate" ? SHELL_KEY : req;
  const preload = req.mode === "navigate" && event.preloadResponse ? Promise.resolve(event.preloadResponse).catch(() => null) : null;
  const network = (preload ? preload.then((r) => r || fetch(req)) : fetch(req)).then((res) => {
    // Página de erro (404, 500) não substitui a cópia boa.
    if (res.ok && res.type === "basic") cache.put(key, res.clone());
    return res;
  });
  // Mesmo depois de responder com a cópia, a rede termina e atualiza o cache.
  event.waitUntil(network.catch(() => {}));
  const wait = Date.now() < slowUntil ? 0 : NETWORK_TIMEOUT_MS;
  const late = new Promise((resolve) => setTimeout(resolve, wait, "demorou"));
  try {
    const first = await Promise.race([network, late]);
    if (first !== "demorou") return first;
    // Sinal fraco: usa a cópia guardada; sem cópia, continua esperando a rede.
    if (wait) slowUntil = Date.now() + SLOW_WINDOW_MS;
    return (await cache.match(key, { ignoreSearch: true })) || (await network);
  } catch {
    return (await cache.match(key, { ignoreSearch: true })) || Response.error();
  }
}

const NO_SHELL = new Set(SHELL.map((u) => u.split("?")[0]));

// A cópia vem do esqueleto (arquivos do SHELL) ou do conteúdo; a atualização pergunta ao
// servidor se mudou (cache: "no-cache" → 304 barato) e termina mesmo depois da resposta.
async function cacheFirst(req, event) {
  const path = new URL(req.url).pathname;
  const doShell = NO_SHELL.has(path);
  const cache = await caches.open(doShell ? CACHE_VERSION : CONTEUDO);
  const cached = (await cache.match(req)) || (doShell ? null : await (await caches.open(CACHE_VERSION)).match(req));
  const update = fetch(req, { cache: "no-cache" })
    .then(async (res) => {
      if (res.ok && res.type === "basic") {
        await cache.put(req, res.clone());
        if (!doShell && !path.startsWith("/data/")) await podar(cache);
      }
      return res;
    })
    .catch(() => null);
  event.waitUntil(update);
  return cached || (await update) || Response.error();
}

// Imagens guardadas no conteúdo: no máximo CONTEUDO_MAX_IMAGENS (a Bíblia não conta).
async function podar(cache) {
  const imagens = (await cache.keys()).filter((r) => !new URL(r.url).pathname.startsWith("/data/"));
  await Promise.all(imagens.slice(0, Math.max(0, imagens.length - CONTEUDO_MAX_IMAGENS)).map((r) => cache.delete(r)));
}

/* ---------- Notificações (js/notificacoes.js; quem envia: api/_lib/push.mjs) ---------- */
self.addEventListener("push", (event) => {
  if (ENDERECO_ANTIGO) return;
  let d = {};
  try {
    d = event.data.json();
  } catch {}
  event.waitUntil(
    self.registration.showNotification(d.titulo || "AD Belém - Pq. Artur Alvim", {
      body: d.texto || "",
      icon: "/assets/img/icon-192.png",
      lang: "pt-BR",
      tag: d.tag || undefined,
      data: { url: d.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin);
  const destino = url.origin === self.location.origin ? url.href : self.location.origin; // só páginas do site
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async (abas) => {
      // O painel aberto não é trocado de página (a equipe pode estar no meio de um texto).
      const aba = abas.find((a) => !new URL(a.url).pathname.startsWith("/admin"));
      if (!aba) return self.clients.openWindow(destino);
      await aba.focus();
      return aba.navigate(destino).catch(() => self.clients.openWindow(destino));
    }),
  );
});
