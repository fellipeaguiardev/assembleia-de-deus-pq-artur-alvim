// ============================================================
// POST /api/contato — formulário de pedido de oração / contato
// ------------------------------------------------------------
// Valida a mensagem, barra robôs (campo-isca, envio rápido demais,
// limite por endereço) e manda o e-mail para a equipe pelo Resend.
// Nada fica guardado no servidor: a mensagem existe só no e-mail.
// O modelo do e-mail está em api/_lib/pedido-oracao.mjs.
//
// Variáveis de ambiente (Vercel → Settings → Environment Variables):
//   RESEND_API_KEY  chave do Resend (obrigatória)
//   NOTIFY_TO       e-mail(s) que recebem, separados por vírgula (a secretaria)
//   NOTIFY_PASTOR   e-mail(s) do pastor (opcional): o assunto "Quero conversar
//                   com um pastor" vai SÓ para ele. Sem esta variável, vai
//                   para NOTIFY_TO, como os outros assuntos.
//   NOTIFY_FROM     remetente (opcional). Padrão: REMETENTE em _lib/site.mjs
//   CONTATO_TOKEN   chave do limite no banco (opcional; sem ela, ROTINA_TOKEN)
//
// Cada envio anota no banco só "deu certo / falhou" (contato_registrar):
// duas falhas seguidas entram no alerta diário (AUD-12). Prazos curtos para
// caber nos 30 s da função (vercel.json, AUD-65).
// ============================================================
import { createHash, randomUUID } from "node:crypto";
import { origemDeFora, REMETENTE, redeDoIp } from "./_lib/site.mjs";
import { rpc } from "./_lib/fonte.mjs";
import { buildPrayerEmail, FORM_TYPES as TYPES, LOGO_CID, LOGO_URL, clean, cleanTexto } from "./_lib/pedido-oracao.mjs";

// Assunto que vai só para o pastor (NOTIFY_PASTOR), quando configurado.
const ASSUNTO_PASTOR = "Quero conversar com um pastor";
if (!TYPES.includes(ASSUNTO_PASTOR)) console.warn("contato: o assunto do pastor mudou de nome em _lib/pedido-oracao.mjs");

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// Freio rápido por endereço, na memória (vale só para esta instância da
// função). O limite de verdade fica no banco (limiteNoBanco).
const recent = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (recent.get(ip) || []).filter((t) => now - t < 10 * 60000);
  list.push(now);
  recent.set(ip, list);
  if (recent.size > 500) recent.clear();
  return list.length > 5;
}

// Chave do limite no banco: a própria do formulário ou, sem ela, a das rotinas.
const chaveDoBanco = () => process.env.CONTATO_TOKEN || process.env.ROTINA_TOKEN || "";
const PRAZO_BANCO_MS = 3000;
const PRAZO_RESEND_MS = 6000;

// Limite guardado no banco (supabase/migrations/20261218210000_contato_vaga_e_alerta.sql),
// que vale para todas as instâncias: 3 mensagens por endereço em 10 min e 30 por
// hora no total. Sem ele, um robô trocando de instância mandava centenas de e-mails
// e esgotava a cota do Resend — e aí nem o e-mail de liberação do painel chegava.
// O IP não sai daqui: vai só um hash com sal (a chave do servidor).
// Banco fora do ar ou sem a migração: não derruba o formulário (fica o freio da
// memória), mas avisa no alerta diário.
async function limiteNoBanco(ip) {
  const chave = chaveDoBanco();
  if (!chave) return { vez: "ok" };
  const ipHash = createHash("sha256").update(`${ip}|${chave}`).digest("hex");
  try {
    return { vez: await rpc("contato_pode_enviar", { p_key: chave, p_ip_hash: ipHash }, undefined, PRAZO_BANCO_MS), ipHash };
  } catch (e) {
    console.error("contato: limite no banco indisponível:", e.message);
    await anotar(false, "limite no banco indisponível", { raro: true });
    return { vez: "ok", semLimite: true };
  }
}

// O e-mail não saiu: a tentativa não conta para o limite da pessoa.
async function liberarVaga(ipHash) {
  if (!ipHash) return;
  await rpc("contato_liberar", { p_key: chaveDoBanco(), p_ip_hash: ipHash }, undefined, PRAZO_BANCO_MS).catch((e) => console.error("contato: não deu para devolver a vaga:", e.message));
}

// "Deu certo / falhou" para o alerta diário — sem nada da mensagem. Avisos que um
// robô consegue provocar em série (limite geral, banco fora) saem no máximo a cada
// 10 min por instância, para não virar uma chamada ao banco por pedido.
let ultimoAvisoRaro = 0;
async function anotar(ok, detalhe, { raro = false } = {}) {
  const chave = chaveDoBanco();
  if (!chave) return;
  if (raro) {
    if (Date.now() - ultimoAvisoRaro < 10 * 60000) return;
    ultimoAvisoRaro = Date.now();
  }
  await rpc("contato_registrar", { p_key: chave, p_ok: ok, p_detalhe: detalhe }, undefined, PRAZO_BANCO_MS).catch((e) => console.warn("contato: não deu para anotar o envio:", e.message));
}

async function sendEmail(apiKey, message, idempotencia) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json; charset=utf-8", "Idempotency-Key": idempotencia },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(PRAZO_RESEND_MS),
  });
  return { ok: res.ok, status: res.status, body: res.ok ? "" : await res.text() };
}
const falhaDeRede = (e) => ({ ok: false, status: 0, body: String(e?.message || e) });

export async function POST(request) {
  // O navegador sempre manda Origin num POST: sem ele, não veio do formulário do site.
  if (!request.headers.get("origin") || origemDeFora(request)) return json(403, { error: "Origem não permitida." });
  if (Number(request.headers.get("content-length") || 0) > 12000) return json(413, { error: "Mensagem grande demais." });

  // O cabeçalho pode faltar (corpo em partes): o tamanho é conferido no texto lido (AUD-63).
  let d;
  try {
    const bruto = await request.text();
    if (bruto.length > 12000) return json(413, { error: "Mensagem grande demais." });
    d = JSON.parse(bruto);
  } catch {
    return json(400, { error: "Pedido inválido." });
  }
  if (!d || typeof d !== "object") return json(400, { error: "Pedido inválido." });
  const str = (v, n) => clean(v, n);
  // Robô: preencheu o campo escondido ou enviou rápido demais. Responde "ok" sem enviar nada.
  // (sem o tempo "t", que o formulário do site sempre manda, também é robô)
  if (str(d["bot-field"], 200) || !(Number(d.t) >= 2500)) return json(200, { ok: true });

  const data = { nome: str(d.nome, 80), contato: str(d.contato, 120), tipo: TYPES.includes(d.tipo) ? d.tipo : TYPES[0], mensagem: cleanTexto(d.mensagem, 2000) };
  if (data.mensagem.length < 3) return json(400, { error: "Escreva a sua mensagem." });
  if (d.consentimento !== "sim") return json(400, { error: "Falta a autorização de uso dos dados." });
  // IPv6 conta pela rede /64: um aparelho tem milhares de endereços (N-19)
  const ip = redeDoIp(request.headers.get("x-real-ip") || (request.headers.get("x-forwarded-for") || "").split(",")[0].trim()) || "?";
  if (tooMany(ip)) return json(429, { error: "Muitas mensagens seguidas. Tente de novo daqui a alguns minutos." });
  const { vez, ipHash, semLimite } = await limiteNoBanco(ip);
  if (vez === "ip") return json(429, { error: "Muitas mensagens seguidas. Tente de novo daqui a alguns minutos." });
  if (vez === "geral") {
    // O formulário está bloqueado para todos: a equipe precisa saber (alerta diário).
    await anotar(false, "limite geral de 30 mensagens por hora atingido", { raro: true });
    return json(503, { error: "Recebemos muitas mensagens agora. Tente de novo em uma hora ou fale conosco pelo WhatsApp." });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const lista = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
  const paraPastor = data.tipo === ASSUNTO_PASTOR ? lista(process.env.NOTIFY_PASTOR) : [];
  const to = paraPastor.length ? paraPastor : lista(process.env.NOTIFY_TO);
  if (!apiKey || !to.length) {
    console.error("RESEND_API_KEY ou NOTIFY_TO não configurados; e-mail não enviado.");
    await Promise.all([liberarVaga(ipHash), anotar(false, "falta RESEND_API_KEY ou NOTIFY_TO na Vercel")]);
    return json(500, { error: "Envio indisponível agora." });
  }

  const createdAt = new Date().toISOString();
  const email = buildPrayerEmail(data, createdAt);
  const message = {
    from: REMETENTE,
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    attachments: email.attachments,
    ...(email.replyTo ? { reply_to: email.replyTo } : {}),
    // Identificador único: impede o Gmail de agrupar pedidos diferentes na mesma conversa.
    headers: { "X-Entity-Ref-ID": `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
  };
  // Um id por pedido: se a mesma tentativa chegar duas vezes ao Resend, sai um e-mail só.
  const id = randomUUID();
  let r = await sendEmail(apiKey, message, `contato-${id}`).catch(falhaDeRede);
  if (!r.ok && (r.status === 400 || r.status === 422)) {
    // Recusa por validação (o anexo do brasão, por exemplo): manda sem ele, com a imagem
    // pelo link. Em prazo esgotado ou erro do Resend (5xx) NÃO tenta de novo: a primeira
    // pode ter saído, e a pessoa receberia "não foi possível" com o e-mail duplicado.
    console.warn("Resend recusou com o brasão anexado:", r.status, r.body.slice(0, 200), "— tentando sem anexo.");
    const { attachments, ...plain } = message;
    r = await sendEmail(apiKey, { ...plain, html: message.html.replaceAll(`cid:${LOGO_CID}`, LOGO_URL) }, `contato-${id}-sem-anexo`).catch(falhaDeRede);
  }
  if (!r.ok) {
    console.error("Resend recusou o envio:", r.status, r.body.slice(0, 300));
    await Promise.all([liberarVaga(ipHash), anotar(false, r.status ? `o Resend recusou (HTTP ${r.status})` : "o Resend não respondeu a tempo")]);
    return json(502, { error: "Não foi possível enviar agora." });
  }
  console.log("E-mail enviado para", to.length, "destinatário(s)", paraPastor.length ? "(pastor)" : "");
  // Com o limite fora do ar, o aviso fica de pé até um envio normal (senão o "deu certo" o apagava).
  if (!semLimite) await anotar(true, "");
  return json(200, { ok: true });
}
