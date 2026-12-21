// Áudio da pregação em trechos (scripts/pregacao/audio.mjs).
// As contas e os argumentos do ffmpeg; e o caminho inteiro com tons gerados pelo
// próprio ffmpeg (pulado se o ffmpeg não estiver instalado). Nada sai do computador.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { trechosDe, kbpsPara, argsCorte, filtroJuntar, cortesDoSilencio, filtroPausas, emendasSemPausas, argsMp3, montarAudio, duracaoDe, ffprobeDe } from "../../scripts/pregacao/audio.mjs";

test("trechosDe: com trechos usa eles; sem, o vídeo da linha", () => {
  assert.deepEqual(trechosDe({ video_id: "A", inicio: 10, fim: null, trechos: [{ video: "A", inicio: 10 }, { video: "B", inicio: 0, fim: 60 }] }), [
    { video: "A", inicio: 10, fim: null },
    { video: "B", inicio: 0, fim: 60 },
  ]);
  assert.deepEqual(trechosDe({ video_id: "A", inicio: 10, fim: 70, trechos: null }), [{ video: "A", inicio: 10, fim: 70 }]);
});

test("kbpsPara: pela duração total, de 32 a 64, múltiplo de 8", () => {
  assert.equal(kbpsPara(50 * 60), 64);
  assert.equal(kbpsPara(2 * 3600), 48);
  assert.equal(kbpsPara(3 * 3600), 32);
  assert.equal(kbpsPara(0), 48);
});

test("argsCorte: com e sem fim", () => {
  assert.deepEqual(argsCorte("a.webm", { inicio: 30, fim: 90 }, "t1.flac").slice(4, 10), ["-ss", "30", "-to", "90", "-i", "a.webm"]);
  assert.ok(!argsCorte("a.webm", { inicio: 30, fim: null }, "t1.flac").includes("-to"));
});

test("filtroJuntar: 2 pedaços → crossfade de 1 s, loudnorm DEPOIS de juntar, emenda no meio do crossfade", () => {
  const r = filtroJuntar([600, 300]);
  assert.equal(r.cruz, 1);
  assert.equal(r.total, 899);
  assert.deepEqual(r.emendas, [599.5]);
  assert.equal(r.filtro, "[0:a][1:a]acrossfade=d=1.000:c1=tri:c2=tri[j1];[j1]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100,afade=t=in:d=2,afade=t=out:st=895.000:d=4[a]");
});

test("filtroJuntar: 3 pedaços e pedaço sozinho", () => {
  const r = filtroJuntar([100, 50, 200]);
  assert.deepEqual(r.emendas, [99.5, 148.5]);
  assert.equal(r.total, 348);
  assert.match(r.filtro, /\[j1\]\[2:a\]acrossfade.*\[j2\];\[j2\]loudnorm/);
  const so = filtroJuntar([1200]);
  assert.deepEqual(so.emendas, []);
  assert.doesNotMatch(so.filtro, /acrossfade/);
  assert.match(so.filtro, /^\[0:a\]loudnorm/);
});

test("filtroJuntar: pedaço curto encurta o crossfade", () => {
  assert.equal(filtroJuntar([2, 100]).cruz, 0.5);
});

test("cortesDoSilencio e filtroPausas", () => {
  const saida = "[silencedetect] silence_start: 10.2\n[silencedetect] silence_end: 15.2 | silence_duration: 5\n[silencedetect] silence_start: 30\n[silencedetect] silence_end: 31.6\n";
  const c = cortesDoSilencio(saida);
  assert.deepEqual(c, [
    [10.7, 14.7],
    [30.5, 31.1],
  ]);
  assert.equal(filtroPausas(c), "aselect='not((between(t,10.700,14.700)+between(t,30.500,31.100)))',asetpts=N/SR/TB");
  assert.equal(filtroPausas([]), "");
});

test("emendasSemPausas: desconta as pausas antes da emenda (e a parte da pausa que a cobre)", () => {
  assert.deepEqual(emendasSemPausas([100, 200], [[10, 14], [150, 152], [199, 203]]), [96, 193]);
});

test("argsMp3: bitrate, título e pregador", () => {
  const a = argsMp3("m.flac", "", 48, { titulo: "Esperança", artista: "Pr. João", ano: 2026 }, "x.mp3");
  assert.ok(a.includes("48k"));
  assert.ok(a.includes("title=Esperança"));
  assert.ok(a.includes("artist=Pr. João"));
  assert.ok(!a.includes("-af"));
});

// ffmpeg deste computador (o mesmo que o programa acha)
function acharFfmpeg() {
  const c = [path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "ffmpeg.exe")];
  const raiz = path.join(os.homedir(), "ffmpeg");
  if (fs.existsSync(raiz)) for (const d of fs.readdirSync(raiz)) c.push(path.join(raiz, d, "bin", "ffmpeg.exe"));
  const achado = c.find((x) => fs.existsSync(x));
  if (achado) return achado;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return "ffmpeg";
  } catch {
    return null;
  }
}
const FFMPEG = acharFfmpeg();

test("caminho inteiro com tons: 2 partes juntadas, pausa encurtada, emenda no lugar certo", { skip: !FFMPEG && "ffmpeg não instalado" }, async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "pregacao-audio-"));
  try {
    const a = path.join(pasta, "AAAAAAAAAAA.webm");
    const b = path.join(pasta, "BBBBBBBBBBB.webm");
    // Parte 1: 8 s de tom, 4 s de silêncio, 8 s de tom (20 s). Parte 2: 10 s de outro tom.
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-filter_complex", "sine=f=440:d=8[x];anullsrc=r=44100:cl=mono,atrim=duration=4[s];sine=f=440:d=8[y];[x][s][y]concat=n=3:v=0:a=1", "-c:a", "libopus", a]);
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-filter_complex", "sine=f=660:d=10", "-c:a", "libopus", b]);
    const r = await montarAudio({
      ffmpeg: FFMPEG,
      trechos: [
        { video: "AAAAAAAAAAA", inicio: 2, fim: null }, // 18 s, até o fim da Parte 1
        { video: "BBBBBBBBBBB", inicio: 0, fim: 6 }, // 6 s
      ],
      arquivos: new Map([
        ["AAAAAAAAAAA", a],
        ["BBBBBBBBBBB", b],
      ]),
      pasta,
      base: "AAAAAAAAAAA",
      meta: { titulo: "Teste" },
    });
    // 18 + 6 - 1 (crossfade) = 23 s; a pausa de 4 s fica com 1 s → ~20 s
    const dur = await duracaoDe(ffprobeDe(FFMPEG), r.arquivo);
    assert.ok(Math.abs(dur - 20) < 0.8, `duração ${dur}`);
    assert.equal(r.pausas, 1);
    assert.ok(Math.abs(r.tirado - 3) < 0.3, `tirado ${r.tirado}`);
    // emenda: 17,5 s no áudio juntado, menos ~3 s de pausa antes dela → ~14,5 s
    assert.equal(r.emendas.length, 1);
    assert.ok(r.emendas[0] >= 14 && r.emendas[0] <= 15, `emenda ${r.emendas[0]}`);
    assert.equal(r.kbps, 64);
    // nada sobra na pasta além dos áudios de entrada e do MP3
    assert.deepEqual(fs.readdirSync(pasta).sort(), ["AAAAAAAAAAA.mp3", "AAAAAAAAAAA.webm", "BBBBBBBBBBB.webm"]);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("caminho inteiro: trecho vazio dá erro claro e não deixa arquivo", { skip: !FFMPEG && "ffmpeg não instalado" }, async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "pregacao-audio-"));
  try {
    const a = path.join(pasta, "AAAAAAAAAAA.webm");
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-filter_complex", "sine=f=440:d=5", "-c:a", "libopus", a]);
    await assert.rejects(
      montarAudio({ ffmpeg: FFMPEG, trechos: [{ video: "AAAAAAAAAAA", inicio: 60, fim: null }], arquivos: new Map([["AAAAAAAAAAA", a]]), pasta, base: "AAAAAAAAAAA" }),
      /trecho 1 ficou vazio|saiu com erro/,
    );
    assert.deepEqual(fs.readdirSync(pasta), ["AAAAAAAAAAA.webm"]);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("longo demais para o podcast (N-29): erro definitivo antes de juntar, sem deixar arquivo", { skip: !FFMPEG && "ffmpeg não instalado" }, async () => {
  const { MAX_AUDIO_S } = await import("../../scripts/pregacao/audio.mjs");
  assert.ok(MAX_AUDIO_S * 32 / 8 / 1000 <= 49, "no limite, a 32 kbps, o MP3 cabe nos 49,5 MB do programa");
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "pregacao-audio-"));
  try {
    const a = path.join(pasta, "AAAAAAAAAAA.webm");
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-filter_complex", "sine=f=440:d=5", "-c:a", "libopus", a]);
    // (o teste usa um limite de 3 s no lugar das 3 h 20 min)
    await assert.rejects(
      montarAudio({ ffmpeg: FFMPEG, trechos: [{ video: "AAAAAAAAAAA", inicio: 0, fim: null }], arquivos: new Map([["AAAAAAAAAAA", a]]), pasta, base: "AAAAAAAAAAA", maxSegundos: 3 }),
      (e) => e.definitivo === true && /confira o fim no painel/.test(e.message),
    );
    assert.deepEqual(fs.readdirSync(pasta), ["AAAAAAAAAAA.webm"]);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
