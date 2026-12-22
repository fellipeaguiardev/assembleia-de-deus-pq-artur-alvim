/* ============================================================
   NOTIFICAÇÕES NO CELULAR (Web Push)
   ------------------------------------------------------------
   A pessoa escolhe o que receber: "Estamos ao vivo" e/ou "Avisos e mudanças de
   culto". O navegador cria um endereço de entrega, que vai para o servidor
   (POST /api/dados?o=push) com as escolhas; nada mais. Quem mostra a
   notificação é o sw.js; quem envia, api/_lib/push.mjs.
   - A permissão do aparelho só é pedida depois de tocar em "Ativar".
   - Os botões (.notif-btn) só aparecem se o servidor tiver a chave e o
     navegador souber receber (body.can-notify).
   - iPhone: só funciona com o site instalado na Tela de Início (regra da
     Apple); no Safari comum, a janela explica como instalar.
   - Neste aparelho fica só { temas, endpoint } em localStorage "notificacoes".
   ============================================================ */
const NOTIF_KEY = "notificacoes";
const NOTIF_TEMAS = [
  ["aovivo", "Estamos ao vivo", "Quando a transmissão do culto começar."],
  ["avisos", "Avisos e mudanças de culto", "Culto em outro horário, evento, recado importante."],
];
const NOTIF_SABE = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let notifChave = "";

function notifSalvo() {
  try {
    const s = JSON.parse(localStorage.getItem(NOTIF_KEY) || "null");
    return Array.isArray(s?.temas) && s.temas.length ? s : null;
  } catch {
    return null;
  }
}
function notifGuardar(s) {
  try {
    if (s) localStorage.setItem(NOTIF_KEY, JSON.stringify(s));
    else localStorage.removeItem(NOTIF_KEY);
  } catch {}
}

async function notifEnviar(acao, inscricao, temas = []) {
  const res = await fetch("/api/dados?o=push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao, inscricao: inscricao.toJSON(), temas }),
  });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(r.error || `HTTP ${res.status}`), { userMessage: r.error });
}

const notifBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// A inscrição deste aparelho, feita com a chave atual da igreja.
async function notifInscricao() {
  const reg = await navigator.serviceWorker.ready;
  const chave = notifBytes(notifChave);
  let sub = await reg.pushManager.getSubscription();
  const dela = sub?.options?.applicationServerKey;
  if (sub && dela && String(new Uint8Array(dela)) !== String(chave)) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
}

function notifAbrir() {
  if (!NOTIF_SABE) {
    openModal(
      `<div class="modal-pad">
        <span class="eyebrow">Avisos no celular</span>
        <h3>No iPhone, instale o app primeiro</h3>
        <p class="install-lead">A Apple só deixa mandar avisos para quem tem o site na Tela de Início (iOS 16.4 ou mais novo).</p>
        <ol class="install-steps">
          <li>No Safari, toque em <strong>Compartilhar</strong> ${icon("share", 16)} e escolha <strong>Adicionar à Tela de Início</strong>.</li>
          <li>Abra o site pelo ícone novo da igreja.</li>
          <li>Entre em <strong>Cultos</strong> e toque em <strong>Receber avisos</strong>.</li>
        </ol>
      </div>`,
      { label: "Avisos no celular" },
    );
    return;
  }
  if (Notification.permission === "denied") {
    openModal(
      `<div class="modal-pad">
        <span class="eyebrow">Avisos no celular</span>
        <h3>As notificações estão bloqueadas</h3>
        <p class="install-lead">Este aparelho está com as notificações do site bloqueadas. Para liberar, abra as configurações do site no navegador (o ícone ao lado do endereço) ou as do app, permita <strong>Notificações</strong> e volte aqui.</p>
      </div>`,
      { label: "Avisos no celular" },
    );
    return;
  }
  const salvo = notifSalvo();
  openModal(
    `<div class="modal-pad">
      <span class="eyebrow">Avisos no celular</span>
      <h3>O que você quer receber?</h3>
      <div class="notif-opcoes">
        ${NOTIF_TEMAS.map(
          ([id, nome, texto]) =>
            `<label><input type="checkbox" name="notifTema" value="${id}" ${!salvo || salvo.temas.includes(id) ? "checked" : ""}><span><strong>${nome}</strong><small>${texto}</small></span></label>`,
        ).join("")}
      </div>
      <p class="install-lead">${salvo ? "Os avisos estão ligados neste aparelho." : "Depois de tocar em “Ativar”, o aparelho pergunta se você permite: toque em “Permitir”."} Não pedimos nome nem telefone, e você desliga quando quiser.</p>
      <div class="lib-form-actions">
        <button class="btn btn-primary" type="button" data-notif data-onclick="notifLigar()">${salvo ? "Salvar" : "Ativar"}</button>
        ${salvo ? `<button class="btn btn-ghost" type="button" data-notif data-onclick="notifDesligar()">Desligar os avisos</button>` : ""}
      </div>
    </div>`,
    { label: "Avisos no celular" },
  );
}

function notifOcupado(sim) {
  document.querySelectorAll("[data-notif]").forEach((b) => (b.disabled = sim));
}

async function notifLigar() {
  const temas = [...document.querySelectorAll('input[name="notifTema"]:checked')].map((i) => i.value);
  if (!temas.length) return notifSalvo() ? notifDesligar() : showToast("Marque pelo menos uma opção.", "error");
  notifOcupado(true);
  try {
    // Primeiro a permissão: o iPhone só aceita o pedido logo depois do toque.
    if ((await Notification.requestPermission()) !== "granted") {
      showToast("Sem a permissão do aparelho não dá para avisar.", "error");
      return;
    }
    const sub = await notifInscricao();
    await notifEnviar("ligar", sub, temas);
    notifGuardar({ temas, endpoint: sub.endpoint });
    closeModal();
    showToast("Pronto! Os avisos estão ligados neste aparelho.", "success");
  } catch (e) {
    console.warn("notificações:", e);
    showToast(e.userMessage || "Não deu para ligar os avisos agora. Tente de novo.", "error");
  } finally {
    notifOcupado(false);
  }
}

async function notifDesligar() {
  notifOcupado(true);
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) {
      // Se o servidor não responder, cancelar no aparelho já basta: o endereço deixa de
      // existir e sai da lista no próximo envio.
      await notifEnviar("desligar", sub).catch((e) => console.warn("notificações:", e.message));
      await sub.unsubscribe();
    }
    notifGuardar(null);
    closeModal();
    showToast("Avisos desligados neste aparelho.", "success");
  } catch (e) {
    console.warn("notificações:", e);
    showToast("Não deu para desligar agora. Tente de novo.", "error");
  } finally {
    notifOcupado(false);
  }
}

// O navegador às vezes troca o endereço de entrega: na visita seguinte, manda o novo.
async function notifConferir() {
  const salvo = notifSalvo();
  if (!salvo || !NOTIF_SABE) return;
  if (Notification.permission !== "granted") return notifGuardar(null);
  const sub = await notifInscricao();
  if (sub.endpoint === salvo.endpoint) return;
  await notifEnviar("ligar", sub, salvo.temas);
  notifGuardar({ temas: salvo.temas, endpoint: sub.endpoint });
}

async function notifIniciar() {
  if (!NOTIF_SABE && !(isIOS && !isStandalone())) return;
  try {
    const { chave } = await (await fetch("/api/dados?o=push")).json();
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(chave || "")) return;
    notifChave = chave;
    document.body.classList.add("can-notify");
    await notifConferir();
  } catch {} // sem internet ou desligado no servidor: o botão não aparece
}
window.addEventListener("load", () => setTimeout(notifIniciar, 2500));

// Convite na página Cultos (escondido até body.can-notify).
function notifConviteHTML() {
  return `<div class="notif-convite">
    <span class="notif-convite-icon" aria-hidden="true">${icon("bell", 22)}</span>
    <div><strong>Receba os avisos da igreja no celular</strong><span>Quando o culto entrar ao vivo ou mudar de horário.</span></div>
    <button class="btn btn-primary btn-sm" type="button" data-onclick="notifAbrir()">Receber avisos</button>
  </div>`;
}
