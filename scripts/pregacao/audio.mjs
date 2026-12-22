// ============================================================
// Áudio da pregação (usado por scripts/pregacao/rodar.mjs).
// ------------------------------------------------------------
// A pregação pode ter vários trechos (culto em várias partes: a live caiu e a
// mídia abriu outra; Fase 2). Passos, com o ffmpeg:
//   1. corta cada trecho do áudio da sua live, em mono, 44,1 kHz, FLAC (sem perda);
//   2. com 2 ou mais trechos, mede o volume de cada um (ebur128) e põe todos no
//      mesmo nível (N-28); junta com 1 s de crossfade (acrossfade) e SÓ DEPOIS
//      acerta o total (loudnorm, no áudio inteiro) e faz o fade de entrada e de saída;
//   3. encurta as pausas longas (silencedetect + aselect);
//   4. MP3 com bitrate pela duração final, para caber nos 50 MB do Storage.
// Devolve também o segundo de cada emenda no MP3 final (pregacoes.emendas), já
// descontadas as pausas tiradas, para o e-mail "Confira" e o painel.
// As funções puras (argumentos e contas) são testadas em
// tests/unidade/pregacao-audio.test.mjs, e o caminho inteiro com tons gerados
// pelo próprio ffmpeg.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export const LIMITE_MB = 45; // o Storage aceita até 50 MB por arquivo
export const CRUZ_S = 1; // crossfade em cada emenda
export const FFMPEG_MS = 20 * 60e3; // cada passo do ffmpeg (o mais demorado, juntar, leva ~3 min por hora de áudio neste PC)
// Pausas longas: silêncio abaixo de -40 dB por mais de 1,5 s fica com 1 s.
// (-40 dB: não pega fala baixa; desligar: "cortarPausas": false no config.json)
export const PAUSA_DB = -40;
export const PAUSA_MAX = 1.5;
export const PAUSA_FICA = 1;
// Mais que isso (somando os trechos) não cabe no Storage nem a 32 kbps, o mínimo:
// 3 h 20 min dão 48 MB (N-29). Em geral é um trecho "até o fim" numa live longa.
export const MAX_AUDIO_S = 12000;

// Volume do podcast (LUFS) e o máximo que um trecho sobe ou desce para chegar nele.
export const ALVO_LUFS = -16;
export const GANHO_MAX_DB = 30;
export const MAX_TEMPO_S = 86400; // tempo dentro da live: até 24 h, como videos.duracao (N-55)

// Erro que não melhora tentando de novo (trecho vazio, pregação longa demais): o
// programa conta as 3 tentativas de uma vez e avisa a equipe na hora.
const definitivo = (msg) => Object.assign(new Error(msg), { definitivo: true });
const hm = (s) => `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")} min`;

/* ---------- Contas e argumentos (puras) ---------- */

// Linha de public.pregacoes → trechos [{ video, inicio, fim }] (sem trechos: o vídeo da linha).
export function trechosDe(p) {
  return Array.isArray(p?.trechos) && p.trechos.length ? p.trechos.map((t) => ({ video: t.video, inicio: t.inicio, fim: t.fim ?? null })) : [{ video: p.video_id, inicio: p.inicio, fim: p.fim ?? null }];
}

// Os tempos vão para a linha de comando do ffmpeg (-ss/-to): só número de verdade,
// dentro de 24 h e com o fim depois do início. O banco já garante; é a segunda trava (N-55).
export function conferirTrechos(trechos) {
  const ok = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAX_TEMPO_S;
  const ruim = trechos.findIndex((t) => !ok(t.inicio) || (t.fim != null && (!ok(t.fim) || t.fim <= t.inicio)));
  if (ruim >= 0) throw definitivo(`O trecho ${ruim + 1} está com o tempo errado: confira o início e o fim no painel.`);
}

// Bitrate (kbps, múltiplo de 8, de 32 a 64) para caber em LIMITE_MB.
export const kbpsPara = (segundos) => (segundos > 0 ? Math.max(32, Math.min(64, Math.floor((LIMITE_MB * 8e3) / segundos / 8) * 8)) : 48);

// 1) corta um trecho (sem fim: até o fim do áudio).
export function argsCorte(entrada, { inicio, fim }, saida) {
  return ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(inicio), ...(fim != null ? ["-to", String(fim)] : []), "-i", entrada, "-vn", "-ac", "1", "-ar", "44100", "-c:a", "flac", saida];
}

// Saída do ebur128 → volume médio do trecho em LUFS (null: silêncio ou sem medida).
export function lufsDe(saida) {
  const m = [...String(saida).matchAll(/^\s*I:\s+(-?[\d.]+|-inf) LUFS/gm)].pop();
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > -60 ? v : null;
}

// Volume de cada trecho → quantos dB subir ou descer (N-28). Sem isso, quando uma
// live volta bem mais alta ou mais baixa, o loudnorm "corrige" aos poucos e o volume
// pula perto da emenda. Diferença de menos de 1 dB: não mexe.
export function ganhosPara(lufs) {
  const ouvidos = lufs.filter((v) => v !== null);
  if (ouvidos.length < 2 || Math.max(...ouvidos) - Math.min(...ouvidos) < 1) return lufs.map(() => 0);
  return lufs.map((v) => (v === null ? 0 : Math.max(-GANHO_MAX_DB, Math.min(GANHO_MAX_DB, Math.round((ALVO_LUFS - v) * 10) / 10))));
}

// 2) duração de cada pedaço (s) → filter_complex que junta com crossfade e depois
//    iguala o volume; e o segundo do meio de cada emenda no áudio juntado.
//    ganhos: dB de cada pedaço antes de juntar (ganhosPara).
export function filtroJuntar(duracoes, ganhos = []) {
  const n = duracoes.length;
  const cruz = n > 1 ? Math.min(CRUZ_S, Math.min(...duracoes) / 4) : 0;
  const total = duracoes.reduce((s, d) => s + d, 0) - cruz * (n - 1);
  const emendas = [];
  let acumulado = 0;
  for (let k = 0; k < n - 1; k++) {
    acumulado += duracoes[k] - (k > 0 ? cruz : 0);
    emendas.push(acumulado - cruz / 2);
  }
  let cadeia = "";
  const pedaco = duracoes.map((_, k) => {
    if (!ganhos[k]) return `[${k}:a]`;
    cadeia += `[${k}:a]volume=${ganhos[k].toFixed(1)}dB[v${k}];`;
    return `[v${k}]`;
  });
  let atual = pedaco[0];
  for (let k = 1; k < n; k++) {
    const saida = `[j${k}]`;
    cadeia += `${atual}${pedaco[k]}acrossfade=d=${cruz.toFixed(3)}:c1=tri:c2=tri${saida};`;
    atual = saida;
  }
  // o loudnorm trabalha em 192 kHz: volta para 44,1 kHz
  const depois = [`loudnorm=I=${ALVO_LUFS}:TP=-1.5:LRA=11`, "aresample=44100", "afade=t=in:d=2", `afade=t=out:st=${Math.max(0, total - 4).toFixed(3)}:d=4`];
  return { filtro: `${cadeia}${atual}${depois.join(",")}[a]`, emendas, total, cruz };
}

export function argsJuntar(pedacos, filtro, saida) {
  return ["-hide_banner", "-loglevel", "error", "-y", ...pedacos.flatMap((f) => ["-i", f]), "-filter_complex", filtro, "-map", "[a]", "-ac", "1", "-c:a", "flac", saida];
}

// 3) saída do silencedetect → pausas a tirar [[de, até], …] (de cada pausa ficam
//    PAUSA_FICA/2 s antes e depois). As maiores primeiro, no máximo 600 (a linha
//    de comando do Windows tem limite), em ordem.
export function cortesDoSilencio(saida) {
  const lado = PAUSA_FICA / 2;
  const cortes = [];
  let ini = null;
  for (const l of String(saida).split("\n")) {
    const a = l.match(/silence_start: ([\d.]+)/);
    const b = l.match(/silence_end: ([\d.]+)/);
    if (a) ini = Number(a[1]);
    if (b && ini !== null) {
      if (Number(b[1]) - ini - 2 * lado > 0.05) cortes.push([ini + lado, Number(b[1]) - lado]);
      ini = null;
    }
  }
  return cortes.sort((x, y) => y[1] - y[0] - (x[1] - x[0])).slice(0, 600).sort((x, y) => x[0] - y[0]);
}

export function filtroPausas(cortes) {
  if (!cortes.length) return "";
  // árvore balanceada de somas: uma lista longa "a+b+c+…" estoura o ffmpeg
  const arvore = (l) => (l.length === 1 ? l[0] : `(${arvore(l.slice(0, l.length >> 1))}+${arvore(l.slice(l.length >> 1))})`);
  return `aselect='not(${arvore(cortes.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`))})',asetpts=N/SR/TB`;
}

// As emendas andam para trás o tanto de pausa tirada antes delas.
export function emendasSemPausas(emendas, cortes) {
  return emendas.map((e) => Math.max(0, Math.round(e - cortes.reduce((s, [a, b]) => s + (b <= e ? b - a : a < e ? e - a : 0), 0))));
}

// 4) MP3 final.
export function argsMp3(entrada, pausas, kbps, meta, saida) {
  return [
    "-hide_banner", "-loglevel", "error", "-y", "-i", entrada,
    ...(pausas ? ["-af", pausas] : []),
    "-c:a", "libmp3lame", "-b:a", `${kbps}k`,
    "-metadata", `title=${meta.titulo || "Pregação"}`, "-metadata", `artist=${meta.artista || "AD Belém – Parque Artur Alvim"}`,
    "-metadata", "album=Pregações – AD Belém Parque Artur Alvim", "-metadata", `date=${meta.ano || new Date().getFullYear()}`,
    saida,
  ];
}

/* ---------- Execução ---------- */

// No Windows o ffmpeg sai com código negativo, e o Node mostra sem o sinal:
// 4294967294 é -2 (N-51). A mensagem vai para o painel e para o e-mail da equipe.
export const codigoDeSaida = (code) => (code > 2 ** 31 ? code - 2 ** 32 : code);

// Roda um programa; devolve { out, err }. Prazo: sem ele, um ffmpeg travado
// segurava a rodada inteira (AUD-81).
export function executar(cmd, args, { timeoutMs = FFMPEG_MS, nome = path.basename(cmd) } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    let estourou = false;
    const t = setTimeout(() => ((estourou = true), p.kill()), timeoutMs);
    p.on("error", (e) => (clearTimeout(t), reject(new Error(`${cmd}: ${e.message}`))));
    p.on("close", (code) => {
      clearTimeout(t);
      if (estourou) reject(Object.assign(new Error(`${nome} demorou mais de ${Math.round(timeoutMs / 60e3)} min e foi interrompido.`), { estourou: true }));
      else if (code === 0) resolve({ out, err });
      else reject(new Error(`${nome} saiu com erro ${codigoDeSaida(code)}: ${err.trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`));
    });
  });
}

// ffprobe ao lado do ffmpeg (instalação do winget ou pasta ~/ffmpeg); senão, o do PATH.
export function ffprobeDe(ffmpeg) {
  const ao = path.join(path.dirname(ffmpeg), path.basename(ffmpeg).replace(/ffmpeg/i, "ffprobe"));
  return ffmpeg.includes(path.sep) && fs.existsSync(ao) ? ao : "ffprobe";
}

export async function duracaoDe(ffprobe, arquivo) {
  const { out } = await executar(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", arquivo], { timeoutMs: 60e3 });
  return Number(out.trim());
}

export async function medirVolume(ffmpeg, arquivo) {
  // framelog=verbose: sem uma linha a cada 0,1 s, só o resumo do fim
  const { err } = await executar(ffmpeg, ["-hide_banner", "-nostats", "-i", arquivo, "-af", "ebur128=framelog=verbose", "-f", "null", "-"], { nome: "ffmpeg (volume)" });
  return lufsDe(err);
}

export async function acharPausas(ffmpeg, arquivo) {
  const { err } = await executar(ffmpeg, ["-hide_banner", "-nostats", "-i", arquivo, "-af", `silencedetect=noise=${PAUSA_DB}dB:d=${PAUSA_MAX}`, "-f", "null", "-"], { nome: "ffmpeg (pausas)" });
  const cortes = cortesDoSilencio(err);
  return { cortes, filtro: filtroPausas(cortes), segundos: cortes.reduce((t, [a, b]) => t + b - a, 0), pausas: cortes.length };
}

// Monta o MP3 a partir dos áudios já baixados (arquivos: id do vídeo → arquivo).
// → { arquivo, emendas, segundos, kbps, pausas, tirado, ganhos }
export async function montarAudio({ ffmpeg, ffprobe = ffprobeDe(ffmpeg), trechos, arquivos, pasta, base, cortarPausas = true, meta = {}, maxSegundos = MAX_AUDIO_S }) {
  const pedacos = trechos.map((_, k) => path.join(pasta, `${base}-t${k + 1}.flac`));
  const meio = path.join(pasta, `${base}-meio.flac`);
  const arquivo = path.join(pasta, `${base}.mp3`);
  let pronto = false;
  try {
    conferirTrechos(trechos);
    for (const [k, t] of trechos.entries()) {
      const entrada = arquivos.get(t.video);
      if (!entrada) throw new Error(`Falta o áudio da live ${t.video}.`);
      await executar(ffmpeg, argsCorte(entrada, t, pedacos[k]));
    }
    const duracoes = [];
    for (const f of pedacos) duracoes.push(await duracaoDe(ffprobe, f));
    const vazio = duracoes.findIndex((d) => !(d > 0.5));
    if (vazio >= 0) throw definitivo(`O trecho ${vazio + 1} ficou vazio (o início passa do fim da live?): confira no painel.`);
    const { total } = filtroJuntar(duracoes);
    // antes de juntar (o passo demorado: ~7 min por 2,5 h)
    if (total > maxSegundos) throw definitivo(`A pregação ficou com ${hm(total)} somando os trechos, e o podcast aceita até ${hm(maxSegundos)}: confira o fim no painel.`);
    const lufs = [];
    if (pedacos.length > 1) for (const f of pedacos) lufs.push(await medirVolume(ffmpeg, f));
    const ganhos = ganhosPara(lufs);
    const { filtro, emendas } = filtroJuntar(duracoes, ganhos);
    await executar(ffmpeg, argsJuntar(pedacos, filtro, meio));
    for (const f of pedacos) fs.rmSync(f, { force: true });
    const pausas = cortarPausas ? await acharPausas(ffmpeg, meio) : { cortes: [], filtro: "", segundos: 0, pausas: 0 };
    const segundos = total - pausas.segundos;
    const kbps = kbpsPara(segundos);
    await executar(ffmpeg, argsMp3(meio, pausas.filtro, kbps, meta, arquivo));
    pronto = true;
    return { arquivo, emendas: emendasSemPausas(emendas, pausas.cortes), segundos, kbps, pausas: pausas.pausas, tirado: pausas.segundos, ganhos };
  } finally {
    // deu erro no último passo: o MP3 pela metade também sai (N-53)
    for (const f of [...pedacos, meio, ...(pronto ? [] : [arquivo])]) fs.rmSync(f, { force: true });
  }
}
