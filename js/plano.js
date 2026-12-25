/* ============================================================
   PLANO DE LEITURA — a Bíblia um pouco por dia
   ------------------------------------------------------------
   Endereços:
     /plano        escolher um plano
     /plano/<id>   o plano: leitura de hoje, sequência e todos os dias
   Os planos ficam em js/compartilhado.js (PLANOS) e os capítulos de cada
   dia em js/plano-dados.js (scripts/gerar-planos.mjs).

   Sem cadastro: tudo fica só neste aparelho, em localStorage "plano-leitura":
     { ativo: "<id>" | "",
       planos: { "<id>": { inicio: "AAAA-MM-DD", lidos: { "JOH.3": "AAAA-MM-DD" } } },
       dias: ["AAAA-MM-DD", …] }   dias lidos em planos que recomeçaram
   "Dia 12" é o primeiro dia ainda não concluído, e não a data: quem falha um
   dia continua de onde parou, sem leitura atrasada acumulando.
   Sequência = dias seguidos com pelo menos um capítulo marcado, em qualquer plano.
   ============================================================ */
const PLANO_KEY = "plano-leitura";
const planoPorId = (id) => SITE_SHARED.PLANOS.find((p) => p.id === id) || null;

// Os capítulos do dia n (1, 2, 3…): ["GEN.1", "GEN.2", "MAT.1"]
function planoCapitulos(id, n) {
  return (PLANO_DADOS[id]?.dias[n - 1] || "").split(" ").filter(Boolean).flatMap((parte) => {
    const [code, faixa] = parte.split(".");
    const [de, ate = de] = faixa.split("-").map(Number);
    return Array.from({ length: ate - de + 1 }, (_, i) => `${code}.${de + i}`);
  });
}

/* ---------- O que fica guardado no aparelho ---------- */
function planoEstado() {
  const vazio = { ativo: "", planos: {}, dias: [] };
  try {
    const s = JSON.parse(localStorage.getItem(PLANO_KEY) || "null");
    if (!s || typeof s !== "object") return vazio;
    const planos = {};
    for (const p of SITE_SHARED.PLANOS) {
      const g = s.planos?.[p.id];
      if (!g || typeof g !== "object") continue;
      const lidos = Object.entries(g.lidos || {}).filter(([k, d]) => /^[0-9A-Z]{3}\.\d{1,3}$/.test(k) && SITE_SHARED.isoValido(d));
      planos[p.id] = { inicio: SITE_SHARED.isoValido(g.inicio) ? g.inicio : SITE_SHARED.spToday(), lidos: Object.fromEntries(lidos) };
    }
    return { ativo: planos[s.ativo] ? s.ativo : "", planos, dias: (Array.isArray(s.dias) ? s.dias : []).filter(SITE_SHARED.isoValido) };
  } catch {
    return vazio;
  }
}

function planoSalvar(s) {
  try {
    localStorage.setItem(PLANO_KEY, JSON.stringify(s));
    return true;
  } catch {
    showToast("Não foi possível guardar neste aparelho.", "error");
    return false;
  }
}

/* ---------- Contas (sem tela) ---------- */
const planoDiaFeito = (id, n, lidos) => planoCapitulos(id, n).every((c) => lidos[c]);

// Resumo do plano: { atual: primeiro dia por fazer (0 = acabou), feitos, hoje: dia concluído hoje (0 = nenhum) }
function planoResumo(id, s = planoEstado(), hoje = SITE_SHARED.spToday()) {
  const total = planoPorId(id).dias;
  const lidos = s.planos[id]?.lidos || {};
  const r = { atual: 0, feitos: 0, hoje: 0, total };
  for (let n = 1; n <= total; n++) {
    if (!planoDiaFeito(id, n, lidos)) r.atual ||= n;
    else {
      r.feitos++;
      if (planoCapitulos(id, n).some((c) => lidos[c] === hoje)) r.hoje = n;
    }
  }
  return r;
}

// Dias seguidos de leitura. Hoje ainda sem ler não quebra a sequência: ela conta até ontem.
function planoSequencia(s = planoEstado(), hoje = SITE_SHARED.spToday()) {
  const lidos = new Set([...s.dias, ...Object.values(s.planos).flatMap((p) => Object.values(p.lidos))]);
  let dia = lidos.has(hoje) ? hoje : somaDiasISO(hoje, -1);
  let n = 0;
  for (; lidos.has(dia); dia = somaDiasISO(dia, -1)) n++;
  return { dias: n, hoje: lidos.has(hoje) };
}

const planoDias = (n) => `${n} ${n === 1 ? "dia" : "dias"}`;
const planoSequenciaTexto = (q) => (q.dias ? `${planoDias(q.dias)} ${q.dias === 1 ? "de leitura" : "seguidos"}` : "Comece hoje");

// "GEN.3" → { book, cap, nome, url }. Só depois de bibleIndex().
function planoRef(c) {
  const [code, cap] = c.split(".");
  const book = BIBLE.byCode.get(code);
  return { book, cap: Number(cap), nome: `${book.name} ${cap}`, url: `/biblia/${book.slug}/${cap}` };
}

// "Gênesis 1–2 e Mateus 1"
function planoResumoDia(id, n) {
  const partes = PLANO_DADOS[id].dias[n - 1].split(" ").map((p) => {
    const [code, faixa] = p.split(".");
    return `${BIBLE.byCode.get(code).name} ${faixa.replace("-", "–")}`;
  });
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}` : partes[0];
}

/* ---------- Ações ---------- */
function planoComecar(id) {
  if (!planoPorId(id)) return;
  const s = planoEstado();
  s.planos[id] ||= { inicio: SITE_SHARED.spToday(), lidos: {} };
  s.ativo = id;
  if (!planoSalvar(s)) return;
  planoDiaVisto = 0;
  if (currentRoute() === `plano/${id}`) planoRedesenhar("planoHoje");
  else navigateTo(`/plano/${id}`);
}

function planoRecomecar(id) {
  if (!confirm("Recomeçar este plano do dia 1? Os capítulos marcados nele serão desmarcados. A sua sequência de dias continua.")) return;
  const s = planoEstado();
  if (!s.planos[id]) return;
  s.dias = [...new Set([...s.dias, ...Object.values(s.planos[id].lidos)])].sort().slice(-400);
  s.planos[id] = { inicio: SITE_SHARED.spToday(), lidos: {} };
  s.ativo = id;
  if (!planoSalvar(s)) return;
  planoDiaVisto = 0;
  planoRedesenhar("planoHoje");
}

// Marca (ou desmarca) capítulos no plano. Guarda a data de hoje, que vale para a sequência.
function planoMarcar(id, caps, on) {
  const s = planoEstado();
  const g = s.planos[id];
  if (!g) return false;
  for (const c of caps) {
    if (!on) delete g.lidos[c];
    else g.lidos[c] ||= SITE_SHARED.spToday();
  }
  return planoSalvar(s);
}

function planoAvisoDia(id, n) {
  const s = planoEstado();
  if (!planoDiaFeito(id, n, s.planos[id].lidos)) return "";
  return planoResumo(id, s).atual ? `Dia ${n} concluído! ${planoSequenciaTexto(planoSequencia(s))}.` : "Você concluiu o plano inteiro!";
}

function planoToggle(el) {
  const { plano, dia, cap } = el.dataset;
  if (!planoMarcar(plano, [cap], el.checked)) return void (el.checked = !el.checked);
  const aviso = el.checked ? planoAvisoDia(plano, Number(dia)) : "";
  planoDiaVisto = Number(dia); // continua no mesmo dia, mesmo se ele acabou de ser concluído
  planoRedesenhar(el.id);
  if (aviso) showToast(aviso, "success");
}

function planoMarcarDia(id, n) {
  if (!planoMarcar(id, planoCapitulos(id, n), true)) return;
  planoDiaVisto = n;
  planoRedesenhar("planoHoje");
  showToast(planoAvisoDia(id, n), "success");
}

function planoVerDia(n) {
  planoDiaVisto = n;
  planoRedesenhar("planoHoje");
}

// Agenda do celular, todo dia no horário escolhido (js/extras.js).
function planoLembrar(id) {
  const p = planoPorId(id);
  const hora = document.getElementById("planoHora")?.value || "";
  if (!/^\d{2}:\d{2}$/.test(hora)) return showToast("Escolha o horário do lembrete.", "error");
  const hoje = SITE_SHARED.spToday();
  const faltam = Math.max(1, p.dias - planoResumo(id).feitos);
  downloadICS({
    uid: `plano-${id}`,
    title: "Leitura da Bíblia",
    start: icsLocal(hoje, hora),
    end: icsLocal(hoje, hora, 15),
    description: `${p.nome}. Abra a leitura de hoje: ${location.origin}/plano/${id}`,
    url: `${location.origin}/plano/${id}`,
    rrule: `FREQ=DAILY;COUNT=${faltam}`,
    alarme: "PT0M",
  });
}

function planoCompartilhar(id) {
  const p = planoPorId(id);
  return compartilhar({ title: p.nome, text: `Vamos ler a Bíblia juntos? ${p.nome}`, url: `${location.origin}/plano/${id}`, fallback: "whatsapp" }); // js/site.js
}

/* ---------- Páginas ---------- */
let planoDiaVisto = 0; // dia aberto na página do plano (0 = o de hoje)
let planoViewToken = 0;

function planoPageHTML() {
  return `<section class="plano-page" id="planoRoot">
    <div class="container bible-loading"><span class="sr-only" role="status">Carregando…</span>
      <div class="bible-skel bible-skel-title"></div>
      <div class="bible-skel"></div><div class="bible-skel"></div><div class="bible-skel short"></div>
    </div>
  </section>`;
}

async function initPlanoView(param) {
  const token = ++planoViewToken;
  const root = document.getElementById("planoRoot");
  if (!root) return;
  if (root.dataset.plano !== param) planoDiaVisto = 0;
  root.dataset.plano = param;
  try {
    await bibleIndex(); // os nomes dos livros
    if (token !== planoViewToken || !document.body.contains(root)) return;
    const p = planoPorId(param);
    if (!param) renderPlanoLista(root);
    else if (p) renderPlano(root, p);
    else {
      setMeta("Plano não encontrado", ROUTE_META.plano[1], location.pathname, { noindex: true });
      announce("Plano não encontrado");
      root.innerHTML = `<div class="container plano-body">${emptyState("book", "Plano não encontrado", "Veja os planos de leitura que temos.", `<a class="btn btn-primary btn-sm" href="/plano">Ver os planos</a>`, "h1")}</div>`;
    }
    initReveal(root);
    settleTop();
  } catch (e) {
    console.error("Plano de leitura:", e);
    if (token !== planoViewToken) return;
    root.innerHTML = `<div class="container plano-body">${emptyState(
      "book",
      "Não foi possível abrir o plano agora",
      navigator.onLine ? "Tente novamente em instantes." : "Você está sem internet.",
      `<button class="btn btn-primary btn-sm" type="button" data-onclick="initPlanoView(routeParam(currentRoute()))">Tentar de novo</button>`,
    )}</div>`;
  }
}

// Redesenha a página do plano no mesmo lugar e devolve o foco (teclado e leitor de tela).
function planoRedesenhar(foco) {
  const root = document.getElementById("planoRoot");
  const p = planoPorId(root?.dataset.plano);
  if (!p) return;
  const aberto = document.getElementById("planoTodos")?.open;
  renderPlano(root, p);
  if (aberto) document.getElementById("planoTodos").open = true;
  document.getElementById(foco)?.focus({ preventScroll: foco !== "planoHoje" });
}

const planoBarra = (feitos, total, nome) =>
  `<div class="plano-barra" role="progressbar" aria-label="${esc(nome)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${feitos}" aria-valuetext="${feitos} de ${planoDias(total)}"><i style="width:${((feitos / total) * 100).toFixed(1)}%"></i></div>`;

const planoMedia = (id) => Math.round(PLANO_DADOS[id].min.reduce((a, b) => a + b, 0) / PLANO_DADOS[id].min.length);

function planoNotaHTML() {
  return `<p class="plano-nota">Sem cadastro: o seu progresso fica guardado só neste aparelho. Se você limpar os dados do navegador ou trocar de celular, ele não vai junto.</p>`;
}

function renderPlanoLista(root) {
  setMeta(ROUTE_META.plano[0], ROUTE_META.plano[1], "/plano");
  const s = planoEstado();
  root.innerHTML = `
    <div class="bible-hero">
      <div class="container">
        <span class="eyebrow">${icon("book", 15)} Um pouco por dia</span>
        <h1>Plano de leitura</h1>
        <p class="lead">Escolha um plano, leia aqui mesmo no site e vá marcando. Se falhar um dia, é só continuar de onde parou.</p>
      </div>
    </div>
    <div class="container plano-body">
      <div class="plano-lista">
        ${SITE_SHARED.PLANOS.map((p) => {
          const r = s.planos[p.id] && planoResumo(p.id, s);
          const ativo = s.ativo === p.id;
          return `<a class="plano-card${ativo ? " is-ativo" : ""}" href="/plano/${p.id}">
          ${ativo ? `<span class="plano-selo">Seu plano</span>` : ""}
          <h2>${esc(p.nome)}</h2>
          <p>${esc(p.descricao)}</p>
          ${r ? planoBarra(r.feitos, r.total, `Progresso: ${p.nome}`) : ""}
          <span class="plano-card-pe"><span>${icon("clock", 15)} cerca de ${planoMedia(p.id)} min por dia</span><b>${!r ? "Ver plano" : r.atual ? `Dia ${r.atual} de ${r.total}` : "Concluído"} ${icon("arrow", 14)}</b></span>
        </a>`;
        }).join("")}
      </div>
      ${planoNotaHTML()}
    </div>`;
}

function renderPlano(root, p) {
  setMeta(p.nome, p.descricao, `/plano/${p.id}`);
  const s = planoEstado();
  const g = s.planos[p.id];
  const r = planoResumo(p.id, s);
  const seq = planoSequencia(s);
  const ativo = !!g && s.ativo === p.id;
  const n = planoDiaVisto || (ativo ? r.hoje || r.atual || r.total : 1);
  const lidos = g?.lidos || {};
  const caps = planoCapitulos(p.id, n);
  const feito = planoDiaFeito(p.id, n, lidos);
  const proximo = r.atual && r.atual !== n ? r.atual : 0;
  const quando = !ativo ? "" : n === r.hoje ? "Leitura de hoje feita" : n === r.atual ? (r.hoje ? "Próxima leitura" : "Leitura de hoje") : feito ? "Dia concluído" : "Mais adiante";

  root.innerHTML = `
    <div class="container plano-um">
      <a class="back-link" href="/plano">${icon("arrowBack", 16)} Todos os planos</a>
      <header class="plano-head">
        <h1>${esc(p.nome)}</h1>
        <p>${esc(p.descricao)}</p>
      </header>
      ${
        ativo
          ? `<div class="plano-resumo">
        <div class="plano-numeros">
          <span><b>${r.feitos}</b> de ${planoDias(r.total)}</span>
          <span class="plano-seq${seq.hoje ? " is-hoje" : ""}">${icon("sunrise", 18)} <b>${planoSequenciaTexto(seq)}</b></span>
        </div>
        ${planoBarra(r.feitos, r.total, "Seu progresso no plano")}
      </div>`
          : `<div class="plano-comecar">
        <button class="btn btn-primary btn-lg" type="button" data-onclick="planoComecar('${p.id}')">${g ? "Continuar este plano" : "Começar este plano"}</button>
        <span>${icon("clock", 16)} cerca de ${planoMedia(p.id)} min por dia</span>
      </div>`
      }
      ${ativo && !r.atual ? `<p class="plano-fim">${icon("check", 20)} <span><strong>Você concluiu o plano inteiro!</strong> Que a Palavra continue dando fruto na sua vida. <a href="/plano">Escolher outro plano</a></span></p>` : ""}
      <section class="plano-dia${feito ? " is-feito" : ""}" aria-labelledby="planoHoje">
        <div class="plano-dia-topo">
          <button class="icon-btn" type="button" data-onclick="planoVerDia(${n - 1})" aria-label="Dia anterior"${n > 1 ? "" : " disabled"}>${icon("left", 18)}</button>
          <div>
            ${quando ? `<span class="eyebrow">${quando}</span>` : ""}
            <h2 id="planoHoje" tabindex="-1">Dia ${n}</h2>
            <small>cerca de ${PLANO_DADOS[p.id].min[n - 1]} min</small>
          </div>
          <button class="icon-btn" type="button" data-onclick="planoVerDia(${n + 1})" aria-label="Próximo dia"${n < r.total ? "" : " disabled"}>${icon("right", 18)}</button>
        </div>
        <ul class="plano-caps">
          ${caps
            .map((c, i) => {
              const ref = planoRef(c);
              return `<li>
            ${ativo ? `<label class="plano-check"><input type="checkbox" id="planoCap${i}" data-plano="${p.id}" data-dia="${n}" data-cap="${c}" data-onchange="planoToggle(this)"${lidos[c] ? " checked" : ""}><span class="sr-only">Marcar ${esc(ref.nome)} como lido</span></label>` : ""}
            <a href="${ref.url}">${esc(ref.nome)} <span>Ler ${icon("arrow", 14)}</span></a>
          </li>`;
            })
            .join("")}
        </ul>
        ${ativo && !feito && caps.length > 1 ? `<button class="btn btn-ghost btn-sm" type="button" data-onclick="planoMarcarDia('${p.id}', ${n})">${icon("check", 15)} Marcar o dia todo</button>` : ""}
        ${ativo && proximo ? `<button class="btn ${feito ? "btn-primary" : "btn-ghost"} btn-sm" type="button" data-onclick="planoVerDia(${proximo})">${feito && r.hoje && proximo > n ? "Adiantar" : "Ir para"} o dia ${proximo}</button>` : ""}
      </section>
      <details class="plano-todos" id="planoTodos">
        <summary>Todos os dias ${icon("down", 16)}</summary>
        <ol>
          ${Array.from({ length: r.total }, (_, i) => {
            const d = i + 1;
            const ok = planoDiaFeito(p.id, d, lidos);
            return `<li><button type="button" class="${ok ? "is-feito" : ""}" data-onclick="planoVerDia(${d})"${d === n ? ' aria-current="true"' : ""}><b>${ok ? icon("check", 15) : d}</b><span><span class="sr-only">Dia ${d}${ok ? ", concluído" : ""}: </span>${esc(planoResumoDia(p.id, d))}</span></button></li>`;
          }).join("")}
        </ol>
      </details>
      ${
        ativo
          ? `<section class="plano-lembrete" aria-labelledby="planoLembreteT">
        <h2 id="planoLembreteT">${icon("bell", 18)} Lembrete diário</h2>
        <p>Coloca na agenda do seu celular um aviso todo dia, até o fim do plano.</p>
        <div><label for="planoHora">Horário</label><input id="planoHora" type="time" value="07:00"><button class="btn btn-ghost btn-sm" type="button" data-onclick="planoLembrar('${p.id}')">${icon("calendar", 15)} Colocar na agenda</button></div>
      </section>`
          : ""
      }
      <div class="plano-acoes">
        <button class="btn btn-ghost btn-sm" type="button" data-onclick="planoCompartilhar('${p.id}')">${icon("share", 15)} Convidar alguém</button>
        ${ativo && Object.keys(lidos).length ? `<button class="btn btn-ghost btn-sm" type="button" data-onclick="planoRecomecar('${p.id}')">Recomeçar do dia 1</button>` : ""}
      </div>
      ${planoNotaHTML()}
    </div>`;
}

/* ---------- No fim do capítulo, na Bíblia ----------
   Só aparece se o capítulo é da leitura de agora: o dia atual do plano, o que
   foi concluído hoje ou o dia que a pessoa abriu na página do plano. */
function planoNoCapitulo(cap) {
  const s = planoEstado();
  if (!s.ativo) return null;
  const r = planoResumo(s.ativo, s);
  const visto = planoDiaVisto <= r.total ? planoDiaVisto : 0;
  const dia = [visto, r.atual, r.hoje].find((n) => n && planoCapitulos(s.ativo, n).includes(cap));
  return dia ? { id: s.ativo, dia, s } : null;
}

function planoLeitorHTML(cap) {
  const x = planoNoCapitulo(cap);
  if (!x) return "";
  const { id, dia, s } = x;
  const lidos = s.planos[id].lidos;
  const caps = planoCapitulos(id, dia);
  const falta = caps.find((c) => !lidos[c] && c !== cap);
  const lido = !!lidos[cap];
  const prox = falta && planoRef(falta);
  const feitos = caps.filter((c) => lidos[c]).length;
  return `<aside class="plano-leitor" aria-label="Plano de leitura">
      <a class="plano-leitor-nome" href="/plano/${id}">${esc(planoPorId(id).nome)}</a>
      <p id="planoLeitorTxt" tabindex="-1">${lido && !prox ? `${icon("check", 18)} <strong>Dia ${dia} concluído!</strong> ${esc(planoSequenciaTexto(planoSequencia(s)))}.` : `<strong>Dia ${dia}</strong>: ${feitos} de ${caps.length} ${caps.length === 1 ? "capítulo lido" : "capítulos lidos"}`}</p>
      ${
        lido
          ? `<div>${prox ? `<a class="btn btn-primary btn-sm" href="${prox.url}">Ir para ${esc(prox.nome)} ${icon("arrow", 15)}</a>` : `<a class="btn btn-primary btn-sm" href="/plano/${id}">Ver o meu plano</a>`}
        <button class="btn btn-ghost btn-sm" type="button" data-cap="${cap}" data-onclick="planoLeitorMarcar(this.dataset.cap, false)">Desmarcar</button></div>`
          : `<button class="btn btn-primary" type="button" data-cap="${cap}" data-onclick="planoLeitorMarcar(this.dataset.cap, true)">${icon("check", 16)} ${prox ? `Lido! Ir para ${esc(prox.nome)}` : "Lido! Concluir o dia"}</button>`
      }
    </aside>`;
}

function planoLeitorMarcar(cap, on) {
  const x = planoNoCapitulo(cap);
  if (!x || !planoMarcar(x.id, [cap], on)) return;
  planoDiaVisto = x.dia; // o cartão continua no mesmo dia
  const lidos = planoEstado().planos[x.id].lidos;
  const falta = on && planoCapitulos(x.id, x.dia).find((c) => !lidos[c]);
  if (falta) return navigateTo(planoRef(falta).url);
  const el = document.getElementById("planoLeitor");
  if (!el) return;
  el.innerHTML = planoLeitorHTML(cap);
  document.getElementById("planoLeitorTxt")?.focus({ preventScroll: true });
  if (on) showToast(planoAvisoDia(x.id, x.dia), "success");
}

/* ---------- Página inicial e página da Bíblia ---------- */
// Página inicial: só para quem já começou um plano, logo depois da Palavra Diária.
async function initPlanoHome() {
  const el = document.getElementById("planoHome");
  if (!el) return;
  const s = planoEstado();
  if (!s.ativo) return;
  try {
    await bibleIndex();
    if (!document.body.contains(el)) return;
    el.innerHTML = `<div class="container">${planoConviteHTML()}</div>`;
    el.hidden = false;
  } catch {}
}

// Cartão que leva ao plano: o andamento de quem já começou, ou o convite.
function planoConviteHTML() {
  const s = planoEstado();
  if (!s.ativo) return `<a class="plano-convite" href="/plano">${icon("calendar", 20)}<span><strong>Plano de leitura</strong><small>Leia a Bíblia um pouco por dia</small></span>${icon("arrow", 16)}</a>`;
  const r = planoResumo(s.ativo, s);
  const seq = planoSequencia(s);
  const n = r.hoje || r.atual;
  const texto = !r.atual ? "Você concluiu o plano inteiro!" : r.hoje ? `Leitura de hoje feita · ${planoSequenciaTexto(seq)}` : `Hoje: ${planoResumoDia(s.ativo, n)}${seq.dias ? ` · ${planoSequenciaTexto(seq)}` : ""}`;
  return `<a class="plano-convite" href="/plano/${s.ativo}">${icon(r.hoje || !r.atual ? "check" : "calendar", 20)}<span><strong>${esc(planoPorId(s.ativo).nome)}${r.atual ? ` · dia ${n} de ${r.total}` : ""}</strong><small>${esc(texto)}</small></span>${icon("arrow", 16)}</a>`;
}
