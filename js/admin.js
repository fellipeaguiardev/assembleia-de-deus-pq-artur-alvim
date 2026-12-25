/* ============================================================
   PAINEL ADMINISTRATIVO  (acesse /admin — o antigo /#admin também funciona)
   ============================================================ */
let adminAuthed = false;
let adminTab = "appearance";
let editingPodcastId = null;

const ADMIN_TABS = [
  { id: "appearance", label: "Aparência", icon: "image" },
  { id: "home", label: "Página inicial", icon: "arrow" },
  { id: "services", label: "Cultos", icon: "clock" },
  { id: "events", label: "Eventos", icon: "calendar" },
  { id: "videos", label: "Vídeos", icon: "youtube" },
  { id: "news", label: "Notícias", icon: "megaphone" },
  { id: "podcast", label: "Podcast", icon: "mic" },
  { id: "ebd", label: "EBD", icon: "school" },
  { id: "biblioteca", label: "Biblioteca", icon: "book" },
  { id: "announcements", label: "Avisos", icon: "megaphone" },
  { id: "ministries", label: "Departamentos", icon: "user" },
  { id: "about", label: "Sobre a igreja", icon: "heart" },
  { id: "firstVisit", label: "Primeira visita", icon: "user" },
  { id: "church", label: "Igreja & redes", icon: "pin" },
  { id: "donations", label: "Doações / Ofertas", icon: "heart" },
];

const adminRoot = () => document.getElementById("adminRoot");
// isAdminOpen() fica em js/core.js: o site usa antes de o painel ser carregado.

async function openAdmin() {
  const root = adminRoot();
  closeModal({ instant: true });
  toggleMobileMenu(false);
  document.body.classList.add("admin-open");
  if (typeof a11yAplicarTema === "function") a11yAplicarTema(); // o painel fica sempre claro
  root.classList.add("open");
  root.removeAttribute("aria-hidden");
  // O site por baixo sai do teclado e do leitor de tela enquanto o painel está aberto (AUD-94)
  const site = document.getElementById("siteRoot");
  if (site) site.inert = true;

  if (!adminAuthed || Date.now() - adminCheckedAt > ADMIN_RECHECK_MS) {
    const { data: s } = await supabaseClient.auth.getSession();
    if (s?.session) await adminCheckAccess();
    else adminResetAccess();
  }
  renderAdmin();
}

function closeAdminPanel({ keepHash = false } = {}) {
  const root = adminRoot();
  root.classList.remove("open");
  root.setAttribute("aria-hidden", "true");
  const site = document.getElementById("siteRoot");
  if (site) site.inert = false;
  document.body.classList.remove("admin-open");
  if (typeof a11yAplicarTema === "function") a11yAplicarTema(); // volta o tema escolhido no site
  if (!keepHash && currentRoute() === "admin") {
    history.replaceState(history.state, "", "/");
    renderSite();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

/* ---------- Acesso: senha + liberação por e-mail ----------
   A senha certa não basta: cada login precisa ser liberado no e-mail
   "Liberar acesso / Não fui eu" (api/admin-acesso.mjs). Quem garante é
   o banco: toda regra de escrita usa is_site_admin(), que só vale para
   a sessão liberada (supabase/historico/20261014_admin_acesso.sql).
   Esta tela só acompanha o andamento. */
const ADMIN_RECHECK_MS = 5 * 60 * 1000; // a liberação vence em 12 h; confere de vez em quando
let adminCheckedAt = 0;
let adminGate = null; // { state: "pendente" | "expirado" | "vencido" | "negado" | "erro", para, sentAt, msg }
let adminLoginMsg = "";
let adminPollTimer = null;
let adminPollBusy = false;

/* Papel no painel (supabase/migrations/20261207120000_biblioteca_responsavel.sql):
   "total" vê tudo; "biblioteca" (o responsável pela biblioteca) só a aba Biblioteca.
   Esconder as abas é só conforto: quem barra as outras gravações é o banco. */
let adminPapel = "total";

async function adminLerPapel() {
  let error = null;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await supabaseClient.rpc("admin_papel");
    if (!r.error) return r.data === "biblioteca" ? "biblioteca" : "total";
    error = r.error;
    if (error.code === "PGRST202") return "total"; // banco sem a migração: todos são "total"
  }
  // Sem saber o papel, mostra só a aba Biblioteca (a de menos acesso) e pede para recarregar (AUD-125, Q-20).
  console.error("Papel no painel:", error);
  showToast("Não consegui conferir suas permissões. Recarregue a página para ver todas as abas.", "error");
  return "biblioteca";
}

function adminAbas() {
  return adminPapel === "biblioteca" ? ADMIN_TABS.filter((t) => t.id === "biblioteca") : ADMIN_TABS;
}

function adminResetAccess() {
  adminPapel = "total";
  adminAuthed = false;
  adminGate = null;
  adminCheckedAt = 0;
  stopAdminPoll();
}

async function adminSessionStatus() {
  const { data: st, error } = await supabaseClient.rpc("admin_session_status");
  if (!error) return st;
  // Banco ainda sem a migração 20261014: vale a regra antiga (só a senha).
  if (error.code === "PGRST202") {
    const { data: ok, error: e2 } = await supabaseClient.rpc("is_site_admin");
    if (e2) throw e2;
    return ok === true ? "permitido" : "nao_admin";
  }
  throw error;
}

// Confere a sessão atual. request: manda o e-mail de liberação quando preciso.
async function adminCheckAccess({ request = true } = {}) {
  let st;
  try {
    st = await adminSessionStatus();
  } catch (e) {
    console.error("Erro ao conferir o acesso:", e);
    if (adminAuthed) return; // falha de rede: o banco continua protegendo as gravações
    adminGate = { state: "erro", msg: "Não foi possível conferir o acesso. Verifique a internet e tente de novo." };
    return;
  }
  adminCheckedAt = Date.now();
  if (st === "permitido") {
    const first = !adminAuthed;
    adminAuthed = true;
    adminGate = null;
    stopAdminPoll();
    if (first) {
      adminPapel = await adminLerPapel();
      if (adminPapel === "biblioteca") adminTab = "biblioteca";
      else await Promise.all([loadAdminOnlyData(), loadAdminSettings()]);
    }
    return;
  }
  adminAuthed = false;
  if (st === "nao_admin") {
    adminResetAccess();
    adminLoginMsg = "Esta conta não tem acesso ao painel.";
    await supabaseClient.auth.signOut({ scope: "local" });
    return;
  }
  if (st === "pendente") {
    adminGate = { ...adminGate, state: "pendente" };
    startAdminPoll();
    return;
  }
  stopAdminPoll();
  if (st === "negado") {
    adminGate = { state: "negado" };
    return;
  }
  // nenhum, vencido (passou de 12 h) ou expirado (o link de 20 min venceu)
  if (request && st !== "expirado") await adminRequestAccess(st);
  else adminGate = { state: st === "vencido" ? "vencido" : "expirado" };
}

async function adminRequestAccess(prev = "") {
  const { data: s } = await supabaseClient.auth.getSession();
  const jwt = s?.session?.access_token;
  if (!jwt) return adminResetAccess();
  let res = null;
  let body = {};
  try {
    res = await fetch("/api/admin-acesso", { method: "POST", headers: { Authorization: `Bearer ${jwt}` } });
    body = await res.json().catch(() => ({}));
  } catch {}
  if (res?.ok && body.status === "permitido") return adminCheckAccess({ request: false });
  if (res?.ok) {
    adminGate = { state: "pendente", para: body.para || [], sentAt: Date.now(), renovacao: prev === "vencido" };
    startAdminPoll();
    return;
  }
  if (res?.status === 423) {
    // "Não fui eu" nas últimas 6 horas: a conta está travada (AUD-05)
    adminGate = { state: "negado", msg: body.error };
    return;
  }
  if (res?.status === 403) {
    adminResetAccess();
    adminLoginMsg = body.error || "Esta conta não tem acesso ao painel.";
    await supabaseClient.auth.signOut({ scope: "local" });
    return;
  }
  adminGate = { state: "erro", msg: body.error || "Não foi possível enviar o e-mail de liberação agora. Tente de novo." };
}

function startAdminPoll() {
  if (adminPollTimer) return;
  adminPollTimer = setInterval(adminPollTick, 4000);
}

function stopAdminPoll() {
  clearInterval(adminPollTimer);
  adminPollTimer = null;
}

// Enquanto espera o "Liberar acesso", pergunta ao banco a cada 4 s.
async function adminPollTick() {
  if (adminPollBusy || document.hidden || !isAdminOpen() || adminGate?.state !== "pendente") return;
  adminPollBusy = true;
  try {
    await adminCheckAccess({ request: false });
  } finally {
    adminPollBusy = false;
  }
  if (adminAuthed) {
    renderAdmin();
    showToast("Acesso liberado. Bem-vindo ao painel!", "success");
  } else if (adminGate?.state !== "pendente") {
    renderAdmin();
  }
}

// Voltou do aplicativo de e-mail: confere na hora.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && adminGate?.state === "pendente") adminPollTick();
});

// Antes de gravar: se faz tempo que não confere, confere (a liberação vence em 12 h).
async function adminEnsureAccess() {
  if (!adminAuthed) return false;
  if (Date.now() - adminCheckedAt < ADMIN_RECHECK_MS) return true;
  await adminCheckAccess();
  if (!adminAuthed) {
    if (isAdminOpen()) renderAdmin();
    showToast("A liberação do painel venceu. Confirme de novo pelo e-mail.", "error");
  }
  return adminAuthed;
}

async function adminResendAccess(btn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  await adminRequestAccess();
  renderAdmin();
  if (adminGate?.state === "pendente") showToast("E-mail de liberação enviado.", "success");
}

async function adminRetryAccess(btn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  await adminCheckAccess();
  renderAdmin();
}

// Freio contra tentativas repetidas de senha (o Supabase também limita no servidor).
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 60000;
let loginFails = 0;
let loginLockedUntil = 0;

// Lembra o último e-mail usado neste aparelho (só para preencher o campo).
function lastAdminEmail(value) {
  try {
    if (value === undefined) return localStorage.getItem("admin-email") || "";
    localStorage.setItem("admin-email", value);
  } catch {}
  return "";
}

async function adminLogin(e) {
  e?.preventDefault();
  const emailInput = document.getElementById("adminEmail");
  const input = document.getElementById("adminPassword");
  const btn = document.getElementById("adminLoginBtn");
  const err = document.getElementById("loginError");
  const email = (emailInput?.value || "").trim().toLowerCase();
  const wait = Math.ceil((loginLockedUntil - Date.now()) / 1000);
  adminLoginMsg = "";
  if (wait > 0) {
    err.textContent = `Muitas tentativas. Aguarde ${wait} segundos.`;
    err.hidden = false;
    return;
  }
  if (!email || !input?.value) {
    err.textContent = "Digite o e-mail e a senha.";
    err.hidden = false;
    (email ? input : emailInput)?.focus();
    return;
  }
  btn.disabled = true;
  btn.classList.add("loading");
  err.hidden = true;
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password: input.value });
  if (error) {
    btn.disabled = false;
    btn.classList.remove("loading");
    console.error("Erro no login:", error.message);
    loginFails++;
    if (loginFails >= LOGIN_MAX_FAILS) {
      loginFails = 0;
      loginLockedUntil = Date.now() + LOGIN_LOCK_MS;
    }
    err.textContent = loginLockedUntil > Date.now() ? "Muitas tentativas. Aguarde 1 minuto." : "E-mail ou senha incorretos.";
    err.hidden = false;
    input.select();
    input.closest(".login-box")?.classList.add("shake");
    setTimeout(() => input.closest(".login-box")?.classList.remove("shake"), 400);
    return;
  }
  loginFails = 0;
  lastAdminEmail(email);
  adminGate = null;
  await adminCheckAccess();
  renderAdmin();
  if (adminAuthed) showToast("Bem-vindo ao painel!", "success");
}

async function adminLogout() {
  adminResetAccess();
  // Encerra a liberação desta sessão antes de sair: um token copiado deixa de
  // gravar na hora, e não só quando vence (AUD-58). Banco sem a migração: segue.
  try {
    await supabaseClient.rpc("admin_encerrar");
  } catch {}
  await supabaseClient.auth.signOut();
  await loadData();
  renderAdmin();
}

function adminLoginHTML() {
  return `
    <main class="login-screen" aria-labelledby="adminLoginTitulo">
      <form class="login-box" onsubmit="adminLogin(event)">
        <span class="login-badge">${icon("lock", 22)}</span>
        <h2 id="adminLoginTitulo">Painel administrativo</h2>
        <p>Entre com o e-mail e a senha de administrador. Depois, confirme o acesso pelo e-mail.</p>
        <label class="sr-only" for="adminEmail">E-mail</label>
        <input type="email" id="adminEmail" placeholder="E-mail" autocomplete="username" inputmode="email" value="${esc(lastAdminEmail())}" required>
        <label class="sr-only" for="adminPassword">Senha</label>
        <input type="password" id="adminPassword" placeholder="Senha" autocomplete="current-password" required>
        <p id="loginError" class="login-error" role="alert" ${adminLoginMsg ? "" : "hidden"}>${esc(adminLoginMsg)}</p>
        <button id="adminLoginBtn" class="btn btn-primary btn-block" type="submit">Entrar</button>
        <button class="btn btn-ghost btn-sm btn-block" type="button" onclick="closeAdminPanel()">Voltar ao site</button>
      </form>
    </main>`;
}

function adminGateHTML() {
  const g = adminGate;
  const sair = `<button class="btn btn-ghost btn-sm btn-block" type="button" onclick="adminLogout()">Sair</button>`;
  const box = (ic, title, body) => `
    <main class="login-screen" aria-labelledby="adminGateTitulo">
      <div class="login-box gate-box">
        <span class="login-badge">${icon(ic, 22)}</span>
        <h2 id="adminGateTitulo">${title}</h2>
        ${body}
      </div>
    </main>`;
  if (g.state === "pendente") {
    const para = g.para?.length ? `para <strong>${g.para.map(esc).join(", ")}</strong>` : "para os administradores";
    const cooldown = g.sentAt && Date.now() - g.sentAt < 30000;
    return box(
      "mail",
      "Confirme pelo e-mail",
      `<p>${g.renovacao ? "A liberação anterior venceu (ela dura 12 horas). " : ""}Enviamos um e-mail ${para}. Abra e toque em <strong>Liberar acesso</strong>: esta tela continua sozinha.</p>
      <p class="gate-wait" role="status"><span class="gate-spin" aria-hidden="true"></span>Aguardando liberação…</p>
      <p class="gate-note">O link vale por 20 minutos. Não chegou? Veja a caixa de spam.</p>
      <button id="adminResendBtn" class="btn btn-primary btn-block" type="button" onclick="adminResendAccess(this)" ${cooldown ? "disabled" : ""}>Reenviar e-mail</button>
      ${sair}`,
    );
  }
  if (g.state === "expirado" || g.state === "vencido") {
    return box(
      "mail",
      g.state === "vencido" ? "A liberação venceu" : "O link venceu",
      `<p>${g.state === "vencido" ? "O acesso liberado dura 12 horas." : "O link do e-mail vale por 20 minutos."} Peça um novo e-mail para continuar.</p>
      <button class="btn btn-primary btn-block" type="button" onclick="adminResendAccess(this)">Enviar novo e-mail</button>
      ${sair}`,
    );
  }
  if (g.state === "negado") {
    return box(
      "lock",
      "Acesso bloqueado",
      `<p>${g.msg ? esc(g.msg) : "Este acesso foi recusado no e-mail (<strong>Não fui eu</strong>). Por segurança, a conta fica 6 horas sem poder pedir outro acesso. Se não foi você, troque a senha; se foi engano, fale com o responsável pelo site."}</p>${sair}`,
    );
  }
  return box(
    "lock",
    "Não foi possível continuar",
    `<p role="alert">${esc(g.msg || "Tente de novo em instantes.")}</p>
    <button class="btn btn-primary btn-block" type="button" onclick="adminRetryAccess(this)">Tentar de novo</button>
    ${sair}`,
  );
}

function renderAdmin() {
  const el = document.getElementById("adminContent");
  if (!adminAuthed) {
    el.innerHTML = adminGate ? adminGateHTML() : adminLoginHTML();
    if (adminGate?.state === "pendente" && adminGate.sentAt) {
      const left = 30000 - (Date.now() - adminGate.sentAt);
      if (left > 0) setTimeout(() => document.getElementById("adminResendBtn")?.removeAttribute("disabled"), left);
    }
    if (!adminGate) setTimeout(() => document.getElementById(lastAdminEmail() ? "adminPassword" : "adminEmail")?.focus(), 50);
    return;
  }

  // Preserva a rolagem quando o painel é redesenhado na mesma aba.
  const main = el.querySelector(".admin-main");
  const keepScroll = main && main.dataset.tab === adminTab ? main.scrollTop : 0;

  const abas = adminAbas();
  if (pregacaoDoLink && abas.some((t) => t.id === "videos")) adminTab = "videos";
  if (!abas.some((t) => t.id === adminTab)) adminTab = abas[0].id;
  const cur = abas.find((t) => t.id === adminTab) || abas[0];
  el.innerHTML = `
    <div class="admin-shell">
      <aside class="admin-sidebar">
        <div class="admin-brand">${esc(data.church.name)}<small>Painel</small></div>
        <button class="admin-menu-btn" type="button" aria-expanded="false" aria-controls="adminMenuPanel" onclick="toggleAdminMenu()">
          ${icon(cur.icon, 18)}<span class="admin-menu-label"><small>Seção</small><span>${cur.label}</span></span>${icon("down", 18)}
        </button>
        <div class="admin-menu-panel" id="adminMenuPanel">
          <nav class="admin-nav" aria-label="Seções do painel">
            ${abas.map((t) => `<button type="button" class="admin-nav-item ${adminTab === t.id ? "active" : ""}" ${adminTab === t.id ? 'aria-current="page"' : ""} onclick="setAdminTab('${t.id}')">${icon(t.icon, 16)}<span>${t.label}</span></button>`).join("")}
          </nav>
          <div class="admin-sidebar-foot">
            <button class="btn btn-sm btn-sidebar" type="button" onclick="closeAdminPanel()">${icon("arrowBack", 15)} Ver site</button>
            <button class="btn btn-sm btn-sidebar" type="button" onclick="adminLogout()">Sair</button>
          </div>
        </div>
      </aside>
      <div class="admin-main" data-tab="${adminTab}">
        <div class="admin-content">${adminTabContent()}</div>
      </div>
    </div>`;

  const newMain = el.querySelector(".admin-main");
  newMain.scrollTop = keepScroll;
  el.querySelectorAll(".scroll-strip").forEach(setupScrollStrip);
  if (adminTab === "ministries") refreshMinistryAdminPhotos();
  irParaPregacao();
}

// Celular: as seções ficam num menu ("Seção: Biblioteca ▾") em vez da faixa lateral.
function toggleAdminMenu(force) {
  const aside = document.querySelector("#adminContent .admin-sidebar");
  if (!aside) return;
  const open = typeof force === "boolean" ? force : !aside.classList.contains("menu-open");
  aside.classList.toggle("menu-open", open);
  aside.querySelector(".admin-menu-btn")?.setAttribute("aria-expanded", String(open));
  if (open) aside.querySelector(".admin-nav-item.active")?.focus({ preventScroll: true });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.querySelector("#adminContent .admin-sidebar.menu-open")) toggleAdminMenu(false);
});
document.addEventListener("click", (e) => {
  const aside = document.querySelector("#adminContent .admin-sidebar.menu-open");
  if (aside && !aside.contains(e.target)) toggleAdminMenu(false);
});

// Faixa com rolagem lateral (sub-abas no celular): traz o item ativo para a vista e
// marca as bordas que ainda têm itens escondidos (o CSS desenha um degradê ali).
function setupScrollStrip(strip) {
  const active = strip.querySelector(".active");
  if (active && strip.scrollWidth > strip.clientWidth) {
    strip.scrollLeft = Math.max(0, active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2);
  }
  const paint = () => {
    strip.toggleAttribute("data-more-left", strip.scrollLeft > 4);
    strip.toggleAttribute("data-more-right", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 4);
  };
  paint();
  strip.addEventListener("scroll", paint, { passive: true });
}

function setAdminTab(id) {
  adminTab = adminAbas().some((t) => t.id === id) ? id : adminAbas()[0].id;
  editingPodcastId = null;
  renderAdmin();
}

function adminTabContent() {
  const tabs = {
    appearance: tabAppearance,
    home: tabHome,
    services: tabServices,
    events: tabEvents,
    videos: tabVideos,
    news: tabNews,
    podcast: tabPodcast,
    ebd: tabEbd,
    biblioteca: tabBiblioteca,
    announcements: tabAnnouncements,
    ministries: tabMinistries,
    about: tabAbout,
    firstVisit: tabFirstVisit,
    church: tabChurch,
    donations: tabDonationTypes,
  };
  return (tabs[adminTab] || (() => ""))();
}

/* Helpers de formulário */
const topbar = (title, action = "") => `<div class="admin-topbar"><h2>${title}</h2>${action}</div>`;
const field = (label, input, full = false) => `<div class="field ${full ? "full" : ""}"><label>${label}</label>${input}</div>`;
const adminEmpty = (text) => `<div class="admin-card"><div class="admin-empty">${esc(text)}</div></div>`;

function uploadRow(previewUrl, onchange, accept = "image/*", label = "Enviar do computador") {
  return `<div class="upload-row">
    ${safeUrl(previewUrl) ? `<span class="upload-preview" style="${bgImage(previewUrl)}"></span>` : `<span class="upload-preview empty">${icon("image", 18)}</span>`}
    <label class="btn btn-ghost btn-sm upload-label">${icon("image", 14)} ${label}<input type="file" accept="${accept}" hidden onchange="${onchange}"></label>
  </div>`;
}

/* Executa uma escrita no Supabase com feedback padronizado. */
// O pedido ao Supabase só sai no "await": dá para conferir a liberação antes.
async function dbWrite(promise, okMsg, errMsg = "Erro ao salvar.") {
  if (!(await adminEnsureAccess())) return null;
  const { data: result, error } = await promise;
  if (error) {
    console.error(errMsg, error);
    if (error.code !== "LOCAL_READONLY") showToast(errMsg, "error"); // só leitura: o aviso próprio já apareceu
    return null;
  }
  if (okMsg) showToast(okMsg, "success");
  return result ?? true;
}

/* ---- APARÊNCIA ---- */
function tabAppearance() {
  const t = data.theme;
  return `
    ${topbar("Aparência")}
    <div class="admin-card">
      <h3>Cores</h3>
      <div class="field-row">
        ${colorField("Primária", "primary", t.primary)}
        ${colorField("Secundária", "secondary", t.secondary)}
        ${colorField("Destaque (accent)", "accent", t.accent)}
        ${colorField("Fundo", "background", t.background)}
      </div>
      <p id="corAviso" class="login-error" role="alert" hidden></p>
      <p class="admin-note">A cor só é salva quando você fecha o seletor. Uma cor que deixa textos difíceis de ler não é aceita.</p>
      <button class="btn btn-ghost btn-sm" type="button" onclick="restaurarCoresPadrao()">Restaurar cores e fontes padrão</button>
    </div>
    <div class="admin-card">
      <h3>Tipografia (Google Fonts)</h3>
      <div class="field-row">
        ${field("Fonte dos títulos", `<input type="text" value="${esc(t.fontHeading)}" onchange="updateTheme('fontHeading', this.value)" aria-describedby="fontHint">`)}
        ${field("Fonte dos textos", `<input type="text" value="${esc(t.fontBody)}" onchange="updateTheme('fontBody', this.value)" aria-describedby="fontHint">`)}
        <p class="admin-muted field full" id="fontHint">Fraunces e Inter ficam no próprio site. Outro nome usa a fonte do aparelho de quem visita (ex.: Georgia, Arial), se ele tiver.</p>
      </div>
      <p class="admin-note">Digite o nome exato da fonte no Google Fonts (ex.: Fraunces, Inter, Playfair Display, Poppins).</p>
    </div>
    <div class="admin-card">
      <h3>Abertura do site</h3>
      <div class="field-row">
        ${field("Frase da vinheta (surge letra por letra)", `<input type="text" maxlength="60" value="${esc(t.introTagline)}" onchange="updateTheme('introTagline', this.value.trim() || defaultData.theme.introTagline)">`, true)}
      </div>
      <p class="admin-note">A vinheta completa (6 s) aparece sempre que alguém abre o site (o botão “Pular abertura” leva direto ao conteúdo). A frase nova vale a partir da próxima abertura.</p>
    </div>
    <div class="admin-card">
      <h3>Estilo</h3>
      <div class="field-row">
        ${field("Bordas arredondadas (px)", `<input type="number" min="0" max="40" value="${esc(t.radius)}" onchange="updateTheme('radius', parseInt(this.value)||0)">`)}
      </div>
    </div>`;
}

function colorField(label, key, value) {
  return field(
    label,
    `<div class="swatch-row"><input type="color" value="${esc(value)}" aria-describedby="corAviso" oninput="this.nextElementSibling.textContent=this.value" onchange="updateThemeColor('${key}', this)"><code>${esc(value)}</code></div>`,
  );
}

function updateTheme(key, value) {
  data.theme[key] = value;
  persist();
}

/* Contraste das cores do tema (WCAG: 4,5:1 para texto). Os pares são os que o site usa:
   letra branca sobre a primária e a secundária, primária e secundária como texto sobre o
   fundo, secundária sobre o destaque, texto sobre o fundo e destaque sobre o fundo escuro. */
function luminancia(hex) {
  const m = String(hex).replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 0;
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function problemasDeCor(t) {
  const pares = [
    [t.primary, "#ffffff", "letra branca sobre a Primária"],
    [t.primary, t.background, "a Primária sobre o Fundo"],
    [t.secondary, "#ffffff", "letra branca sobre a Secundária (menu e rodapé)"],
    [t.secondary, t.background, "a Secundária sobre o Fundo"],
    [t.secondary, t.accent, "a Secundária sobre o Destaque"],
    [t.text || defaultData.theme.text, t.background, "o texto sobre o Fundo"],
    [t.accent, "#0b1220", "o Destaque no tema escuro"],
  ];
  return pares.filter(([a, b]) => contraste(a, b) < 4.5).map(([, , nome]) => nome);
}

// Cor nova só entra se continuar legível (AUD-30); senão, volta a anterior e avisa.
function updateThemeColor(key, input) {
  const aviso = document.getElementById("corAviso");
  const ruins = problemasDeCor({ ...data.theme, [key]: input.value });
  if (ruins.length) {
    input.value = data.theme[key];
    input.nextElementSibling.textContent = data.theme[key];
    if (aviso) {
      aviso.textContent = `Essa cor não foi salva: deixaria difícil de ler ${ruins.join("; ")}. Escolha uma cor mais clara ou mais escura.`;
      aviso.hidden = false;
    }
    return;
  }
  if (aviso) aviso.hidden = true;
  updateTheme(key, input.value);
}

function restaurarCoresPadrao() {
  if (!confirm("Voltar às cores, fontes e bordas originais do site?")) return;
  const d = defaultData.theme;
  ["primary", "secondary", "accent", "background", "text", "radius", "fontHeading", "fontBody"].forEach((k) => (data.theme[k] = d[k]));
  persist();
  renderAdmin();
  showToast("Cores e fontes padrão restauradas", "success");
}

/* ---- PÁGINA INICIAL ---- */
function tabHome() {
  const h = data.hero;
  return `
    ${topbar("Página inicial")}
    <div class="admin-card">
      <h3>Banner principal</h3>
      <div class="field-row">
        ${field("Frase de destaque", `<input type="text" value="${esc(h.eyebrow)}" onchange="updateHero('eyebrow', this.value)">`, true)}
        ${field("Título", `<input type="text" value="${esc(h.title)}" onchange="updateHero('title', this.value)">`, true)}
        ${field("Subtítulo", `<textarea onchange="updateHero('subtitle', this.value)">${esc(h.subtitle)}</textarea>`, true)}
        ${field("Foto de fundo (opcional)", `<input type="url" value="${esc(h.image)}" onchange="updateHero('image', this.value.trim())" placeholder="Sem foto, o banner fica azul">${uploadRow(h.image, "uploadHeroImage(this)")}${safeUrl(h.image) ? `<button class="btn btn-ghost btn-sm" type="button" onclick="updateHero('image',''); renderAdmin()">Remover foto</button>` : ""}`, true)}
      </div>
      <p class="admin-note">Use uma foto real do templo ou de um culto, com autorização de quem aparece. Um véu azul é aplicado por cima para o texto continuar legível. Os botões do banner levam para “Horários dos cultos” e “Conheça a igreja”.</p>
    </div>
    <div class="admin-card">
      <h3>Seções da página inicial</h3>
      <p class="admin-note">Ative, desative ou reordene os blocos exibidos na Home.</p>
      ${data.homeSections
        .map(
          (s, i) => `
        <div class="admin-list-item ${s.enabled ? "" : "is-off"}">
          <div class="meta"><strong>${esc(s.name)}</strong></div>
          <div class="item-actions">
            <button class="icon-btn" type="button" onclick="moveSection(${i},-1)" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
            <button class="icon-btn" type="button" onclick="moveSection(${i},1)" ${i === data.homeSections.length - 1 ? "disabled" : ""} aria-label="Descer">↓</button>
            <label class="switch"><input type="checkbox" ${s.enabled ? "checked" : ""} onchange="toggleSection(${i})"><span></span></label>
          </div>
        </div>`,
        )
        .join("")}
    </div>`;
}

function updateHero(key, value) {
  data.hero[key] = value;
  persist();
}

async function uploadHeroImage(input) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando foto…");
  try {
    updateHero("image", await uploadFile(file, "hero"));
    renderAdmin();
  } catch (e) {
    console.error(e);
    showToast(e.userMessage || "Erro ao enviar a foto.", "error");
  }
}

function moveSection(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= data.homeSections.length) return;
  [data.homeSections[i], data.homeSections[j]] = [data.homeSections[j], data.homeSections[i]];
  persist({ rerenderAdmin: true });
}

function toggleSection(i) {
  data.homeSections[i].enabled = !data.homeSections[i].enabled;
  persist({ rerenderAdmin: true });
}

/* ---- CULTOS ---- */
/* Mudanças em datas especiais (data.cultosDatas, nas configurações do site): js/core.js,
   mudancasDeCulto. As que já passaram há mais de 30 dias saem ao salvar. */
const MUDANCA_TIPOS = { muda: "Muda o nome ou o horário", cancela: "Não vai ter o culto", extra: "Culto a mais neste dia" };

// O que vai na notificação desta mudança.
const mudancaMensagem = (m) => ({ titulo: mudancaDia(m), texto: capitalize(mudancaTexto(m)).slice(0, 200) });

// Já avisou no celular? m.aviso = { em, titulo, texto }: o último envio que chegou a alguém.
function mudancaAvisoHTML(m, i) {
  const msg = mudancaMensagem(m);
  const em = new Date(m.aviso?.em || NaN);
  const avisada = !isNaN(em);
  const igual = avisada && m.aviso.titulo === msg.titulo && m.aviso.texto === msg.texto;
  const quando = avisada ? `Avisado em ${spFormata(em, { day: "2-digit", month: "2-digit" })} às ${em.toLocaleTimeString("pt-BR", { timeZone: SP_FUSO, hour: "2-digit", minute: "2-digit" })}` : "";
  const situacao = igual ? quando : avisada ? "Mudou depois do aviso" : "Ainda não avisado no celular";
  return `<div class="mudanca-aviso">
              <span class="badge-inline ${igual ? "is-published" : "is-auto"}">${situacao}</span>
              <button class="btn ${igual ? "btn-ghost" : "btn-primary"} btn-sm" type="button" data-push-btn onclick="avisarMudanca(${i})">${icon("bell", 14)} ${avisada ? "Avisar de novo" : "Avisar no celular"}</button>
              ${avisada && !igual ? `<p class="field-hint">${quando}: “${esc(m.aviso.titulo)}: ${esc(m.aviso.texto)}”</p>` : ""}
            </div>`;
}

function mudancasCultoAdminHTML() {
  const lista = data.cultosDatas || [];
  const cards = lista
    .map((m, i) => {
      const doDia = (data.services || []).filter((d) => m.data && weekdayIndex(d.day) === diaSemanaISO(m.data)).flatMap((d) => (d.items || []).map((it) => ({ time: it.time, name: serviceNameOn(it, new Date(m.data + "T12:00:00")) })));
      const existe = m.tipo === "extra" || doDia.some((c) => c.time === m.culto);
      const texto = m.data && existe ? mudancaTexto(m) : "";
      const passou = m.data && m.data < SITE_SHARED.spToday();
      const situacao = !m.data
        ? "Escolha a data."
        : passou
          ? "Já passou: não aparece mais no site."
          : m.tipo !== "extra" && !doDia.length
            ? "Neste dia da semana não há culto na programação. Use “Culto a mais neste dia”."
            : !existe
              ? "Escolha qual culto."
              : !mudancaCompleta(m)
                ? m.tipo === "extra" ? "Escreva o nome do culto." : "Ainda não aparece no site: preencha o nome, o horário ou um recado."
                : `No site: “${mudancaDia(m)}: ${texto}”`;
      return `
          <div class="admin-list-item" role="group" aria-label="Mudança ${i + 1}">
            <div class="field-row compact">
              ${field("Data", `<input type="date" value="${esc(m.data)}" onchange="mudancaCultoSet(${i},'data',this.value)">`)}
              ${field("O que muda", `<select onchange="mudancaCultoSet(${i},'tipo',this.value)">${Object.entries(MUDANCA_TIPOS).map(([k, t]) => `<option value="${k}" ${m.tipo === k ? "selected" : ""}>${t}</option>`).join("")}</select>`)}
              ${m.tipo === "extra" ? "" : field("Qual culto", `<select onchange="mudancaCultoSet(${i},'culto',this.value)"><option value="">Escolha…</option>${doDia.map((c) => `<option value="${esc(c.time)}" ${m.culto === c.time ? "selected" : ""}>${esc(c.time)} · ${esc(c.name)}</option>`).join("")}</select>`)}
              ${m.tipo === "cancela" ? "" : field(m.tipo === "extra" ? "Nome do culto" : "Nome novo (vazio = o mesmo)", `<input type="text" maxlength="80" value="${esc(m.nome)}" placeholder="Ex.: Culto da Virada" onchange="mudancaCultoSet(${i},'nome',this.value)">`)}
              ${m.tipo === "cancela" ? "" : field(m.tipo === "extra" ? "Horário" : "Horário novo (vazio = o mesmo)", `<input type="time" value="${esc(m.hora)}" ${m.confirmar ? "disabled" : ""} onchange="mudancaCultoSet(${i},'hora',this.value)">`)}
              ${m.tipo === "cancela" ? "" : `<label class="check"><input type="checkbox" ${m.confirmar ? "checked" : ""} onchange="mudancaCultoSet(${i},'confirmar',this.checked)"> Horário a confirmar</label>`}
              ${field("Recado (opcional)", `<input type="text" maxlength="160" value="${esc(m.recado)}" placeholder="Ex.: Traga um prato para a ceia." onchange="mudancaCultoSet(${i},'recado',this.value)">`)}
            </div>
            <button class="icon-btn" type="button" onclick="mudancaCultoRemover(${i})" aria-label="Excluir mudança ${i + 1}">🗑️</button>
            <p class="field-hint mudanca-previa">${esc(situacao)}</p>
            ${texto && !passou && mudancaCompleta(m) ? mudancaAvisoHTML(m, i) : ""}
          </div>`;
    })
    .join("");
  return `
      <div class="admin-card" id="mudancasCulto">
        <div class="admin-card-head"><h3>Mudanças em datas especiais</h3></div>
        <p class="field-hint">Para um dia só, sem mexer na programação da semana. Ex.: dia 31 tem Culto da Virada, ou na quinta o culto acaba mais cedo. O site avisa na página inicial nos 7 dias antes e volta ao normal sozinho.</p>
        ${cards}
        <button class="btn btn-ghost btn-sm" type="button" onclick="mudancaCultoAdicionar()">+ Adicionar data</button>
      </div>`;
}

function mudancaCultoAdicionar() {
  data.cultosDatas = [...(data.cultosDatas || []), { id: crypto.randomUUID(), data: "", tipo: "muda", culto: "", nome: "", hora: "", confirmar: false, recado: "" }];
  renderAdmin(); // só grava quando a pessoa preencher algo
  document.querySelector("#mudancasCulto .admin-list-item:last-of-type input")?.focus();
}

function mudancaCultoSet(i, key, val) {
  const m = { ...data.cultosDatas[i], [key]: typeof val === "boolean" ? val : String(val).trim() };
  if (key === "data" || key === "tipo") {
    // um culto só naquele dia da semana: já escolhe
    const doDia = (data.services || []).filter((d) => m.data && weekdayIndex(d.day) === diaSemanaISO(m.data)).flatMap((d) => d.items || []);
    if (m.tipo === "extra") m.culto = "";
    else if (!doDia.some((it) => it.time === m.culto)) m.culto = doDia.length === 1 ? doDia[0].time : "";
  }
  const limite = somaDiasISO(SITE_SHARED.spToday(), -30);
  data.cultosDatas = data.cultosDatas.map((x, k) => (k === i ? m : x)).filter((x) => x === m || !x.data || x.data >= limite);
  persist({ rerenderAdmin: true });
}

function mudancaCultoRemover(i) {
  if (!confirm("Excluir esta mudança? O culto volta ao normal nesse dia.")) return;
  data.cultosDatas = data.cultosDatas.filter((_, k) => k !== i);
  persist({ rerenderAdmin: true });
}

function tabServices() {
  return `
    ${topbar("Horários dos cultos", `<button class="btn btn-primary btn-sm" type="button" onclick="addServiceDay()">+ Adicionar dia</button>`)}
    <p class="admin-note">Use o nome do dia da semana (Domingo, Segunda, Terça…). O site usa esses horários para mostrar o próximo culto na página inicial.</p>
    ${mudancasCultoAdminHTML()}
    ${
      data.services.length
        ? data.services
            .map(
              (d, di) => `
      <div class="admin-card">
        <div class="admin-card-head">
          <input type="text" class="inline-title" value="${esc(d.day)}" aria-label="Dia" onchange="updateServiceDay(${di},'day',this.value)">
          <button class="icon-btn" type="button" onclick="removeServiceDay(${di})" aria-label="Excluir dia">🗑️</button>
        </div>
        ${(d.items || [])
          .map(
            (it, ii) => `
          <div class="admin-list-item">
            <div class="field-row compact">
              ${field("Horário", `<input type="time" value="${esc(it.time)}" onchange="updateServiceItem(${di},${ii},'time',this.value)">`)}
              ${field("Nome do culto", `<input type="text" value="${esc(it.name)}" onchange="updateServiceItem(${di},${ii},'name',this.value)">`)}
              ${field("Muda numa semana do mês?", `<select onchange="updateServiceMonthly(${di},${ii},'week',this.value)">
                <option value="">Não muda</option>
                ${[1, 2, 3, 4, 5].map((w) => `<option value="${w}" ${Number(it.monthly?.week) === w ? "selected" : ""}>No ${esc(nthWeekdayLabel(w, d.day))} do mês</option>`).join("")}
              </select>`)}
              ${it.monthly?.week ? field("Nessa semana vira", `<input type="text" value="${esc(it.monthly?.name || "")}" placeholder="Ex.: Ceia do Senhor" onchange="updateServiceMonthly(${di},${ii},'name',this.value)">`) : ""}
              ${it.monthly?.week ? field(isEbdService(it.name) ? "A lição vai para" : "O conteúdo normal vai para", `<select onchange="updateServiceMonthly(${di},${ii},'moveTo',this.value)">
                <option value="">Não vai para outro culto</option>
                ${data.services
                  .flatMap((d2) => (d2.items || []).filter((x) => x !== it).map((x) => ({ day: d2.day, time: x.time, name: x.name })))
                  .map((o) => `<option value="${esc(o.day + "|" + o.time)}" ${it.monthly?.moveTo?.day === o.day && it.monthly?.moveTo?.time === o.time ? "selected" : ""}>${esc(o.day)} seguinte · ${esc(o.time)} · ${esc(o.name)}</option>`)
                  .join("")}
              </select>`) : ""}
            </div>
            <button class="icon-btn" type="button" onclick="removeServiceItem(${di},${ii})" aria-label="Excluir horário">🗑️</button>
          </div>`,
          )
          .join("")}
        <button class="btn btn-ghost btn-sm" type="button" onclick="addServiceItem(${di})">+ Adicionar horário</button>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhum dia cadastrado.")
    }`;
}

async function syncService(service) {
  const payload = { day: service.day, items: service.items };
  if (service.id) payload.id = service.id;
  const saved = await dbWrite(db("services").upsert(payload).select().single(), "Alteração salva!", "Erro ao salvar culto.");
  if (saved?.id) service.id = saved.id;
  renderSite();
  return saved;
}

async function addServiceDay() {
  const created = await dbWrite(db("services").insert({ day: "Novo dia", items: [] }).select().single(), "Dia adicionado!", "Erro ao adicionar dia.");
  if (!created) return;
  data.services.push(mapService(created));
  renderAdmin();
  renderSite();
}

async function removeServiceDay(i) {
  const serv = data.services[i];
  if (!serv || !confirm(`Deseja realmente excluir "${serv.day}"?`)) return;
  if (!(await dbWrite(db("services").delete().eq("id", serv.id), "Dia excluído!", "Erro ao excluir."))) return;
  data.services.splice(i, 1);
  renderAdmin();
  renderSite();
}

function updateServiceDay(i, key, val) {
  data.services[i][key] = val;
  syncService(data.services[i]);
}

async function addServiceItem(di) {
  data.services[di].items.push({ time: "19:00", name: "Novo culto" });
  await syncService(data.services[di]);
  renderAdmin();
}

async function removeServiceItem(di, ii) {
  data.services[di].items.splice(ii, 1);
  await syncService(data.services[di]);
  renderAdmin();
}

function updateServiceItem(di, ii, key, val) {
  data.services[di].items[ii][key] = val;
  syncService(data.services[di]);
}

// Troca mensal de um horário (ex.: 3º domingo → Ceia do Senhor).
function updateServiceMonthly(di, ii, key, val) {
  const it = data.services[di].items[ii];
  const m = { week: "", name: "", ...(it.monthly || {}) };
  if (key === "moveTo") {
    const [day, time] = val ? val.split("|") : [];
    if (day) m.moveTo = { day, time };
    else delete m.moveTo;
  } else m[key] = key === "week" ? (val ? Number(val) : "") : val.trim();
  if (!m.week) delete it.monthly;
  else it.monthly = m;
  syncService(data.services[di]);
  if (key === "week") renderAdmin();
}

/* ---- EVENTOS ---- */
function tabEvents() {
  return `
    ${topbar(
      "Eventos",
      `<div class="item-actions">
        <label class="btn btn-ghost btn-sm upload-label" data-cartaz-btn>${icon("image", 15)} Novo evento pela imagem<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange="novoEventoPelaImagem(this)"></label>
        <button class="btn btn-ghost btn-sm" type="button" data-cartaz-btn onclick="abrirEventoPeloTexto()">${icon("megaphone", 15)} Novo evento pelo texto</button>
        <button class="btn btn-primary btn-sm" type="button" onclick="addEvent()">+ Novo evento</button>
      </div>`,
    )}
    <p class="admin-note">Envie o cartaz do evento, ou cole a mensagem de divulgação (a do WhatsApp, por exemplo), e o site preenche os campos sozinho (leitura pelo Gemini, do Google). Pelo texto, o site também cria a <strong>arte do evento</strong> com o brasão. O evento é criado <strong>desativado</strong>: confira tudo e marque <strong>Ativo</strong> para aparecer no site. Em qualquer evento, <strong>Gerar arte</strong> faz uma imagem nova com os dados atuais.</p>
    ${
      data.events.length
        ? data.events
            .map(
              (ev, i) => `
      <div class="admin-card" id="evento-${esc(ev.id)}">
        ${avisoCartazHTML(ev)}
        <div class="field-row">
          ${field("Nome", `<input type="text" value="${esc(ev.name)}" onchange="updateEvent(${i},'name',this.value)">`, true)}
          ${field("Data", `<input type="date" value="${esc(ev.date)}" onchange="updateEvent(${i},'date',this.value)">`)}
          ${field("Horário", `<input type="time" value="${esc(ev.time)}" onchange="updateEvent(${i},'time',this.value)">`)}
          ${field("Categoria", `<input type="text" value="${esc(ev.category)}" onchange="updateEvent(${i},'category',this.value)">`)}
          ${field("Local", `<input type="text" value="${esc(ev.location)}" onchange="updateEvent(${i},'location',this.value)">`)}
          ${field("Endereço", `<input type="text" value="${esc(ev.address)}" onchange="updateEvent(${i},'address',this.value)">`, true)}
          ${field("Descrição", `<textarea onchange="updateEvent(${i},'description',this.value)">${esc(ev.description)}</textarea>`, true)}
          ${field("Imagem", `<input type="url" value="${esc(ev.image)}" onchange="updateEvent(${i},'image',this.value)" placeholder="Cole o link ou envie abaixo">${uploadRow(ev.image, `handleImageUpload(this, ${i})`)}`, true)}
          ${field("Link de inscrição", `<input type="url" value="${esc(ev.link)}" onchange="updateEvent(${i},'link',this.value)">`)}
          ${field("Link do Google Maps", `<input type="url" value="${esc(ev.mapsUrl)}" onchange="updateEvent(${i},'mapsUrl',this.value)">`)}
        </div>
        <div class="admin-card-foot">
          <label class="check"><input type="checkbox" ${ev.active !== false ? "checked" : ""} onchange="updateEvent(${i},'active',this.checked)"> Ativo</label>
          ${safeUrl(ev.image) ? `<button class="btn btn-ghost btn-sm" type="button" data-cartaz-btn onclick="preencherPeloCartaz(${i})">${icon("image", 14)} Preencher pelo cartaz</button>` : ""}
          <button class="btn btn-ghost btn-sm" type="button" data-cartaz-btn onclick="gerarArteDoEvento(${i})">${icon("image", 14)} Gerar arte</button>
          <button class="btn btn-danger btn-sm" type="button" onclick="removeEvent(${i})">Excluir evento</button>
        </div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhum evento cadastrado.")
    }`;
}

async function addEvent() {
  const created = await dbWrite(
    db("events")
      .insert({ name: "Novo evento", date: localISO(), time: "19:00", location: "", address: "", description: "", image: "", category: "Culto", link: "", maps_url: "", active: true })
      .select()
      .single(),
    "Evento criado!",
    "Erro ao criar evento.",
  );
  if (!created) return;
  data.events.unshift(mapEvent(created));
  renderAdmin();
  renderSite();
}

async function removeEvent(i) {
  const ev = data.events[i];
  if (!ev || !confirm(`Deseja realmente excluir "${ev.name}"?`)) return;
  if (!(await dbWrite(db("events").delete().eq("id", ev.id), "Evento excluído!", "Erro ao excluir evento."))) return;
  data.events.splice(i, 1);
  renderAdmin();
  renderSite();
}

async function updateEvent(i, key, val) {
  const ev = data.events[i];
  if (!ev) return;
  ev[key] = val;
  const column = key === "mapsUrl" ? "maps_url" : key;
  if (await dbWrite(db("events").update({ [column]: val === "" && key === "date" ? null : val }).eq("id", ev.id), "Alteração salva!", "Erro ao salvar alteração.")) {
    renderSite();
  }
}

async function handleImageUpload(input, eventIndex) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando imagem…");
  try {
    const url = await uploadFile(file, "eventos");
    await updateEvent(eventIndex, "image", url);
    renderAdmin();
  } catch (e) {
    console.error("Erro ao enviar imagem:", e);
    showToast(e.userMessage || "Erro ao enviar imagem.", "error");
  }
}

/* ---- EVENTOS: preencher pelo cartaz (api/evento-da-imagem.mjs) ----
   A imagem é reduzida aqui (lado maior até 1600 px, JPEG) e vai para a função,
   que pergunta ao Gemini. Evento novo nasce DESATIVADO; num evento que já
   existe, a equipe vê o que vai mudar e confirma. A IA pode errar. */
let lendoCartaz = false;
let cartazLido = null; // { id, avisos, erro }: aviso no cartão do último evento lido

const mapsDoEndereco = (endereco) => (endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}` : "");

function avisoCartazHTML(ev) {
  if (!cartazLido || String(cartazLido.id) !== String(ev.id)) return "";
  if (cartazLido.erro)
    return `<p class="admin-note admin-warn" role="status">${icon("x", 14)}<span>Não deu para ler o cartaz: ${esc(cartazLido.erro)} O evento ficou com a imagem; preencha os campos à mão.</span></p>`;
  const avisos = cartazLido.avisos?.length ? `<br>${cartazLido.avisos.map((a) => `• ${esc(a)}`).join("<br>")}` : "";
  const como = cartazLido.origem === "texto" ? `Preenchido pela mensagem${cartazLido.semArte ? " (a arte não saiu: toque em Gerar arte)" : ", com a arte gerada"}.` : "Preenchido pelo cartaz.";
  return `<p class="admin-note admin-ok" role="status">${icon("check", 15)}<span><strong>${como}</strong> Confira tudo${ev.active === false ? " e marque <strong>Ativo</strong> para aparecer no site" : ""}.${avisos}</span></p>`;
}

function marcarBotoesCartaz(ocupado) {
  document.querySelectorAll("[data-cartaz-btn]").forEach((b) => {
    b.classList.toggle("is-busy", ocupado);
    b.setAttribute("aria-busy", String(ocupado));
    b.querySelectorAll("input").forEach((x) => (x.disabled = ocupado));
    if (b.tagName === "BUTTON") b.disabled = ocupado;
  });
}

// Uma função só para reduzir foto no painel (cartaz e capa da biblioteca): JPEG com o lado maior
// até "lado" px e fundo branco no lugar do transparente (AUD-125, Q-21).
async function jpegReduzido(blob, lado, qualidade = 0.86) {
  const bmp = await createImageBitmap(blob);
  const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * escala));
  const h = Math.max(1, Math.round(bmp.height * escala));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#fff"; // PNG transparente vira fundo branco
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const jpg = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", qualidade));
  if (!jpg) throw new Error("imagem");
  return jpg;
}

async function reduzirImagem(blob, lado = 1600) {
  const jpg = await jpegReduzido(blob, lado);
  const imagem = await new Promise((ok, falha) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(",")[1] || "");
    fr.onerror = falha;
    fr.readAsDataURL(jpg);
  });
  return { imagem, tipo: "image/jpeg" };
}

async function lerCartazNoServidor(blob, texto, para = "evento") {
  let corpo;
  if (texto) corpo = { texto };
  else
    try {
      corpo = await reduzirImagem(blob);
    } catch {
      throw Object.assign(new Error("imagem"), { userMessage: "não consegui abrir essa imagem (use JPG, PNG ou WEBP)." });
    }
  if (para !== "evento") corpo.para = para;
  const { data: s } = await supabaseClient.auth.getSession();
  let res;
  try {
    res = await fetch("/api/evento-da-imagem", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.session?.access_token || ""}` },
      body: JSON.stringify(corpo),
    });
  } catch {
    throw Object.assign(new Error("rede"), { userMessage: "sem conexão com o site agora." });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.campos) throw Object.assign(new Error(body.error || body.message || `HTTP ${res.status}`), { userMessage: body.error || body.message || "tente de novo em instantes." });
  return body.campos;
}

function rolarAteEvento(id) {
  requestAnimationFrame(() => document.getElementById(`evento-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

async function novoEventoPelaImagem(input) {
  const file = input.files?.[0];
  input.value = "";
  if (!file || lendoCartaz) return;
  if (!UPLOAD_RULES.image.types.includes(file.type)) return showToast(`Arquivo inválido: envie uma ${UPLOAD_RULES.image.label}.`, "error");
  if (!(await adminEnsureAccess())) return;
  lendoCartaz = true;
  marcarBotoesCartaz(true);
  showToast("Lendo o cartaz… pode levar até 1 minuto.");
  try {
    // envio da imagem e leitura ao mesmo tempo; se só a leitura falhar, o evento sai com a imagem
    const [url, leitura] = await Promise.all([
      uploadFile(file, "eventos"),
      lerCartazNoServidor(file).then(
        (campos) => ({ campos }),
        (erro) => ({ erro }),
      ),
    ]);
    const c = leitura.campos || {};
    const created = await dbWrite(
      db("events")
        .insert({
          name: c.nome || "Novo evento",
          date: c.data || localISO(),
          time: c.horario || "19:00",
          category: c.categoria || "Culto",
          location: c.local || "",
          address: c.endereco || "",
          description: c.descricao || "",
          image: url,
          link: c.link || "",
          maps_url: mapsDoEndereco(c.endereco),
          active: false,
        })
        .select()
        .single(),
      null,
      "Erro ao criar evento.",
    );
    if (!created) return;
    data.events.unshift(mapEvent(created));
    cartazLido = { id: created.id, avisos: c.avisos || [], erro: leitura.erro ? leitura.erro.userMessage || "tente de novo." : "" };
    renderAdmin();
    renderSite();
    rolarAteEvento(created.id);
    if (leitura.erro) showToast("Evento criado só com a imagem: não deu para ler o cartaz.", "error");
    else showToast("Evento criado pelo cartaz! Confira e marque Ativo.", "success");
  } catch (e) {
    console.error("Novo evento pela imagem:", e);
    showToast(e.userMessage || "Erro ao enviar a imagem.", "error");
  } finally {
    lendoCartaz = false;
    marcarBotoesCartaz(false);
  }
}

/* ---- EVENTOS: pelo texto (mensagem do WhatsApp) e arte gerada (POST /api/imagem) ----
   A mensagem vai para a mesma leitura do cartaz (api/evento-da-imagem.mjs, com
   { texto }). A arte é desenhada pelo site com o brasão e os dados do evento
   (sem IA no desenho: o texto sai sempre certo) e vai para o armazenamento
   como a imagem do evento. */
function abrirEventoPeloTexto() {
  if (lendoCartaz) return;
  openModal(
    `<div class="modal-pad">
      <span class="eyebrow">Eventos</span>
      <h3>Novo evento pelo texto</h3>
      <p class="admin-note">Cole a mensagem de divulgação (a que foi para o grupo do WhatsApp, por exemplo). O site preenche o evento e cria a arte com o brasão. Ele nasce <strong>desativado</strong> para você conferir.</p>
      <label class="sr-only" for="eventoTexto">Mensagem do evento</label>
      <textarea id="eventoTexto" rows="8" maxlength="4000" style="width:100%;margin-top:12px" placeholder="Ex.: A paz do Senhor! Sábado, dia 22, às 19h30, teremos o Culto de Jovens com o cantor…"></textarea>
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-ghost btn-sm" type="button" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary btn-sm" type="button" data-cartaz-btn onclick="criarEventoPeloTexto()">Criar evento</button>
      </div>
    </div>`,
    { label: "Novo evento pelo texto" },
  );
  setTimeout(() => document.getElementById("eventoTexto")?.focus(), 60);
}

// Pede a arte ao servidor e envia para o armazenamento; devolve o endereço da imagem.
async function gerarArteNoServidor(campos) {
  const { data: s } = await supabaseClient.auth.getSession();
  let res;
  try {
    res = await fetch("/api/imagem", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.session?.access_token || ""}` },
      body: JSON.stringify(campos),
    });
  } catch {
    throw Object.assign(new Error("rede"), { userMessage: "Sem conexão com o site agora." });
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { userMessage: body.error || "Não deu para gerar a arte agora." });
  }
  const blob = await res.blob();
  return uploadFile(new File([blob], "arte-evento.jpg", { type: "image/jpeg" }), "eventos");
}

async function criarEventoPeloTexto() {
  const texto = (document.getElementById("eventoTexto")?.value || "").trim();
  if (texto.length < 10) return showToast("Cole a mensagem do evento (pelo menos uma frase).", "error");
  if (lendoCartaz) return;
  if (!(await adminEnsureAccess())) return;
  lendoCartaz = true;
  marcarBotoesCartaz(true);
  showToast("Lendo a mensagem… pode levar até 1 minuto.");
  try {
    const c = await lerCartazNoServidor(null, texto);
    if (!c.nome) throw Object.assign(new Error("vazio"), { userMessage: c.avisos?.[0] || "Não achei um evento nessa mensagem. Confira o texto." });
    closeModal({ instant: true });
    const campos = { nome: c.nome, data: c.data || localISO(), hora: c.horario || "", local: c.local || "", categoria: c.categoria || "" };
    let url = "";
    try {
      showToast("Criando a arte do evento…");
      url = await gerarArteNoServidor(campos);
    } catch (e) {
      console.error("Arte do evento:", e);
    }
    const created = await dbWrite(
      db("events")
        .insert({
          name: c.nome,
          date: campos.data,
          time: c.horario || "19:00",
          category: c.categoria || "Culto",
          location: c.local || "",
          address: c.endereco || "",
          description: c.descricao || "",
          image: url,
          link: c.link || "",
          maps_url: mapsDoEndereco(c.endereco),
          active: false,
        })
        .select()
        .single(),
      null,
      "Erro ao criar evento.",
    );
    if (!created) return;
    data.events.unshift(mapEvent(created));
    cartazLido = { id: created.id, avisos: c.avisos || [], erro: "", origem: "texto", semArte: !url };
    renderAdmin();
    renderSite();
    rolarAteEvento(created.id);
    showToast(url ? "Evento criado pela mensagem, com a arte! Confira e marque Ativo." : "Evento criado pela mensagem (sem arte: toque em Gerar arte).", url ? "success" : "info");
  } catch (e) {
    console.error("Novo evento pelo texto:", e);
    showToast(e.userMessage ? (/^[A-ZÁÉÍÓÚ]/.test(e.userMessage) ? e.userMessage : `Não deu para ler a mensagem: ${e.userMessage}`) : "Não deu para ler a mensagem agora.", "error");
  } finally {
    lendoCartaz = false;
    marcarBotoesCartaz(false);
  }
}

async function gerarArteDoEvento(i) {
  const ev = data.events[i];
  if (!ev || lendoCartaz) return;
  if (!String(ev.name || "").trim()) return showToast("Dê um nome ao evento antes de gerar a arte.", "error");
  if (safeUrl(ev.image) && !confirm("Trocar a imagem atual deste evento pela arte gerada com o nome, a data e o local?")) return;
  if (!(await adminEnsureAccess())) return;
  lendoCartaz = true;
  marcarBotoesCartaz(true);
  showToast("Criando a arte do evento…");
  try {
    const url = await gerarArteNoServidor({ nome: ev.name, data: ev.date, hora: ev.time, local: ev.location, categoria: ev.category });
    await updateEvent(i, "image", url);
    renderAdmin();
    showToast("Arte criada e colocada no evento!", "success");
  } catch (e) {
    console.error("Gerar arte:", e);
    showToast(e.userMessage || "Não deu para gerar a arte agora.", "error");
  } finally {
    lendoCartaz = false;
    marcarBotoesCartaz(false);
  }
}

const CAMPOS_DO_CARTAZ = [
  ["name", "nome", "Nome"],
  ["date", "data", "Data"],
  ["time", "horario", "Horário"],
  ["category", "categoria", "Categoria"],
  ["location", "local", "Local"],
  ["address", "endereco", "Endereço"],
  ["description", "descricao", "Descrição"],
  ["link", "link", "Link de inscrição"],
];

async function preencherPeloCartaz(i) {
  const ev = data.events[i];
  if (!ev || !safeUrl(ev.image) || lendoCartaz) return;
  if (!(await adminEnsureAccess())) return;
  lendoCartaz = true;
  marcarBotoesCartaz(true);
  showToast("Lendo o cartaz… pode levar até 1 minuto.");
  try {
    let blob;
    try {
      const r = await fetch(ev.image);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      blob = await r.blob();
    } catch {
      throw Object.assign(new Error("imagem"), { userMessage: "Não deu para abrir a imagem desse evento. Envie o cartaz de novo em “Enviar do computador”." });
    }
    const c = await lerCartazNoServidor(blob);
    const mudancas = {};
    const linhas = [];
    for (const [coluna, chave, rotulo] of CAMPOS_DO_CARTAZ) {
      const novo = c[chave];
      if (novo && novo !== ev[coluna]) {
        mudancas[coluna] = novo;
        linhas.push(`${rotulo}: ${novo.length > 70 ? novo.slice(0, 70) + "…" : novo}`);
      }
    }
    const maps = mapsDoEndereco(c.endereco);
    if (maps && !ev.mapsUrl) mudancas.maps_url = maps;
    if (!linhas.length) {
      cartazLido = { id: ev.id, avisos: c.avisos || [], erro: "" };
      renderAdmin();
      return showToast("O cartaz não trouxe nada diferente do que já está preenchido.");
    }
    if (!confirm(`Trocar estes campos pelo que está no cartaz?\n\n${linhas.join("\n")}`)) return;
    if (!(await dbWrite(db("events").update(mudancas).eq("id", ev.id), "Evento preenchido pelo cartaz!", "Erro ao salvar."))) return;
    Object.assign(ev, mapEvent({ ...ev, ...mudancas }));
    cartazLido = { id: ev.id, avisos: c.avisos || [], erro: "" };
    renderAdmin();
    renderSite();
    rolarAteEvento(ev.id);
  } catch (e) {
    console.error("Preencher pelo cartaz:", e);
    showToast(e.userMessage ? (/^[A-ZÁÉÍÓÚ]/.test(e.userMessage) ? e.userMessage : `Não deu para ler o cartaz: ${e.userMessage}`) : "Não deu para ler o cartaz agora.", "error");
  } finally {
    lendoCartaz = false;
    marcarBotoesCartaz(false);
  }
}

/* ---- VÍDEOS: pregação em áudio no podcast ----
   Tabela public.pregacoes (supabase/migrations/20261123120000_pregacao_audio.sql).
   O programa do computador (scripts/pregacao/rodar.mjs) acha a pregação das
   lives novas com o Gemini, gera o MP3 e publica no podcast. Aqui a equipe vê
   a situação de cada live e corrige o que o Gemini não soube (pregador, tema,
   texto, início e fim). "Gerar o áudio" põe na fila: o computador gera na
   próxima rodada (de hora em hora).
   "Achar a pregação" (POST /api/rotina/pregacao) pede ao Gemini na hora e
   preenche os campos; só grava quando a equipe toca em "Gerar o áudio". */
const pregacoes = {}; // id do vídeo → { carregando } | { erro } | resultado do Gemini
let pregRows = null; // id do vídeo → linha de public.pregacoes (null: ainda não leu)
let pregSemTabela = false;
let pregLidas = false; // a leitura da tabela terminou

// O e-mail abre o painel direto na live: /admin?pregacao=<id do vídeo> (api/_lib/rotina.mjs).
// Vale uma vez: depois de chegar lá, o endereço volta a ser /admin.
let pregacaoDoLink = /^[\w-]{11}$/.exec(new URLSearchParams(location.search).get("pregacao") || "")?.[0] || "";
function irParaPregacao() {
  if (!pregacaoDoLink || !pregLidas || adminTab !== "videos") return;
  const alvo = document.getElementById(`video-${pregacaoDoLink}`);
  pregacaoDoLink = "";
  history.replaceState(history.state, "", "/admin");
  if (!alvo) return showToast("Não achei essa live no painel.", "error");
  requestAnimationFrame(() => {
    (alvo.querySelector(".pregacao-box") || alvo).scrollIntoView({ block: "start" });
    alvo.querySelector(".pregacao-box input, input")?.focus({ preventScroll: true });
  });
}

/* Resumo da pregação (pregacoes.resumo, migration 20261222160000): o Gemini escreve, a
   equipe corrige aqui, e o banco copia para o episódio. No painel, uma linha por item. */
const pregTemResumo = () => Object.values(pregRows || {}).some((r) => "resumo" in r);
const linhasDe = (txt, max, n) => String(txt || "").split("\n").map((x) => x.trim().slice(0, n)).filter(Boolean).slice(0, max);
function lerResumoForm(i) {
  const v = (k) => document.getElementById(`preg-${k}-${i}`)?.value ?? "";
  const texto = v("resumo").replace(/\s+/g, " ").trim().slice(0, 1500);
  return texto ? { texto, versiculos: linhasDe(v("versiculos"), 8, 60), perguntas: linhasDe(v("perguntas"), 5, 240) } : null;
}
const resumoIgual = (a, b) => ["texto", "versiculos", "perguntas"].every((k) => JSON.stringify(a?.[k] || "") === JSON.stringify(b?.[k] || ""));
function resumoPregacaoHTML(i, r) {
  if (!pregTemResumo()) return "";
  return `<details class="preg-resumo" ${r?.texto ? "open" : ""}>
        <summary>Resumo para o site ${r?.texto ? "" : "(vazio)"}</summary>
        <p class="field-hint">Escrito pelo Gemini a partir da pregação: leia antes de publicar. Aparece quando alguém abre o episódio. Apague o texto para não mostrar.</p>
        ${field("Resumo", `<textarea id="preg-resumo-${i}" rows="5" maxlength="1500">${esc(r?.texto || "")}</textarea>`, true)}
        ${field("Versículos citados (um por linha)", `<textarea id="preg-versiculos-${i}" rows="3" placeholder="Isaías 64:8">${esc((r?.versiculos || []).join("\n"))}</textarea>`, true)}
        ${field("Perguntas para conversar em família (uma por linha)", `<textarea id="preg-perguntas-${i}" rows="3">${esc((r?.perguntas || []).join("\n"))}</textarea>`, true)}
      </details>`;
}

async function carregarPregacoes() {
  if (pregRows) return;
  pregRows = {};
  const { data: rows, error } = await db("pregacoes").select("*");
  if (error) {
    pregSemTabela = /pregacoes|PGRST205|42P01/.test(`${error.code} ${error.message}`);
    if (!pregSemTabela) console.error("pregacoes:", error);
  } else {
    for (const r of rows || []) pregRows[r.video_id] = r;
    limparAudiosAntigos(rows || []);
  }
  pregLidas = true;
  if (adminTab === "videos") renderAdmin();
}

// MP3 trocados ("Gerar o áudio" de novo): o programa não pode apagar; o painel apaga.
async function limparAudiosAntigos(rows) {
  for (const r of rows.filter((x) => x.lixo?.length)) {
    const nomes = r.lixo.filter((n) => /^pregacoes\/[\w-]+\.mp3$/.test(n));
    const { error } = nomes.length ? await supabaseClient.storage.from("images").remove(nomes) : { error: null };
    if (!error) await db("pregacoes").update({ lixo: [] }).eq("video_id", r.video_id);
  }
}

const hmsDe = (seg) => `${Math.floor(seg / 3600)}:${String(Math.floor((seg % 3600) / 60)).padStart(2, "0")}:${String(Math.floor(seg % 60)).padStart(2, "0")}`;
// "1:22:10", "82:10" ou "4930" → segundos; "" → null; inválido → NaN
function lerHms(txt) {
  const t = String(txt || "").trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const p = t.split(":").map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
  if (p.length < 2 || p.length > 3 || p.some(Number.isNaN)) return NaN;
  const [h, m, s] = p.length === 3 ? p : [0, ...p];
  if (s > 59 || (p.length === 3 && m > 59)) return NaN;
  return h * 3600 + m * 60 + s;
}

const PREG_SITUACAO = {
  fila: ["clock", "", "Na fila: o computador gera o áudio na próxima rodada (de hora em hora, com ele ligado)."],
  pronta: ["check", "admin-ok", "No podcast em áudio."],
  conferir: ["mic", "admin-warn", "Confira: o Gemini não teve certeza (ou não achou pregação). Corrija se precisar e toque em “Gerar o áudio”."],
  erro: ["x", "admin-warn", "O áudio não saiu."],
  ignorar: ["x", "", "Não publicada (marcada para não ir ao podcast)."],
  arquivada: ["clock", "", "Saiu do podcast sozinha (culto com mais de 3 meses) e o áudio foi apagado. Para trazer de volta, toque em “Gerar o áudio”."],
};

/* ---- Pregação em trechos (culto em várias partes; Fase 2) ----
   A pregação de um culto em partes fica na linha da Parte 1 (pregacoes.video_id)
   e pode ter um trecho em cada parte (pregacoes.trechos [{video,inicio,fim}]).
   O áudio junta os trechos na ordem da lista. */
const pregRascunho = {}; // id da Parte 1 → { trechos: [{ video, ini, fim }] em texto, pregador, texto, tema } ainda não salvos

// Partes do culto (ids, em ordem) para a caixa da pregação desta live; [id] se for sozinha.
// A caixa em partes só aparece na Parte 1 (ou numa linha que já tem partes salvas).
function partesDaPregacao(v, row) {
  const doCulto = partesDoCulto(v).map((x) => x.youtube_id).filter(Boolean);
  const salvas = Array.isArray(row?.partes) ? row.partes : [];
  if (doCulto.length > 1 && doCulto[0] === v.youtube_id) return [...new Set([...doCulto, ...salvas])].slice(0, 9);
  if (salvas.length > 1 && salvas[0] === v.youtube_id) return salvas;
  return [v.youtube_id];
}

const trechoChave = (t) => [t.video, t.inicio ?? null, t.fim ?? null].join("|");
const trechosIguais = (a, b) => (a || []).map(trechoChave).join(";") === (b || []).map(trechoChave).join(";");

// Trechos para mostrar (texto): rascunho > resultado novo do Gemini > salvos > início/fim de sempre.
function trechosParaMostrar(id, row, novo) {
  if (pregRascunho[id]?.trechos) return pregRascunho[id].trechos;
  const val = (s) => (s == null ? "" : hmsDe(s));
  const lista = novo?.trechos?.length ? novo.trechos : !novo && row?.trechos?.length ? row.trechos : null;
  if (lista) return lista.map((t) => ({ video: t.video, ini: val(t.inicio), fim: val(t.fim) }));
  const base = novo || row || {};
  return [{ video: id, ini: val(base.inicio), fim: val(base.fim) }];
}

// O que está digitado na caixa (texto) → [{ video, ini, fim }]
function lerTrechosForm(i) {
  const out = [];
  for (let k = 0; document.getElementById(`preg-tv-${i}-${k}`); k++)
    out.push({ video: document.getElementById(`preg-tv-${i}-${k}`).value, ini: document.getElementById(`preg-ti-${i}-${k}`).value.trim(), fim: document.getElementById(`preg-tf-${i}-${k}`).value.trim() });
  return out;
}

function guardarRascunhoPregacao(i, trechos) {
  const id = data.videos[i]?.youtube_id;
  if (!id) return;
  const val = (k) => document.getElementById(`preg-${k}-${i}`)?.value ?? "";
  pregRascunho[id] = { trechos, pregador: val("pregador"), texto: val("texto"), tema: val("tema"), ...(document.getElementById(`preg-resumo-${i}`) && { resumo: lerResumoForm(i) }) };
}

function adicionarTrechoPregacao(i) {
  const v = data.videos[i];
  if (!v?.youtube_id) return;
  const partes = partesDaPregacao(v, pregRows?.[v.youtube_id]);
  const atual = lerTrechosForm(i);
  if (atual.length >= 9) return showToast("No máximo 9 trechos.", "error");
  const ultima = partes.indexOf(atual[atual.length - 1]?.video);
  // o próximo trecho, em geral, é o começo da parte seguinte
  guardarRascunhoPregacao(i, [...atual, { video: partes[Math.min(ultima + 1, partes.length - 1)] || partes[0], ini: "0:00:00", fim: "" }]);
  renderAdmin();
  document.getElementById(`preg-ti-${i}-${atual.length}`)?.focus();
}

function removerTrechoPregacao(i, k) {
  const atual = lerTrechosForm(i);
  if (atual.length <= 1) return;
  atual.splice(k, 1);
  guardarRascunhoPregacao(i, atual);
  renderAdmin();
  document.getElementById(`preg-ti-${i}-${Math.max(0, k - 1)}`)?.focus();
}

// Caixa dos trechos (só para culto em partes).
function trechosPregacaoHTML(i, partes, trechos) {
  const nome = (video) => `Parte ${partes.indexOf(video) + 1}`;
  const linhas = trechos
    .map((t, k) => {
      const n = k + 1;
      const opcoes = partes.map((p) => `<option value="${esc(p)}"${p === t.video ? " selected" : ""}>${esc(nome(p))}</option>`).join("");
      const ini = lerHms(t.ini);
      const ver = Number.isFinite(ini) ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(t.video)}&amp;t=${Math.max(0, ini - 15)}s" target="_blank" rel="noopener">Conferir no YouTube</a>` : "";
      return `<div class="preg-trecho" role="group" aria-label="Trecho ${n} da pregação">
          <span class="preg-trecho-n" aria-hidden="true">${n}</span>
          ${field("Parte", `<select id="preg-tv-${i}-${k}" aria-label="Trecho ${n}: parte do culto">${opcoes}</select>`)}
          ${field("Começa em", `<input type="text" inputmode="numeric" id="preg-ti-${i}-${k}" aria-label="Trecho ${n}: começa em" value="${esc(t.ini)}" placeholder="0:00:00">`)}
          ${field("Termina em", `<input type="text" inputmode="numeric" id="preg-tf-${i}-${k}" aria-label="Trecho ${n}: termina em" value="${esc(t.fim)}" placeholder="vazio = fim da parte">`)}
          <span class="preg-trecho-acoes">${ver}${trechos.length > 1 ? `<button class="btn btn-ghost btn-sm" type="button" onclick="removerTrechoPregacao(${i}, ${k})" aria-label="Remover o trecho ${n}">Remover</button>` : ""}</span>
        </div>`;
    })
    .join("");
  return `<div class="preg-trechos">
      <p class="field-hint">Este culto ficou em ${partes.length} partes. Se a transmissão caiu no meio da pregação, use um trecho para cada parte, em ordem: o áudio junta os trechos. Se uma parte repete o fim da anterior, comece o trecho dela depois da repetição.</p>
      ${linhas}
      ${trechos.length < 9 ? `<button class="btn btn-ghost btn-sm" type="button" onclick="adicionarTrechoPregacao(${i})">+ adicionar parte</button>` : ""}
    </div>`;
}

/* ---- A mesma pregação em duas partes (cada live analisada sozinha) ----
   Se as lives foram juntadas num culto só DEPOIS da análise, cada parte pode ter
   ficado com a sua linha e o seu episódio da mesma pregação (visto em 13/12/2026).
   O painel avisa e junta numa só: trechos em ordem, um episódio, um áudio. */
const trechosDaLinha = (r) => (r.trechos?.length ? r.trechos : [{ video: r.video_id, inicio: r.inicio, fim: r.fim ?? null }]);

// Parte (1, 2…) cuja pregação já inclui esta live, ou 0.
function pregacaoEmOutraParte(v) {
  const outra = (x) => x !== v && pregRows?.[x.youtube_id] && !["ignorar", "arquivada"].includes(pregRows[x.youtube_id].status) && pregRows[x.youtube_id].trechos?.some((t) => t.video === v.youtube_id);
  return partesDoCulto(v).findIndex(outra) + 1;
}

// → { destino, partes, linhas } quando duas ou mais partes têm a mesma pregação; senão null.
function pregacaoRepetida(v) {
  const doCulto = partesDoCulto(v).filter((x) => x.youtube_id);
  if (doCulto.length < 2) return null;
  const dur = (id) => doCulto.find((x) => x.youtube_id === id)?.duracao || null;
  const ativas = doCulto.map((x) => pregRows?.[x.youtube_id]).filter((r) => r && r.inicio != null && ["conferir", "fila", "pronta", "erro"].includes(r.status));
  const ids = doCulto.map((x) => x.youtube_id);
  const mesma = (a, b) => {
    const ta = trechosDaLinha(a);
    if (ta.some((t) => t.video === b.video_id)) return true;
    if (normalizeText(a.tema) && normalizeText(a.tema) === normalizeText(b.tema)) return true;
    // vai até o fim de uma parte e segue logo no começo da seguinte (até 2 min, como no Gemini)
    const [fim, ini] = [ta[ta.length - 1], trechosDaLinha(b)[0]];
    const chega = fim.fim == null || (dur(fim.video) && dur(fim.video) - fim.fim <= 120);
    return !!chega && ini.inicio <= 120 && ids.indexOf(ini.video) === ids.indexOf(fim.video) + 1;
  };
  const grupos = [];
  for (const r of ativas) {
    const g = grupos[grupos.length - 1];
    if (g && mesma(g[g.length - 1], r)) g.push(r);
    else grupos.push([r]);
  }
  const linhas = grupos.find((g) => g.length > 1);
  if (!linhas) return null;
  // Fica na Parte 1; se a Parte 1 tem outra pregação, na primeira parte desta.
  const destino = ativas.some((r) => r.video_id === ids[0] && !linhas.includes(r)) ? linhas[0].video_id : ids[0];
  return { destino, partes: ids.slice(ids.indexOf(destino)), linhas, dur };
}

// As linhas da mesma pregação → a linha única (na fila), e a linha de onde vem o episódio.
function linhaJuntada({ destino, partes, linhas, dur }) {
  const base = pregRows[destino];
  const trechos = [];
  for (const t of linhas.flatMap(trechosDaLinha)) {
    // a parte já entrou por um trecho de outra linha
    if (linhas.some((r) => r.video_id !== t.video && r.trechos?.some((x) => x.video === t.video)) && trechos.some((x) => x.video === t.video)) continue;
    const ateOFim = t.fim == null || (dur(t.video) && t.fim >= dur(t.video) - 2);
    trechos.push({ video: t.video, inicio: t.inicio, fim: ateOFim ? null : t.fim });
  }
  const tam = (r) => trechosDaLinha(r).reduce((s, t) => s + Math.max(0, (t.fim ?? dur(t.video) ?? t.inicio) - t.inicio), 0);
  const maiores = [...linhas].sort((a, b) => tam(b) - tam(a));
  const primeiro = (k) => maiores.map((r) => r[k]).find(Boolean);
  const publicado = (r) => (data.podcasts || []).some((p) => String(p.id) === String(r.episodio) && isPublished(p));
  // um episódio só: o que já está publicado, ou o primeiro (o programa troca o áudio dele)
  const dono = linhas.find((r) => r.episodio && publicado(r)) || linhas.find((r) => r.episodio) || null;
  const video = data.videos.find((x) => x.youtube_id === destino);
  const linha = {
    video_id: destino,
    titulo: base?.titulo || video?.title || "",
    culto_em: base?.culto_em || linhas[0].culto_em,
    inicio: trechos[0].inicio,
    fim: null,
    trechos,
    partes,
    pregador: primeiro("pregador") || "",
    tema: primeiro("tema") || "",
    texto: primeiro("texto") || "",
    ...(pregTemResumo() && { resumo: primeiro("resumo") || null }),
    status: "fila",
    tentativas: 0,
    detalhe: "",
    episodio: dono?.episodio || null,
    arquivo: dono?.arquivo || "",
    lixo: [...(base?.lixo || []), ...(base?.arquivo && base !== dono ? [base.arquivo] : [])],
    atualizado_em: new Date().toISOString(),
  };
  return { linha, dono };
}

function juntarPregacoesHTML(v, i) {
  const g = pregacaoRepetida(v);
  if (!g?.linhas.some((r) => r.video_id === v.youtube_id)) return "";
  const n = (r) => partesDoCulto(v).findIndex((x) => x.youtube_id === r.video_id) + 1;
  const nomes = g.linhas.map((r) => `Parte ${n(r)}`);
  return `<div class="admin-note admin-warn preg-repetida" role="status">${icon("link", 14)}<span>Parece a <strong>mesma pregação</strong>, separada em ${esc(nomes.slice(0, -1).join(", "))} e ${esc(nomes[nomes.length - 1])} porque a transmissão caiu.
      <button class="btn btn-primary btn-sm" type="button" onclick="juntarPregacoes(${i})">Juntar numa pregação só</button></span></div>`;
}

async function juntarPregacoes(i) {
  const g = pregacaoRepetida(data.videos[i]);
  if (!g) return;
  const { linha, dono } = linhaJuntada(g);
  const outras = g.linhas.filter((r) => r.video_id !== g.destino);
  const sobram = [...new Set(g.linhas.map((r) => r.episodio).filter((e) => e && e !== dono?.episodio))];
  const titulo = (e) => (data.podcasts || []).find((p) => String(p.id) === String(e))?.title || "episódio repetido";
  const aviso = sobram.length ? `\n\nEpisódio repetido que será excluído (não dá para desfazer):\n${sobram.map((e) => `• ${titulo(e)}`).join("\n")}` : "";
  if (!confirm(`Juntar numa pregação só?\n\nO computador gera um áudio único com os ${linha.trechos.length} trechos, em ordem, na próxima rodada (de hora em hora).${aviso}`)) return;
  const salvo = await dbWrite(db("pregacoes").upsert(linha).select().single(), null, "Não foi possível juntar a pregação.");
  if (!salvo) return;
  pregRows[g.destino] = salvo === true ? { ...pregRows[g.destino], ...linha } : salvo;
  // as outras partes deixam de ter pregação própria; o áudio delas vai para o lixo
  for (const r of outras) {
    const muda = { status: "ignorar", episodio: null, arquivo: "", trechos: null, partes: [], lixo: [...(r.lixo || []), ...(r.arquivo && r !== dono ? [r.arquivo] : [])], atualizado_em: new Date().toISOString() };
    if (!(await dbWrite(db("pregacoes").update(muda).eq("video_id", r.video_id), null, "A pregação foi juntada, mas uma parte não foi atualizada. Tente de novo."))) return renderAdmin();
    pregRows[r.video_id] = { ...r, ...muda };
    delete pregacoes[r.video_id];
    delete pregRascunho[r.video_id];
  }
  delete pregacoes[g.destino];
  delete pregRascunho[g.destino];
  for (const e of sobram) {
    if (!(await dbWrite(db("podcasts").delete().eq("id", e), null, "A pregação foi juntada, mas o episódio repetido não saiu: exclua na aba Podcast."))) return renderAdmin();
    data.podcasts = data.podcasts.filter((p) => String(p.id) !== String(e));
  }
  showToast("Pregação juntada! O computador gera o áudio único na próxima rodada.", "success");
  renderAdmin();
}

function pregacaoHTML(v, i) {
  if (!v.youtube_id) return "";
  const id = v.youtube_id;
  const row = pregRows?.[id];
  const r = pregacoes[id];
  // culto em partes: a pregação fica na Parte 1
  const doCulto = partesDoCulto(v);
  const naParte = !row || row.status === "ignorar" ? pregacaoEmOutraParte(v) : 0;
  if (naParte && !r) return `<p class="admin-note">${icon("headphones", 14)}<span>A pregação deste culto fica na Parte ${naParte}.</span></p>`;
  if (doCulto.length > 1 && doCulto[0] !== v && !row && !r) return `<p class="admin-note">${icon("headphones", 14)}<span>A pregação deste culto fica na Parte 1.</span></p>`;
  const partes = partesDaPregacao(v, row);
  const emPartes = partes.length > 1;
  if (r?.carregando) return `<p class="admin-note" role="status">${icon("clock", 14)}<span>O Gemini está assistindo o culto… pode levar até 5 minutos. Pode continuar usando o painel.</span></p>`;
  // Gemini falhou: os campos aparecem vazios para preencher à mão (o computador gera o
  // áudio do mesmo jeito; só não sabe sozinho onde a pregação começa).
  const erroGemini = r?.erro
    ? `<p class="admin-note admin-warn" role="status">${icon("x", 14)}<span>${esc(r.erro)}${row ? "" : " Ou preencha à mão: abra o vídeo no YouTube, anote onde a pregação começa e termina e toque em “Gerar o áudio”."}</span></p>`
    : "";
  const novo = r && !r.erro ? r : null; // resultado do Gemini ainda não gravado
  if (!row && !novo && !r?.erro) return "";
  const d0 = novo ? { inicio: novo.inicio, fim: novo.fim, pregador: novo.pregador, tema: novo.tema, texto: novo.texto_biblico, resumo: novo.resumo || row?.resumo } : row || {};
  const rasc = pregRascunho[id];
  const d = rasc ? { ...d0, pregador: rasc.pregador, texto: rasc.texto, tema: rasc.tema, ...("resumo" in rasc && { resumo: rasc.resumo }) } : d0;
  const yt = (seg) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}&t=${Math.max(0, seg)}s`;
  let situacao = "";
  // Áudio pronto, mas o episódio ainda em rascunho: a equipe confere e publica.
  const epDaLinha = row?.episodio && (data.podcasts || []).find((p) => String(p.id) === String(row.episodio));
  const emRascunho = row?.status === "pronta" && epDaLinha && !isPublished(epDaLinha);
  if (row) {
    const [ic, cls, txt] = emRascunho ? ["clock", "admin-warn", "Áudio pronto, em rascunho: ninguém ouve no site ainda. Ouça o começo e o fim e, se estiver certo, toque em “Publicar no podcast”."] : PREG_SITUACAO[row.status] || ["mic", "", row.status];
    const ep = epDaLinha;
    const extra =
      row.status === "erro"
        ? ` Tentativa ${row.tentativas} de 3: ${esc(row.detalhe || "?")}${row.tentativas >= 3 ? " Toque em “Gerar o áudio” para tentar de novo." : " O computador tenta de novo na próxima rodada."}`
        : row.status === "pronta" && ep
          ? ` <a href="${esc(ep.audio_url)}" target="_blank" rel="noopener">Ouvir</a> · episódio “${esc(ep.title)}”${row.emendas?.length ? ` · o áudio junta as partes: ouça a emenda em ${row.emendas.map(hmsDe).join(" e em ")}` : ""}${row.pregador ? "" : " · <strong>falta o pregador</strong>"}`
          : "";
    situacao = `<p class="admin-note ${cls}" role="status">${icon(ic, 14)}<span>${esc(txt)}${extra}</span></p>`;
  }
  const aviso = novo
    ? `<p class="admin-note admin-ok" role="status">${icon("mic", 14)}<span>O Gemini achou (confiança ${esc({ alta: "alta", media: "média", baixa: "baixa" }[novo.confianca] || novo.confianca)})${novo.como_identificou ? ": " + esc(novo.como_identificou.replace(/[.\s]+$/, "")) : ""}.${novo.avisos?.length ? " " + novo.avisos.map(esc).join(" ") : ""} Confira e toque em “${row ? "Salvar" : "Gerar o áudio"}” para usar.</span></p>`
    : "";
  const val = (s) => (s == null ? "" : hmsDe(s));
  const conferir = [d.inicio != null ? `<a href="${esc(yt(d.inicio - 15))}" target="_blank" rel="noopener">Conferir o início no YouTube</a>` : "", d.fim != null ? `<a href="${esc(yt(d.fim - 30))}" target="_blank" rel="noopener">Conferir o fim</a>` : ""].filter(Boolean).join(" · ");
  const rotulo = !row || ["conferir", "erro", "ignorar", "arquivada"].includes(row.status) ? "Gerar o áudio" : "Salvar";
  return `<div class="pregacao-box">
      <h4>${icon("headphones", 16)} Pregação no podcast (áudio)</h4>
      ${situacao}${erroGemini}${aviso}
      ${emPartes ? trechosPregacaoHTML(i, partes, trechosParaMostrar(id, row, novo)) : ""}
      <div class="field-row">
        ${emPartes ? "" : field("Começa em", `<input type="text" inputmode="numeric" id="preg-ini-${i}" value="${esc(val(d.inicio))}" placeholder="1:22:00">`)}
        ${emPartes ? "" : field("Termina em", `<input type="text" inputmode="numeric" id="preg-fim-${i}" value="${esc(val(d.fim))}" placeholder="vazio = até o fim">`)}
        ${field("Pregador", `<input type="text" id="preg-pregador-${i}" maxlength="80" value="${esc(d.pregador || "")}" placeholder="Ex.: Pr. João Silva">`)}
        ${field("Texto bíblico", `<input type="text" id="preg-texto-${i}" maxlength="120" value="${esc(d.texto || "")}" placeholder="Ex.: Salmos 133:1-3">`)}
        ${field("Tema (vira o título do episódio)", `<input type="text" id="preg-tema-${i}" maxlength="160" value="${esc(d.tema || "")}">`, true)}
      </div>
      ${conferir && !emPartes ? `<p class="field-hint pregacao-res">${conferir}</p>` : ""}
      ${resumoPregacaoHTML(i, d.resumo)}
      <div class="item-actions">
        ${emRascunho ? `<button class="btn btn-primary btn-sm" type="button" onclick="publicarPregacao(${i})">${icon("check", 14)} Publicar no podcast</button>` : ""}
        <button class="btn ${emRascunho ? "btn-ghost" : "btn-primary"} btn-sm" type="button" onclick="salvarPregacao(${i})">${esc(rotulo)}</button>
        ${row && !["ignorar", "arquivada"].includes(row.status) ? `<button class="btn btn-ghost btn-sm" type="button" onclick="naoPublicarPregacao(${i})">Não publicar</button>` : ""}
      </div>
    </div>`;
}

// Trechos digitados ([{ video, inicio, fim }] em segundos) → mensagem de erro ou "".
// Mesmas regras do banco (private.pregacao_trechos_ok).
function validarTrechos(lista, partes) {
  if (!lista.length) return "Falta o trecho da pregação.";
  if (lista.length > 9) return "No máximo 9 trechos.";
  for (const [k, t] of lista.entries()) {
    const n = lista.length > 1 ? ` (trecho ${k + 1})` : "";
    if (!partes.includes(t.video)) return `Escolha a parte do culto${n}.`;
    if (t.inicio === null) return `Digite onde a pregação começa${n} (ex.: 1:22:00).`;
    if (Number.isNaN(t.inicio) || Number.isNaN(t.fim)) return `Escreva o horário como no YouTube: 1:22:00${n}.`;
    if (t.inicio > 86400 || (t.fim !== null && t.fim > 86400)) return `Horário grande demais${n}.`;
    if (t.fim !== null && t.fim <= t.inicio) return `O fim precisa ser depois do início${n}.`;
    const ant = lista[k - 1];
    if (ant && ant.video === t.video && (ant.fim === null || t.inicio < ant.fim)) return `Os trechos ${k} e ${k + 1} são da mesma parte e se sobrepõem.`;
    // Mesma parte, fora de sequência (trechos 1 e 3): também não podem se sobrepor (N-14, igual ao banco).
    const outro = lista.slice(0, k).findIndex((o) => o.video === t.video && t.inicio < (o.fim ?? Infinity) && o.inicio < (t.fim ?? Infinity));
    if (outro >= 0) return `Os trechos ${outro + 1} e ${k + 1} são da mesma parte e se sobrepõem.`;
  }
  return "";
}

async function salvarPregacao(i) {
  const v = data.videos[i];
  if (!v?.youtube_id) return;
  const id = v.youtube_id;
  const row = pregRows?.[id];
  const novo = pregacoes[id] && !pregacoes[id].erro && !pregacoes[id].carregando ? pregacoes[id] : null;
  const val = (k) => document.getElementById(`preg-${k}-${i}`)?.value.trim() || "";
  const partes = partesDaPregacao(v, row);
  let inicio, fim;
  let trechos = null;
  if (partes.length > 1) {
    const lidos = lerTrechosForm(i).map((t) => ({ video: t.video, inicio: lerHms(t.ini), fim: lerHms(t.fim) }));
    const erro = validarTrechos(lidos, partes);
    if (erro) return showToast(erro, "error");
    // um trecho só, na Parte 1: grava como sempre (início e fim), sem trechos
    if (lidos.length > 1 || lidos[0].video !== id) trechos = lidos;
    inicio = lidos[0].inicio;
    fim = lidos.length === 1 ? lidos[0].fim : null;
  } else {
    inicio = lerHms(val("ini"));
    fim = lerHms(val("fim"));
    if (inicio === null) return showToast("Digite onde a pregação começa (ex.: 1:22:00).", "error");
    if (Number.isNaN(inicio) || Number.isNaN(fim)) return showToast("Escreva o horário como no YouTube: 1:22:00.", "error");
    if (fim !== null && fim <= inicio) return showToast("O fim precisa ser depois do início.", "error");
  }
  const mudouTempo = !row || row.inicio !== inicio || (row.fim ?? null) !== fim || !trechosIguais(row.trechos, trechos);
  const status = row?.status === "pronta" && !mudouTempo ? "pronta" : "fila";
  const linha = {
    video_id: id,
    titulo: row?.titulo || v.title || "",
    culto_em: row?.culto_em || (v.date ? `${v.date}T19:00:00-03:00` : null),
    inicio,
    fim,
    pregador: val("pregador"),
    tema: val("tema"),
    texto: val("texto"),
    status,
    ...(partes.length > 1 || row?.trechos || row?.partes?.length ? { trechos, partes: partes.length > 1 ? partes : [] } : {}),
    ...(status === "fila" && { tentativas: 0, detalhe: "" }),
    ...(document.getElementById(`preg-resumo-${i}`) && { resumo: lerResumoForm(i) }),
    ...(novo && { confianca: novo.confianca || "", como: novo.como_identificou || "" }),
    atualizado_em: new Date().toISOString(),
  };
  const salvo = await dbWrite(db("pregacoes").upsert(linha).select().single(), null, "Não foi possível salvar a pregação.");
  if (!salvo) return;
  pregRows[id] = salvo === true ? { ...row, ...linha } : salvo;
  delete pregacoes[id];
  delete pregRascunho[id];
  if (row?.episodio) await supabaseClient.rpc("pregacao_atualizar_episodio", { p_video: id }).then(({ error }) => error && console.error(error));
  if (row?.episodio) {
    const { data: ep } = await db("podcasts").select("*").eq("id", row.episodio).maybeSingle();
    if (ep) data.podcasts = data.podcasts.map((x) => (String(x.id) === String(ep.id) ? mapPodcast(ep) : x));
  }
  showToast(status === "fila" ? "Pronto! O computador gera o áudio na próxima rodada (de hora em hora)." : "Salvo! O episódio do podcast foi atualizado.", "success");
  renderAdmin();
}

// Publica o episódio que o programa deixou em rascunho (depois de conferir o áudio).
async function publicarPregacao(i) {
  const v = data.videos[i];
  const row = v?.youtube_id && pregRows?.[v.youtube_id];
  const ep = row?.episodio && (data.podcasts || []).find((p) => String(p.id) === String(row.episodio));
  if (!ep) return;
  const campo = (k) => document.getElementById(`preg-${k}-${i}`)?.value.trim();
  const salvos = row.trechos?.length ? row.trechos : [{ video: row.video_id, inicio: row.inicio, fim: row.fim ?? null }];
  const naTela = lerTrechosForm(i).map((t) => ({ video: t.video, inicio: lerHms(t.ini), fim: lerHms(t.fim) }));
  const mudou =
    [["pregador", row.pregador], ["tema", row.tema], ["texto", row.texto], ["ini", row.inicio == null ? "" : hmsDe(row.inicio)], ["fim", row.fim == null ? "" : hmsDe(row.fim)]].some(([k, antes]) => campo(k) != null && campo(k) !== String(antes || "")) ||
    (naTela.length > 0 && !trechosIguais(naTela, salvos)) ||
    (!!document.getElementById(`preg-resumo-${i}`) && !resumoIgual(lerResumoForm(i), row.resumo));
  if (mudou) return showToast("Você mudou algum campo: toque em “Salvar” antes de publicar.", "error");
  if (!row.pregador && !confirm("Ainda falta o nome do pregador. Publicar assim mesmo?")) return;
  if (!(await dbWrite(db("podcasts").update({ status: "Publicado" }).eq("id", ep.id), "Publicado no podcast!", "Não foi possível publicar."))) return;
  ep.status = "Publicado";
  renderAdmin();
}

async function naoPublicarPregacao(i) {
  const v = data.videos[i];
  const row = v?.youtube_id && pregRows?.[v.youtube_id];
  if (!row) return;
  if (!confirm(`Não publicar a pregação de "${v.title}"?${row.episodio ? " O episódio sai do site (vira rascunho no Podcast)." : ""}`)) return;
  if (!(await dbWrite(db("pregacoes").update({ status: "ignorar", atualizado_em: new Date().toISOString() }).eq("video_id", row.video_id), null, "Não foi possível salvar."))) return;
  if (row.episodio) await dbWrite(db("podcasts").update({ status: "Rascunho" }).eq("id", row.episodio), null, "Não foi possível tirar o episódio do site.");
  pregRows[row.video_id] = { ...row, status: "ignorar" };
  const ep = row.episodio && (data.podcasts || []).find((p) => String(p.id) === String(row.episodio));
  if (ep) ep.status = "Rascunho";
  showToast("Ok, essa pregação não vai para o podcast.", "success");
  renderAdmin();
}

async function acharPregacaoDoVideo(i) {
  // culto em partes: o Gemini assiste todas as partes, e a pregação fica na Parte 1
  const lives = partesDoCulto(data.videos[i]);
  const p1 = lives[pregacaoEmOutraParte(data.videos[i]) - 1] || lives[0];
  if (p1 && p1 !== data.videos[i] && (!pregRows?.[data.videos[i].youtube_id] || pregRows[data.videos[i].youtube_id].status === "ignorar")) i = data.videos.indexOf(p1);
  const v = data.videos[i];
  if (!v?.youtube_id || pregacoes[v.youtube_id]?.carregando) return;
  if (!(await adminEnsureAccess())) return;
  const id = v.youtube_id;
  const partes = partesDaPregacao(v, pregRows?.[id]);
  pregacoes[id] = { carregando: true };
  renderAdmin();
  showToast("O Gemini está assistindo o culto… pode levar alguns minutos.");
  try {
    const { data: s } = await supabaseClient.auth.getSession();
    const res = await fetch("/api/rotina/pregacao", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.session?.access_token || ""}` },
      body: JSON.stringify(partes.length > 1 ? { video: id, videos: partes } : { video: id }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) delete pregRascunho[id];
    pregacoes[id] = res.ok ? body : { erro: body.error || (res.status === 504 ? "Demorou demais (o culto é longo). Tente de novo." : `Não deu para achar a pregação (${res.status}).`) };
    if (res.ok) showToast(`Pregação encontrada: ${body.trechos?.length > 1 ? `${body.trechos.length} trechos` : body.inicio != null ? hmsDe(body.inicio) : "?"}. Confira e toque em “Gerar o áudio”.`, "success");
  } catch {
    pregacoes[id] = { erro: "Sem conexão com o site agora." };
  }
  if (adminTab === "videos") renderAdmin();
}

/* ---- VÍDEOS ---- */
function tabVideos() {
  if (!pregRows) carregarPregacoes();
  return `
    ${topbar(
      "Vídeos e lives",
      `<div class="item-actions">
        <button class="btn btn-ghost btn-sm" type="button" id="syncYoutubeBtn" onclick="syncYoutubeNow()">${icon("fwd15", 15)} Sincronizar agora</button>
        <button class="btn btn-primary btn-sm" type="button" onclick="addVideo()">+ Colar link do YouTube</button>
      </div>`,
    )}
    <div class="admin-card admin-sync-note">
      ${icon("youtube", 20)}
      <p><strong>Sincronização automática ligada.</strong> A cada 10 minutos o site busca as lives e vídeos novos do canal do YouTube
      (ID configurado em “Igreja &amp; redes”) e adiciona aqui. Você pode editar título e categoria normalmente.
      Para tirar um vídeo do site, use “Ocultar”: ele não volta na próxima sincronização.</p>
    </div>
    <div class="admin-card admin-sync-note">
      ${icon("youtube", 20)}
      <p><strong>Culto em várias partes.</strong> Quando a live cai e a mídia abre outra, o site mostra as duas como <strong>um culto só</strong>, com Parte 1 · Parte 2.
      O computador da pregação junta sozinho a live que começou até ${esc(String(data.church.liveJuntarMin || 60))} min depois do fim da anterior (muda em “Igreja &amp; redes”).
      Se ele não juntou (computador desligado) ou juntou errado, use “Juntar com a live anterior”, “Separar” e as setas. O que você mexer aqui ele não muda mais.
      Uma parte <strong>oculta do site</strong> não vai para a análise da pregação nem para o podcast.</p>
    </div>
    <div class="admin-card admin-sync-note">
      ${icon("headphones", 20)}
      <p><strong>Pregação em áudio no podcast.</strong> Um programa no computador da equipe confere o canal de hora em hora. Mais ou menos 1 hora depois de cada live,
      o Gemini acha a pregação e o áudio dela vai para o podcast <strong>em rascunho</strong> (você recebe um e-mail). Ouça o começo e o fim e, se estiver certo,
      toque em “Publicar no podcast” na live abaixo. Quando o Gemini não souber o pregador ou errar o horário, corrija e toque em “Salvar” ou “Gerar o áudio”. Cada pregação fica 3 meses no podcast; depois sai sozinha e o áudio é apagado (para não lotar o espaço do site).
      ${pregSemTabela ? `<br><strong class="text-warn">Falta rodar no Supabase o arquivo supabase/migrations/20261123120000_pregacao_audio.sql.</strong>` : ""}</p>
    </div>
    ${
      data.videos.length
        ? data.videos
            .map(
              (v, i) => `
      <div class="admin-card admin-card-media" id="video-${esc(v.youtube_id || i)}">
        ${ytThumb(v.youtubeUrl) ? `<span class="admin-thumb" style="${bgImage(ytThumb(v.youtubeUrl))}"></span>` : `<span class="admin-thumb empty">${icon("youtube", 22)}</span>`}
        <div class="field-row">
          ${v.source === "auto" ? `<span class="badge-inline is-auto field full">Importado automaticamente do YouTube</span>` : ""}
          ${field("Link do YouTube", `<input type="url" value="${esc(v.youtubeUrl)}" onchange="updateVideo(${i},'youtubeUrl',this.value)">`, true)}
          ${field("Título", `<input type="text" value="${esc(v.title)}" onchange="updateVideo(${i},'title',this.value)">`, true)}
          ${field("Categoria", `<input type="text" value="${esc(v.category)}" onchange="updateVideo(${i},'category',this.value)">`)}
          ${field("Data", `<input type="date" value="${esc(v.date)}" onchange="updateVideo(${i},'date',this.value)">`)}
          ${field("Descrição", `<textarea onchange="updateVideo(${i},'description',this.value)">${esc(v.description)}</textarea>`, true)}
        </div>
        ${partesAdminHTML(v, i)}
        ${juntarPregacoesHTML(v, i)}
        ${pregacaoHTML(v, i)}
        <div class="admin-card-foot end">
          ${v.youtube_id ? `<button class="btn btn-ghost btn-sm" type="button" data-pregacao-btn onclick="acharPregacaoDoVideo(${i})">${icon("mic", 14)} Achar a pregação</button>` : ""}
          <button class="btn btn-danger btn-sm" type="button" onclick="removeVideo(${i})">${v.youtube_id ? "Ocultar do site" : "Excluir vídeo"}</button>
        </div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhum vídeo cadastrado.")
    }`;
}

/* ---------- Culto em várias partes (migração 20261221120000_culto_em_partes.sql) ---------- */
const partesDoCulto = (v) => (v?.culto ? data.videos.filter((x) => x.culto === v.culto).sort((a, b) => (a.parte || 99) - (b.parte || 99)) : []);

function partesAdminHTML(v, i) {
  const partes = partesDoCulto(v);
  const k = partes.indexOf(v);
  const anterior = data.videos[i + 1];
  const podeJuntar = anterior && !(v.culto && anterior.culto === v.culto);
  if (!partes.length && !podeJuntar) return "";
  const botoes = [
    podeJuntar ? `<button class="btn btn-ghost btn-sm" type="button" onclick="juntarComAnterior(${i})" title="Juntar com “${esc(anterior.title)}”">${icon("link", 14)} Juntar com a live anterior</button>` : "",
    partes.length ? `<button class="btn btn-ghost btn-sm" type="button" onclick="separarParte(${i})">${icon("x", 14)} Separar</button>` : "",
    partes.length > 1 && k > 0 ? `<button class="btn btn-ghost btn-sm" type="button" onclick="moverParte(${i}, -1)" aria-label="Passar para a Parte ${k}">↑ Antes</button>` : "",
    partes.length > 1 && k < partes.length - 1 ? `<button class="btn btn-ghost btn-sm" type="button" onclick="moverParte(${i}, 1)" aria-label="Passar para a Parte ${k + 2}">↓ Depois</button>` : "",
  ].join("");
  return `<div class="admin-partes">
      ${partes.length ? `<span class="badge-inline is-published">Parte ${k + 1} de ${partes.length}${v.culto_manual ? " · juntada pela equipe" : " · juntada automaticamente"}</span>` : ""}
      <div class="item-actions">${botoes}</div>
    </div>`;
}

async function recarregarVideosAdmin() {
  const { data: rows, error } = await db("videos").select("*").eq("hidden", false).order("date", { ascending: false }).order("created_at", { ascending: false });
  if (!error && rows) data.videos = rows.map(mapVideo);
  renderAdmin();
  renderSite();
}

const ERRO_PARTES = { VIDEOS_PARTES: "Um culto pode ter no máximo 9 partes.", VIDEOS_ORDEM: "A lista de partes mudou: abra a aba de novo.", VIDEOS_OCULTO: "Live oculta não entra num culto: mostre no site primeiro." };
async function partesRpc(nome, args, ok) {
  const { error } = await supabaseClient.rpc(nome, args);
  if (error) {
    console.error(nome, error);
    const chave = Object.keys(ERRO_PARTES).find((k) => String(error.message).includes(k));
    showToast(chave ? ERRO_PARTES[chave] : /videos_(juntar|separar|ordem)|PGRST202/.test(`${error.code} ${error.message}`) ? "Falta rodar no Supabase o arquivo 20261221120000_culto_em_partes.sql." : "Não deu para mudar as partes.", "error");
    return;
  }
  showToast(ok, "success");
  await recarregarVideosAdmin();
}

async function juntarComAnterior(i) {
  const v = data.videos[i];
  const anterior = data.videos[i + 1];
  if (!v || !anterior) return;
  if (!confirm(`Juntar como partes do mesmo culto?\n\n“${anterior.title}”\n+ “${v.title}”\n\nNo site, elas viram um card só, com Parte 1 · Parte 2.`)) return;
  await partesRpc("videos_juntar", { p_video: v.id, p_com: anterior.id }, "Lives juntadas!");
}

async function separarParte(i) {
  const v = data.videos[i];
  if (!v?.culto) return;
  if (!confirm(`Separar “${v.title}” do culto? Ela volta a aparecer sozinha no site.`)) return;
  await partesRpc("videos_separar", { p_video: v.id }, "Live separada!");
}

async function moverParte(i, passo) {
  const v = data.videos[i];
  const ids = partesDoCulto(v).map((x) => x.id);
  const k = ids.indexOf(v?.id);
  const j = k + passo;
  if (k < 0 || j < 0 || j >= ids.length) return;
  [ids[k], ids[j]] = [ids[j], ids[k]];
  await partesRpc("videos_ordem", { p_culto: v.culto, p_ids: ids }, "Ordem das partes mudada!");
}

function updateJuntarMin(valor) {
  const n = Math.round(Number(valor));
  updateChurch("liveJuntarMin", Number.isFinite(n) ? Math.min(240, Math.max(10, n)) : 60);
  renderAdmin();
}

async function addVideo() {
  const created = await dbWrite(
    db("videos").insert({ title: "Novo vídeo", youtube_url: "", category: "Cultos", date: localISO(), description: "" }).select().single(),
    "Vídeo adicionado!",
    "Erro ao adicionar vídeo.",
  );
  if (!created) return;
  data.videos.unshift(mapVideo(created));
  renderAdmin();
  renderSite();
}

// Vídeos com ID do YouTube são apenas ocultados: se fossem apagados,
// a sincronização automática os traria de volta.
async function removeVideo(i) {
  const v = data.videos[i];
  if (!v) return;
  const hide = !!v.youtube_id;
  if (!confirm(hide ? `Ocultar "${v.title}" do site?` : `Deseja realmente excluir "${v.title}"?`)) return;
  const query = hide ? db("videos").update({ hidden: true }).eq("id", v.id) : db("videos").delete().eq("id", v.id);
  if (!(await dbWrite(query, hide ? "Vídeo ocultado!" : "Vídeo excluído!", "Erro ao remover vídeo."))) return;
  data.videos.splice(i, 1);
  renderAdmin();
  renderSite();
}

async function updateVideo(i, key, val) {
  const v = data.videos[i];
  if (!v?.id) return;
  const payload = key === "youtubeUrl" ? { youtube_url: val, youtube_id: ytId(val) || null } : { [key]: val };
  const { error } = await db("videos").update(payload).eq("id", v.id);
  if (error) {
    console.error("Erro ao atualizar vídeo:", error);
    showToast(error.code === "23505" ? "Esse vídeo já está na biblioteca." : "Erro ao atualizar vídeo.", "error");
    return;
  }
  v[key] = val;
  if (key === "youtubeUrl") v.youtube_id = payload.youtube_id;
  showToast("Vídeo atualizado!", "success");
  renderSite();
  if (key === "youtubeUrl") renderAdmin();
}

async function syncYoutubeNow() {
  const btn = document.getElementById("syncYoutubeBtn");
  btn?.classList.add("loading");
  btn && (btn.disabled = true);
  try {
    const { data: result, error } = await supabaseClient.functions.invoke("sync-youtube", { body: {} });
    if (error || !result?.ok) throw error || new Error(result?.error);
    const { data: rows } = await db("videos").select("*").order("date", { ascending: false }).order("created_at", { ascending: false });
    if (rows) data.videos = rows.filter((v) => !v.hidden).map(mapVideo);
    showToast(result.inserted ? `${result.inserted} vídeo(s) novo(s) importado(s)!` : "Tudo em dia: nenhum vídeo novo.", "success");
    renderAdmin();
    renderSite();
  } catch (e) {
    console.error("Erro na sincronização:", e);
    showToast("Não foi possível sincronizar agora.", "error");
  } finally {
    btn?.classList.remove("loading");
    btn && (btn.disabled = false);
  }
}

/* ---- PODCAST ---- */
const isPublished = (p) => normalizeText(p.status) === "publicado";

function tabPodcast() {
  // Mais recente em cima (pela data, como no site). Pelo número, as pregações
  // das lives (episódio 0) iam parar no fim da lista.
  const quando = (p) => new Date(p.published_at || p.created_at || 0).getTime() || 0;
  const items = (data.podcasts || []).slice().sort((a, b) => quando(b) - quando(a) || (Number(b.episode_number) || 0) - (Number(a.episode_number) || 0));
  if (editingPodcastId) {
    const nextNumber = Math.max(0, ...items.map((p) => Number(p.episode_number) || 0)) + 1;
    const p = items.find((x) => String(x.id) === String(editingPodcastId)) || {
      id: "",
      title: "",
      description: "",
      episode_number: nextNumber,
      cover_url: "",
      audio_url: "",
      spotify_url: "",
      youtube_url: "",
      published_at: localISO(),
      status: "Rascunho",
    };
    return podcastFormHTML(p);
  }
  return `
    ${topbar("Podcast", `<button class="btn btn-primary btn-sm" type="button" onclick="startNewPodcast()">+ Novo episódio</button>`)}
    ${podcastImportCardHTML()}
    <div class="admin-card podcast-admin-table-wrap">
      ${
        items.length
          ? `<div class="podcast-admin-table">
          <div class="podcast-admin-row podcast-admin-head"><span>Capa</span><span>Episódio</span><span>Título</span><span>Data</span><span>Status</span><span>Ações</span></div>
          ${items
            .map(
              (p) => `
            <div class="podcast-admin-row">
              <div class="podcast-admin-thumb" style="${bgImage(imgThumb(p.cover_url, 160))}"></div>
              <strong>${esc(epLabel(p))}</strong>
              <div class="podcast-admin-title">${esc(p.title)}</div>
              <span>${fmtDate(p.published_at ? String(p.published_at).slice(0, 10) : "") || "—"}</span>
              <span class="badge-inline ${isPublished(p) ? "is-published" : ""}">${isPublished(p) ? "Publicado" : "Rascunho"}</span>
              <div class="item-actions">
                <button class="icon-btn" type="button" title="Editar" data-id="${esc(p.id)}" onclick="editPodcast(this.dataset.id)">✎</button>
                <button class="icon-btn" type="button" title="Excluir" data-id="${esc(p.id)}" onclick="removePodcast(this.dataset.id)">🗑️</button>
              </div>
            </div>`,
            )
            .join("")}
        </div>`
          : `<div class="admin-empty">Nenhum episódio cadastrado. Clique em “Novo episódio” para começar.</div>`
      }
    </div>`;
}

function podcastFormHTML(p) {
  const isNew = !p.id;
  return `
    <div class="admin-topbar">
      <div>
        <button class="btn btn-ghost btn-sm" type="button" onclick="cancelPodcastEdit()">${icon("arrowBack", 14)} Voltar</button>
        <h2 class="mt-12">${isNew ? "Novo episódio" : "Editar episódio"}</h2>
      </div>
    </div>
    <div class="admin-card">
      <div class="field-row">
        ${field("Título", `<input id="podcastTitle" type="text" value="${esc(p.title)}" placeholder="Título do episódio">`, true)}
        ${field(
          "Número do episódio (opcional)",
          `<input id="podcastEpisodeNumber" type="number" min="1" value="${esc(p.episode_number || "")}" placeholder="Sem número">
           <small class="field-hint">Vazio = sem número, como as pregações. O site mostra “Pregação” ou “Episódio” no lugar.</small>`,
        )}
        ${field("Data de publicação", `<input id="podcastPublishedAt" type="date" value="${esc(p.published_at ? String(p.published_at).slice(0, 10) : localISO())}">`)}
        ${field("Descrição", `<textarea id="podcastDescription" rows="4" placeholder="Resumo do episódio">${esc(p.description)}</textarea>`, true)}
        ${field(
          "Capa",
          `<input id="podcastCoverUrl" type="url" value="${esc(p.cover_url)}" placeholder="URL da capa ou envie uma imagem" oninput="refreshPodcastCoverPreview(this.value)">
           <div id="podcastCoverUpload">${uploadRow(p.cover_url, "uploadPodcastCover(this)", "image/png,image/jpeg,image/webp", "Escolher imagem")}</div>`,
          true,
        )}
        ${field(
          "Áudio (MP3) — toca direto no site",
          `<input id="podcastAudioUrl" type="url" value="${esc(p.audio_url)}" placeholder="https://… (ou envie o arquivo abaixo)">
           <div class="upload-row">
             <label class="btn btn-ghost btn-sm upload-label">${icon("mic", 14)} Enviar arquivo de áudio<input type="file" accept="audio/*" hidden onchange="uploadPodcastAudio(this)"></label>
             <span class="admin-muted" id="podcastAudioStatus">${p.audio_url ? "Áudio cadastrado" : "MP3 ou M4A, até 50 MB"}</span>
           </div>`,
          true,
        )}
        ${field("Link do Spotify", `<input id="podcastSpotifyUrl" type="url" value="${esc(p.spotify_url)}" placeholder="https://open.spotify.com/episode/…">`)}
        ${field("Link do YouTube", `<input id="podcastYoutubeUrl" type="url" value="${esc(p.youtube_url)}" placeholder="https://youtube.com/…">`)}
        ${field(
          "Status",
          `<select id="podcastStatus">
             <option value="Rascunho" ${!isPublished(p) ? "selected" : ""}>Rascunho</option>
             <option value="Publicado" ${isPublished(p) ? "selected" : ""}>Publicado</option>
           </select>`,
        )}
      </div>
      <p class="admin-note">O episódio aparece no site quando estiver “Publicado” e tiver ao menos um áudio, link do Spotify ou do YouTube. <strong>Para agendar</strong>, publique com uma data futura: ele aparece sozinho no dia.</p>
      <div class="podcast-form-actions sticky-actions">
        <button class="btn btn-ghost" type="button" onclick="cancelPodcastEdit()">Cancelar</button>
        <button class="btn btn-ghost" type="button" onclick="savePodcastForm(false)">${isNew ? "Salvar" : "Salvar alterações"}</button>
        <button class="btn btn-primary" type="button" onclick="savePodcastForm(true)">Publicar</button>
      </div>
    </div>`;
}

function refreshPodcastCoverPreview(url) {
  const box = document.getElementById("podcastCoverUpload");
  if (box) box.innerHTML = uploadRow(url, "uploadPodcastCover(this)", "image/png,image/jpeg,image/webp", "Escolher imagem");
}

function startNewPodcast() {
  editingPodcastId = "new";
  renderAdmin();
}

function editPodcast(id) {
  editingPodcastId = id;
  renderAdmin();
}

function cancelPodcastEdit() {
  editingPodcastId = null;
  renderAdmin();
}

function podcastFormPayload(forcePublish) {
  const val = (id) => document.getElementById(id)?.value.trim() || "";
  return {
    title: val("podcastTitle"),
    description: val("podcastDescription"),
    episode_number: Number(val("podcastEpisodeNumber")) || 0,
    cover_url: val("podcastCoverUrl"),
    audio_url: val("podcastAudioUrl"),
    spotify_url: val("podcastSpotifyUrl"),
    youtube_url: val("podcastYoutubeUrl"),
    published_at: val("podcastPublishedAt") || null,
    status: forcePublish ? "Publicado" : val("podcastStatus") || "Rascunho",
  };
}

async function savePodcastForm(forcePublish) {
  const payload = podcastFormPayload(forcePublish);
  if (!payload.title) return showToast("Informe o título do episódio.", "error");
  // Número é opcional: vazio grava 0 (o banco exige um número). As pregações automáticas
  // usam 0 — e a limpeza de 3 meses só apaga episódio 0 que veio de uma pregação.
  if (payload.episode_number < 0 || !Number.isInteger(payload.episode_number)) return showToast("O número do episódio precisa ser inteiro (ou deixe vazio).", "error");
  if (payload.status === "Publicado" && !payload.audio_url && !payload.spotify_url && !payload.youtube_url) {
    return showToast("Adicione um áudio, link do Spotify ou do YouTube.", "error");
  }
  if (payload.status === "Publicado" && !payload.published_at) payload.published_at = localISO();

  const isNew = editingPodcastId === "new";
  const query = isNew ? db("podcasts").insert(payload) : db("podcasts").update(payload).eq("id", editingPodcastId);
  const saved = await dbWrite(
    query.select().single(),
    payload.status === "Publicado" ? "Episódio publicado!" : isNew ? "Episódio salvo como rascunho!" : "Episódio atualizado!",
    "Não foi possível salvar o episódio.",
  );
  if (!saved) return;
  const mapped = mapPodcast(saved);
  if (isNew) data.podcasts.unshift(mapped);
  else data.podcasts = data.podcasts.map((x) => (String(x.id) === String(editingPodcastId) ? mapped : x));
  editingPodcastId = null;
  renderAdmin();
  renderSite();
}

async function uploadPodcastCover(input) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando capa…");
  try {
    const url = await uploadFile(file, "podcasts");
    document.getElementById("podcastCoverUrl").value = url;
    refreshPodcastCoverPreview(url);
    showToast("Capa enviada. Salve o episódio para confirmar.", "success");
  } catch (e) {
    console.error("Erro no upload da capa:", e);
    showToast(e.userMessage || "Erro ao enviar a capa.", "error");
  }
}

async function uploadPodcastAudio(input) {
  const file = input.files?.[0];
  if (!file) return;
  const status = document.getElementById("podcastAudioStatus");
  if (file.size > 50 * 1024 * 1024) return showToast("Arquivo maior que 50 MB.", "error");
  status.textContent = `Enviando ${file.name}…`;
  try {
    const url = await uploadFile(file, "podcasts/audio");
    document.getElementById("podcastAudioUrl").value = url;
    status.textContent = "Áudio enviado. Salve o episódio para confirmar.";
    showToast("Áudio enviado!", "success");
  } catch (e) {
    console.error("Erro no upload do áudio:", e);
    status.textContent = e.userMessage || "Erro ao enviar o áudio.";
    showToast(e.userMessage || "Erro ao enviar o áudio.", "error");
  }
}

async function removePodcast(id) {
  const p = (data.podcasts || []).find((x) => String(x.id) === String(id));
  if (!p || !confirm(`Deseja realmente excluir "${p.title}"?`)) return;
  if (!(await dbWrite(db("podcasts").delete().eq("id", id), "Episódio excluído!", "Erro ao excluir o episódio."))) return;
  data.podcasts = data.podcasts.filter((x) => String(x.id) !== String(id));
  if (player.id === String(id)) closePlayer();
  renderAdmin();
  renderSite();
}

/* ---- NOTÍCIAS ---- */
function tabNews() {
  const all = (data.news || []).map((n, i) => ({ n, i }));
  // Sugestões = trazidas da sede e ainda não publicadas (descartadas somem).
  const sugestoes = all.filter(({ n }) => n.sourceId && !n.published && !n.dismissed);
  const items = all.filter(({ n }) => !n.dismissed && !(n.sourceId && !n.published));
  return `
    ${topbar(
      "Notícias",
      `<div class="item-actions">
        <label class="btn btn-ghost btn-sm upload-label" data-cartaz-btn>${icon("image", 15)} Nova notícia pela imagem<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange="novaNoticiaPelaImagem(this)"></label>
        <button class="btn btn-primary btn-sm" type="button" onclick="addNews()">+ Nova notícia</button>
      </div>`,
    )}
    ${sedeSuggestionsHTML(sugestoes)}
    <p class="admin-note"><strong>Pela imagem:</strong> envie o banner (de uma campanha, por exemplo) e o site escreve o título, o resumo e o texto, com o banner de capa. A notícia nasce como <strong>rascunho</strong>: confira tudo (principalmente valores e chave PIX) e marque <strong>Publicada</strong>.</p>
    <p class="admin-note"><strong>Validade:</strong> cada notícia fica no site até o dia em “Fica no site até” (vazio = 1 semana depois da data dela) e depois sai sozinha. Ela não é apagada: continua aqui como <strong>Expirada</strong>. Numa campanha, ponha o último dia dela.</p>
    <p class="admin-note"><strong>Publicação agendada:</strong> marque “Publicada” e escolha uma data futura. A notícia aparece no site automaticamente nesse dia.</p>
    ${
      items.length
        ? items
            .map(
              ({ n, i }) => `
      <div class="admin-card" id="noticia-${esc(n.id)}">
        ${avisoNoticiaLidaHTML(n)}
        ${noticiaVencida(n) && n.published !== false ? `<p class="admin-note admin-warn">${icon("clock", 14)}<span><strong>Expirada:</strong> saiu do site depois de ${fmtDia(noticiaUltimoDia(n))}. Para voltar, escolha uma nova data em “Fica no site até”.</span></p>` : ""}
        ${n.sourceUrl ? `<p class="admin-note sede-note">Notícia da <strong>${esc(n.sourceName || "AD Belém – Sede")}</strong>: no site aparecem o título, a data, o resumo e o link para <a href="${esc(safeUrl(n.sourceUrl))}" target="_blank" rel="noopener">ler no site da sede</a>.</p>` : ""}
        <div class="field-row">
          ${field("Título", `<input type="text" value="${esc(n.title)}" onchange="updateNews(${i},'title',this.value)">`, true)}
          ${field("Slug (endereço)", `<input type="text" value="${esc(n.slug)}" onchange="this.value=slugify(this.value); updateNews(${i},'slug',this.value)">`)}
          ${field("Autor", `<input type="text" value="${esc(n.author)}" onchange="updateNews(${i},'author',this.value)">`)}
          ${field("Resumo", `<textarea onchange="updateNews(${i},'summary',this.value)">${esc(n.summary)}</textarea>`, true)}
          ${n.sourceUrl ? "" : field("Conteúdo", `<textarea rows="8" onchange="updateNews(${i},'content',this.value)">${esc(n.content)}</textarea>`, true)}
          ${n.sourceUrl ? "" : field("Imagem de capa", `<input type="url" value="${esc(n.cover_image)}" onchange="updateNews(${i},'cover_image',this.value)" placeholder="Cole o link ou envie abaixo">${uploadRow(n.cover_image, `handleNewsImageUpload(this, ${i})`)}`, true)}
          ${field("Data", `<input type="date" value="${esc(n.published_at ? String(n.published_at).slice(0, 10) : "")}" onchange="updateNews(${i},'published_at',this.value)">`)}
          ${field("Fica no site até", `<input type="date" value="${esc(n.expires_at || "")}" onchange="updateNews(${i},'expires_at',this.value)"><small class="field-hint">${validadeNoticiaTexto(n)}</small>`)}
          ${field(
            "Publicação",
            `<label class="check"><input type="checkbox" ${n.published !== false ? "checked" : ""} onchange="updateNews(${i},'published',this.checked)"> Publicada</label>
             <label class="check"><input type="checkbox" ${n.featured ? "checked" : ""} onchange="updateNews(${i},'featured',this.checked)"> Destaque</label>`,
          )}
        </div>
        <div class="admin-card-foot end"><button class="btn btn-danger btn-sm" type="button" onclick="removeNews(${i})">${n.sourceId ? "Tirar do site" : "Excluir"}</button></div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhuma notícia cadastrada.")
    }`;
}

// Notícias da sede (ad.org.br) separadas todo dia por api/noticias-sede.mjs:
// sem aniversários, homenagens nem boletins repetidos. Nada vai ao ar sozinho.
function sedeSuggestionsHTML(list) {
  return `
    <div class="admin-card sede-card">
      <div class="sede-card-head">
        <div>
          <h3>Sugestões da AD Belém – Sede</h3>
          <p class="admin-muted">Todo dia o site confere as notícias da sede (ad.org.br) dos últimos 30 dias e separa aqui as que importam. Publicar coloca no site o título, a data em que a sede publicou, o resumo e o link para ler lá; o texto completo e as fotos ficam no site da sede.</p>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" onclick="fetchSedeNews(this)">${icon("search", 15)} Buscar agora</button>
      </div>
      ${
        list.length
          ? list
              .map(
                ({ n, i }) => `
        <div class="admin-list-item sede-item">
          <div class="meta">
            <strong>${esc(n.title)}</strong>
            <small>Publicada pela sede em ${fmtDateLong(n.published_at)}</small>
            ${n.summary ? `<p>${esc(n.summary)}</p>` : ""}
            ${safeUrl(n.sourceUrl) ? `<a href="${esc(safeUrl(n.sourceUrl))}" target="_blank" rel="noopener">${icon("external", 13)} Ver no site da sede</a>` : ""}
          </div>
          <div class="item-actions">
            <button class="btn btn-primary btn-sm" type="button" onclick="publishSedeNews(${i})">Publicar</button>
            <button class="btn btn-ghost btn-sm" type="button" onclick="dismissSedeNews(${i})">Descartar</button>
          </div>
        </div>`,
              )
              .join("")
          : `<p class="admin-muted sede-empty">Nenhuma sugestão nova da sede no momento.</p>`
      }
    </div>`;
}

async function publishSedeNews(i) {
  const n = data.news[i];
  if (!n) return;
  // A data dela é a da sede (pode ter dias): fica no site 1 semana a partir de hoje.
  const ate = new Date(Date.parse(SITE_SHARED.spToday() + "T12:00:00Z") + NOTICIA_DIAS_PADRAO * 864e5).toISOString().slice(0, 10);
  if (!(await dbWrite(db("news").update({ published: true, expires_at: ate }).eq("id", n.id), "Notícia publicada no site!", "Erro ao publicar."))) return;
  n.published = true;
  n.expires_at = ate;
  renderAdmin();
  renderSite();
}

async function dismissSedeNews(i) {
  const n = data.news[i];
  if (!n) return;
  if (!(await dbWrite(db("news").update({ dismissed: true, published: false }).eq("id", n.id), "Sugestão descartada.", "Erro ao descartar."))) return;
  n.dismissed = true;
  n.published = false;
  renderAdmin();
  renderSite();
}

async function fetchSedeNews(btn) {
  if (!(await adminEnsureAccess())) return;
  btn?.classList.add("loading");
  if (btn) btn.disabled = true;
  try {
    const { data: sess } = await supabaseClient.auth.getSession();
    const res = await fetch("/api/noticias-sede", { method: "POST", headers: { Authorization: `Bearer ${sess?.session?.access_token || ""}` } });
    const r = await res.json().catch(() => ({}));
    if (!res.ok || !r.ok) throw new Error(r.error || "Não deu para buscar agora.");
    const { data: rows, error } = await db("news").select("*").order("published_at", { ascending: false });
    if (error) throw error;
    data.news = rows.map(mapNews);
    showToast(r.novas.length ? `${r.novas.length} ${r.novas.length === 1 ? "sugestão nova" : "sugestões novas"} da sede.` : "Nenhuma notícia nova da sede.", "success");
    renderAdmin();
  } catch (e) {
    console.error("Notícias da sede:", e);
    showToast(e.message || "Não deu para buscar agora.", "error");
  } finally {
    btn?.classList.remove("loading");
    if (btn) btn.disabled = false;
  }
}

async function handleNewsImageUpload(input, i) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando imagem…");
  try {
    await updateNews(i, "cover_image", await uploadFile(file, "noticias"));
    renderAdmin();
  } catch (e) {
    console.error("Erro ao enviar imagem:", e);
    showToast(e.userMessage || "Erro ao enviar imagem.", "error");
  }
}

async function addNews() {
  const created = await dbWrite(
    db("news")
      .insert({ title: "Nova notícia", slug: `nova-noticia-${Date.now()}`, summary: "", content: "", cover_image: "", published_at: localISO(), author: "", featured: false, published: false })
      .select()
      .single(),
    "Notícia criada como rascunho!",
    "Erro ao criar notícia.",
  );
  if (!created) return;
  data.news.unshift(mapNews(created));
  renderAdmin();
}

/* ---- NOTÍCIAS: pela imagem (banner lido pelo Gemini, api/evento-da-imagem.mjs com para: "noticia") ----
   O banner vai para o armazenamento como capa e, ao mesmo tempo, o Gemini escreve
   título, resumo e texto só com o que está nele. Nasce como RASCUNHO. */
let noticiaLida = null; // { id, avisos, erro }

function avisoNoticiaLidaHTML(n) {
  if (!noticiaLida || String(noticiaLida.id) !== String(n.id)) return "";
  if (noticiaLida.erro)
    return `<p class="admin-note admin-warn" role="status">${icon("x", 14)}<span>Não deu para ler a imagem: ${esc(noticiaLida.erro)} A notícia ficou com o banner de capa; escreva o texto à mão.</span></p>`;
  const avisos = noticiaLida.avisos?.length ? `<br>${noticiaLida.avisos.map((a) => `• ${esc(a)}`).join("<br>")}` : "";
  return `<p class="admin-note admin-ok" role="status">${icon("check", 15)}<span><strong>Escrita a partir do banner.</strong> Confira tudo e marque <strong>Publicada</strong> (e <strong>Destaque</strong>, se for uma campanha).${avisos}</span></p>`;
}

async function novaNoticiaPelaImagem(input) {
  const file = input.files?.[0];
  input.value = "";
  if (!file || lendoCartaz) return;
  if (!UPLOAD_RULES.image.types.includes(file.type)) return showToast(`Arquivo inválido: envie uma ${UPLOAD_RULES.image.label}.`, "error");
  if (!(await adminEnsureAccess())) return;
  lendoCartaz = true;
  marcarBotoesCartaz(true);
  showToast("Lendo o banner… pode levar até 1 minuto.");
  try {
    const [url, leitura] = await Promise.all([
      uploadFile(file, "noticias"),
      lerCartazNoServidor(file, null, "noticia").then(
        (campos) => ({ campos }),
        (erro) => ({ erro }),
      ),
    ]);
    const c = leitura.campos || {};
    const titulo = c.titulo || "Nova notícia";
    const created = await dbWrite(
      db("news")
        .insert({
          title: titulo,
          slug: `${slugify(titulo) || "noticia"}-${Date.now().toString(36).slice(-4)}`,
          summary: c.resumo || "",
          content: c.conteudo || "",
          cover_image: url,
          published_at: localISO(),
          author: "",
          featured: false,
          published: false,
        })
        .select()
        .single(),
      null,
      "Erro ao criar notícia.",
    );
    if (!created) return;
    data.news.unshift(mapNews(created));
    noticiaLida = { id: created.id, avisos: c.avisos || [], erro: leitura.erro ? leitura.erro.userMessage || "tente de novo." : "" };
    renderAdmin();
    requestAnimationFrame(() => document.getElementById(`noticia-${created.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    if (leitura.erro) showToast("Notícia criada só com o banner: não deu para ler a imagem.", "error");
    else showToast("Notícia escrita a partir do banner! Confira e marque Publicada.", "success");
  } catch (e) {
    console.error("Nova notícia pela imagem:", e);
    showToast(e.userMessage || "Erro ao enviar a imagem.", "error");
  } finally {
    lendoCartaz = false;
    marcarBotoesCartaz(false);
  }
}

const fmtDia = (iso) => (iso ? new Date(iso + "T12:00:00Z").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : "");
function validadeNoticiaTexto(n) {
  const fim = noticiaUltimoDia(n);
  if (!fim) return "";
  const quando = noticiaVencida(n) ? `Saiu do site depois de ${fmtDia(fim)}.` : `Aparece no site até ${fmtDia(fim)}.`;
  return n.expires_at ? quando : `${quando} Vazio = 1 semana depois da data.`;
}

async function updateNews(i, key, val) {
  const n = data.news[i];
  if (!n) return;
  n[key] = val;
  if (await dbWrite(db("news").update({ [key]: val === "" && (key === "published_at" || key === "expires_at") ? null : val }).eq("id", n.id), "Notícia atualizada!", "Erro ao atualizar notícia.")) {
    renderSite();
    if (key === "expires_at" || key === "published_at") renderAdmin(); // atualiza a dica da validade
  }
}

async function removeNews(i) {
  const n = data.news[i];
  if (n?.sourceId) {
    if (!confirm(`Tirar "${n.title}" do site? Ela não volta nas sugestões.`)) return;
    return dismissSedeNews(i);
  }
  if (!n || !confirm(`Deseja excluir "${n.title}"?`)) return;
  if (!(await dbWrite(db("news").delete().eq("id", n.id), "Notícia excluída!", "Erro ao excluir notícia."))) return;
  data.news.splice(i, 1);
  renderAdmin();
  renderSite();
}

/* ---- NOTIFICAÇÃO NO CELULAR (api/rotina/notificar → api/_lib/push.mjs) ---- */
const PUSH_PAGINAS = [["/", "Página inicial"], ["/cultos", "Cultos"], ["/eventos", "Eventos"], ["/videos", "Vídeos"], ["/podcast", "Podcast"], ["/noticias", "Notícias"], ["/ebd", "EBD"]];
const pushRascunho = { titulo: "", texto: "", url: "/" };

function pushAdminHTML() {
  setTimeout(pushQuantos, 0);
  return `
      <div class="admin-card" id="pushCard">
        <div class="admin-card-head"><h3>Notificação no celular</h3></div>
        <p class="field-hint">Chega na hora para quem tocou em “Receber avisos” no site. Use só para o que é importante. A de “Estamos ao vivo” sai sozinha quando a transmissão começa.</p>
        <p class="field-hint" id="pushQuantos" role="status"></p>
        <div class="field-row">
          ${field("Título", `<input type="text" maxlength="60" value="${esc(pushRascunho.titulo)}" placeholder="Ex.: Culto da Virada" oninput="pushRascunho.titulo=this.value">`)}
          ${field("Ao tocar, abre", `<select onchange="pushRascunho.url=this.value">${PUSH_PAGINAS.map(([v, n]) => `<option value="${v}" ${pushRascunho.url === v ? "selected" : ""}>${n}</option>`).join("")}</select>`)}
          ${field("Texto", `<textarea maxlength="200" rows="2" oninput="pushRascunho.texto=this.value">${esc(pushRascunho.texto)}</textarea>`, true)}
        </div>
        <div class="admin-card-foot end"><button class="btn btn-primary btn-sm" type="button" data-push-btn onclick="pushEnviarRascunho()">${icon("bell", 14)} Enviar notificação</button></div>
      </div>`;
}

async function pushQuantos() {
  const { data: q, error } = await supabaseClient.rpc("push_quantos");
  const el = document.getElementById("pushQuantos");
  if (!el) return;
  if (error) el.textContent = /find the function/i.test(error.message || "") ? "Ainda não está ligado: falta rodar supabase/migrations/20261222170000_notificacoes.sql no Supabase." : "Não deu para ver quantos aparelhos recebem agora.";
  else el.textContent = `Hoje recebem: ${q.avisos} aparelho(s) os avisos e ${q.aovivo} o “Estamos ao vivo”.`;
}

// → false se não enviou; senão { total, enviadas, falhas }
async function pushEnviar({ titulo, texto, url }) {
  if (!confirm(`Enviar agora para todos os celulares inscritos? Não dá para desfazer.\n\n${titulo}\n${texto}`)) return false;
  if (!(await adminEnsureAccess())) return false;
  const botoes = document.querySelectorAll("[data-push-btn]");
  botoes.forEach((b) => (b.disabled = true));
  showToast("Enviando…");
  try {
    const { data: s } = await supabaseClient.auth.getSession();
    const res = await fetch("/api/rotina/notificar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.session?.access_token || ""}` },
      body: JSON.stringify({ titulo, texto, url }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`);
    showToast(r.total ? `Notificação enviada para ${r.enviadas} de ${r.total} aparelho(s).` : "Ninguém ligou os avisos ainda: nada foi enviado.", r.falhas ? "error" : "success");
    return r;
  } catch (e) {
    console.error("notificar:", e);
    showToast(`Não deu para enviar: ${e.message}`, "error");
    return false;
  } finally {
    botoes.forEach((b) => (b.disabled = false));
  }
}

async function pushEnviarRascunho() {
  const p = { titulo: pushRascunho.titulo.trim(), texto: pushRascunho.texto.trim(), url: pushRascunho.url };
  if (!p.titulo || !p.texto) return showToast("Escreva o título e o texto.", "error");
  if (!(await pushEnviar(p))) return;
  Object.assign(pushRascunho, { titulo: "", texto: "", url: "/" });
  if (document.getElementById("pushCard")) renderAdmin();
}

// Anota na mudança o que foi enviado, só se chegou a pelo menos um aparelho.
async function avisarMudanca(i) {
  const { id } = data.cultosDatas[i];
  const msg = mudancaMensagem(data.cultosDatas[i]);
  const r = await pushEnviar({ ...msg, url: "/cultos" });
  if (!r || !(r.enviadas > 0)) return;
  // procura pelo id: a lista pode ter mudado durante o envio
  data.cultosDatas = data.cultosDatas.map((m) => (m.id === id ? { ...m, aviso: { em: new Date().toISOString(), ...msg } } : m));
  persist({ rerenderAdmin: true, silencioso: true }); // deixa na tela o "Notificação enviada para…"
}

/* ---- AVISOS ---- */
function tabAnnouncements() {
  return `
    ${topbar("Avisos", `<button class="btn btn-primary btn-sm" type="button" onclick="addAnnouncement()">+ Novo aviso</button>`)}
    ${pushAdminHTML()}
    ${
      data.announcements.length
        ? data.announcements
            .map(
              (a, i) => `
      <div class="admin-card">
        <div class="field-row">
          ${field("Texto", `<textarea onchange="updateAnnouncement(${i},'text',this.value)">${esc(a.text)}</textarea>`, true)}
          ${field(
            "Prioridade",
            `<select onchange="updateAnnouncement(${i},'priority',this.value)">${["baixa", "média", "alta"].map((o) => `<option value="${o}" ${a.priority === o ? "selected" : ""}>${o}</option>`).join("")}</select>`,
          )}
          ${field("Cor", `<input type="color" value="${esc(a.color)}" onchange="updateAnnouncement(${i},'color',this.value)">`)}
          ${field("Início", `<input type="date" value="${esc(a.startDate)}" onchange="updateAnnouncement(${i},'startDate',this.value)">`)}
          ${field("Expira em", `<input type="date" value="${esc(a.endDate)}" onchange="updateAnnouncement(${i},'endDate',this.value)">`)}
          ${field("Link (opcional)", `<input type="url" value="${esc(a.link)}" onchange="updateAnnouncement(${i},'link',this.value)">`, true)}
        </div>
        <div class="admin-card-foot end"><button class="btn btn-danger btn-sm" type="button" onclick="removeAnnouncement(${i})">Excluir aviso</button></div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhum aviso cadastrado.")
    }`;
}

async function addAnnouncement() {
  const created = await dbWrite(
    db("announcements").insert({ text: "Novo aviso", priority: "média", color: "#E3A857", link: "", start_date: localISO(), end_date: null }).select().single(),
    "Aviso criado!",
    "Erro ao criar aviso.",
  );
  if (!created) return;
  data.announcements.unshift(mapAnnouncement(created));
  renderAdmin();
  renderSite();
}

async function removeAnnouncement(i) {
  const ann = data.announcements[i];
  if (!ann || !confirm("Deseja realmente excluir este aviso?")) return;
  if (!(await dbWrite(db("announcements").delete().eq("id", ann.id), "Aviso excluído!", "Erro ao excluir aviso."))) return;
  data.announcements.splice(i, 1);
  renderAdmin();
  renderSite();
}

async function updateAnnouncement(i, key, val) {
  const ann = data.announcements[i];
  ann[key] = val;
  const column = { startDate: "start_date", endDate: "end_date" }[key] || key;
  if (await dbWrite(db("announcements").update({ [column]: val === "" ? null : val }).eq("id", ann.id), "Aviso atualizado!", "Erro ao atualizar aviso.")) {
    renderSite();
  }
}

/* ---- MINISTÉRIOS ---- */
function tabMinistries() {
  return `
    ${topbar("Departamentos", `<button class="btn btn-primary btn-sm" type="button" onclick="addMinistry()">+ Novo departamento</button>`)}
    ${
      (data.ministries || []).length
        ? data.ministries
            .map(
              (m, i) => `
      <div class="admin-card">
        <div class="field-row">
          ${field("Nome", `<input type="text" value="${esc(m.name)}" onchange="updateMinistry(${i},'name',this.value)">`, true)}
          ${field("Descrição", `<textarea onchange="updateMinistry(${i},'description',this.value)">${esc(m.description)}</textarea>`, true)}
          ${field("Responsável", `<input type="text" value="${esc(m.responsible)}" onchange="updateMinistry(${i},'responsible',this.value)">`)}
          ${field("Imagem / logo", `<input type="url" value="${esc(m.image)}" onchange="updateMinistry(${i},'image',this.value)">${uploadRow(m.image, `uploadMinistryCover(this, ${i})`)}`)}
          ${field("Instagram", `<input type="url" value="${esc(m.instagram)}" onchange="updateMinistry(${i},'instagram',this.value)">`)}
          ${field("WhatsApp", `<input type="url" value="${esc(m.whatsapp)}" onchange="updateMinistry(${i},'whatsapp',this.value)">`)}
        </div>
        <div class="ministry-admin-gallery">
          <div class="gallery-admin-head">
            <strong>Fotos do departamento</strong>
            <label class="btn btn-ghost btn-sm upload-label">+ Adicionar fotos<input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onchange="uploadMinistryPhotos(${i},this)"></label>
          </div>
          <div id="ministry-admin-photos-${esc(m.id)}" class="admin-photo-grid"><span class="admin-muted">Carregando fotos…</span></div>
        </div>
        <div class="admin-card-foot end"><button class="btn btn-danger btn-sm" type="button" onclick="removeMinistry(${i})">Excluir departamento</button></div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhum departamento cadastrado.")
    }`;
}

async function refreshMinistryAdminPhotos(onlyId) {
  for (const m of data.ministries || []) {
    if (onlyId && m.id !== onlyId) continue;
    const target = document.getElementById(`ministry-admin-photos-${m.id}`);
    if (!target) continue;
    const { data: photos, error } = await db("ministry_images")
      .select("id,ministry_id,image_url,caption,sort_order,created_at")
      .eq("ministry_id", m.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) {
      target.innerHTML = `<span class="admin-muted admin-photo-error">Erro ao carregar fotos: ${esc(error.message)}</span>`;
      continue;
    }
    target.innerHTML = (photos || []).length
      ? photos
          .map(
            (p) => `<div class="admin-photo-item">
              <img src="${esc(safeUrl(p.image_url))}" alt="${esc(p.caption || "Foto do departamento")}" loading="lazy">
              <button type="button" title="Excluir foto" data-id="${esc(p.id)}" data-ministry="${esc(m.id)}" onclick="deleteMinistryPhoto(this.dataset.id, this.dataset.ministry)">×</button>
            </div>`,
          )
          .join("")
      : '<span class="admin-muted">Nenhuma foto adicionada ainda.</span>';
  }
}

async function uploadMinistryPhotos(index, input) {
  const m = data.ministries[index];
  const files = [...(input.files || [])];
  if (!m || !files.length) return;
  showToast(`Enviando ${files.length} foto(s)…`);
  try {
    const { data: existing } = await db("ministry_images").select("sort_order").eq("ministry_id", m.id).order("sort_order", { ascending: false }).limit(1);
    let sort = (existing?.[0]?.sort_order || 0) + 1;
    for (const file of files) {
      const url = await uploadFile(file, `ministries/${m.id}`);
      const { error } = await db("ministry_images").insert({ ministry_id: m.id, image_url: url, caption: "", sort_order: sort++ });
      if (error) throw error;
    }
    input.value = "";
    await refreshMinistryAdminPhotos(m.id);
    showToast("Fotos adicionadas!", "success");
  } catch (e) {
    console.error(e);
    showToast(e.userMessage || "Erro ao enviar fotos.", "error");
  }
}

async function deleteMinistryPhoto(id, ministryId) {
  if (!confirm("Excluir esta foto do departamento?")) return;
  if (await dbWrite(db("ministry_images").delete().eq("id", id), "Foto excluída!", "Erro ao excluir foto.")) {
    refreshMinistryAdminPhotos(ministryId);
  }
}

async function uploadMinistryCover(input, i) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando imagem…");
  try {
    await updateMinistry(i, "image", await uploadFile(file, "ministries"));
    renderAdmin();
  } catch (e) {
    console.error(e);
    showToast(e.userMessage || "Erro ao enviar imagem.", "error");
  }
}

async function addMinistry() {
  const created = await dbWrite(
    db("ministries").insert({ name: "Novo departamento", description: "", image: "", responsible: "", instagram: "", whatsapp: "" }).select().single(),
    "Departamento criado!",
    "Erro ao criar departamento.",
  );
  if (!created) return;
  data.ministries.unshift(mapMinistry(created));
  renderAdmin();
  renderSite();
}

async function removeMinistry(i) {
  const m = data.ministries[i];
  if (!m || !confirm(`Deseja excluir o departamento "${m.name}"?`)) return;
  if (!(await dbWrite(db("ministries").delete().eq("id", m.id), "Departamento excluído!", "Erro ao excluir."))) return;
  data.ministries.splice(i, 1);
  renderAdmin();
  renderSite();
}

async function updateMinistry(i, key, val) {
  const m = data.ministries[i];
  m[key] = val;
  if (await dbWrite(db("ministries").update({ [key]: val }).eq("id", m.id), "Atualizado!", "Erro ao atualizar.")) {
    renderSite();
  }
}

/* ---- DOAÇÕES ---- */
function tabDonationTypes() {
  const items = data.donationTypes || [];
  return `
    ${topbar("Ofertas e dízimos", `<button class="btn btn-primary btn-sm" type="button" onclick="addDonationType()">+ Nova finalidade</button>`)}
    ${
      items.length
        ? items
            .map(
              (t, i) => `
      <div class="admin-card">
        <h3>Informações gerais</h3>
        <div class="field-row">
          ${field("Nome", `<input type="text" value="${esc(t.name)}" onchange="updateDonationType(${i},'name',this.value)">`)}
          ${field("Slug (endereço)", `<input type="text" value="${esc(t.slug)}" onchange="this.value=slugify(this.value); updateDonationType(${i},'slug',this.value)">`)}
          ${field("Descrição", `<textarea rows="2" onchange="updateDonationType(${i},'description',this.value)">${esc(t.description)}</textarea>`, true)}
        </div>
        <h3>Dados do PIX e QR Code</h3>
        ${
          parsePixKey(t.pix_key)
            ? `<p class="admin-note admin-ok">${icon("check", 14)} Chave PIX válida (${esc(parsePixKey(t.pix_key).type)}).</p>`
            : `<p class="admin-note admin-warn">${icon("x", 14)} ${t.pix_key ? "Chave PIX inválida" : "Sem chave PIX"}: esta finalidade não aparece no site até ser corrigida. Use CPF, CNPJ, e-mail, celular com DDD ou a chave aleatória.</p>`
        }
        ${t.cnpj && !validCNPJ(t.cnpj) ? `<p class="admin-note admin-warn">${icon("x", 14)} CNPJ inválido: não aparece no site.</p>` : ""}
        <div class="pix-admin">
          <div class="field-row">
            ${field("Chave PIX", `<input type="text" value="${esc(t.pix_key)}" onchange="updateDonationType(${i},'pix_key',this.value.trim()); renderAdmin()">`)}
            ${field("CNPJ", `<input type="text" value="${esc(t.cnpj)}" onchange="updateDonationType(${i},'cnpj',this.value.trim()); renderAdmin()">`)}
            ${field("Nome do recebedor", `<input type="text" value="${esc(t.pix_name)}" onchange="updateDonationType(${i},'pix_name',this.value)">`)}
            ${field("Cidade", `<input type="text" value="${esc(t.pix_city)}" onchange="updateDonationType(${i},'pix_city',this.value)">`)}
            ${field("URL do QR Code (opcional)", `<input type="url" value="${esc(t.qr_code_url)}" onchange="updateDonationType(${i},'qr_code_url',this.value)" placeholder="Sem imagem, o QR é gerado a partir da chave">`, true)}
          </div>
          <div class="qr-admin">
            ${safeUrl(t.qr_code_url) ? `<img src="${esc(safeUrl(t.qr_code_url))}" alt="QR Code">` : `<span class="admin-muted">QR gerado automaticamente</span>`}
            <label class="btn btn-ghost btn-sm upload-label">${t.qr_code_url ? "Trocar imagem" : "+ Enviar QR Code"}<input type="file" accept="image/*" hidden onchange="handleQRCodeUpload(this, ${i})"></label>
            ${t.qr_code_url ? `<button class="btn btn-danger btn-sm" type="button" onclick="updateDonationType(${i},'qr_code_url',''); renderAdmin()">Remover</button>` : ""}
          </div>
        </div>
        <div class="admin-card-foot">
          <div class="inline-fields">
            <label class="field-inline">Ordem <input type="number" value="${esc(t.sort_order || i + 1)}" onchange="updateDonationType(${i},'sort_order',Number(this.value))"></label>
            <label class="check"><input type="checkbox" ${t.active !== false ? "checked" : ""} onchange="updateDonationType(${i},'active',this.checked)"> Exibir no site</label>
          </div>
          <button class="btn btn-danger btn-sm" type="button" onclick="removeDonationType(${i})">Excluir finalidade</button>
        </div>
      </div>`,
            )
            .join("")
        : adminEmpty("Nenhuma finalidade cadastrada.")
    }`;
}

async function handleQRCodeUpload(input, index) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando QR Code…");
  try {
    await updateDonationType(index, "qr_code_url", await uploadFile(file, "donations"));
    renderAdmin();
  } catch (e) {
    console.error("Erro no upload:", e);
    showToast(e.userMessage || "Erro ao enviar a imagem.", "error");
  }
}

async function updateDonationType(i, key, val) {
  const t = data.donationTypes[i];
  if (!t) return;
  t[key] = val;
  if (await dbWrite(db("donation_types").update({ [key]: val }).eq("id", t.id), "Doação atualizada!", "Erro ao salvar tipo de doação.")) {
    renderSite();
  }
}

async function addDonationType() {
  const created = await dbWrite(
    db("donation_types")
      .insert({ name: "Nova doação", slug: `nova-doacao-${Date.now()}`, description: "", pix_key: "", pix_name: "", pix_city: "SAO PAULO", cnpj: "", qr_code_url: "", active: true, sort_order: (data.donationTypes || []).length + 1 })
      .select()
      .single(),
    "Finalidade criada!",
    "Erro ao criar tipo de doação.",
  );
  if (!created) return;
  data.donationTypes.push(mapDonationType(created));
  renderAdmin();
  renderSite();
}

async function removeDonationType(i) {
  const t = data.donationTypes[i];
  if (!t || !confirm(`Excluir "${t.name}"?`)) return;
  if (!(await dbWrite(db("donation_types").delete().eq("id", t.id), "Finalidade excluída!", "Erro ao excluir."))) return;
  data.donationTypes.splice(i, 1);
  renderAdmin();
  renderSite();
}

/* ---- SOBRE ---- */
function tabAbout() {
  const a = data.about;
  const leaders = a.leaders || [];
  const milestones = a.milestones || [];
  return `
    ${topbar("Sobre a igreja")}
    <div class="admin-card">
      <div class="field-row">
        ${field("Nossa história", `<textarea rows="5" onchange="updateAbout('history',this.value)">${esc(a.history)}</textarea>`, true)}
        ${field("Missão", `<textarea onchange="updateAbout('mission',this.value)">${esc(a.mission)}</textarea>`, true)}
        ${field("Visão", `<textarea onchange="updateAbout('vision',this.value)">${esc(a.vision)}</textarea>`, true)}
        ${field("Valores (separados por vírgula)", `<input type="text" value="${esc((a.values || []).join(", "))}" onchange="updateAbout('values', this.value.split(',').map(s=>s.trim()).filter(Boolean))">`, true)}
        ${field("Pastor presidente / dirigente", `<input type="text" value="${esc(a.pastor)}" onchange="updateAbout('pastor',this.value)">`)}
      </div>
    </div>
    <div class="admin-card">
      <h3>Declaração de fé</h3>
      <p class="admin-note">Cole o texto oficial aprovado pela igreja, <strong>um artigo por linha</strong>. As referências bíblicas entre parênteses no fim de cada linha viram links para a Bíblia do site. Se ficar vazio, a seção não aparece.</p>
      ${field("Texto", `<textarea rows="8" onchange="updateAbout('faith',this.value)">${esc(a.faith)}</textarea>`, true)}
    </div>
    <div class="admin-card">
      <h3>Liderança</h3>
      <p class="admin-note">Pastores, presbíteros e líderes que podem aparecer no site (com autorização de cada um).</p>
      ${
        leaders.length
          ? leaders
              .map(
                (l, i) => `
        <div class="admin-list-item">
          ${field("Nome", `<input type="text" value="${esc(l.name)}" onchange="updateAboutItem('leaders',${i},'name',this.value)">`)}
          ${field("Função", `<input type="text" value="${esc(l.role)}" onchange="updateAboutItem('leaders',${i},'role',this.value)" placeholder="Ex.: Pastor auxiliar">`)}
          <div class="item-actions"><button class="icon-btn" type="button" onclick="removeAboutItem('leaders',${i})" aria-label="Remover">${icon("x", 16)}</button></div>
        </div>`,
              )
              .join("")
          : `<div class="admin-empty">Nenhum líder cadastrado.</div>`
      }
      <button class="btn btn-ghost btn-sm" type="button" onclick="addAboutItem('leaders', { name: '', role: '' })">+ Adicionar líder</button>
    </div>
    <div class="admin-card">
      <h3>Linha do tempo</h3>
      <p class="admin-note">Fatos marcantes da história da igreja (fundação, inauguração do templo…). Só datas e fatos confirmados. No site, a ordem segue o ano.</p>
      ${
        milestones.length
          ? milestones
              .map(
                (m, i) => `
        <div class="admin-subcard">
          <div class="field-row">
            ${field("Ano ou data", `<input type="text" value="${esc(m.year)}" onchange="updateAboutItem('milestones',${i},'year',this.value)" placeholder="Ex.: 1985">`)}
            ${field("Título", `<input type="text" value="${esc(m.title)}" onchange="updateAboutItem('milestones',${i},'title',this.value)">`)}
            ${field("Texto", `<textarea onchange="updateAboutItem('milestones',${i},'text',this.value)">${esc(m.text)}</textarea>`, true)}
            ${field("Foto (opcional)", `<input type="url" value="${esc(m.image)}" onchange="updateAboutItem('milestones',${i},'image',this.value.trim())">${uploadRow(m.image, `uploadMilestoneImage(this, ${i})`)}`)}
            ${field("Descrição da foto", `<input type="text" value="${esc(m.imageAlt)}" onchange="updateAboutItem('milestones',${i},'imageAlt',this.value)" placeholder="Para leitores de tela">`)}
          </div>
          <div class="admin-card-foot end"><button class="btn btn-danger btn-sm" type="button" onclick="removeAboutItem('milestones',${i})">Remover</button></div>
        </div>`,
              )
              .join("")
          : `<div class="admin-empty">Nenhum fato cadastrado. A linha do tempo fica escondida no site.</div>`
      }
      <button class="btn btn-ghost btn-sm" type="button" onclick="addAboutItem('milestones', { year: '', title: '', text: '', image: '', imageAlt: '' })">+ Adicionar fato</button>
    </div>`;
}

function updateAbout(key, val) {
  data.about[key] = val;
  persist();
}

function addAboutItem(list, item) {
  data.about[list] = [...(data.about[list] || []), item];
  persist({ rerenderAdmin: true });
}

function updateAboutItem(list, i, key, val) {
  if (!data.about[list]?.[i]) return;
  data.about[list][i][key] = val;
  persist();
}

function removeAboutItem(list, i) {
  if (!confirm("Remover este item?")) return;
  data.about[list].splice(i, 1);
  persist({ rerenderAdmin: true });
}

async function uploadMilestoneImage(input, i) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando foto…");
  try {
    updateAboutItem("milestones", i, "image", await uploadFile(file, "historia"));
    renderAdmin();
  } catch (e) {
    console.error(e);
    showToast(e.userMessage || "Erro ao enviar a foto.", "error");
  }
}

/* ---- PRIMEIRA VISITA ---- */
function tabFirstVisit() {
  const fv = data.firstVisit || {};
  const box = (key, label, hint, rows = 4) =>
    field(label, `<textarea rows="${rows}" onchange="updateFirstVisit('${key}',this.value)" placeholder="${esc(hint)}">${esc(fv[key])}</textarea>`, true);
  return `
    ${topbar("Primeira visita")}
    <div class="admin-card">
      <p class="admin-note">Página para quem nunca veio à igreja (/primeira-visita). Horários, endereço e WhatsApp vêm das abas “Cultos” e “Igreja & redes”. Cada bloco abaixo só aparece no site se for preenchido.</p>
      <div class="field-row">
        ${box("intro", "Mensagem de boas-vindas", "Ex.: Que bom que você quer nos conhecer!", 3)}
        ${box("expect", "O que esperar de um culto", "Duração média, como é o louvor, se há recepção na entrada…")}
        ${box("kids", "Para as crianças", "Existe culto infantil ou espaço para as crianças? Em quais horários?")}
        ${box("accessibility", "Acessibilidade", "Rampa, banheiro adaptado, lugares reservados…")}
        ${box("directions", "Como chegar", "Estação de metrô ou ônibus mais próximos, estacionamento…")}
      </div>
    </div>`;
}

function updateFirstVisit(key, val) {
  data.firstVisit = { ...(data.firstVisit || {}), [key]: val };
  persist();
}

/* ---- IGREJA & REDES ---- */
function tabChurch() {
  const c = data.church;
  const s = data.socials;
  return `
    ${topbar("Dados da igreja")}
    <div class="admin-card">
      <div class="field-row">
        ${field("Nome da igreja", `<input type="text" value="${esc(c.name)}" onchange="updateChurch('name',this.value)">`, true)}
        ${field("Endereço", `<input type="text" value="${esc(c.address)}" onchange="updateChurch('address',this.value)">`, true)}
        ${field("Telefone", `<input type="text" value="${esc(c.phone)}" onchange="updateChurch('phone',this.value)">`)}
        ${field("Link do Google Maps", `<input type="url" value="${esc(c.mapsUrl)}" onchange="updateChurch('mapsUrl',this.value)">`)}
        ${field("Logo (URL)", `<input type="url" value="${esc(c.logoUrl)}" onchange="updateChurch('logoUrl',this.value)" placeholder="Deixe vazio para usar a logo padrão">${uploadRow(c.logoUrl, "uploadChurchLogo(this)")}`, true)}
        ${field("ID do canal do YouTube (para o botão “Ao vivo”)", `<input type="text" value="${esc(c.liveChannelId)}" onchange="updateChurch('liveChannelId',this.value.trim())" placeholder="UC…">`, true)}
        ${field("Juntar lives do mesmo culto (minutos)", `<input type="number" min="10" max="240" step="5" value="${esc(String(c.liveJuntarMin || 60))}" onchange="updateJuntarMin(this.value)">`)}
        ${field("E-mail para assuntos de privacidade (LGPD)", `<input type="email" value="${esc(c.privacyEmail)}" onchange="updateChurch('privacyEmail',this.value.trim())" placeholder="Aparece na Política de Privacidade">`, true)}
      </div>
      <p class="admin-note">Com o ID do canal preenchido, o botão “Ao vivo” abre a transmissão dentro do site. Sem ele, o botão leva para a biblioteca de vídeos.</p>
      <p class="admin-note">Juntar lives: quando a transmissão cai e a mídia abre outra live, a que começou até esse tanto de minutos depois do fim da anterior vira a próxima parte do mesmo culto (vale também depois da meia-noite, no culto da virada). Lives com intervalo maior (EBD de manhã e culto à noite) ficam separadas.</p>
    </div>
    <div class="admin-card">
      <h3>Resumo semanal e alertas por e-mail</h3>
      <p class="admin-note">Toda <strong>segunda de manhã</strong> a equipe recebe um e-mail com os eventos e avisos da semana, os livros atrasados (com o botão para cobrar no WhatsApp), os pedidos da biblioteca, as notícias da sede esperando aprovação e as lições da EBD de domingo. E, se alguma coisa automática parar (vídeos do YouTube, lições da EBD, biblioteca, notícias da sede), chega um <strong>aviso</strong> no mesmo dia.</p>
      <p class="admin-note">Para não cair no spam: adicione <strong>site@adbelemparquealvim.org.br</strong> aos contatos e, se o primeiro e-mail cair lá, marque “Não é spam”.</p>
      <div class="item-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-rotina-btn onclick="rotinaAgora('resumo')">${icon("calendar", 14)} Enviar o resumo agora</button>
        <button class="btn btn-ghost btn-sm" type="button" data-rotina-btn onclick="rotinaAgora('alertas')">${icon("megaphone", 14)} Testar o alerta</button>
      </div>
    </div>
    <div class="admin-card">
      <h3>Redes sociais</h3>
      ${socialRow("Instagram", "instagram", c.instagramUrl, s.instagram?.enabled)}
      ${socialRow("YouTube", "youtube", c.youtubeUrl, s.youtube?.enabled)}
      ${socialRow("Facebook", "facebook", c.facebookUrl, s.facebook?.enabled)}
      ${socialRow("WhatsApp", "whatsapp", c.whatsapp, s.whatsapp?.enabled)}
    </div>`;
}

// Botões do cartão "Resumo semanal e alertas" (api/rotina/[tarefa].mjs).
async function rotinaAgora(tarefa) {
  if (!(await adminEnsureAccess())) return;
  const botoes = document.querySelectorAll("[data-rotina-btn]");
  botoes.forEach((b) => (b.disabled = true));
  showToast("Enviando…");
  try {
    const { data: s } = await supabaseClient.auth.getSession();
    const res = await fetch(`/api/rotina/${tarefa}`, { method: "POST", headers: { Authorization: `Bearer ${s?.session?.access_token || ""}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    if (tarefa === "resumo")
      showToast(
        `Resumo enviado para ${body.para} pessoa(s)${body.biblioteca?.para ? ` e “Biblioteca da semana” para ${body.biblioteca.para} responsável(is)` : ""}${body.biblioteca?.erro ? `; o da biblioteca falhou: ${body.biblioteca.erro}` : ""}. Confira a caixa de entrada (e o spam).`,
        body.biblioteca?.erro ? "error" : "success",
      );
    else showToast(body.problemas?.length ? `Alerta de teste enviado: ${body.problemas.length} problema(s) agora.` : "Alerta de teste enviado: nenhum problema agora.", "success");
  } catch (e) {
    console.error("rotina:", e);
    showToast(`Não deu para enviar: ${e.message}`, "error");
  } finally {
    botoes.forEach((b) => (b.disabled = false));
  }
}

function socialRow(label, key, url, enabled) {
  const urlKey = key === "whatsapp" ? "whatsapp" : key + "Url";
  return `
    <div class="admin-list-item">
      ${field(label, `<input type="url" value="${esc(url)}" onchange="updateChurch('${urlKey}', this.value)">`)}
      <label class="check"><input type="checkbox" ${enabled ? "checked" : ""} onchange="toggleSocial('${key}', this.checked)"> Ativo</label>
    </div>`;
}

async function uploadChurchLogo(input) {
  const file = input.files?.[0];
  if (!file) return;
  showToast("Enviando logo…");
  try {
    updateChurch("logoUrl", await uploadFile(file, "logo"));
    renderAdmin();
  } catch (e) {
    console.error(e);
    showToast(e.userMessage || "Erro ao enviar a logo.", "error");
  }
}

function updateChurch(key, val) {
  data.church[key] = val;
  persist();
}

function toggleSocial(key, val) {
  data.socials[key] = { ...(data.socials[key] || {}), enabled: val };
  persist();
}
