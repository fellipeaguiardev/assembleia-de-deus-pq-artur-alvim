// ============================================================
// PREGAÇÃO EM ÁUDIO NO PODCAST — programa que roda num computador da equipe
// ------------------------------------------------------------
// O Agendador de Tarefas do Windows roda este arquivo de hora em hora
// (instalação: scripts/pregacao/instalar.ps1). A cada rodada:
//
//   0. Culto em várias partes (a live caiu e a mídia abriu outra; Fase 2): grava
//      no banco o horário de cada live e junta as partes pela regra de
//      scripts/pregacao/cultos.mjs (a live que começou até N min depois do fim
//      da anterior, no mesmo dia; N no painel → Igreja & redes, padrão 60),
//      por pregacao_lives. O que a equipe juntou/separou no painel não muda.
//   1. Vê as últimas lives do canal (yt-dlp). Culto novo (todas as partes), que
//      terminou há mais de 2 horas, sem live no ar ou em processamento no canal,
//      e começou nos últimos "dias" dias (padrão 8: com o computador
//      desligado uns dias, nada se perde; AUD-26) → pede ao site
//      (POST /api/rotina/pregacao, acao "analisar") para o Gemini achar a
//      pregação. O site grava em public.pregacoes:
//        confiança alta/média → "fila";  baixa ou sem pregação → "conferir"
//        (e-mail pedindo para conferir no painel, aba Vídeos).
//   2. Para cada pregação na "fila" (inclusive as que a equipe corrigiu no
//      painel): baixa o áudio da live, corta só a pregação (ffmpeg: mono,
//      volume igualado, MP3), pede um "vale de envio" ao banco, envia o MP3
//      para o Storage e publica o episódio no podcast do site
//      (pregacao_publicar). E-mail avisando; se o pregador não foi
//      identificado, o e-mail diz onde completar.
//   3. Uma vez por dia, limpeza: pregação com mais de 3 meses sai do podcast e o
//      MP3 é apagado do site (limpezaDiaria). Aqui no computador não fica áudio.
//   4. Anota como foi (pregacao_registrar): se falhar 2 vezes seguidas, o alerta
//      diário do site manda e-mail (e também se o computador ficar 3 dias sem rodar).
//      E-mail "confira/publique" que não saiu fica em avisos-pendentes.json e é
//      reenviado nas rodadas seguintes (até 7 dias); enquanto não sai, a rodada
//      conta como falha (AUD-26).
//
// Tempo (AUD-81): o Agendador para a tarefa em 4 h (instalar.ps1) e a trava vale
// o mesmo. Depois de ORCAMENTO_MS de rodada, nenhum áudio novo começa (fica para a
// próxima). A trava guarda o número do processo: se ele já morreu (o Agendador
// encerrou), a rodada seguinte não espera.
//
// Precisa: Node 18+, Python com yt-dlp (py -m pip install -U "yt-dlp[default]")
// e ffmpeg. Configuração (fora do GitHub):
//   %USERPROFILE%\.pregacao-podcast\config.json  { "chave": "preg_…", "site": "https://…" }
//   opcionais: "ffmpeg": "C:\\…\\ffmpeg.exe", "python": "py", "dias": 8
// Registro: %USERPROFILE%\.pregacao-podcast\registro.log
//
// Uso à mão:
//   node scripts/pregacao/rodar.mjs            → uma rodada normal
//   node scripts/pregacao/rodar.mjs --simular  → só mostra o que faria (não chama o Gemini, não publica, não grava)
//   node scripts/pregacao/rodar.mjs --simular --exemplo → o plano para um culto em 3 partes,
//                                                 com lives de exemplo (sem internet e sem a chave)
//   node scripts/pregacao/rodar.mjs --agrupar-antigos   → uma vez: lê o horário dos vídeos que já
//                                                 estão no site e junta os cultos em partes
//                                                 (com --simular, só mostra)
// ============================================================
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { SUPABASE_URL, SUPABASE_KEY, rpc } from "../../api/_lib/fonte.mjs";
import { agruparLives, cultosDoBanco, cultoFechou, janelaMin, ESPERA_FECHAR_MS } from "./cultos.mjs";

const PASTA = path.join(os.homedir(), ".pregacao-podcast");
const TMP = path.join(PASTA, "tmp");
const LOG = path.join(PASTA, "registro.log");
const TRAVA = path.join(PASTA, "rodando.lock");
const AVISOS = path.join(PASTA, "avisos-pendentes.json");
const TRAVA_MS = 4 * 3600e3; // igual ao limite do Agendador (instalar.ps1)
const ORCAMENTO_MS = 45 * 60e3; // depois disto, nenhum áudio novo começa nesta rodada
const FFMPEG_MS = 20 * 60e3; // cada passo do ffmpeg (1 h de culto leva ~1 min)
const AVISO_DIAS = 7; // e-mail que não sai: tenta de novo por até 7 dias
const INICIO = Date.now();
const SIMULAR = process.argv.includes("--simular");
const EXEMPLO = SIMULAR && process.argv.includes("--exemplo"); // sem internet, sem chave, sem trava, sem registro
const ANTIGOS = process.argv.includes("--agrupar-antigos");
const DETALHES_POR_RODADA = 10; // horário de live nova (yt-dlp, ~5 s cada)
const ANALISES_POR_RODADA = 2; // poupa a cota grátis do Gemini
const LIMITE_MB = 45; // o Storage aceita até 50 MB por arquivo
// Pausas longas: silêncio abaixo de -40 dB por mais de 1,5 s fica com 1 s (acharPausas).
// (-40 dB: não pega fala baixa; desligar: "cortarPausas": false no config.json)
const PAUSA_DB = -40;
const PAUSA_MAX = 1.5;
const PAUSA_FICA = 1;

/* ---------- Registro ---------- */
if (!EXEMPLO) fs.mkdirSync(TMP, { recursive: true });
function log(...partes) {
  const linha = `[${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}] ${partes.join(" ")}`;
  console.log(linha);
  if (EXEMPLO) return;
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.writeFileSync(LOG, fs.readFileSync(LOG, "utf8").slice(-300000));
    fs.appendFileSync(LOG, linha + "\n");
  } catch {}
}

/* ---------- Configuração ---------- */
function lerConfig() {
  const arq = path.join(PASTA, "config.json");
  if (!fs.existsSync(arq)) throw new Error(`Falta ${arq}. Rode: node scripts/pregacao/nova-chave.mjs`);
  const c = JSON.parse(fs.readFileSync(arq, "utf8"));
  if (!/^preg_[0-9a-f]{48}$/.test(c.chave || "")) throw new Error("A chave em config.json é inválida.");
  return { site: "https://www.adbelemparquealvim.org.br", python: "py", dias: 8, ...c };
}

/* ---------- Programas externos ---------- */
function rodarProg(cmd, args, { timeoutMs = 30 * 60e3 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    let estourou = false;
    const t = setTimeout(() => ((estourou = true), p.kill()), timeoutMs);
    p.on("error", (e) => (clearTimeout(t), reject(new Error(`${cmd}: ${e.message}`))));
    p.on("close", (code) => {
      clearTimeout(t);
      if (estourou) reject(Object.assign(new Error(`${path.basename(cmd)} demorou mais de ${Math.round(timeoutMs / 60e3)} min e foi interrompido.`), { estourou: true }));
      else if (code === 0) resolve(out);
      else reject(new Error(`${path.basename(cmd)} saiu com erro ${code}: ${err.trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`));
    });
  });
}

function acharFfmpeg(cfg) {
  const candidatos = [cfg.ffmpeg, path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "ffmpeg.exe")];
  const raiz = path.join(os.homedir(), "ffmpeg");
  if (fs.existsSync(raiz)) for (const d of fs.readdirSync(raiz)) candidatos.push(path.join(raiz, d, "bin", "ffmpeg.exe"));
  return candidatos.find((c) => c && fs.existsSync(c)) || "ffmpeg"; // senão, o do PATH
}

const ytdlp = (cfg, args, opts) => rodarProg(cfg.python, ["-m", "yt_dlp", "--js-runtimes", `node:${process.execPath}`, "--no-progress", ...args], opts);

// yt-dlp precisa estar atualizado (o YouTube muda sempre): no máximo 1 vez por dia.
async function atualizarYtDlp(cfg) {
  const marca = path.join(PASTA, "yt-dlp-atualizado");
  if (fs.existsSync(marca) && Date.now() - fs.statSync(marca).mtimeMs < 20 * 3600e3) return;
  try {
    await rodarProg(cfg.python, ["-m", "pip", "install", "--user", "-U", "--quiet", "--disable-pip-version-check", "yt-dlp[default]"], { timeoutMs: 5 * 60e3 });
    fs.writeFileSync(marca, new Date().toISOString());
    log("yt-dlp conferido/atualizado.");
  } catch (e) {
    log("Aviso: não deu para atualizar o yt-dlp:", e.message);
  }
}

/* ---------- Site e banco ---------- */
async function site(cfg, corpo, timeoutMs = 320e3) {
  const res = await fetch(`${cfg.site}/api/rotina/pregacao`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.chave}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `O site respondeu ${res.status}.`);
  return j;
}
// E-mail para a equipe (publicada / conferir / erro). Se não sair, fica pendente e a
// próxima rodada tenta de novo (AUD-26). Devolve true quando saiu.
const lerPendentes = () => {
  try {
    const l = JSON.parse(fs.readFileSync(AVISOS, "utf8"));
    return Array.isArray(l) ? l.filter((x) => /^[\w-]{11}$/.test(x?.video || "") && Number(x.desde)) : [];
  } catch {
    return [];
  }
};
const gravarPendentes = (l) => (l.length ? fs.writeFileSync(AVISOS, JSON.stringify(l)) : fs.rmSync(AVISOS, { force: true }));
async function avisar(cfg, video) {
  const pend = lerPendentes().filter((x) => x.video !== video);
  try {
    await site(cfg, { acao: "avisar", video }, 30e3);
    gravarPendentes(pend);
    return true;
  } catch (e) {
    log("Aviso por e-mail falhou (tenta de novo na próxima rodada):", e.message);
    const antes = lerPendentes().find((x) => x.video === video);
    gravarPendentes([...pend, { video, desde: antes?.desde || Date.now() }]);
    return false;
  }
}
// Reenvia os avisos que não saíram nas rodadas anteriores. Devolve o que entra no resumo.
async function reenviarAvisos(cfg) {
  const out = [];
  for (const x of lerPendentes()) {
    if (Date.now() - x.desde > AVISO_DIAS * 864e5) {
      log(`Aviso de ${x.video} não saiu em ${AVISO_DIAS} dias; desisti (confira no painel, aba Vídeos).`);
      gravarPendentes(lerPendentes().filter((y) => y.video !== x.video));
      continue;
    }
    if (await avisar(cfg, x.video)) out.push(`${x.video}: aviso por e-mail reenviado`);
    else out.push(`${x.video}: aviso por e-mail falhou de novo`);
  }
  return out;
}

// Canal do YouTube e minutos para juntar lives (painel → Igreja & redes).
async function configDoSite() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/settings?id=eq.main&select=canal:data->church->>liveChannelId,janela:data->church->>liveJuntarMin`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    signal: AbortSignal.timeout(15000),
  });
  const linha = res.ok ? (await res.json())[0] || {} : {};
  if (!/^UC[\w-]{22}$/.test(linha.canal || "")) throw new Error("O ID do canal do YouTube não está configurado no painel (Igreja & redes).");
  return { canal: linha.canal, janela: janelaMin(linha.janela) };
}

// Leitura pública da tabela videos (só leitura, chave pública).
async function videosDoSite(filtro) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/videos?${filtro}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Não deu para ler os vídeos do site (${res.status}).`);
  return res.json();
}

/* ---------- Passo 1: lives novas ---------- */
// As 8 lives mais recentes do canal, com a situação de cada uma (was_live, is_live,
// post_live = o YouTube ainda processa a gravação, is_upcoming = agendada).
async function lerLives(cfg, canal) {
  const out = await ytdlp(cfg, ["-J", "--flat-playlist", "--playlist-end", "8", `https://www.youtube.com/channel/${canal}/streams`], { timeoutMs: 3 * 60e3 });
  return (JSON.parse(out).entries || []).filter((e) => /^[\w-]{11}$/.test(e.id || "")).map((e) => ({ id: e.id, live_status: e.live_status }));
}

async function detalhes(cfg, id) {
  const out = await ytdlp(cfg, ["-J", "--skip-download", "--extractor-args", "youtube:lang=pt", `https://www.youtube.com/watch?v=${id}`], { timeoutMs: 3 * 60e3 });
  const j = JSON.parse(out);
  const inicioMs = (j.release_timestamp || j.timestamp || 0) * 1000;
  return { titulo: j.title || "", liveStatus: j.live_status, inicioMs, fimMs: inicioMs + (j.duration || 0) * 1000, duracao: j.duration || 0 };
}

/* ---------- Passo 0: horário das lives e cultos em partes ----------
   Grava no banco o horário (início e duração) das lives que ainda não têm e
   os grupos da regra (cultos.mjs). O banco não mexe no que a equipe juntou ou
   separou no painel nem em live que ainda não foi importada do YouTube (a
   próxima rodada tenta de novo). Devolve os detalhes lidos nesta rodada. */
async function horariosECultos(cfg, estado, recentes, janela) {
  const doBanco = new Map((estado.lives || []).map((l) => [l.video, l]));
  const lidos = new Map();
  const novas = [];
  for (const e of recentes.filter((x) => x.live_status === "was_live")) {
    const b = doBanco.get(e.id);
    if (b?.inicio_em && Number.isFinite(b.duracao)) continue;
    if (lidos.size >= DETALHES_POR_RODADA) break;
    const d = await detalhes(cfg, e.id).catch((err) => (log(`Não deu para ler o horário de ${e.id}: ${err.message.slice(0, 120)}`), null));
    if (!d || d.liveStatus !== "was_live" || !d.inicioMs) continue;
    lidos.set(e.id, d);
    novas.push({ video: e.id, inicio_em: new Date(d.inicioMs).toISOString(), duracao: Math.round(d.duracao) });
  }
  const comHorario = [
    ...[...doBanco.values()].filter((l) => l.inicio_em && Number.isFinite(l.duracao) && !lidos.has(l.video)).map((l) => ({ video: l.video, inicioMs: Date.parse(l.inicio_em), fimMs: Date.parse(l.inicio_em) + l.duracao * 1000 })),
    ...[...lidos].map(([video, d]) => ({ video, inicioMs: d.inicioMs, fimMs: d.fimMs })),
  ];
  const ids = new Set(recentes.map((e) => e.id));
  // só o que é novo: grupo que o banco já tem igual (mesmo culto, todas as partes) fica de fora
  const jaJunto = (g) => {
    const c = doBanco.get(g[0])?.culto;
    return !!c && g.every((v) => doBanco.get(v)?.culto === c) && [...doBanco.values()].filter((l) => l.culto === c).length === g.length;
  };
  const grupos = agruparLives(comHorario, janela).filter((g) => g.some((v) => ids.has(v)) && !jaJunto(g));
  for (const g of grupos) log(`${SIMULAR ? "[simulação] " : ""}Culto em ${g.length} partes: ${g.join(" + ")}`);
  if (SIMULAR || (!novas.length && !grupos.length)) return { lidos, novas, grupos };
  try {
    const r = await rpc("pregacao_lives", { p_key: cfg.chave, p_lives: novas, p_grupos: grupos });
    if (r?.gravadas || r?.agrupados) log(`Banco: ${r.gravadas} horário(s) gravado(s), ${r.agrupados} culto(s) juntado(s).`);
  } catch (e) {
    if (!e.missing) throw e;
    log("Culto em partes: falta rodar supabase/migrations/20261221120000_culto_em_partes.sql no Supabase.");
  }
  return { lidos, novas, grupos };
}

// Cultos para analisar: o que o banco diz (com o horário lido agora onde faltar) +
// as lives do canal que ainda não chegaram à tabela videos (cada uma sozinha).
function cultosParaAnalisar(estado, recentes, lidos, grupos) {
  const lives = (estado.lives || []).map((l) => {
    const d = lidos.get(l.video);
    return d && !l.inicio_em ? { ...l, inicio_em: new Date(d.inicioMs).toISOString(), duracao: Math.round(d.duracao) } : l;
  });
  // simulação: o banco não gravou os grupos, então aplica aqui
  if (SIMULAR) {
    for (const g of grupos) {
      const culto = "sim-" + g[0];
      g.forEach((v, n) => {
        const l = lives.find((x) => x.video === v);
        if (l && !l.culto) Object.assign(l, { culto, parte: n + 1 });
      });
    }
  }
  const cultos = cultosDoBanco(lives);
  const noBanco = new Set(cultos.flatMap((c) => c.partes));
  for (const e of recentes.filter((x) => x.live_status === "was_live" && !noBanco.has(x.id))) {
    const d = lidos.get(e.id);
    cultos.push({ partes: [e.id], inicioMs: d?.inicioMs ?? NaN, fimMs: d?.fimMs ?? NaN });
  }
  return cultos.sort((a, b) => (a.inicioMs || 0) - (b.inicioMs || 0));
}

/* ---------- Pausas longas ----------
   O silencedetect acha os trechos abaixo de PAUSA_DB por mais de PAUSA_MAX s; de
   cada um fica PAUSA_FICA/2 s antes e depois e o meio sai (aselect). Só corta
   dentro do silêncio: a fala nunca é cortada. Na pregação de 22/11/2026 (49 min):
   106 pausas, 2 min 25 s a menos, maior pausa de 6,8 s → ~2 s.
   (O filtro silenceremove do ffmpeg 8 foi testado e deixou pausas de 6 s.) */
async function acharPausas(ffmpeg, arquivo) {
  const saida = await new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ["-hide_banner", "-nostats", "-i", arquivo, "-af", `silencedetect=noise=${PAUSA_DB}dB:d=${PAUSA_MAX}`, "-f", "null", "-"], { windowsHide: true });
    let err = "";
    let estourou = false;
    const t = setTimeout(() => ((estourou = true), p.kill()), FFMPEG_MS); // sem prazo, travava a rodada (AUD-81)
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => (clearTimeout(t), reject(e)));
    p.on("close", (code) => {
      clearTimeout(t);
      if (estourou) reject(new Error(`ffmpeg (pausas) demorou mais de ${FFMPEG_MS / 60e3} min e foi interrompido.`));
      else if (code === 0) resolve(err);
      else reject(new Error(`ffmpeg (pausas) saiu com erro ${code}`));
    });
  });
  const lado = PAUSA_FICA / 2;
  const cortes = [];
  let ini = null;
  for (const l of saida.split("\n")) {
    const a = l.match(/silence_start: ([\d.]+)/);
    const b = l.match(/silence_end: ([\d.]+)/);
    if (a) ini = Number(a[1]);
    if (b && ini !== null) {
      if (Number(b[1]) - ini - 2 * lado > 0.05) cortes.push([ini + lado, Number(b[1]) - lado]);
      ini = null;
    }
  }
  // as maiores primeiro, no máximo 600 (a linha de comando do Windows tem limite)
  const usados = cortes.sort((x, y) => y[1] - y[0] - (x[1] - x[0])).slice(0, 600).sort((x, y) => x[0] - y[0]);
  if (!usados.length) return { filtro: "", segundos: 0, pausas: 0 };
  // árvore balanceada de somas: uma lista longa "a+b+c+…" estoura o ffmpeg
  const arvore = (l) => (l.length === 1 ? l[0] : `(${arvore(l.slice(0, l.length >> 1))}+${arvore(l.slice(l.length >> 1))})`);
  const expr = arvore(usados.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`));
  return { filtro: `aselect='not(${expr})',asetpts=N/SR/TB`, segundos: usados.reduce((t, [a, b]) => t + b - a, 0), pausas: usados.length };
}

/* ---------- Passo 2: gerar o áudio ---------- */
async function gerarAudio(cfg, ffmpeg, p) {
  const id = p.video_id;
  if (p.inicio == null) throw new Error("Sem o início da pregação.");
  // baixa só o áudio da live (rápido: ~1 minuto por hora de culto, ou menos)
  for (const f of fs.readdirSync(TMP)) if (f.startsWith(id)) fs.rmSync(path.join(TMP, f), { force: true });
  // O YouTube às vezes recusa um link de download (403) e aceita logo depois
  // (visto em 23/11/2026): até 3 tentativas, 30 s entre elas.
  // Live que o YouTube ainda não terminou de processar ("post_live", como a de 26/11/2026,
  // presa assim por mais de 14 h): não tem o 251 e baixa devagar, ~25 KB/s. Por isso o 139
  // (64k, metade do 140; o MP3 final tem 32–64k) vem antes do 140, e o prazo é de 100 min
  // (a trava da rodada vale 4 h). Se estourar o prazo, não tenta de novo nesta rodada.
  for (let tentativa = 1; ; tentativa++) {
    try {
      await ytdlp(cfg, ["-f", "251/139/140/bestaudio", "--no-part", "--no-playlist", "--retries", "5", "-o", path.join(TMP, `${id}.%(ext)s`), `https://www.youtube.com/watch?v=${id}`], { timeoutMs: 100 * 60e3 });
      break;
    } catch (e) {
      if (tentativa >= 3 || e.estourou) throw e;
      log(`  → o download falhou (${e.message.slice(-90)}); tentando de novo em 30 s…`);
      for (const f of fs.readdirSync(TMP)) if (f.startsWith(id)) fs.rmSync(path.join(TMP, f), { force: true });
      await new Promise((r) => setTimeout(r, 30e3));
    }
  }
  const baixado = fs.readdirSync(TMP).find((f) => f.startsWith(id + ".") && !f.endsWith(".mp3"));
  if (!baixado) throw new Error("O yt-dlp não baixou o áudio.");
  const entrada = path.join(TMP, baixado);
  const saida = path.join(TMP, `${id}.mp3`);
  // sem fim (a live caiu antes de terminar a pregação): vai até o fim do áudio
  const dur = p.fim != null ? p.fim - p.inicio : null;
  const kbps = dur ? Math.max(32, Math.min(64, Math.floor((LIMITE_MB * 8e3) / dur / 8) * 8)) : 48;
  // 1) corta a pregação, iguala o volume (o loudnorm trabalha em 192 kHz: volta
  //    para 44,1 kHz) e faz fade no início e no fim → FLAC temporário (sem perda)
  const filtros = ["loudnorm=I=-16:TP=-1.5:LRA=11", "aresample=44100", "afade=t=in:d=2"];
  if (dur) filtros.push(`afade=t=out:st=${Math.max(0, dur - 4)}:d=4`);
  const meio = path.join(TMP, `${id}-meio.flac`);
  await rodarProg(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", String(p.inicio), ...(p.fim != null ? ["-to", String(p.fim)] : []),
    "-i", entrada, "-vn", "-ac", "1", "-af", filtros.join(","), "-c:a", "flac", meio,
  ], { timeoutMs: FFMPEG_MS });
  fs.rmSync(entrada, { force: true });
  // 2) pausas longas (cortarPausas no config.json; ligado se não disser nada)
  const { filtro: semPausas, segundos: tirado, pausas } = cfg.cortarPausas === false ? { filtro: "", segundos: 0, pausas: 0 } : await acharPausas(ffmpeg, meio);
  // 3) MP3 final
  const ano = p.culto_em ? new Date(p.culto_em).getFullYear() : new Date().getFullYear();
  await rodarProg(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y", "-i", meio,
    ...(semPausas ? ["-af", semPausas] : []),
    "-c:a", "libmp3lame", "-b:a", `${kbps}k`,
    "-metadata", `title=${p.tema || p.titulo || "Pregação"}`, "-metadata", `artist=${p.pregador || "AD Belém – Parque Artur Alvim"}`,
    "-metadata", "album=Pregações – AD Belém Parque Artur Alvim", "-metadata", `date=${ano}`,
    saida,
  ], { timeoutMs: FFMPEG_MS });
  fs.rmSync(meio, { force: true });
  if (pausas) log(`  → ${pausas} pausas longas encurtadas (${Math.round(tirado)} s a menos).`);
  const mb = fs.statSync(saida).size / 1e6;
  if (mb > 49.5) throw new Error(`O MP3 ficou grande demais (${mb.toFixed(1)} MB).`);
  return { arquivo: saida, mb };
}

async function enviarEPublicar(cfg, p, arquivo) {
  const nome = await rpc("pregacao_vale", { p_key: cfg.chave, p_video: p.video_id });
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/images/${nome}`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "audio/mpeg", "cache-control": "31536000", "x-upsert": "false" },
    body: fs.readFileSync(arquivo),
    signal: AbortSignal.timeout(15 * 60e3),
  });
  if (!res.ok) throw new Error(`O Storage recusou o MP3 (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const url = `${SUPABASE_URL}/storage/v1/object/public/images/${nome}`;
  await rpc("pregacao_publicar", { p_key: cfg.chave, p_video: p.video_id, p_arquivo: nome, p_audio_url: url });
  return url;
}

/* ---------- Passo 3: limpeza (1 vez por dia) ----------
   Pregação de culto com mais de DIAS_NO_PODCAST dias sai do podcast e o MP3 é
   apagado do Storage (pregacao_arquivar_antigas; migração 20261124120000).
   Também apaga os MP3 trocados ("Gerar o áudio" de novo) e os de episódios
   excluídos à mão no painel. Neste computador não fica áudio nenhum: a pasta
   tmp é esvaziada a cada rodada. */
const DIAS_NO_PODCAST = 90; // decisão da equipe em 23/11/2026: 3 meses
async function limpezaDiaria(cfg) {
  const marca = path.join(PASTA, "limpeza-feita");
  if (fs.existsSync(marca) && Date.now() - fs.statSync(marca).mtimeMs < 20 * 3600e3) return "";
  const r = await rpc("pregacao_arquivar_antigas", { p_key: cfg.chave, p_dias: cfg.diasNoPodcast || DIAS_NO_PODCAST }).catch((e) => {
    if (e.missing) return null;
    throw e;
  });
  if (!r) return log("Limpeza: falta rodar supabase/migrations/20261124120000_pregacao_limpeza.sql no Supabase."), "";
  const lixo = (await rpc("pregacao_lixo", { p_key: cfg.chave })) || [];
  let apagados = [];
  if (lixo.length) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/images`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: lixo }),
      signal: AbortSignal.timeout(60e3),
    });
    if (!res.ok) throw new Error(`O Storage não apagou os MP3 antigos (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const nomes = ((await res.json()) || []).map((o) => o.name);
    apagados = lixo.filter((n) => nomes.includes(n) || nomes.includes(n.split("/").pop()));
    // o que não voltou pode já ter sido apagado (pelo painel): confere se ainda existe
    for (const n of lixo.filter((x) => !apagados.includes(x))) {
      const h = await fetch(`${SUPABASE_URL}/storage/v1/object/public/images/${n}`, { method: "HEAD", signal: AbortSignal.timeout(15e3) }).catch(() => null);
      if (h && (h.status === 404 || h.status === 400)) apagados.push(n);
    }
    if (apagados.length) await rpc("pregacao_lixo_apagado", { p_key: cfg.chave, p_nomes: apagados });
  }
  fs.writeFileSync(marca, new Date().toISOString());
  const partes = [r.antigas && `${r.antigas} pregação(ões) com mais de ${cfg.diasNoPodcast || DIAS_NO_PODCAST} dias saíram do podcast`, r.soltas && `${r.soltas} MP3 de episódio excluído no painel`, apagados.length && `${apagados.length} MP3 apagado(s) do site`].filter(Boolean);
  if (lixo.length > apagados.length) partes.push(`${lixo.length - apagados.length} MP3 não deu para apagar (tenta amanhã)`);
  if (partes.length) log("Limpeza:", partes.join("; ") + ".");
  return partes.join("; ");
}

/* ---------- Rodada ---------- */
async function rodada() {
  const cfg = lerConfig();
  const ffmpeg = acharFfmpeg(cfg);
  if (!SIMULAR) await atualizarYtDlp(cfg);
  const estado = await rpc("pregacao_estado", { p_key: cfg.chave }).catch((e) => {
    throw new Error(e.missing ? "Falta rodar supabase/migrations/20261123120000_pregacao_audio.sql no Supabase." : e.message);
  });
  const conhecidos = new Set(estado.conhecidos || []);
  const { canal, janela } = await configDoSite();
  const recentes = await lerLives(cfg, canal);
  const resumo = SIMULAR ? [] : await reenviarAvisos(cfg);
  const mexidos = new Set(); // vídeos desta rodada: só os arquivos deles saem do tmp no fim
  let analises = 0;

  // 0) horário das lives e cultos em partes
  const { lidos, grupos } = await horariosECultos(cfg, estado, recentes, janela);
  const estadoAgora = SIMULAR || !grupos.length ? estado : await rpc("pregacao_estado", { p_key: cfg.chave });
  // live no ar ou em processamento: a próxima parte pode estar começando
  const noAr = recentes.some((e) => e.live_status === "is_live" || e.live_status === "post_live");
  const ids = new Set(recentes.map((e) => e.id));

  // 1) cultos novos → Gemini, depois que o culto fecha. Culto em partes, todas novas:
  //    uma análise só com todas as partes (a pregação volta em trechos e fica na linha
  //    da Parte 1). Parte nova de um culto já analisado: sozinha, como antes.
  fora: for (const c of cultosParaAnalisar(estadoAgora, recentes, lidos, grupos)) {
    if (!c.partes.some((v) => ids.has(v))) continue; // só as lives recentes do canal
    const novos = c.partes.filter((v) => !conhecidos.has(v));
    if (!novos.length) continue;
    if (Number.isFinite(c.inicioMs) && Date.now() - c.inicioMs > cfg.dias * 864e5) continue; // antiga: o programa só cuida das lives recentes
    const nome = c.partes.length > 1 ? `culto em ${c.partes.length} partes (${c.partes.join(" + ")})` : c.partes[0];
    if (!cultoFechou(c, Date.now(), noAr)) {
      log(`Esperando: ${nome}${noAr ? " (há live no ar ou em processamento no canal)" : ` (o culto fecha ${ESPERA_FECHAR_MS / 3600e3} h depois do fim da última parte)`}.`);
      continue;
    }
    const unidades = c.partes.length > 1 && novos.length === c.partes.length ? [c.partes] : novos.map((id) => [id]);
    for (const partes of unidades) {
      if (analises >= ANALISES_POR_RODADA) break fora;
      const id = partes[0];
      const dets = [];
      for (const v of partes) dets.push(lidos.get(v) || (await detalhes(cfg, v)));
      if (dets.some((d) => d.liveStatus !== "was_live" || !d.inicioMs)) continue;
      const d = dets[0];
      analises++;
      const varias = partes.length > 1 ? ` + ${partes.length - 1} parte(s): ${partes.slice(1).join(", ")}` : "";
      if (SIMULAR) {
        log(`[simulação] Mandaria o Gemini achar a pregação de "${d.titulo}" (${id}${varias})${partes.length > 1 ? ", numa análise só" : ""}.`);
        continue;
      }
      log(`${partes.length > 1 ? "Culto novo em partes" : "Live nova"}: "${d.titulo}" (${id}${varias}). O Gemini está procurando a pregação…`);
      try {
        const r = await site(cfg, { acao: "analisar", video: id, ...(partes.length > 1 && { videos: partes }), titulo: d.titulo, culto_em: new Date(d.inicioMs).toISOString() });
        const onde = r.trechos?.length > 1 || (r.trechos?.length && r.trechos[0].video !== id) ? r.trechos.map((t) => `parte ${partes.indexOf(t.video) + 1} ${t.inicio}s até ${t.fim ?? "o fim"}`).join(" + ") : `${r.inicio ?? "?"}s até ${r.fim ?? "?"}s`;
        log(`  → ${r.status}: ${onde}, confiança ${r.confianca}, pregador "${r.pregador || "?"}", tema "${r.tema || "?"}"${r.avisos?.length ? ` (${r.avisos.join(" ")})` : ""}`);
        resumo.push(`${id}: ${r.status}`);
        if (r.status === "conferir" && !(await avisar(cfg, id))) resumo.push(`${id}: aviso por e-mail falhou`);
      } catch (e) {
        log(`  → não deu para analisar: ${e.message}`);
        resumo.push(`${id}: Gemini falhou (${e.message.slice(0, 80)})`);
        if (/limite|429/i.test(e.message)) break fora; // cota do Gemini: tenta na próxima hora
      }
    }
  }

  // fila: o que o Gemini acabou de achar + o que a equipe mandou gerar no painel
  const fila = SIMULAR ? estado.trabalho || [] : (await rpc("pregacao_estado", { p_key: cfg.chave })).trabalho || [];
  // Pregação que junta partes (ou que está inteira noutra parte): o áudio dela vem na
  // próxima atualização do programa (Fase 2, etapa 5). Até lá fica na fila, sem contar
  // como falha.
  const precisaJuntar = (p) => Array.isArray(p.trechos) && p.trechos.length > 0 && (p.trechos.length > 1 || p.trechos[0].video !== p.video_id);
  for (const p of fila) {
    if (precisaJuntar(p)) {
      log(`Esperando: "${p.titulo}" (${p.video_id}) junta partes do culto; o áudio dela sai com a próxima atualização do programa.`);
      continue;
    }
    if (!SIMULAR && Date.now() - INICIO > ORCAMENTO_MS) {
      log(`Rodada passou de ${ORCAMENTO_MS / 60e3} min: "${p.titulo}" fica para a próxima.`);
      break;
    }
    if (SIMULAR) {
      log(`[simulação] Geraria o áudio de "${p.titulo}" (${p.video_id}), ${p.inicio}s até ${p.fim ?? "o fim"}.`);
      continue;
    }
    log(`Gerando o áudio: "${p.titulo}" (${p.video_id}), ${p.inicio}s até ${p.fim ?? "o fim"}…`);
    const t0 = Date.now();
    mexidos.add(p.video_id);
    try {
      const { arquivo, mb } = await gerarAudio(cfg, ffmpeg, p);
      const url = await enviarEPublicar(cfg, p, arquivo);
      fs.rmSync(arquivo, { force: true });
      // Episódio novo fica em rascunho até a equipe conferir e publicar (migração 20261209120000).
      log(`  → áudio no podcast, em rascunho até a equipe publicar (${mb.toFixed(1)} MB, ${Math.round((Date.now() - t0) / 1000)} s): ${url}`);
      resumo.push(`${p.video_id}: áudio pronto`);
      if (!(await avisar(cfg, p.video_id))) resumo.push(`${p.video_id}: aviso por e-mail falhou`);
    } catch (e) {
      log(`  → falhou: ${e.message}`);
      const tentativas = await rpc("pregacao_falhou", { p_key: cfg.chave, p_video: p.video_id, p_detalhe: e.message }).catch(() => 0);
      resumo.push(`${p.video_id}: falhou (${e.message.slice(0, 80)})`);
      if (tentativas >= 3 && !(await avisar(cfg, p.video_id))) resumo.push(`${p.video_id}: aviso por e-mail falhou`);
    }
  }
  if (!SIMULAR) {
    const limpeza = await limpezaDiaria(cfg).catch((e) => (log("Limpeza falhou:", e.message), `limpeza falhou (${e.message.slice(0, 80)})`));
    if (limpeza) resumo.push(limpeza);
  }
  // Só os arquivos dos vídeos desta rodada e sobras com mais de 6 h (de rodadas que caíram):
  // uma rodada nunca apaga o que outra está usando (AUD-81).
  for (const f of fs.readdirSync(TMP)) {
    const arq = path.join(TMP, f);
    const velho = Date.now() - fs.statSync(arq).mtimeMs > 6 * 3600e3;
    if (velho || [...mexidos].some((id) => f.startsWith(id))) fs.rmSync(arq, { force: true });
  }
  return { cfg, resumo };
}

/* ---------- Uma vez: cultos antigos em partes (--agrupar-antigos) ----------
   Lê no YouTube o horário dos vídeos que já estão no site e ainda não têm, e
   junta os cultos em partes com a mesma regra. Leva ~5 s por vídeo. */
async function agruparAntigos() {
  const cfg = lerConfig();
  const { janela } = await configDoSite();
  const sem = await videosDoSite("select=youtube_id,culto&youtube_id=not.is.null&hidden=eq.false&inicio_em=is.null&order=date.desc&limit=500");
  const com = await videosDoSite("select=youtube_id,inicio_em,duracao,culto&youtube_id=not.is.null&hidden=eq.false&inicio_em=not.is.null&limit=2000");
  log(`Cultos antigos: ${sem.length} vídeo(s) sem horário; lendo no YouTube…`);
  const novas = [];
  for (const v of sem) {
    const d = await detalhes(cfg, v.youtube_id).catch(() => null);
    if (d?.liveStatus === "was_live" && d.inicioMs) novas.push({ video: v.youtube_id, inicio_em: new Date(d.inicioMs).toISOString(), duracao: Math.round(d.duracao) });
  }
  const todas = [
    ...com.map((v) => ({ video: v.youtube_id, inicioMs: Date.parse(v.inicio_em), fimMs: Date.parse(v.inicio_em) + v.duracao * 1000 })),
    ...novas.map((v) => ({ video: v.video, inicioMs: Date.parse(v.inicio_em), fimMs: Date.parse(v.inicio_em) + v.duracao * 1000 })),
  ];
  const culto = new Map([...sem, ...com].map((v) => [v.youtube_id, v.culto]));
  const tamanho = (c) => [...culto.values()].filter((x) => x === c).length;
  const grupos = agruparLives(todas, janela).filter((g) => !(culto.get(g[0]) && g.every((v) => culto.get(v) === culto.get(g[0])) && tamanho(culto.get(g[0])) === g.length));
  for (const g of grupos) log(`${SIMULAR ? "[simulação] " : ""}Culto em ${g.length} partes: ${g.join(" + ")}`);
  if (SIMULAR) return log(`[simulação] Gravaria ${novas.length} horário(s) e ${grupos.length} culto(s) novo(s) em partes.`);
  let gravadas = 0;
  let agrupados = 0;
  for (let i = 0; i < Math.max(novas.length, grupos.length); i += 50) {
    const r = await rpc("pregacao_lives", { p_key: cfg.chave, p_lives: novas.slice(i, i + 50), p_grupos: grupos.slice(i, i + 50) });
    gravadas += r?.gravadas || 0;
    agrupados += r?.agrupados || 0;
  }
  log(`Cultos antigos: ${gravadas} horário(s) gravado(s), ${agrupados} culto(s) juntado(s) (o que a equipe mexeu no painel fica como está).`);
}

/* ---------- Exemplo (--simular --exemplo): o plano de um culto em 3 partes ----------
   Sem internet e sem a chave: lives de exemplo, a mesma regra e a mesma espera. */
function simularExemplo() {
  const sp = (s) => Date.parse(s + ":00-03:00");
  const lives = [
    { video: "ExemploCeia", inicioMs: sp("2026-12-20T08:56"), fimMs: sp("2026-12-20T11:48"), titulo: "Ceia do Senhor (manhã)" },
    { video: "ExemploPt1a", inicioMs: sp("2026-12-20T17:40"), fimMs: sp("2026-12-20T18:14"), titulo: "Culto da Família (caiu)" },
    { video: "ExemploPt2b", inicioMs: sp("2026-12-20T18:18"), fimMs: sp("2026-12-20T18:53"), titulo: "Culto da Família (caiu de novo)" },
    { video: "ExemploPt3c", inicioMs: sp("2026-12-20T19:12"), fimMs: sp("2026-12-20T20:54"), titulo: "Culto da Família (até o fim)" },
  ];
  const hora = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  log(`[exemplo] Lives do dia 20/12 (janela de ${janelaMin()} min):`);
  for (const l of lives) log(`[exemplo]   ${l.video}  ${hora(l.inicioMs)}–${hora(l.fimMs)}  ${l.titulo}`);
  const grupos = agruparLives(lives);
  for (const g of grupos) log(`[exemplo] Culto em ${g.length} partes: ${g.join(" + ")} (gravaria no banco por pregacao_lives)`);
  const cultos = cultosDoBanco(lives.map((l) => {
    const g = grupos.find((x) => x.includes(l.video));
    return { video: l.video, inicio_em: new Date(l.inicioMs).toISOString(), duracao: (l.fimMs - l.inicioMs) / 1000, culto: g ? "c" : null, parte: g ? g.indexOf(l.video) + 1 : null };
  }));
  for (const quando of ["2026-12-20T21:30", "2026-12-20T22:54"]) {
    for (const c of cultos) {
      const nome = c.partes.length > 1 ? `culto em ${c.partes.length} partes` : c.partes[0];
      log(`[exemplo] Às ${quando.slice(11)}: ${nome} → ${cultoFechou(c, sp(quando)) ? (c.partes.length > 1 ? "mandaria ao Gemini as partes juntas" : "mandaria ao Gemini") : `espera (fecha às ${hora(c.fimMs + ESPERA_FECHAR_MS)})`}`);
    }
  }
}

/* ---------- Início ---------- */
if (EXEMPLO) {
  simularExemplo();
  process.exit(0);
}
// Trava: outra rodada viva (o processo da trava existe) há menos de 4 h → sai. Processo
// morto (o Agendador encerrou a rodada, o computador desligou) → segue sem esperar.
const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM"; // existe, mas é de outro usuário
  }
};
if (fs.existsSync(TRAVA)) {
  const pid = Number(fs.readFileSync(TRAVA, "utf8").trim());
  const idade = Date.now() - fs.statSync(TRAVA).mtimeMs;
  if (idade < TRAVA_MS && pid > 0 && pid !== process.pid && vivo(pid)) {
    log("Outra rodada ainda está em andamento; saindo.");
    process.exit(0);
  }
  log(`Trava antiga (processo ${pid || "?"} não está mais rodando); seguindo.`);
}
fs.writeFileSync(TRAVA, String(process.pid));
let cfgParaRegistro = null;
try {
  if (ANTIGOS) await agruparAntigos();
  else {
    const { cfg, resumo } = await rodada();
    cfgParaRegistro = cfg;
    log(`Rodada terminada${SIMULAR ? " (simulação)" : ""}.${resumo.length ? " " + resumo.join(" · ") : " Nada novo."}`);
    if (!SIMULAR) await rpc("pregacao_registrar", { p_key: cfg.chave, p_ok: !resumo.some((r) => /falhou/.test(r)), p_detalhe: resumo.join(" · ") || "Nada novo." }).catch(() => {});
  }
} catch (e) {
  log("ERRO:", e.message);
  try {
    cfgParaRegistro ||= lerConfig();
    if (!SIMULAR && !ANTIGOS) await rpc("pregacao_registrar", { p_key: cfgParaRegistro.chave, p_ok: false, p_detalhe: e.message }).catch(() => {});
  } catch {}
  process.exitCode = 1;
} finally {
  fs.rmSync(TRAVA, { force: true });
}
