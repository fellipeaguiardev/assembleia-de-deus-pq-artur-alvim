// ============================================================
// Endereço público do site — o único lugar das funções de api/.
// Vem da variável SITE_URL (Vercel → Settings → Environment Variables,
// ou passada pelo scripts/publicar.sh). Sem ela, usa o domínio da igreja (PADRAO).
// Veja "Trocar o domínio" no README.
// ============================================================
import { timingSafeEqual } from "node:crypto";

const PADRAO = "https://www.adbelemparquealvim.org.br";

// Aceita só "https://dominio" (sem caminho); qualquer outra coisa volta ao padrão.
function lerEndereco(valor) {
  if (!valor) return PADRAO;
  try {
    const u = new URL(String(valor).trim());
    if (u.protocol === "https:" && !u.pathname.replace(/\/+$/, "")) return u.origin;
  } catch {}
  console.warn("SITE_URL inválida (use https://dominio, sem caminho); usando", PADRAO);
  return PADRAO;
}


export const SITE_URL = lerEndereco(process.env.SITE_URL);
export const SITE_HOST = new URL(SITE_URL).host;

// Pedido vindo de outro site? O navegador manda o cabeçalho Origin em todo
// POST. "null" (alguns modos privados, iframe isolado) ou um valor que nem é
// endereço contam como de fora (403), em vez de derrubar a função com erro
// 500. aceitaNull: para o formulário da página do e-mail (admin-aprovar), que
// alguns navegadores enviam com Origin "null".
export function origemDeFora(request, { aceitaNull = false } = {}) {
  const origin = request.headers.get("origin");
  if (!origin || (aceitaNull && origin === "null")) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

// Remetente dos e-mails do site (Resend). O domínio está verificado no Resend
// desde 09/11/2026, então os e-mails chegam para qualquer endereço. A variável
// NOTIFY_FROM na Vercel, se existir, tem prioridade.
// Segredo do cabeçalho (Bearer) igual ao esperado, em tempo constante; vazio nunca vale.
// (Era copiada em api/noticias-sede.mjs e api/rotina/[tarefa].mjs, AUD-112.)
export function sameSecret(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

// Endereço para os limites "por endereço" (contato, painel): um aparelho com IPv6
// recebe uma rede /64 inteira e pode trocar de endereço à vontade. Por isso o IPv6
// conta pela rede (os 4 primeiros grupos), como já faz a biblioteca no banco (N-19).
// "2804:14c:5b::1" e "2804:14c:5b:0:aaaa::9" → "2804:14c:5b:0::/64". IPv4 (e o
// IPv4 escrito como IPv6, "::ffff:203.0.113.7") fica como está.
export function redeDoIp(ip) {
  let s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = s.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!s.includes(":") || !/^[0-9a-f:.]+$/.test(s)) return s;
  const [ini, fim, ...resto] = s.split("::");
  if (resto.length) return s; // mais de um "::": não é endereço; conta como veio
  const a = ini ? ini.split(":") : [];
  const b = fim !== undefined && fim ? fim.split(":") : [];
  const grupos = fim === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  const rede = grupos.slice(0, 4).map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16).toString(16) : g));
  while (rede.length < 4) rede.push("0");
  return `${rede.join(":")}::/64`;
}

export const REMETENTE = process.env.NOTIFY_FROM || "AD Belém - Parque Artur Alvim <site@adbelemparquealvim.org.br>";
