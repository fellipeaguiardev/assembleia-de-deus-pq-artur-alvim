// ============================================================
// Rotinas automáticas do site (Vercel Cron, ver "crons" no vercel.json)
// ------------------------------------------------------------
//   /api/rotina/ebd      todo dia 06:00 (Brasília): importa as lições da EBD
//   /api/rotina/alertas  todo dia 09:00: confere se algo parou e avisa por e-mail
//   /api/rotina/resumo   segunda 07:00: resumo da semana por e-mail para a equipe
// Uma função só (o plano grátis da Vercel aceita no máximo 12).
//
// Quem aciona:
//   GET  com "Authorization: Bearer CRON_SECRET" → Vercel Cron
//   POST com o login de um admin liberado        → botões "Enviar resumo agora" e
//        "Testar alerta" do painel (Igreja & redes); o de alerta manda o e-mail
//        mesmo sem novidade, marcado como [Teste].
//   POST /api/rotina/pregacao { video: "<id do YouTube>" } (só admin) → botão
//        "Achar a pregação" da aba Vídeos: o Gemini assiste o culto e diz onde a
//        pregação começa e termina (api/_lib/pregacao.mjs). Pode levar alguns minutos.
//   POST /api/rotina/pregacao com "Authorization: Bearer preg_…" → o programa do
//        computador (scripts/pregacao/rodar.mjs). A chave é conferida no banco
//        (pregacao_chave_ok; no banco fica só o hash):
//        { acao: "analisar", video, titulo, culto_em } → Gemini + grava em public.pregacoes
//        { acao: "avisar", video } → e-mail para a equipe (publicada / conferir / erro)
//
// EBD: confere o sumário das Lições Bíblicas do trimestre atual (e do próximo,
// perto da virada) das revistas marcadas no painel (EBD → Importação
// automática) e completa as lições. Educado com o site de origem: no máximo 1
// página de sumário por revista e só as lições que faltam (até 10 por dia).
//
// Alertas: só manda quando a lista de problemas muda, ou depois de 3 dias
// igual, e avisa quando tudo volta ao normal (decidirAlerta em _lib/rotina.mjs).
//
// Variáveis na Vercel: CRON_SECRET, EBD_SYNC_TOKEN, ROTINA_TOKEN, RESEND_API_KEY
// e, opcional, RESUMO_PARA (quem recebe; sem ela, ADMIN_APROVADORES ou NOTIFY_TO).
// No banco: supabase/migrations/20261111120000_rotina_resumo_alertas.sql.
// ============================================================
import { syncQuarter, readSyncConfig, quartersToSync, rpc, SUPABASE_URL, SUPABASE_KEY } from "../_lib/fonte.mjs";
import { canalDoVideo, CANAL_VALIDO } from "../_lib/aovivo.mjs";
import { origemDeFora, sameSecret } from "../_lib/site.mjs";
import { acharPregacao, ErroPregacao } from "../_lib/pregacao.mjs";
import { notificar } from "../_lib/push.mjs";
import { lerPainel, lerBibliotecaPara, registrarRotina, problemas, decidirAlerta, avaliarEbd, emailResumo, emailBiblioteca, emailAlerta, emailPregacao, pregacoesParaLembrar, emailLembrete, enviarEmail, destinatarios, mensagemSegura, podeUsar } from "../_lib/rotina.mjs";

const TIME_BUDGET_MS = 45000; // a EBD para por aqui (a função pode rodar até 300 s no vercel.json, por causa da pregação)

// Freios de quem já tem acesso (AUD-120, AUD-08): [ação no banco, segundos entre usos, máximo por dia].
// Uma sessão roubada ou a chave preg_ copiada não esgota o Resend (o mesmo do e-mail de
// liberação do painel) nem o Gemini.
const FREIOS = {
  resumo: ["botao-resumo", 60, 20],
  alertas: ["botao-alerta", 60, 20],
  pregacao: ["gemini-painel", 60, 20], // conta vídeos: um culto em 3 partes gasta 3 (N-10)
  analisar: ["gemini-programa", 0, 20], // idem
  notificar: ["push-painel", 30, 10], // notificação no celular escrita pela equipe
  avisar: ["email-programa", 0, 20],
  lembrete: ["cron-lembrete", 6 * 3600, 1], // idem
  cronResumo: ["cron-resumo", 6 * 3600, 1], // cron entregue duas vezes: um e-mail só (AUD-120)
};
// vezes: quantos usos o pedido gasta (o Gemini assiste cada parte do culto: N-10).
// O intervalo vale só para o 1º; os outros contam no limite do dia.
async function frear(nome, vezes = 1) {
  const [acao, intervaloS, porDia] = FREIOS[nome];
  for (let k = 0; k < vezes; k++) if (!(await podeUsar(acao, k ? 0 : intervaloS, porDia))) return false;
  return true;
}

// Painel: as partes mandadas juntas precisam ser do mesmo culto na tabela videos
// (como o painel monta). Sem isso, um pedido levaria até 9 vídeos quaisquer (N-10).
export async function partesDoMesmoCulto(ids, fetchImpl = fetch) {
  if (ids.length < 2) return true;
  const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/videos?select=youtube_id,culto&youtube_id=in.(${ids.join(",")})`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new ErroPregacao(503, "Não deu para conferir as partes do culto agora. Tente de novo.");
  const linhas = await res.json();
  const cultos = new Set(ids.map((id) => linhas.find((l) => l.youtube_id === id)?.culto ?? null));
  return cultos.size === 1 && !cultos.has(null);
}
const CEDO = { resumo: "Espere 1 minuto para enviar de novo.", alertas: "Espere 1 minuto para testar de novo.", pregacao: "Espere 1 minuto para pedir de novo (cada pedido gasta a cota do Gemini)." };

// Canal da igreja (painel → Igreja & redes → canal da transmissão), lido como visitante.
async function canalDaIgreja() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/settings?id=eq.main&select=canal:data->church->>liveChannelId`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    signal: AbortSignal.timeout(4000),
  });
  const linhas = res.ok ? await res.json() : [];
  const canal = String(linhas[0]?.canal || "").trim();
  return CANAL_VALIDO.test(canal) ? canal : "";
}

// O programa só gasta Gemini com vídeo do canal da igreja (AUD-08). Só recusa quando
// a página do YouTube mostra outro canal; sem resposta clara (YouTube fora, página
// cortada para robôs), deixa passar — o limite por dia continua valendo.
async function videoDeFora(video, igreja) {
  if (!igreja) return false;
  try {
    const doVideo = await canalDoVideo(video);
    return !!(doVideo && doVideo !== igreja);
  } catch (e) {
    console.warn("pregacao (programa): não deu para conferir o canal:", e.message);
    return false;
  }
}

// Todas as partes de uma vez, com o canal da igreja lido uma vez só (N-11).
async function algumaDeFora(partes) {
  const igreja = await canalDaIgreja().catch((e) => (console.warn("pregacao (programa): canal da igreja:", e.message), ""));
  if (!igreja) return false;
  return (await Promise.all(partes.map((id) => videoDeFora(id, igreja)))).some(Boolean);
}

// Culto em várias partes (Fase 2): corpo.videos = [parte 1, parte 2, …]; a 1ª é
// sempre corpo.video (a pregação fica na linha da Parte 1). null = lista inválida.
function partesDoCorpo(corpo, video) {
  if (corpo?.videos == null) return [video];
  const ids = Array.isArray(corpo.videos) ? corpo.videos.map((x) => String(x || "")) : [];
  if (!ids.length || ids.length > 9 || ids[0] !== video || new Set(ids).size !== ids.length || !ids.every((x) => /^[\w-]{11}$/.test(x))) return null;
  return ids;
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const tarefaDe = (request) => (new URL(request.url).pathname.match(/\/api\/rotina\/([a-z]+)\/?$/) || [])[1] || "";

/* ---------- EBD ---------- */
async function rotinaEbd() {
  const token = process.env.EBD_SYNC_TOKEN;
  if (!token) {
    console.error("EBD_SYNC_TOKEN não configurado; importação não executada.");
    await registrarRotina("ebd", false, "Falta EBD_SYNC_TOKEN na Vercel.");
    return { status: 500, body: { error: "EBD_SYNC_TOKEN não configurado." } };
  }
  const started = Date.now();
  const cfg = await readSyncConfig();
  if (!cfg.enabled) {
    console.log("Importação automática desligada no painel.");
    await registrarRotina("ebd", true, "Importação automática desligada no painel.");
    return { status: 200, body: { ok: true, enabled: false } };
  }
  const results = [];
  let budget = 10;
  let partial = false;
  // Cada dia começa de uma lição diferente (syncQuarter dá a volta): uma lição
  // sem as três referências no escola-ebd não trava as outras para sempre.
  const GIRO = (Math.floor(Date.now() / 864e5) * 5) % 14;
  fora: for (const slug of cfg.magazines) {
    for (const { year, quarter } of quartersToSync()) {
      if (budget <= 0 || Date.now() - started > TIME_BUDGET_MS) {
        console.log("Limite desta execução atingido; continua amanhã.");
        partial = true;
        break fora;
      }
      try {
        const r = await syncQuarter({ year, quarter, slug, token, autoPublish: cfg.autoPublish, maxLessons: Math.min(budget, 5), after: GIRO, log: console.log });
        budget -= r.fetched || 0;
        console.log(JSON.stringify(r));
        results.push({ slug, year, quarter, ...r });
      } catch (e) {
        console.error(`${quarter}º/${year} ${slug}:`, e.message);
        results.push({ slug, year, quarter, error: e.message });
      }
    }
  }
  // Qualquer erro conta (layout mudado, revista que não apareceu perto da virada): AUD-24.
  // O trimestre seguinte ainda sem sumário, longe da virada, continua normal.
  const { ok, detalhe } = avaliarEbd(results);
  await registrarRotina("ebd", ok, detalhe);
  return { status: 200, body: { ok: true, results, ...(partial && { partial: true }) } };
}

/* ---------- Resumo da semana ---------- */
// Com responsável pela biblioteca (admins.papel = 'biblioteca'), os livros vão
// num e-mail só para ele ("Biblioteca da semana") e saem do resumo geral.
async function rotinaResumo() {
  const p = await lerPainel();
  const bibliotecaPara = await lerBibliotecaPara();
  const email = emailResumo(p, new Date(), { semBiblioteca: bibliotecaPara.length > 0 });
  const to = destinatarios();
  await enviarEmail({ to, ...email });
  console.log("resumo: enviado para", to.length, "destinatário(s):", email.subject);
  let biblioteca = null;
  if (bibliotecaPara.length) {
    const eb = emailBiblioteca(p);
    try {
      await enviarEmail({ to: bibliotecaPara, ...eb });
      console.log("resumo: biblioteca enviada para", bibliotecaPara.length, "responsável(is):", eb.subject);
      biblioteca = { assunto: eb.subject, para: bibliotecaPara.length };
    } catch (e) {
      console.error("resumo: biblioteca não enviada:", e.message);
      biblioteca = { erro: e.message };
    }
  }
  return { status: 200, body: { ok: true, assunto: email.subject, para: to.length, biblioteca } };
}

/* ---------- Lembrete de pregação parada ----------
   Junto do aviso diário: 2 dias depois de ficar esperando, e toda sexta enquanto não
   resolver (pregacoesParaLembrar). Falha aqui não derruba o aviso diário. */
async function lembrarPregacoes(p) {
  try {
    // sem a migration 20261222160000: usa a lista do resumo da semana (sem o link direto)
    const lista = await rpc("rotina_pregacoes_paradas", { p_key: process.env.ROTINA_TOKEN }).catch((e) => {
      if (!e.missing) throw e;
      return (p.pregacoes_esperando || []).map((x) => ({ ...x, desde: x.culto_em }));
    });
    const paradas = pregacoesParaLembrar(lista);
    if (!paradas.length || !(await frear("lembrete"))) return 0;
    const email = emailLembrete(paradas);
    await enviarEmail({ to: destinatarios(), ...email });
    console.log("lembrete da pregação enviado:", email.subject);
    return paradas.length;
  } catch (e) {
    console.error("lembrete da pregação:", e.message);
    return 0;
  }
}

/* ---------- Alertas ---------- */
async function rotinaAlertas({ teste = false } = {}) {
  const p = await lerPainel();
  const lista = problemas(p);
  const d = decidirAlerta(lista, p.rotinas?.alerta);
  const to = destinatarios();
  if (teste) {
    // botão do painel: manda o estado de agora, marcado como teste (não mexe no controle de repetição)
    const email = lista.length ? emailAlerta(lista) : emailAlerta([], { resolvido: true });
    await enviarEmail({ to, ...email, subject: `[Teste] ${email.subject}` });
    return { status: 200, body: { ok: true, teste: true, para: to.length, problemas: lista.map((x) => x.titulo) } };
  }
  await lembrarPregacoes(p);
  if (!d.enviar) {
    console.log("alertas:", lista.length ? `${lista.length} problema(s), já avisados` : "nada a avisar");
    return { status: 200, body: { ok: true, enviado: false, problemas: lista.map((x) => x.titulo) } };
  }
  const email = emailAlerta(lista, { resolvido: d.resolvido });
  await enviarEmail({ to, ...email });
  await registrarRotina("alerta", !lista.length, d.sig);
  console.log("alertas: e-mail enviado:", email.subject);
  return { status: 200, body: { ok: true, enviado: true, problemas: lista.map((x) => x.titulo) } };
}

// Grava a análise. Se o banco recusar os trechos (PREGACAO_TRECHOS), grava sem eles e
// com confiança baixa (status "conferir"): a análise não se perde e o culto não volta
// ao Gemini na hora seguinte (N-06). A equipe acerta os trechos no painel.
export async function salvarPregacao(chave, video, dados, r = {}, chamar = rpc) {
  try {
    return await chamar("pregacao_salvar", { p_key: chave, p_video: video, p_dados: dados });
  } catch (e) {
    if (!/PREGACAO_TRECHOS/.test(e.message || "")) throw e;
    console.warn(`pregacao (programa): ${video}: o banco recusou os trechos; gravando para conferir.`);
    r.avisos = [...(r.avisos || []), "O banco recusou os trechos que o Gemini achou: confira o começo e o fim no painel."];
    return chamar("pregacao_salvar", { p_key: chave, p_video: video, p_dados: { ...dados, trechos: [], fim: null, confianca: "baixa" } });
  }
}

/* ---------- Programa da pregação (computador) ---------- */
async function pregacaoDoPrograma(request, chave) {
  const valida = chave.length <= 200 ? await rpc("pregacao_chave_ok", { p_key: chave }).catch((e) => (e.missing ? "falta" : null)) : false;
  if (valida === "falta") return json(503, { error: "Falta rodar supabase/migrations/20261123120000_pregacao_audio.sql no Supabase." });
  if (valida !== true) return json(401, { error: "Chave do programa não aceita." });
  const corpo = await request.json().catch(() => ({}));
  const video = String(corpo?.video || "");
  if (!/^[\w-]{11}$/.test(video)) return json(400, { error: "Vídeo inválido." });
  try {
    if (corpo.acao === "analisar") {
      const partes = partesDoCorpo(corpo, video);
      if (!partes) return json(400, { error: "Partes do culto inválidas." });
      // o limite do dia vem antes das consultas ao YouTube (N-11)
      if (!(await frear("analisar", partes.length))) return json(429, { error: "O programa chegou ao limite de vídeos analisados hoje (20). Tenta de novo amanhã." });
      if (await algumaDeFora(partes)) return json(403, { error: "Esse vídeo não é do canal da igreja." });
      const r = await acharPregacao({ videoId: video, videos: partes, chave: process.env.GEMINI_API_KEY, modelos: [process.env.GEMINI_MODEL] });
      const culto = new Date(corpo.culto_em || "");
      const dados = { ...r, titulo: String(corpo.titulo || "").slice(0, 200), culto_em: Number.isNaN(culto.getTime()) ? "" : culto.toISOString() };
      const status = await salvarPregacao(chave, video, dados, r);
      // O resumo é um extra: se não gravar (migration 20261222160000 por rodar), a pregação segue.
      if (r.resumo) await rpc("pregacao_resumo_gravar", { p_key: chave, p_video: video, p_resumo: r.resumo }).catch((e) => console.warn(`pregacao (programa): ${video}: resumo não gravado:`, e.message));
      const onde = r.trechos?.length ? r.trechos.map((t) => `${t.video} ${t.inicio}–${t.fim ?? "fim"}`).join(" + ") : `${r.inicio}–${r.fim}`;
      console.log(`pregacao (programa): ${video}${partes.length > 1 ? ` (${partes.length} partes)` : ""} → ${status} (${onde}, ${r.confianca})`);
      return json(200, { ...r, status });
    }
    if (corpo.acao === "avisar") {
      const p = await rpc("pregacao_ler", { p_key: chave, p_video: video });
      if (!p) return json(404, { error: "Pregação não encontrada." });
      if (!(await frear("avisar"))) return json(429, { error: "O programa chegou ao limite de avisos por e-mail de hoje (20)." });
      const email = emailPregacao(p);
      await enviarEmail({ to: destinatarios(), ...email });
      return json(200, { ok: true, assunto: email.subject });
    }
    return json(400, { error: "Ação desconhecida." });
  } catch (e) {
    if (e instanceof ErroPregacao) return json(e.status, { error: e.message });
    console.error("pregacao (programa):", e.message);
    return json(e.status && e.status < 500 ? e.status : 500, { error: mensagemSegura(e) });
  }
}

/* ---------- Notificação no celular escrita no painel ---------- */
const PAGINAS_PUSH = ["/", "/cultos", "/eventos", "/videos", "/podcast", "/noticias", "/ebd"];
async function notificacaoDoPainel(request) {
  const corpo = await request.json().catch(() => ({}));
  const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const titulo = t(corpo?.titulo, 60);
  const texto = t(corpo?.texto, 200);
  if (!titulo || !texto) return json(400, { error: "Escreva o título e o texto." });
  if (!(await frear("notificar"))) return json(429, { error: "Espere 30 segundos entre uma notificação e outra (no máximo 10 por dia)." });
  try {
    const r = await notificar({ tema: "avisos", chave: `painel-${Date.now()}`, titulo, texto, url: PAGINAS_PUSH.includes(corpo.url) ? corpo.url : "/", ttl: 24 * 3600 }, { prazoMs: 60000 });
    return r ? json(200, { ok: true, ...r }) : json(503, { error: "As notificações estão desligadas: falta a chave PUSH_CHAVE_PRIVADA na Vercel." });
  } catch (e) {
    console.error("notificar:", e.message);
    return json(e.missing ? 503 : 500, { error: e.missing ? "Falta rodar supabase/migrations/20261222170000_notificacoes.sql no Supabase." : "Não deu para enviar agora. Veja os logs da Vercel." });
  }
}

async function rodar(tarefa, opcoes) {
  try {
    if (tarefa === "ebd") return await rotinaEbd();
    if (tarefa === "resumo") {
      if (!opcoes?.teste && !(await frear("cronResumo"))) return { status: 200, body: { ok: true, enviado: false, motivo: "O resumo de hoje já foi enviado." } };
      return await rotinaResumo();
    }
    if (tarefa === "alertas") return await rotinaAlertas(opcoes);
    return { status: 404, body: { error: "Rotina desconhecida." } };
  } catch (e) {
    console.error(`rotina ${tarefa}:`, e.message);
    return { status: e.status || 500, body: { error: mensagemSegura(e) } };
  }
}

// O aviso diário e o resumo também anotam como foram (AUD-25): sem isso, o Resend fora do
// ar ou a chave vencida calavam todos os avisos juntos. A EBD anota sozinha (rotinaEbd).
const ANOTA = { alertas: (b) => (b.enviado ? "e-mail enviado" : b.problemas?.length ? "nada novo para avisar" : "nada a avisar"), resumo: (b) => b.motivo || "e-mail enviado" };

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(request.headers.get("authorization"), `Bearer ${secret}`)) return json(401, { error: "Sem permissão." });
  const tarefa = tarefaDe(request);
  const r = await rodar(tarefa);
  if (ANOTA[tarefa]) await registrarRotina(tarefa, r.status < 400, r.status < 400 ? ANOTA[tarefa](r.body) : r.body.error);
  return json(r.status, r.body);
}

export async function POST(request) {
  if (origemDeFora(request)) return json(403, { error: "Origem não permitida." });
  const tarefa = tarefaDe(request);
  if (!["resumo", "alertas", "pregacao", "notificar"].includes(tarefa)) return json(404, { error: "Rotina desconhecida." });
  const jwt = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (tarefa === "pregacao" && jwt.startsWith("preg_")) return pregacaoDoPrograma(request, jwt);
  if (!jwt || jwt.length > 4096) return json(401, { error: "Faça login no painel." });
  const isAdmin = await rpc("is_site_admin", {}, jwt).catch((e) => (e.status === 401 ? "expirou" : null));
  if (isAdmin === "expirou") return json(401, { error: "Sessão expirada. Entre de novo no painel." });
  if (isAdmin !== true) return json(403, { error: "Sem permissão. Confirme o acesso ao painel pelo e-mail." });
  if (tarefa === "notificar") return notificacaoDoPainel(request);
  if (tarefa !== "pregacao" && !(await frear(tarefa))) return json(429, { error: CEDO[tarefa] });
  if (tarefa === "pregacao") {
    const corpo = await request.json().catch(() => ({}));
    try {
      const video = String(corpo?.video || "");
      const partes = partesDoCorpo(corpo, video);
      if (!partes) return json(400, { error: "Partes do culto inválidas." });
      if (!(await partesDoMesmoCulto(partes))) return json(400, { error: "As partes não são do mesmo culto. Abra a aba Vídeos de novo." });
      if (!(await frear(tarefa, partes.length))) return json(429, { error: CEDO[tarefa] });
      const r = await acharPregacao({ videoId: video, videos: partes, chave: process.env.GEMINI_API_KEY, modelos: [process.env.GEMINI_MODEL] });
      return json(200, r);
    } catch (e) {
      if (e instanceof ErroPregacao) return json(e.status, { error: e.message });
      console.error("pregacao:", e);
      return json(500, { error: "Não deu para achar a pregação agora. Veja os logs da Vercel." });
    }
  }
  const r = await rodar(tarefa, { teste: true });
  return json(r.status, r.body);
}
