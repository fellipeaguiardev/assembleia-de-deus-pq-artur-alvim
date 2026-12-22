// ============================================================
// Notificações no celular (Web Push), sem biblioteca: cifra a mensagem
// (RFC 8291, aes128gcm) e assina o pedido (VAPID, RFC 8292) com o crypto do
// Node. tests/unidade/push.test.mjs confere com o exemplo da própria RFC.
// ------------------------------------------------------------
// PUSH_CHAVE_PRIVADA (Vercel): a chave da igreja, criada por
// scripts/push-chave.mjs. A pública sai dela. Trocar a chave desliga todos os
// aparelhos inscritos. Sem ela, tudo aqui responde "desligado" e o site não
// mostra o botão.
// Banco: supabase/migrations/20261222170000_notificacoes.sql.
// ============================================================
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { SITE_URL } from "./site.mjs";
import { rpc, SUPABASE_KEY } from "./fonte.mjs";

export const TEMAS = ["aovivo", "avisos"];
const b64 = (b) => Buffer.from(b).toString("base64url");

// Chave privada (32 bytes em base64url) → { publica, assinar } ou null
export function chaves(privada = process.env.PUSH_CHAVE_PRIVADA) {
  const d = String(privada || "").trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(d)) return null;
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(d, "base64url"));
    const pub = ecdh.getPublicKey();
    const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
    return { publica: b64(pub), assinar: (t) => sign("sha256", Buffer.from(t), { key, dsaEncoding: "ieee-p1363" }) };
  } catch {
    return null;
  }
}

// Só os serviços de entrega dos navegadores: o servidor nunca faz pedido para outro
// endereço que alguém mande na inscrição.
const SERVICOS = /^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function inscricaoValida(i) {
  let u;
  try {
    u = new URL(String(i?.endpoint || ""));
  } catch {
    return null;
  }
  const { p256dh, auth } = i.keys || {};
  if (u.protocol !== "https:" || u.port || u.username || u.password || !SERVICOS.test(u.hostname) || u.href.length > 1000) return null;
  const tam = (v) => (/^[A-Za-z0-9_-]+$/.test(v || "") ? Buffer.from(v, "base64url").length : 0);
  if (tam(p256dh) !== 65 || Buffer.from(p256dh, "base64url")[0] !== 4 || tam(auth) !== 16) return null;
  return { endpoint: u.href, p256dh, auth };
}

// RFC 8291: mensagem → corpo cifrado, que só aquele aparelho abre.
export function cifrar(texto, { p256dh, auth }, { sal = randomBytes(16), privada = null } = {}) {
  const destino = Buffer.from(p256dh, "base64url");
  const ecdh = createECDH("prime256v1");
  if (privada) ecdh.setPrivateKey(privada);
  else ecdh.generateKeys();
  const minha = ecdh.getPublicKey();
  const hkdf = (segredo, salt, info, n) => Buffer.from(hkdfSync("sha256", segredo, salt, info, n));
  const ikm = hkdf(ecdh.computeSecret(destino), Buffer.from(auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), destino, minha]), 32);
  const cek = hkdf(ikm, sal, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(ikm, sal, "Content-Encoding: nonce\0", 12);
  const c = createCipheriv("aes-128-gcm", cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([Buffer.from(texto), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const cabecalho = Buffer.alloc(21);
  sal.copy(cabecalho);
  cabecalho.writeUInt32BE(4096, 16);
  cabecalho[20] = minha.length;
  return Buffer.concat([cabecalho, minha, cifrado]);
}

function autorizacao(k, endpoint, agora = Date.now()) {
  const parte = (o) => b64(JSON.stringify(o));
  const t = `${parte({ typ: "JWT", alg: "ES256" })}.${parte({ aud: new URL(endpoint).origin, exp: Math.floor(agora / 1000) + 12 * 3600, sub: SITE_URL })}`;
  return `vapid t=${t}.${b64(k.assinar(t))}, k=${k.publica}`;
}

// → "ok" | "morto" (o aparelho não existe mais: tirar da lista) | "falhou"
async function enviarUma(k, inscricao, texto, { ttl, fetchImpl }) {
  try {
    const res = await fetchImpl(inscricao.endpoint, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: autorizacao(k, inscricao.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: "high" },
      body: cifrar(texto, inscricao),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404 || res.status === 410) return "morto";
    if (!res.ok) console.warn("push: recusado", new URL(inscricao.endpoint).hostname, res.status);
    return res.ok ? "ok" : "falhou";
  } catch (e) {
    console.warn("push:", e.name);
    return "falhou";
  }
}

// Reserva no banco (uma vez só por chave) e manda para todos os inscritos do tema.
// → null se já tinha sido enviado; senão { total, enviadas, falhas }
export async function notificar({ tema, chave, titulo, texto, url = "/", ttl = 4 * 3600 }, { k = chaves(), rotina = process.env.ROTINA_TOKEN, chamar = rpc, fetchImpl = fetch, prazoMs = 15000 } = {}) {
  if (!k || !rotina) return null;
  const lista = await chamar("push_reservar", { p_key: rotina, p_tema: tema, p_chave: chave });
  if (!lista) return null;
  const mensagem = JSON.stringify({ titulo, texto, url, tag: tema === "aovivo" ? "aovivo" : chave });
  const fim = Date.now() + prazoMs;
  const mortos = [];
  let enviadas = 0;
  const fila = [...lista];
  await Promise.all(
    Array.from({ length: Math.min(40, fila.length) }, async () => {
      while (fila.length && Date.now() < fim) {
        const i = fila.shift();
        const r = await enviarUma(k, i, mensagem, { ttl, fetchImpl });
        if (r === "ok") enviadas++;
        else if (r === "morto") mortos.push(i.endpoint);
      }
    }),
  );
  if (mortos.length) await chamar("push_remover", { p_key: rotina, p_endpoints: mortos }).catch((e) => console.warn("push: limpeza:", e.message));
  const total = lista.length - mortos.length;
  console.log(`push: ${tema}: ${enviadas} de ${total} (${mortos.length} aparelho(s) não existem mais)`);
  return { total, enviadas, falhas: total - enviadas };
}

/* ---------- Pedidos do site (api/dados.mjs, POST ?o=push) ---------- */
export async function pedidoDoAparelho(corpo, { rotina = process.env.ROTINA_TOKEN, chamar = rpc, k = chaves() } = {}) {
  if (!k || !rotina) return { status: 503, body: { error: "As notificações estão desligadas." } };
  const i = inscricaoValida(corpo?.inscricao);
  if (!i) return { status: 400, body: { error: "Este navegador não é aceito para notificações." } };
  if (corpo.acao === "desligar") {
    await chamar("push_remover", { p_key: rotina, p_endpoints: [i.endpoint] });
    return { status: 200, body: { ok: true } };
  }
  const temas = TEMAS.filter((t) => Array.isArray(corpo.temas) && corpo.temas.includes(t));
  if (corpo.acao !== "ligar" || !temas.length) return { status: 400, body: { error: "Escolha o que quer receber." } };
  // no máximo 400 inscrições por dia no total: robô não enche a lista
  const pode = await chamar("rotina_uso_ok", { p_key: rotina, p_acao: "push-inscrever", p_intervalo_s: 0, p_por_dia: 400 }, SUPABASE_KEY, 5000);
  const ok = pode && (await chamar("push_inscrever", { p_key: rotina, p_endpoint: i.endpoint, p_p256dh: i.p256dh, p_auth: i.auth, p_temas: temas }));
  return ok ? { status: 200, body: { ok: true, temas } } : { status: 429, body: { error: "Muitos pedidos agora. Tente mais tarde." } };
}
