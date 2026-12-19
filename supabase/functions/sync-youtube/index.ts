// ============================================================
// sync-youtube — importa os vídeos/lives novos do canal do YouTube
// para a tabela "videos". Roda a cada 10 min (pg_cron) e também
// pelo botão "Sincronizar agora" no painel.
//
// - Usa o feed RSS público do canal (sem chave de API).
// - Só INSERE vídeos novos: nunca altera ou recria o que já existe,
//   então edições e vídeos ocultados pelo admin são respeitados.
// - O ID do canal vem das configurações do site (church.liveChannelId).
// - Anota como foi em rotina_status (youtube_registrar, migration
//   20261218233000): o alerta diário separa "canal sem vídeo novo" de "busca
//   quebrada" (AUD-84). Feed fora do ar, demorando mais de 10 s ou vazio = falha.
// - Uma vez por hora confere 3 vídeos automáticos da lista (em rodízio) pelo
//   oEmbed do YouTube: o que dá 404 (apagado no YouTube) é ocultado, como o
//   "Ocultar" do painel. Os títulos não são atualizados: a equipe edita no
//   painel, e sobrescrever apagaria a edição.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const FALLBACK_CHANNEL_ID = "UCUzpqNZG604k3E_GDDdGgXQ";

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

const pick = (xml: string, tag: string) => {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return m ? decode(m[1]) : "";
};

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// "Culto Público - 01 de outubro de 2026" → "2026-10-01"
function dateFromTitle(title: string): string | null {
  const m = normalize(title).match(/(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/);
  if (!m || !MONTHS[m[2]]) return null;
  return `${m[3]}-${String(MONTHS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

// Data de publicação no fuso de São Paulo
function localDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}

// Remove da descrição as linhas de redes sociais e links (já ficam no rodapé
// do site) e a linha que só repete o título.
const SOCIAL_LINE = /^(instagram|facebook|tiktok|whatsapp|twitter|x|youtube|spotify|site)\s*:/i;

function cleanDescription(desc: string, title: string): string {
  const flat = (s: string) => normalize(s).replace(/\s+/g, " ").trim();
  const t = flat(title);
  return desc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !SOCIAL_LINE.test(l) && !/https?:\/\//i.test(l) && !t.startsWith(flat(l)))
    .join("\n")
    .slice(0, 600);
}

function guessCategory(title: string): string {
  const t = normalize(title);
  if (/ebd|escola biblica|estudo/.test(t)) return "Estudos";
  if (/jovens|juventude|mocidade|umadeb|adolescentes/.test(t)) return "Jovens";
  if (/congresso|conferencia|confraternizacao|aniversario|batismo|santa ceia/.test(t)) return "Eventos";
  return "Cultos";
}

// Quem pode disparar a sincronização:
//  - o agendamento (pg_cron), que manda o header x-cron-secret igual ao
//    segredo CRON_SECRET (supabase secrets set CRON_SECRET=...);
//  - um admin com a entrada liberada no painel ("Sincronizar agora"): quem
//    responde é o banco, pela função public.is_admin() chamada com o login da
//    própria pessoa — está em public.admins E a sessão foi liberada por e-mail
//    (vale 12 h). A lista de admins fica só na tabela, não no código.
// Qualquer outra chamada é recusada, inclusive enquanto CRON_SECRET não existir.
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function isAuthorized(req: Request): Promise<boolean> {
  if (sameSecret(req.headers.get("x-cron-secret") ?? "", Deno.env.get("CRON_SECRET") ?? "")) return true;
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  // Cliente com a chave pública + o token de quem chamou: a RPC roda com as
  // permissões dessa pessoa (com a chave pública sozinha, is_admin() dá false).
  const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await asCaller.rpc("is_admin");
  if (error) {
    console.error("is_admin:", error.message);
    return false;
  }
  return data === true;
}

// Anota em rotina_status. Sem a migration, só avisa no log (não derruba a busca).
async function anotar(supabase: ReturnType<typeof createClient>, ok: boolean, detalhe: string) {
  const { error } = await supabase.rpc("youtube_registrar", { p_ok: ok, p_detalhe: detalhe });
  if (error) console.warn("youtube_registrar:", error.message);
}

// Vídeo apagado no YouTube: o oEmbed responde 404. Confere 3 por hora, em rodízio pelos
// automáticos visíveis, e oculta os apagados. Privado ou com incorporação desligada
// (401/403) fica como está: a equipe decide no painel.
async function ocultarApagados(supabase: ReturnType<typeof createClient>): Promise<string[]> {
  try {
    const { data } = await supabase.from("videos").select("id,youtube_id,title").eq("source", "auto").eq("hidden", false).order("created_at", { ascending: false }).limit(500);
    const lista = (data ?? []).filter((v) => /^[\w-]{11}$/.test(v.youtube_id ?? ""));
    if (!lista.length) return [];
    const inicio = (Math.floor(Date.now() / 3600e3) * 3) % lista.length;
    const vez = [0, 1, 2].map((i) => lista[(inicio + i) % lista.length]).filter((v, i, a) => a.indexOf(v) === i);
    const ocultos: string[] = [];
    for (const v of vez) {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${v.youtube_id}`)}`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (r?.status !== 404) continue;
      const { error } = await supabase.from("videos").update({ hidden: true }).eq("id", v.id);
      if (!error) ocultos.push(v.title);
    }
    if (ocultos.length) console.log("ocultados (apagados no YouTube):", ocultos);
    return ocultos;
  } catch (e) {
    console.warn("conferir apagados:", e);
    return [];
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (!(await isAuthorized(req))) {
    return Response.json({ ok: false, error: "Não autorizado" }, { status: 401, headers: cors });
  }
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    const { data: settings } = await supabase.from("settings").select("data").eq("id", "main").maybeSingle();
    const configured = String(settings?.data?.church?.liveChannelId ?? "").trim();
    const channelId = /^UC[\w-]{20,}$/.test(configured) ? configured : FALLBACK_CHANNEL_ID;

    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`Feed do YouTube respondeu ${res.status}`);
    const xml = await res.text();

    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
      const id = pick(e, "yt:videoId");
      const title = pick(e, "title");
      const published = pick(e, "published");
      return {
        youtube_id: id,
        youtube_url: `https://www.youtube.com/watch?v=${id}`,
        title,
        description: cleanDescription(pick(e, "media:description"), title),
        date: dateFromTitle(title) ?? (published ? localDate(published) : null),
        category: guessCategory(title),
        source: "auto",
      };
    }).filter((v) => v.youtube_id);

    if (!entries.length) {
      await anotar(supabase, false, "O feed do YouTube veio sem nenhum vídeo (canal errado ou feed mudado).");
      return Response.json({ ok: true, channelId, checked: 0, inserted: 0 }, { headers: cors });
    }

    // Insere só o que ainda não existe (ignora duplicados pelo youtube_id).
    const { data: inserted, error } = await supabase
      .from("videos")
      .upsert(entries, { onConflict: "youtube_id", ignoreDuplicates: true })
      .select("id,title");
    if (error) throw error;
    await anotar(supabase, true, `${entries.length} no feed, ${inserted?.length ?? 0} novo(s)`);
    const hidden = new Date().getUTCMinutes() < 10 ? await ocultarApagados(supabase) : [];

    return Response.json(
      { ok: true, channelId, checked: entries.length, inserted: inserted?.length ?? 0, titles: inserted?.map((v) => v.title), hidden },
      { headers: cors },
    );
  } catch (e) {
    console.error(e); // detalhe fica só no log do Supabase
    const msg = e instanceof Error && e.name === "TimeoutError" ? "O feed do YouTube demorou mais de 10 s." : e instanceof Error && /^Feed do YouTube/.test(e.message) ? e.message : "Falha ao sincronizar (detalhe no log do Supabase).";
    await anotar(supabase, false, msg);
    return Response.json({ ok: false, error: "Falha ao sincronizar" }, { status: 500, headers: cors });
  }
});
