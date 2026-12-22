// ============================================================
// Resumo semanal e alertas por e-mail — peças usadas por api/rotina/[tarefa].mjs
// (e pelas rotinas que anotam como foram: EBD, notícias da sede, pregação).
// ------------------------------------------------------------
// - lerPainel(): pede ao banco tudo o que entra no e-mail (rotina_painel,
//   protegida pela chave ROTINA_TOKEN, que nunca sai da Vercel).
// - registrarRotina(): anota se uma rotina deu certo (rotina_registrar).
//   Nunca derruba quem chama: se faltar a chave ou o banco recusar, só avisa no log.
// - problemas(): o que merece alerta (rotina falhando, YouTube parado, lição
//   de domingo sem conteúdo, trimestre da EBD que não importou).
// - avaliarEbd(): se a importação da EBD deu certo (AUD-24).
// - emailResumo() / emailAlerta(): os e-mails (HTML simples + texto puro).
//
// Para não cair no spam: remetente do domínio verificado no Resend (DKIM,
// SPF e DMARC), versão em texto puro, sem imagens nem anexos, sem links
// encurtados, assunto sem caixa alta e poucos emojis.
// ============================================================
import { createHash } from "node:crypto";
import { rpc, firstSunday, spToday, MAGAZINES } from "./fonte.mjs";
import { PREGACAO_MIN_MINUTOS } from "./pregacao.mjs";
import { SITE_URL, REMETENTE } from "./site.mjs";
import "../../js/compartilhado.js";

const IGREJA = globalThis.SITE_SHARED.SITE_NAME; // js/compartilhado.js (AUD-103)
const C = { navy: "#032154", primary: "#003399", bg: "#f2f4f9", text: "#1c2333", soft: "#5b6478", line: "#e3e7ef", ok: "#1f7a46", warn: "#b54708", bad: "#b42318", tint: "#eef2fb" };
const DIA_MS = 864e5;

export const esc = globalThis.SITE_SHARED.esc; // js/compartilhado.js (AUD-112)
const lista = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);

// Quem recebe: RESUMO_PARA, ou quem libera o painel, ou a secretaria.
export const destinatarios = (env = process.env) => lista(env.RESUMO_PARA || env.ADMIN_APROVADORES || env.NOTIFY_TO);

/* ---------- Banco ---------- */
export async function lerPainel(chave = process.env.ROTINA_TOKEN) {
  if (!chave) throw Object.assign(new Error("Falta ROTINA_TOKEN na Vercel."), { status: 500 });
  try {
    return await rpc("rotina_painel", { p_key: chave });
  } catch (e) {
    if (e.missing) throw Object.assign(new Error("Falta rodar supabase/migrations/20261111120000_rotina_resumo_alertas.sql no Supabase."), { status: 503 });
    throw e;
  }
}

// Freio no banco antes de gastar e-mail ou Gemini (rotina_uso_ok, migration
// 20261218220000): no máximo 1 a cada "intervaloS" segundos e "porDia" por dia.
// Sem a chave ou sem a migration, deixa passar (não derruba as rotinas) — AUD-120.
export async function podeUsar(acao, intervaloS, porDia, chave = process.env.ROTINA_TOKEN) {
  if (!chave) return true;
  try {
    return (await rpc("rotina_uso_ok", { p_key: chave, p_acao: acao, p_intervalo_s: intervaloS, p_por_dia: porDia })) !== false;
  } catch (e) {
    console.warn(`rotina: freio "${acao}" indisponível:`, e.message);
    return true;
  }
}

export async function registrarRotina(tarefa, ok, detalhe = "", chave = process.env.ROTINA_TOKEN) {
  if (!chave) return console.warn(`rotina: ROTINA_TOKEN ausente; "${tarefa}" não foi anotada.`);
  try {
    await rpc("rotina_registrar", { p_key: chave, p_tarefa: tarefa, p_ok: !!ok, p_detalhe: String(detalhe || "").slice(0, 500) });
  } catch (e) {
    console.warn(`rotina: não deu para anotar "${tarefa}":`, e.message);
  }
}

/* ---------- Datas ---------- */
const dia = (iso) => new Date(String(iso).slice(0, 10) + "T12:00:00Z");
export const dataCurta = (iso) => (iso ? dia(iso).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "") : "");
const diaMes = (iso) => (iso ? dia(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }) : "");
const diaDaSemanaSP = (agora) => new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora) + "T12:00:00Z").getUTCDay();
const diaMesSP = (iso) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }); // culto às 21h30 já é o dia seguinte em UTC
const quando = (iso) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/* ---------- Biblioteca nos e-mails ---------- */
const primeiroNome = (n) => String(n || "").trim().split(/\s+/)[0] || "";
// Nos e-mails, só o primeiro nome e o livro: o e-mail fica nas caixas de quem recebe (e passa
// pelo Resend), e "atrasado" já é uma informação negativa sobre a pessoa. O WhatsApp com a
// mensagem pronta continua no painel, em Biblioteca → Empréstimos (AUD-73).
const NO_PAINEL = `<br><span style="color:${C.soft};">Para cobrar pelo WhatsApp, use os botões em Biblioteca → Empréstimos, no painel.</span>`;

/* ---------- O que merece alerta ---------- */
const ROTINAS = {
  ebd: "Importação das lições da EBD",
  noticias: "Busca das notícias da sede",
  pregacao: "Programa da pregação no podcast (computador)",
  lgpd: "Limpeza diária da LGPD (banco)", // private.lgpd_limpeza, pg_cron 04:30 (migration 20261218120000)
  contato: "Formulário de contato (pedidos de oração)", // api/contato.mjs a cada envio (AUD-12)
  // Os próprios avisos (AUD-25): anotados a cada execução do Vercel Cron em api/rotina/[tarefa].mjs.
  // Se o Resend cair, este aviso também não sai: por isso o GitHub confere /api/dados?o=saude
  // 1 vez por dia (.github/workflows/vigia.yml).
  alertas: "Aviso diário de problemas (e-mail)",
  resumo: "Resumo da semana (e-mail)",
  youtube: "Busca dos vídeos do YouTube (Supabase)", // edge function sync-youtube, a cada 10 min (AUD-84)
  aovivo: "Botão “Ao vivo” (leitura da página do YouTube)", // api/dados.mjs?o=ao-vivo (AUD-83)
};
const VIDEO_PARADO_DIAS = 4; // a igreja transmite várias vezes por semana
const ROTINA_SUMIDA_H = 50; // rotinas diárias: mais de 2 dias sem rodar
// Pregação: o computador pode ficar desligado uns dias, mas com 3 dias já vale avisar (o
// programa ainda recupera as lives dos últimos 8 dias quando voltar, AUD-26).
// Contato e ao vivo: só rodam quando alguém usa o site; semana sem uso não é problema.
const SUMIDA_H = { pregacao: 3 * 24, resumo: 8 * 24, contato: Infinity, aovivo: Infinity };
// Falhas seguidas antes de avisar. O YouTube anota a cada 10 min: 12 seguidas = 2 horas fora.
const FALHAS_MIN = { youtube: 12 };
const nomeRevista = (slug) => MAGAZINES[slug]?.name || slug;

export function problemas(p, agora = new Date()) {
  const out = [];
  for (const [tarefa, nome] of Object.entries(ROTINAS)) {
    const r = p?.rotinas?.[tarefa];
    if (!r) continue; // ainda não rodou desde que o alerta foi ligado
    if (!r.ok && r.falhas >= (FALHAS_MIN[tarefa] || 2)) out.push({ chave: `rotina-${tarefa}`, titulo: `${nome} está falhando`, texto: `Falhou ${r.falhas} vezes seguidas (a última em ${quando(r.em)}). ${r.detalhe || ""}`.trim() });
    else if (agora - new Date(r.em) > (SUMIDA_H[tarefa] || ROTINA_SUMIDA_H) * 3600e3) out.push({ chave: `rotina-${tarefa}-parada`, titulo: `${nome} parou de rodar`, texto: `A última vez foi em ${quando(r.em)}.` });
  }
  // Com a busca do YouTube anotando que funciona, "nenhum vídeo novo" é só o canal sem
  // transmissão: quem avisa quebra é a linha "youtube" acima (AUD-84).
  const yt = p?.rotinas?.youtube;
  const buscaOk = yt?.ok && agora - new Date(yt.em) < 3 * 3600e3;
  if (p?.ultimo_video && !buscaOk) {
    const dias = Math.floor((agora - new Date(p.ultimo_video)) / DIA_MS);
    if (dias >= VIDEO_PARADO_DIAS)
      out.push({ chave: "youtube", titulo: "Nenhum vídeo novo do YouTube", texto: `O último chegou há ${dias} dias (${quando(p.ultimo_video)}). Se houve transmissão nesse tempo, a busca automática do canal parou: no painel, Vídeos → Sincronizar agora.` });
  }
  // EBD: de quinta a sábado, cada revista precisa da lição de domingo publicada e com conteúdo.
  if ([4, 5, 6].includes(diaDaSemanaSP(agora))) {
    // Virada do trimestre que não importou: a revista nem tem trimestre neste domingo (AUD-24).
    for (const slug of p?.ebd_sem_trimestre || [])
      out.push({ chave: `ebd-${slug}-sem-trimestre`, titulo: `EBD ${nomeRevista(slug)}: nenhum trimestre cadastrado para domingo (${diaMes(p.domingo)})`, texto: "A importação automática não achou a revista nova no escola-ebd. No painel, EBD → Sincronizar agora, ou cadastre o trimestre à mão." });
    for (const revista of p?.ebd_revistas || []) {
      const l = (p.ebd || []).find((x) => x.revista === revista);
      const dom = diaMes(p.domingo);
      if (!l) out.push({ chave: `ebd-${revista}-falta`, titulo: `EBD ${revista}: lição de domingo (${dom}) não cadastrada`, texto: "No painel, EBD → Sincronizar agora, ou cadastre a lição à mão." });
      else if (!l.conteudo) out.push({ chave: `ebd-${revista}-vazia`, titulo: `EBD ${revista}: Lição ${l.numero} de domingo (${dom}) sem conteúdo`, texto: "Ainda não tem texto áureo nem resumo. No painel, EBD → Sincronizar agora." });
      else if (!l.publicada) out.push({ chave: `ebd-${revista}-rascunho`, titulo: `EBD ${revista}: Lição ${l.numero} de domingo (${dom}) não publicada`, texto: "Ela está pronta, mas ainda não aparece no site. No painel, EBD → revise e publique." });
    }
  }
  return out;
}

// EBD (AUD-24): o que a rotina anota. Erro em qualquer revista ou trimestre conta como falha
// (o alerta sai depois de 2 dias seguidos). Revista "ainda não publicada" no escola-ebd é
// normal longe da virada, mas vira erro de 7 dias antes até 14 dias depois do 1º domingo
// do trimestre: aí ou o site mudou, ou a equipe precisa cadastrar à mão.
export function avaliarEbd(results, hoje = spToday()) {
  const erros = [];
  for (const r of results || []) {
    const qual = `${r.slug} ${r.quarter}º/${r.year}`;
    if (r.error) erros.push(`${qual}: ${r.error}`);
    else if (r.skipped) {
      const dom = firstSunday(r.year, r.quarter);
      const dias = (Date.parse(dom) - Date.parse(hoje)) / DIA_MS;
      if (dias <= 7 && dias >= -14) erros.push(`${qual}: ${r.skipped}, e a 1ª lição é em ${diaMes(dom)}`);
    }
  }
  return { ok: !erros.length, detalhe: erros.join(" · ") };
}
export const assinatura = (lista) => lista.map((x) => x.chave).sort().join("|");

/* ---------- HTML do e-mail (tabelas e estilos em linha: funciona no Gmail e no Outlook) ---------- */
const botao = (href, texto, cor = C.primary) =>
  `<a href="${esc(href)}" target="_blank" style="display:inline-block;background:${cor};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;line-height:1;padding:11px 18px;border-radius:999px;">${texto}</a>`;
const linkPequeno = (href, texto) => (href ? ` <a href="${esc(href)}" target="_blank" style="color:${C.ok};font-weight:700;text-decoration:none;white-space:nowrap;">${texto}</a>` : "");
const secao = (titulo, corpo) =>
  `<tr><td style="padding:18px 28px 4px;"><div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.soft};margin-bottom:8px;">${titulo}</div>${corpo}</td></tr>`;
const itens = (linhas) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${linhas.map((l) => `<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};font-size:14px;line-height:1.5;color:${C.text};">${l}</td></tr>`).join("")}</table>`;
const caixa = (cor, html) => `<div style="background:${cor === "ok" ? "#ecf7f0" : "#fff6ed"};border-left:4px solid ${cor === "ok" ? C.ok : C.warn};border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.5;color:${C.text};">${html}</div>`;

function moldura({ titulo, subtitulo, corpo, rodape }) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;background:${C.bg};font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:24px 12px;"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;">
    <tr><td style="background:${C.navy};padding:22px 28px;">
      <div style="color:#c9d6ea;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">${esc(IGREJA)}</div>
      <div style="color:#ffffff;font-size:21px;font-weight:700;margin-top:4px;">${esc(titulo)}</div>
      <div style="color:#c9d6ea;font-size:14px;margin-top:4px;">${esc(subtitulo)}</div>
    </td></tr>
    ${corpo}
    <tr><td style="padding:22px 28px 8px;">${botao(`${SITE_URL}/admin`, "Abrir o painel do site")}</td></tr>
    <tr><td style="padding:12px 28px 24px;color:${C.soft};font-size:12px;line-height:1.6;">${rodape}</td></tr>
  </table>
</td></tr></table></body></html>`;
}

const RODAPE_TEXTO = (oque) =>
  `${oque} Quem recebe: a variável RESUMO_PARA na Vercel (ou, sem ela, quem libera o painel). Para não cair no spam, adicione ${REMETENTE.replace(/^.*<|>$/g, "")} aos seus contatos.`;

/* ---------- Pregação no podcast (programa do computador: scripts/pregacao/) ---------- */
const hms = (seg) => (seg == null ? "?" : `${Math.floor(seg / 3600)}:${String(Math.floor((seg % 3600) / 60)).padStart(2, "0")}:${String(Math.floor(seg % 60)).padStart(2, "0")}`);
// Culto em várias partes (Fase 2): os trechos da pregação em cada live e o minuto
// de cada emenda no MP3 (pregacoes.trechos, partes e emendas).
export function trechosDaPregacao(p) {
  const trechos = Array.isArray(p.trechos) && p.trechos.length ? p.trechos : [{ video: p.video_id, inicio: p.inicio, fim: p.fim }];
  const partes = Array.isArray(p.partes) && p.partes.length ? p.partes : [p.video_id];
  const parte = (video) => partes.indexOf(video) + 1 || 1;
  const emPartes = partes.length > 1 || trechos.some((t) => t.video !== p.video_id);
  const juntou = new Set(trechos.map((t) => t.video)).size > 1;
  const texto = emPartes
    ? `Trecho: ${trechos.map((t) => `Parte ${parte(t.video)}, de ${hms(t.inicio)} até ${t.fim == null ? "o fim da parte" : hms(t.fim)}`).join(" + ")}.`
    : `Trecho: ${hms(p.inicio)} até ${hms(p.fim)} da live.`;
  // dois trechos da mesma parte (tirou uma interrupção do meio) também têm emenda (N-30)
  const entre = (k) =>
    trechos[k]?.video !== trechos[k + 1]?.video
      ? `entre a Parte ${parte(trechos[k]?.video)} e a Parte ${parte(trechos[k + 1]?.video)}`
      : `entre o trecho ${k + 1} e o trecho ${k + 2}${emPartes ? `, os dois da Parte ${parte(trechos[k]?.video)}` : ""}`;
  const emendas = (Array.isArray(p.emendas) ? p.emendas : []).map((seg, k) => `${hms(seg)} do áudio (${entre(k)})`);
  // minutos da pregação somando os trechos (null se algum vai "até o fim" da parte)
  const minutos = trechos.every((t) => t.inicio != null && t.fim != null) ? trechos.reduce((s, t) => s + (t.fim - t.inicio), 0) / 60 : null;
  return { trechos, partes, parte, emPartes, juntou, texto, emendas, minutos, primeiro: trechos[0], ultimo: trechos[trechos.length - 1] };
}

// Abre o painel direto na live (js/admin.js, irParaPregacao).
const painelDaPregacao = (video) => `${SITE_URL}/admin${/^[\w-]{11}$/.test(video || "") ? `?pregacao=${video}` : ""}`;

/* ---------- Lembrete de pregação parada ----------
   lista = rotina_pregacoes_paradas: [{ video_id, titulo, culto_em, situacao, desde, episodio }].
   Sai no dia em que alguma completa 2 dias parada e toda sexta, com todas as que
   esperam há 2 dias ou mais. Nos outros dias, nada (não vira spam). */
const LEMBRETE_DIAS = 2;
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export function pregacoesParaLembrar(lista, agora = new Date()) {
  const diaSP = (d) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(d)));
  const paradas = (lista || [])
    .filter((x) => x?.desde && !Number.isNaN(new Date(x.desde).getTime()))
    .map((x) => ({ ...x, dias: Math.round((diaSP(agora) - diaSP(x.desde)) / DIA_MS) }))
    .filter((x) => x.dias >= LEMBRETE_DIAS)
    .sort((a, b) => b.dias - a.dias);
  return paradas.some((x) => x.dias === LEMBRETE_DIAS) || diaDaSemanaSP(agora) === 5 ? paradas : [];
}

export function emailLembrete(paradas) {
  const n = paradas.length;
  const oque = { conferir: "o Gemini não teve certeza: confira o começo e o fim", erro: "o áudio não saiu: tente gerar de novo", rascunho: "o áudio está pronto: ouça e publique" };
  const acao = { conferir: "Conferir", erro: "Abrir", rascunho: "Ouvir e publicar" };
  const nome = (x) => `${x.episodio || x.titulo || "Live"}${x.culto_em ? ` (${diaMesSP(x.culto_em)})` : ""}`;
  const titulo = n === 1 ? "Uma pregação está esperando você" : `${n} pregações estão esperando você`;
  const corpo = secao(
    "No podcast, falta a equipe",
    itens(paradas.map((x) => `<strong>${esc(nome(x))}</strong><br>${esc(capital(oque[x.situacao] || x.situacao))}. Parada há ${x.dias} dias.<br><div style="margin-top:8px;">${botao(painelDaPregacao(x.video_id), acao[x.situacao] || "Abrir", C.navy)}</div>`)) +
      `<p style="margin:12px 0 0;font-size:14px;color:${C.soft};">O botão abre o painel direto na live. Se não for para publicar, toque em “Não publicar” e este lembrete para.</p>`,
  );
  const rodape = RODAPE_TEXTO("Lembrete automático: sai 2 dias depois de a pregação ficar parada e às sextas, enquanto não for resolvida.");
  return {
    subject: n === 1 ? `Lembrete: pregação esperando no painel: ${nome(paradas[0])}` : `Lembrete: ${n} pregações esperando no painel`,
    html: moldura({ titulo, subtitulo: "Enquanto ninguém confere, elas não aparecem no site.", corpo, rodape: esc(rodape) }),
    text: `${titulo}. Enquanto ninguém confere, não aparece no site.\n\n${paradas.map((x) => `- ${nome(x)}: ${oque[x.situacao] || x.situacao}. Parada há ${x.dias} dias.\n  ${painelDaPregacao(x.video_id)}`).join("\n")}\n\nSe não for para publicar, toque em "Não publicar" no painel e este lembrete para.\n\n${rodape}`,
  };
}

// p = linha de public.pregacoes (pregacao_ler), com episodio_titulo.
export function emailPregacao(p) {
  const tr = trechosDaPregacao(p);
  const yt = (seg, video = tr.primeiro.video) => `https://www.youtube.com/watch?v=${encodeURIComponent(video || p.video_id)}${seg != null ? `&t=${Math.max(0, seg - 15)}s` : ""}`;
  const live = p.titulo || "a live";
  const painel = painelDaPregacao(p.video_id);
  const ondeCorrigir = `no painel, aba Vídeos, na live “${live}”${tr.emPartes ? " (Parte 1)" : ""}.`;
  const trecho = tr.texto;
  // A transmissão caiu durante a pregação: o áudio junta as partes; a equipe ouve a emenda.
  const ouca = tr.emendas.length ? ` Ouça a emenda em ${tr.emendas.join(" e em ")}.` : "";
  const emendaTxt = tr.juntou
    ? `A transmissão caiu durante a pregação: o áudio junta ${new Set(tr.trechos.map((t) => t.video)).size} partes.${ouca}`
    : ouca && `O áudio junta ${tr.trechos.length} trechos da pregação.${ouca}`;
  const fimSeg = tr.ultimo.fim;
  const fimVideo = tr.ultimo.video;
  const rodape = RODAPE_TEXTO("Aviso automático do programa da pregação.");
  let assunto, titulo, subtitulo, blocos, texto;
  if (p.status === "pronta" && p.episodio_status === "Rascunho") {
    // Episódio novo (migração 20261209120000): fica em rascunho até a equipe conferir.
    const semPregador = !p.pregador;
    const ouvir = /^https:\/\//.test(p.episodio_audio || "") ? p.episodio_audio : "";
    assunto = `Pregação pronta para conferir: ${p.episodio_titulo || live}`;
    titulo = "Confira a pregação antes de publicar";
    subtitulo = live;
    blocos = [
      caixa("ok", `O áudio ficou pronto e está <strong>em rascunho</strong> no podcast: ninguém ouve no site ainda.<br>Episódio: <strong>${esc(p.episodio_titulo || "")}</strong>.<br>${esc(trecho)}${linkPequeno(yt(tr.primeiro.inicio), "Conferir o início")}${linkPequeno(fimSeg != null ? yt(fimSeg - 15, fimVideo) : "", "Conferir o fim")}`),
      emendaTxt ? caixa("aviso", esc(emendaTxt)) : "",
      semPregador ? caixa("aviso", `O Gemini não identificou o <strong>pregador</strong>. Digite o nome ${esc(ondeCorrigir)}`) : "",
      p.resumo?.texto ? `<p style="margin:0;font-size:14px;line-height:1.6;color:${C.text};"><strong>Resumo feito pelo Gemini</strong> (vai aparecer no episódio; confira e corrija no painel):<br>${esc(p.resumo.texto)}</p>` : "",
      `<p style="margin:12px 0 0;font-size:14px;color:${C.soft};">Ouça o começo e o fim do áudio. Se estiver certo, ${esc(ondeCorrigir.replace(/\.$/, ""))}, toque em <strong>“Publicar no podcast”</strong>. Se o início ou o fim estiverem errados, corrija os tempos e toque em “Salvar”: o computador gera o áudio de novo.</p>`,
      `<p style="margin:14px 0 0;">${ouvir ? `${botao(ouvir, "Ouvir o áudio")} &nbsp; ` : ""}${botao(painel, "Conferir e publicar", C.navy)}</p>`,
    ];
    texto = `O áudio ficou pronto e está EM RASCUNHO no podcast (ninguém ouve no site ainda).
Episódio: "${p.episodio_titulo || ""}".
${trecho}
Conferir o início no YouTube: ${yt(tr.primeiro.inicio)}
${emendaTxt ? `${emendaTxt}
` : ""}${semPregador ? `
O Gemini não identificou o pregador. Digite o nome ${ondeCorrigir}
` : ""}${p.resumo?.texto ? `
Resumo feito pelo Gemini (vai aparecer no episódio; confira e corrija no painel):
${p.resumo.texto}
` : ""}
Ouça o começo e o fim. Se estiver certo, ${ondeCorrigir.replace(/\.$/, "")}, toque em "Publicar no podcast". Se o início ou o fim estiverem errados, corrija os tempos e toque em "Salvar": o computador gera o áudio de novo.
${ouvir ? `Ouvir o áudio: ${ouvir}\n` : ""}Painel: ${painel}`;
  } else if (p.status === "pronta") {
    const semPregador = !p.pregador;
    assunto = `Pregação no podcast: ${p.episodio_titulo || live}`;
    titulo = "Pregação publicada no podcast";
    subtitulo = live;
    blocos = [
      caixa("ok", `O áudio da pregação já está no podcast do site como <strong>${esc(p.episodio_titulo || "")}</strong>.<br>${esc(trecho)}${linkPequeno(yt(tr.primeiro.inicio), "Conferir o início")}`),
      emendaTxt ? caixa("aviso", esc(emendaTxt)) : "",
      semPregador ? caixa("aviso", `O Gemini não identificou o <strong>pregador</strong>. Para completar: ${esc(ondeCorrigir)} Digite o nome e toque em “Salvar”.`) : "",
      `<p style="margin:14px 0 0;">${botao(`${SITE_URL}/podcast`, "Ouvir no site")} &nbsp; ${botao(painel, "Corrigir no painel", C.navy)}</p>`,
    ];
    texto = `O áudio da pregação já está no podcast do site como "${p.episodio_titulo || ""}".
${trecho}
Conferir no YouTube: ${yt(tr.primeiro.inicio)}
${emendaTxt ? `${emendaTxt}
` : ""}${semPregador ? `
O Gemini não identificou o pregador. Para completar: ${ondeCorrigir} Digite o nome e toque em "Salvar".
` : ""}
Ouvir: ${SITE_URL}/podcast
Painel: ${painel}`;
  } else if (p.status === "conferir") {
    assunto = `Pregação para conferir: ${live}`;
    titulo = "Confira a pregação";
    subtitulo = live;
    const achou = tr.primeiro.inicio != null;
    // Trecho curto: o Gemini provavelmente pegou uma saudação (api/_lib/pregacao.mjs).
    // Culto em partes: vale a soma dos trechos.
    const min = achou && tr.minutos !== null ? Math.round(tr.minutos) : null;
    const saudacao = min !== null && min < PREGACAO_MIN_MINUTOS ? ` ${tr.trechos.length > 1 ? `Somando ${tr.juntou ? "as partes" : "os trechos"}, a pregação tem` : "O trecho tem"} só ${Math.max(1, min)} min: pode ser uma saudação, não a pregação (que costuma ser mais longa e mais para o fim do culto).` : "";
    const onde = tr.emPartes ? tr.texto.replace(/^Trecho: /, "").replace(/\.$/, "") : `${hms(p.inicio)} até ${hms(p.fim)}`;
    const msg = achou
      ? `O Gemini não teve certeza de onde está a pregação (achou ${onde}).${saudacao}${tr.juntou ? " A transmissão caiu durante a pregação: confira a emenda entre as partes." : ""} Confira no YouTube e, no painel, corrija ${tr.emPartes ? "os trechos" : "o início e o fim"} se precisar e toque em “Gerar o áudio”.`
      : `O Gemini não achou pregação ${tr.emPartes ? `neste culto (${tr.partes.length} partes)` : "nesta live"}. Se tiver, digite no painel onde ela começa e termina e toque em “Gerar o áudio”. Se não tiver, toque em “Não publicar”.`;
    const links = achou
      ? tr.trechos.map((t, k) => linkPequeno(yt(t.inicio, t.video), tr.trechos.length < 2 ? "Ver no YouTube" : tr.trechos.filter((x) => x.video === t.video).length > 1 ? `Ver o trecho ${k + 1}` : `Ver a Parte ${tr.parte(t.video)}`)).join("")
      : linkPequeno(yt(null), "Ver no YouTube");
    blocos = [caixa("aviso", `${esc(msg)}${links}`), `<p style="margin:14px 0 0;">${botao(painel, "Abrir o painel")}</p>`];
    texto = `${msg}
Onde: ${ondeCorrigir}
YouTube: ${achou ? tr.trechos.map((t) => yt(t.inicio, t.video)).join(" · ") : yt(null)}
Painel: ${painel}`;
  } else {
    assunto = `Não consegui gerar o áudio da pregação: ${live}`;
    titulo = "O áudio da pregação não saiu";
    subtitulo = live;
    const msg = `O programa tentou ${p.tentativas || 1} vez(es) e não conseguiu. Último erro: ${p.detalhe || "?"}`;
    blocos = [caixa("aviso", esc(msg)), `<p style="margin:8px 0 0;font-size:14px;color:${C.soft};">Para tentar de novo: ${esc(ondeCorrigir)} Toque em “Gerar o áudio”. O computador precisa estar ligado.</p>`];
    texto = `${msg}
Para tentar de novo: ${ondeCorrigir} Toque em "Gerar o áudio". O computador precisa estar ligado.
Painel: ${painel}`;
  }
  return {
    subject: assunto,
    html: moldura({ titulo, subtitulo, corpo: secao("Pregação", blocos.filter(Boolean).join('<div style="height:10px"></div>')), rodape: esc(rodape) }),
    text: `${titulo} — ${subtitulo}

${texto}

${rodape}`,
  };
}

/* ---------- Responsável pela biblioteca ----------
   E-mails dos admins com papel 'biblioteca' (migração 20261207120000). Sem a
   migração, ou sem responsável cadastrado, devolve [] e tudo continua no resumo geral. */
export async function lerBibliotecaPara(chave = process.env.ROTINA_TOKEN) {
  if (!chave) return [];
  try {
    const r = await rpc("rotina_biblioteca_para", { p_key: chave });
    return Array.isArray(r) ? r.filter(Boolean) : [];
  } catch (e) {
    if (!e.missing) console.error("rotina: responsáveis da biblioteca:", e.message);
    return [];
  }
}

/* ---------- Biblioteca da semana (segunda-feira, para o responsável) ---------- */
export function emailBiblioteca(p) {
  const pb = p.pedidos_biblioteca || [];
  const la = p.livros_atrasados || [];
  const lv = p.livros_vencendo || [];
  const atencao = [];
  if (pb.length)
    atencao.push([
      `<strong>${pb.length} pedido(s) novo(s):</strong><br>${pb.map((x) => `• ${esc(primeiroNome(x.nome))} quer “${esc(x.livro)}”`).join("<br>")}<br><span style="color:${C.soft};">Responda em Biblioteca → Pedidos.</span>`,
      `${pb.length} pedido(s) novo(s):\n${pb.map((x) => `  - ${primeiroNome(x.nome)} quer "${x.livro}"`).join("\n")}`,
    ]);
  if (la.length)
    atencao.push([
      `<strong>${la.length} livro(s) atrasado(s):</strong><br>${la.map((x) => `• “${esc(x.livro)}” com ${esc(primeiroNome(x.leitor))}, venceu em ${diaMes(x.vence)}.`).join("<br>")}${NO_PAINEL}`,
      `${la.length} livro(s) atrasado(s):\n${la.map((x) => `  - "${x.livro}" com ${primeiroNome(x.leitor)}, venceu em ${diaMes(x.vence)}.`).join("\n")}`,
    ]);
  let corpo = secao(
    "Precisa da sua atenção",
    atencao.length ? caixa("warn", atencao.map(([h]) => h).join("<br><br>")) : caixa("ok", "<strong>Tudo em dia.</strong> Nenhum pedido novo e nenhum livro atrasado."),
  );
  corpo += secao(
    "Vencem esta semana",
    lv.length
      ? itens(lv.map((x) => `“${esc(x.livro)}” com ${esc(primeiroNome(x.leitor))} · vence ${esc(dataCurta(x.vence))}`))
      : `<p style="margin:0;font-size:14px;color:${C.soft};">Nenhum empréstimo vence nos próximos 7 dias.</p>`,
  );
  corpo += `<p style="margin:18px 0 0;font-size:14px;color:${C.soft};">Para marcar devoluções, emprestar e cadastrar livros: <a href="${SITE_URL}/admin" style="color:${C.primary};">abra o painel</a> e entre com o seu e-mail e senha.</p>`;
  const rodape = RODAPE_TEXTO("E-mail automático do site, toda segunda de manhã, para quem cuida da biblioteca.");
  const subtitulo = `Semana de ${diaMes(p.hoje)} a ${diaMes(new Date(dia(p.hoje).getTime() + 6 * DIA_MS).toISOString())}`;
  const t = [`Biblioteca da semana — ${IGREJA}`, subtitulo, "", "PRECISA DA SUA ATENÇÃO"];
  t.push(atencao.length ? atencao.map(([, x]) => `- ${x}`).join("\n") : "Tudo em dia. Nenhum pedido novo e nenhum livro atrasado.", "");
  t.push("VENCEM ESTA SEMANA", lv.length ? lv.map((x) => `- "${x.livro}" com ${primeiroNome(x.leitor)}, vence ${dataCurta(x.vence)}.`).join("\n") : "Nenhum empréstimo vence nos próximos 7 dias.", "");
  t.push(`Abrir o painel: ${SITE_URL}/admin`, "", rodape);
  const n = pb.length + la.length;
  return {
    subject: `Biblioteca da semana · ${diaMes(p.hoje)} · ${n ? `${la.length ? `${la.length} atrasado(s)` : ""}${la.length && pb.length ? ", " : ""}${pb.length ? `${pb.length} pedido(s)` : ""}` : "tudo em dia"}`,
    html: moldura({ titulo: "Biblioteca da semana", subtitulo, corpo, rodape: esc(rodape) }),
    text: t.join("\n"),
  };
}

/* ---------- Resumo da semana (segunda-feira) ----------
   semBiblioteca: há responsável pela biblioteca, que recebe emailBiblioteca;
   aqui ficam só uma linha avisando. */
export function emailResumo(p, agora = new Date(), { semBiblioteca = false } = {}) {
  if (semBiblioteca) p = { ...p, pedidos_biblioteca: [], livros_atrasados: [], livros_vencendo: [] };
  const atencao = []; // [html, texto]
  const add = (html, texto) => atencao.push([html, texto]);
  const er = p.eventos_rascunho || [];
  if (er.length) add(`<strong>${er.length} evento(s) desativado(s)</strong> esperando conferência: ${er.map((e) => `${esc(e.nome)} (${diaMes(e.data)})`).join(", ")}. Confira e marque <em>Ativo</em> em Eventos.`, `${er.length} evento(s) desativado(s) esperando conferência: ${er.map((e) => `${e.nome} (${diaMes(e.data)})`).join(", ")}.`);
  const ss = p.sugestoes_sede || [];
  if (ss.length) add(`<strong>${ss.length} notícia(s) da sede</strong> esperando aprovação: ${ss.slice(0, 5).map((n) => esc(n.titulo)).join("; ")}${ss.length > 5 ? "…" : ""}. Em Notícias → Sugestões da sede.`, `${ss.length} notícia(s) da sede esperando aprovação: ${ss.slice(0, 5).map((n) => n.titulo).join("; ")}.`);
  const pb = p.pedidos_biblioteca || [];
  if (pb.length) add(`<strong>${pb.length} pedido(s) novo(s) na biblioteca</strong>: ${pb.map((x) => `${esc(primeiroNome(x.nome))} quer “${esc(x.livro)}”`).join("; ")}.`, `${pb.length} pedido(s) novo(s) na biblioteca: ${pb.map((x) => `${primeiroNome(x.nome)} quer "${x.livro}"`).join("; ")}.`);
  const la = p.livros_atrasados || [];
  if (la.length)
    add(
      `<strong>${la.length} livro(s) atrasado(s):</strong><br>${la.map((x) => `• “${esc(x.livro)}” com ${esc(primeiroNome(x.leitor))}, venceu em ${diaMes(x.vence)}.`).join("<br>")}${NO_PAINEL}`,
      `${la.length} livro(s) atrasado(s):\n${la.map((x) => `  - "${x.livro}" com ${primeiroNome(x.leitor)}, venceu em ${diaMes(x.vence)}.`).join("\n")}`,
    );
  // Pregações paradas: sem o e-mail do programa, ninguém lembra de conferir ou publicar (AUD-26).
  const pe = p.pregacoes_esperando || [];
  if (pe.length) {
    const sit = { conferir: "conferir onde está a pregação", erro: "o áudio não saiu", rascunho: "pronta, esperando publicar" };
    const linha = (x) => `${x.titulo || "Live"}${x.culto_em ? ` (${diaMesSP(x.culto_em)})` : ""}: ${sit[x.situacao] || x.situacao}`;
    add(`<strong>${pe.length} pregação(ões) esperando a equipe:</strong><br>${pe.map((x) => `• ${esc(linha(x))}`).join("<br>")}<br><span style="color:${C.soft};">No painel, aba Vídeos.</span>`, `${pe.length} pregação(ões) esperando a equipe (painel, aba Vídeos):\n${pe.map((x) => `  - ${linha(x)}`).join("\n")}`);
  }
  const prob = problemas(p, agora);
  for (const x of prob) add(`<strong>${esc(x.titulo)}.</strong> ${esc(x.texto)}`, `${x.titulo}. ${x.texto}`);

  const ev = p.eventos || [];
  const av = p.avisos || [];
  const lv = p.livros_vencendo || [];
  const ebd = p.ebd || [];
  const revistas = p.ebd_revistas || [];

  let corpo = secao(
    "Precisa da sua atenção",
    atencao.length ? caixa("warn", atencao.map(([h]) => h).join("<br><br>")) : caixa("ok", "<strong>Tudo em dia.</strong> Nada esperando a equipe nesta semana."),
  );
  corpo += secao(
    "Esta semana na igreja",
    ev.length
      ? itens(ev.map((e) => `<strong>${esc(dataCurta(e.data))}${e.hora ? ` · ${esc(e.hora)}` : ""}</strong> — ${esc(e.nome)}${e.local ? `<span style="color:${C.soft};"> · ${esc(e.local)}</span>` : ""}`))
      : `<p style="margin:0;font-size:14px;color:${C.soft};">Nenhum evento cadastrado para os próximos 7 dias (os cultos de sempre não entram aqui).</p>`,
  );
  if (av.length) corpo += secao("Avisos no ar", itens(av.map((a) => `${esc(a.texto)}${a.ate ? `<span style="color:${C.soft};"> · até ${diaMes(a.ate)}</span>` : ""}`)));
  if (lv.length) corpo += secao("Biblioteca: vencem esta semana", itens(lv.map((x) => `“${esc(x.livro)}” com ${esc(primeiroNome(x.leitor))} · vence ${esc(dataCurta(x.vence))}`)));
  if (semBiblioteca) corpo += secao("Biblioteca", `<p style="margin:0;font-size:14px;color:${C.soft};">Atrasos, vencimentos e pedidos dos livros foram para quem cuida da biblioteca, no e-mail “Biblioteca da semana”.</p>`);
  if (revistas.length || ebd.length) {
    const linhas = revistas.map((r) => {
      const l = ebd.find((x) => x.revista === r);
      if (!l) return `<strong>${esc(r)}</strong> — <span style="color:${C.warn};">lição ainda não cadastrada</span>`;
      const st = !l.conteudo ? `<span style="color:${C.warn};">sem conteúdo</span>` : l.publicada ? `<span style="color:${C.ok};">publicada</span>` : `<span style="color:${C.warn};">não publicada</span>`;
      return `<strong>${esc(r)}</strong> — Lição ${l.numero}: ${esc(l.titulo)} · ${st}`;
    });
    corpo += secao(`EBD de domingo (${diaMes(p.domingo)})`, itens(linhas));
  }

  const subtitulo = `Semana de ${diaMes(p.hoje)} a ${diaMes(new Date(dia(p.hoje).getTime() + 6 * DIA_MS).toISOString())}`;
  const html = moldura({ titulo: "Resumo da semana do site", subtitulo, corpo, rodape: esc(RODAPE_TEXTO("E-mail automático do site, toda segunda de manhã.")) });

  const t = [];
  t.push(`Resumo da semana do site — ${IGREJA}`, subtitulo, "");
  t.push("PRECISA DA SUA ATENÇÃO");
  t.push(atencao.length ? atencao.map(([, x]) => `- ${x}`).join("\n") : "Tudo em dia. Nada esperando a equipe nesta semana.", "");
  t.push("ESTA SEMANA NA IGREJA");
  t.push(ev.length ? ev.map((e) => `- ${dataCurta(e.data)}${e.hora ? ` ${e.hora}` : ""}: ${e.nome}${e.local ? ` (${e.local})` : ""}`).join("\n") : "Nenhum evento cadastrado para os próximos 7 dias.", "");
  if (av.length) t.push("AVISOS NO AR", av.map((a) => `- ${a.texto}${a.ate ? ` (até ${diaMes(a.ate)})` : ""}`).join("\n"), "");
  if (lv.length) t.push("BIBLIOTECA: VENCEM ESTA SEMANA", lv.map((x) => `- "${x.livro}" com ${primeiroNome(x.leitor)}, vence ${dataCurta(x.vence)}.`).join("\n"), "");
  if (semBiblioteca) t.push("BIBLIOTECA", "Atrasos, vencimentos e pedidos dos livros foram para quem cuida da biblioteca.", "");
  if (revistas.length) t.push(`EBD DE DOMINGO (${diaMes(p.domingo)})`, revistas.map((r) => { const l = ebd.find((x) => x.revista === r); return `- ${r}: ${!l ? "lição ainda não cadastrada" : `Lição ${l.numero}: ${l.titulo} (${!l.conteudo ? "sem conteúdo" : l.publicada ? "publicada" : "não publicada"})`}`; }).join("\n"), "");
  t.push(`Abrir o painel: ${SITE_URL}/admin`, "", RODAPE_TEXTO("E-mail automático do site, toda segunda de manhã."));

  const pend = atencao.length;
  const subject = `Resumo da semana · ${diaMes(p.hoje)} · ${pend ? `${pend} ${pend === 1 ? "item pede" : "itens pedem"} atenção` : "tudo em dia"}`;
  return { subject, html, text: t.join("\n") };
}

/* ---------- Alerta (quando algo para de funcionar) ---------- */
export function emailAlerta(lista, { resolvido = false } = {}) {
  if (resolvido) {
    const corpo = secao("Tudo certo de novo", caixa("ok", "Os problemas avisados antes não aparecem mais. Nada a fazer."));
    return {
      subject: "Site da igreja: tudo voltou ao normal",
      html: moldura({ titulo: "Tudo voltou ao normal", subtitulo: "O site conferiu e está tudo funcionando", corpo, rodape: esc(RODAPE_TEXTO("Aviso automático do site.")) }),
      text: `Tudo voltou ao normal — ${IGREJA}\n\nOs problemas avisados antes não aparecem mais. Nada a fazer.\n\n${RODAPE_TEXTO("Aviso automático do site.")}`,
    };
  }
  const corpo = secao(
    lista.length === 1 ? "O que aconteceu" : `${lista.length} coisas precisam de atenção`,
    itens(lista.map((x) => `<strong style="color:${C.bad};">${esc(x.titulo)}</strong><br><span style="color:${C.soft};">${esc(x.texto)}</span>`)),
  );
  const rodape = RODAPE_TEXTO("Aviso automático do site. Ele confere tudo uma vez por dia e só manda de novo se algo mudar (ou depois de 3 dias, se continuar igual).");
  return {
    subject: `Site da igreja: ${lista.length === 1 ? lista[0].titulo : `${lista.length} itens precisam de atenção`}`,
    html: moldura({ titulo: "Aviso do site", subtitulo: "Alguma coisa automática parou de funcionar", corpo, rodape: esc(rodape) }),
    text: `Aviso do site — ${IGREJA}\n\n${lista.map((x) => `- ${x.titulo}\n  ${x.texto}`).join("\n\n")}\n\nAbrir o painel: ${SITE_URL}/admin\n\n${rodape}`,
  };
}

// Decide se manda alerta hoje: só quando a lista muda, ou depois de 3 dias igual.
// Guarda o hash da lista (64 letras): com muitas chaves, o texto passava dos 500
// caracteres do registro, era cortado e o alerta saía de novo todo dia (AUD-120).
// O registro antigo (a lista em texto) ainda é reconhecido.
export function decidirAlerta(lista, ultimo, agora = new Date()) {
  const texto = assinatura(lista);
  const sig = texto ? createHash("sha256").update(texto).digest("hex") : "";
  const antes = ultimo?.detalhe || "";
  if (!sig) return antes ? { enviar: true, resolvido: true, sig } : { enviar: false, sig };
  const velho = !ultimo || agora - new Date(ultimo.em) > 3 * DIA_MS;
  const mudou = antes !== sig && antes !== texto;
  return mudou || velho ? { enviar: true, resolvido: false, sig } : { enviar: false, sig };
}

// Erro que pode voltar ao painel: os nossos ("Falta RESEND_API_KEY na Vercel."). O que vem
// de dentro do banco ou de outro serviço (rpc: "fn: HTTP 400 {...}", falha de rede) fica só
// no log da Vercel (AUD-64).
export const mensagemSegura = (e, padrao = "Falhou. Veja os logs da Vercel.") =>
  e?.status && e.message && !/HTTP \d{3}|[{}]/.test(e.message) ? e.message : padrao;

/* ---------- Envio pelo Resend ---------- */
export async function enviarEmail({ to, subject, html, text }, { apiKey = process.env.RESEND_API_KEY, fetchImpl = fetch } = {}) {
  if (!apiKey) throw Object.assign(new Error("Falta RESEND_API_KEY na Vercel."), { status: 500 });
  if (!to?.length) throw Object.assign(new Error("Ninguém para receber: configure RESUMO_PARA (ou ADMIN_APROVADORES / NOTIFY_TO) na Vercel."), { status: 500 });
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ from: REMETENTE, to, subject, html, text, headers: { "X-Entity-Ref-ID": `rotina-${Date.now()}` } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    console.error("Resend recusou:", res.status, (await res.text()).slice(0, 300)); // detalhe só no log (AUD-64)
    throw Object.assign(new Error(`O Resend recusou o e-mail (${res.status}). Detalhes nos logs da Vercel.`), { status: 502 });
  }
  return true;
}
