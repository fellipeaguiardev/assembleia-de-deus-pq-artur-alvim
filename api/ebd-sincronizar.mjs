// ============================================================
// EBD — "Sincronizar agora" (botão do painel)
// ------------------------------------------------------------
// POST /api/ebd-sincronizar  { year, quarter, magazine }
// Só para admin: pergunta ao banco (is_site_admin, com o login de quem
// chamou) — a mesma regra das gravações, que exige a sessão liberada
// pelo e-mail. Busca o sumário e até 3 lições por chamada (o painel chama
// de novo enquanto houver lições faltando) e grava pela função
// ebd_sync_apply com a chave do servidor (EBD_SYNC_TOKEN), que nunca
// sai daqui.
// ============================================================
import { origemDeFora } from "./_lib/site.mjs";
import { syncQuarter, readSyncConfig, MAGAZINES, rpc } from "./_lib/fonte.mjs";

const env = (key) => process.env[key];
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// A função tem 60 s (vercel.json); depois das lições ainda é preciso gravar.
const PRAZO_MS = 45000;

export async function POST(req) {
  const inicio = Date.now();
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  // Só aceita chamadas do próprio site (o navegador sempre manda Origin no POST).
  if (origemDeFora(req)) return json(403, { error: "Origem não permitida." });

  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt || jwt.length > 4096) return json(401, { error: "Faça login no painel." });
  const isAdmin = await rpc("is_site_admin", {}, jwt).catch((e) => (e.status === 401 ? "expirou" : null));
  if (isAdmin === "expirou") return json(401, { error: "Sessão expirada. Entre de novo no painel." });
  if (isAdmin !== true) return json(403, { error: "Sem permissão. Confirme o acesso ao painel pelo e-mail." });

  const token = env("EBD_SYNC_TOKEN");
  if (!token) return json(500, { error: "EBD_SYNC_TOKEN não configurado na Vercel." });

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Pedido inválido." });
  }
  const year = Number(body?.year);
  const quarter = Number(body?.quarter);
  const slug = String(body?.magazine || "");
  const after = Math.max(0, Math.min(20, Math.trunc(Number(body?.after) || 0))); // cursor (syncQuarter)
  if (!Number.isInteger(year) || year < 2015 || year > 2100 || ![1, 2, 3, 4].includes(quarter) || !Object.hasOwn(MAGAZINES, slug)) {
    return json(400, { error: "Ano, trimestre ou revista inválidos." });
  }

  try {
    const cfg = await readSyncConfig();
    const result = await syncQuarter({ year, quarter, slug, token, autoPublish: cfg.autoPublish, maxLessons: 3, pauseMs: 500, after, prazo: inicio + PRAZO_MS });
    return json(200, result);
  } catch (e) {
    console.error("ebd-sincronizar:", e.message);
    if (e.missing) return json(503, { error: "Falta rodar o arquivo supabase/historico/20261010_ebd_sync.sql no Supabase." });
    return json(502, { error: "Não foi possível ler o sumário agora. Tente mais tarde." });
  }
}
