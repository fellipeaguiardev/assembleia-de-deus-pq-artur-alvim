// ============================================================
// Notícias da AD Belém – Sede → sugestões no painel
// ------------------------------------------------------------
// Quem aciona:
//   GET  com "Authorization: Bearer CRON_SECRET"  → Vercel Cron, todo dia
//   POST com o login de um admin liberado         → botão "Buscar agora" do painel
//
// O que faz: lê as notícias dos últimos 30 dias do site da sede
// (api/_lib/noticias-sede.mjs: só título, data, resumo curto e link), filtra
// as que importam e grava as novas como SUGESTÃO, sem publicar, pela função
// news_sede_apply, com a chave NEWS_SYNC_TOKEN (que nunca sai daqui). A equipe
// decide no painel (Notícias → Sugestões da sede); a descartada não volta.
//
// Variáveis na Vercel: NEWS_SYNC_TOKEN e CRON_SECRET.
// No banco: supabase/migrations/20261019120000_noticias_sede.sql.
// ============================================================
import { origemDeFora } from "./_lib/site.mjs";
import { timingSafeEqual } from "node:crypto";
import { rpc } from "./_lib/fonte.mjs";
import { lerNoticiasSede, ultimaDaSede } from "./_lib/noticias-sede.mjs";
import { registrarRotina } from "./_lib/rotina.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

// Sem notícia nos últimos 30 dias: normal se a sede só não publicou. Se a mais recente
// tiver mais de SEDE_PARADA_DIAS (ou a API não devolver nenhuma), anota falha (AUD-85).
export const SEDE_PARADA_DIAS = 60;
export function avaliarSede(r, hoje = new Date().toISOString().slice(0, 10)) {
  if (!r.ok) return { ok: false, detalhe: r.error || "" };
  if (r.lidas > 0) return { ok: true, detalhe: `${r.lidas} lida(s), ${r.novas.length} nova(s)` };
  if (!r.ultima) return { ok: false, detalhe: "O site da sede não devolveu nenhuma notícia, nem as antigas: a API pode ter mudado. Confira em https://ad.org.br e no painel, Notícias → Buscar agora." };
  const dias = Math.round((Date.parse(hoje) - Date.parse(r.ultima)) / 864e5);
  if (dias > SEDE_PARADA_DIAS) return { ok: false, detalhe: `Nenhuma notícia da sede há ${dias} dias (a última é de ${r.ultima.split("-").reverse().join("/")}). Se o site da sede tiver notícias novas, a busca quebrou.` };
  return { ok: true, detalhe: `0 lidas nos últimos 30 dias; a última da sede é de ${r.ultima.split("-").reverse().join("/")}` };
}

export async function runNewsSync() {
  const key = process.env.NEWS_SYNC_TOKEN;
  if (!key) return { ok: false, status: 500, error: "Falta NEWS_SYNC_TOKEN na Vercel." };
  let itens;
  let ultima;
  try {
    itens = await lerNoticiasSede();
    if (!itens.length) ultima = await ultimaDaSede();
  } catch (e) {
    console.error("Notícias da sede:", e);
    return { ok: false, status: 502, error: "Não deu para ler o site da sede agora. Tente de novo mais tarde." };
  }
  const escolhidas = itens.filter((i) => i.entra).map(({ entra, motivo, ...r }) => r);
  let r;
  try {
    r = await rpc("news_sede_apply", { p_key: key, p_rows: escolhidas });
  } catch (e) {
    if (e.missing) return { ok: false, status: 503, error: "Falta rodar supabase/migrations/20261019120000_noticias_sede.sql no Supabase." };
    console.error("news_sede_apply:", e);
    return { ok: false, status: 500, error: "Não deu para guardar as sugestões." };
  }
  return {
    ok: true,
    lidas: itens.length,
    ...(ultima !== undefined && { ultima }),
    novas: Array.isArray(r?.novas) ? r.novas : [],
    deFora: itens.filter((i) => !i.entra).map((i) => ({ title: i.title, motivo: i.motivo })),
  };
}

export async function GET(request) {
  const cron = process.env.CRON_SECRET;
  if (!cron || !sameSecret(request.headers.get("authorization"), `Bearer ${cron}`)) return json(401, { error: "Não autorizado." });
  const r = await runNewsSync();
  const { ok, detalhe } = avaliarSede(r);
  await registrarRotina("noticias", ok, detalhe); // para o alerta por e-mail (api/rotina)
  return json(r.ok ? 200 : r.status || 500, r);
}

export async function POST(request) {
  if (origemDeFora(request)) return json(403, { error: "Origem não permitida." });
  const jwt = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt || jwt.length > 4096) return json(401, { error: "Faça login no painel." });
  const isAdmin = await rpc("is_site_admin", {}, jwt).catch((e) => (e.status === 401 ? "expirou" : null));
  if (isAdmin === "expirou") return json(401, { error: "Sessão expirada. Entre de novo no painel." });
  if (isAdmin !== true) return json(403, { error: "Sem permissão. Confirme o acesso ao painel pelo e-mail." });
  const r = await runNewsSync();
  return json(r.ok ? 200 : r.status || 500, r);
}
