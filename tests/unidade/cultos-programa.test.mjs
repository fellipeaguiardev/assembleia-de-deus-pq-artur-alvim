// Culto em várias partes: regras do programa da pregação (scripts/pregacao/cultos.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { agruparLives, cultosDoBanco, cultoFechou, janelaMin, esperaFecharMs, ESPERA_FECHAR_MS } from "../../scripts/pregacao/cultos.mjs";

// "2026-12-20 19:30" no horário de São Paulo (UTC-3) → ms
const sp = (s) => Date.parse(s.replace(" ", "T") + ":00-03:00");
const live = (video, ini, fim) => ({ video: video.padEnd(11, "x"), inicioMs: sp(ini), fimMs: sp(fim) });
const ids = (g) => g.map((l) => l.map((v) => v.replace(/x+$/, "")));

test("caiu durante o culto: 2 partes; a ordem de entrada não importa", () => {
  const g = agruparLives([live("b", "2026-12-20 19:12", "2026-12-20 20:20"), live("a", "2026-12-20 17:43", "2026-12-20 19:09")]);
  assert.deepEqual(ids(g), [["a", "b"]]);
});

test("3 partes (como 01/11 e 13/12)", () => {
  const g = agruparLives([
    live("a", "2026-11-01 17:40", "2026-11-01 18:14"),
    live("b", "2026-11-01 18:18", "2026-11-01 18:53"),
    live("c", "2026-11-01 19:12", "2026-11-01 20:54"),
  ]);
  assert.deepEqual(ids(g), [["a", "b", "c"]]);
});

test("60 min exatos junta; 61 min não", () => {
  assert.deepEqual(ids(agruparLives([live("a", "2026-12-20 18:00", "2026-12-20 19:00"), live("b", "2026-12-20 20:00", "2026-12-20 21:00")])), [["a", "b"]]);
  assert.deepEqual(agruparLives([live("a", "2026-12-20 18:00", "2026-12-20 19:00"), live("b", "2026-12-20 20:01", "2026-12-20 21:00")]), []);
});

test("a janela muda pelo painel (ex.: 20 min)", () => {
  const l = [live("a", "2026-12-20 18:00", "2026-12-20 19:00"), live("b", "2026-12-20 19:30", "2026-12-20 21:00")];
  assert.deepEqual(agruparLives(l, 20), []);
  assert.deepEqual(ids(agruparLives(l, 30)), [["a", "b"]]);
  assert.equal(janelaMin("20"), 20);
  assert.equal(janelaMin(5), 60, "abaixo de 10: padrão");
  assert.equal(janelaMin(undefined), 60);
  assert.equal(janelaMin(500), 60);
});

test("cultos diferentes no mesmo dia (Ceia de manhã, culto à noite) ficam separados", () => {
  const g = agruparLives([live("a", "2026-12-20 08:56", "2026-12-20 11:48"), live("b", "2026-12-20 17:58", "2026-12-20 20:49")]);
  assert.deepEqual(g, []);
});

test("culto da virada: a parte que começa depois da meia-noite junta (N-02)", () => {
  // caiu às 23h58 e voltou às 00h02
  assert.deepEqual(ids(agruparLives([live("a", "2026-12-31 22:00", "2026-12-31 23:58"), live("b", "2027-01-01 00:02", "2027-01-01 01:00")])), [["a", "b"]]);
  // a Parte 1 já passou da meia-noite e a Parte 2 começou 10 min depois
  assert.deepEqual(ids(agruparLives([live("a", "2026-12-31 22:00", "2027-01-01 00:30"), live("b", "2027-01-01 00:40", "2027-01-01 01:30")])), [["a", "b"]]);
  // vigília: 3 partes atravessando a madrugada
  assert.deepEqual(
    ids(agruparLives([live("a", "2026-12-18 22:00", "2026-12-18 23:40"), live("b", "2026-12-18 23:50", "2026-12-19 02:10"), live("c", "2026-12-19 02:20", "2026-12-19 05:00")])),
    [["a", "b", "c"]],
  );
  // fora da janela continua separado, mesmo atravessando a meia-noite
  assert.deepEqual(agruparLives([live("a", "2026-12-31 21:00", "2026-12-31 22:30"), live("b", "2027-01-01 00:05", "2027-01-01 01:00")]), []);
  // culto da noite e EBD da manhã seguinte: separados (intervalo de horas, mesmo com a janela no máximo)
  assert.deepEqual(agruparLives([live("a", "2026-12-19 19:00", "2026-12-19 21:30"), live("b", "2026-12-20 08:56", "2026-12-20 11:48")], 240), []);
  // 21h30 em São Paulo já é o dia seguinte em UTC, e mesmo assim junta
  assert.deepEqual(ids(agruparLives([live("a", "2026-12-20 20:00", "2026-12-20 21:30"), live("b", "2026-12-20 21:40", "2026-12-20 22:30")])), [["a", "b"]]);
});

test("live sem horário (apagada do YouTube, não deu para ler) fica de fora; duas lives no ar ao mesmo tempo não juntam", () => {
  const g = agruparLives([live("a", "2026-12-20 18:00", "2026-12-20 19:00"), { video: "semhorario1", inicioMs: NaN, fimMs: NaN }, live("c", "2026-12-20 19:05", "2026-12-20 20:00")]);
  assert.deepEqual(ids(g), [["a", "c"]]);
  assert.deepEqual(agruparLives([live("a", "2026-12-20 18:00", "2026-12-20 19:00"), live("b", "2026-12-20 18:30", "2026-12-20 19:30")]), []);
  assert.deepEqual(agruparLives(null), []);
});

test("cultosDoBanco: o culto do banco manda (inclusive o que a equipe juntou), em ordem de parte", () => {
  const c = cultosDoBanco([
    { video: "BBBBBBBBBBB", inicio_em: "2026-12-20T22:12:00Z", duracao: 3600, culto: "c1", parte: 2 },
    { video: "AAAAAAAAAAA", inicio_em: "2026-12-20T20:43:00Z", duracao: 5000, culto: "c1", parte: 1 },
    { video: "CCCCCCCCCCC", inicio_em: null, duracao: null, culto: null, parte: null },
  ]);
  assert.deepEqual(c.map((x) => x.partes), [["AAAAAAAAAAA", "BBBBBBBBBBB"], ["CCCCCCCCCCC"]]);
  assert.equal(c[0].fimMs, Date.parse("2026-12-20T23:12:00Z"));
  assert.ok(Number.isNaN(c[1].fimMs));
});

test("cultoFechou: 2 h depois do fim da última parte e nada no ar", () => {
  const culto = { fimMs: sp("2026-12-20 20:20") };
  assert.equal(cultoFechou(culto, culto.fimMs + ESPERA_FECHAR_MS - 1), false);
  assert.equal(cultoFechou(culto, culto.fimMs + ESPERA_FECHAR_MS), true);
  assert.equal(cultoFechou(culto, culto.fimMs + 5 * 3600e3, true), false, "live no ar ou em processamento: espera");
  assert.equal(cultoFechou({ fimMs: NaN }, Date.now()), false, "sem horário ainda");
});

test("rodar.mjs --simular --exemplo: mostra o plano do culto em 3 partes sem internet, chave, trava nem registro", () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), "pregacao-exemplo-"));
  try {
    const rodar = fileURLToPath(new URL("../../scripts/pregacao/rodar.mjs", import.meta.url));
    const saida = execFileSync(process.execPath, [rodar, "--simular", "--exemplo"], {
      env: { ...process.env, USERPROFILE: casa, HOME: casa },
      encoding: "utf8",
      timeout: 30000,
    });
    assert.match(saida, /Culto em 3 partes: ExemploPt1a \+ ExemploPt2b \+ ExemploPt3c/);
    assert.match(saida, /Às 21:30: culto em 3 partes → espera \(fecha às 22:54\)/);
    assert.match(saida, /Às 22:54: culto em 3 partes → mandaria ao Gemini as partes juntas/);
    assert.match(saida, /Às 21:30: ExemploCeia → mandaria ao Gemini/);
    assert.match(saida, /Áudio: ExemploPt2b de 31:00 até o fim \+ ExemploPt3c de 0:15 até 38:00 → 41:44 com 1 s de crossfade; emenda em 4:00 do áudio/);
    assert.deepEqual(fs.readdirSync(casa), [], "não cria a pasta do programa (nem trava, nem registro)");
  } finally {
    fs.rmSync(casa, { recursive: true, force: true });
  }
});

test("live sobreposta (de teste, duplicada) fica sozinha e não quebra a corrente (N-20)", () => {
  // A 19:00–21:00, um teste B 19:30–19:35 no meio, e a Parte 2 (C) às 21:10
  const l = [live("a", "2026-12-20 19:00", "2026-12-20 21:00"), live("b", "2026-12-20 19:30", "2026-12-20 19:35"), live("c", "2026-12-20 21:10", "2026-12-20 22:00")];
  assert.deepEqual(ids(agruparLives(l)), [["a", "c"]]);
  // a ordem de entrada não muda nada, nem com duas lives no mesmo início
  assert.deepEqual(ids(agruparLives([...l].reverse())), [["a", "c"]]);
  const mesmoInicio = [live("x", "2026-12-20 19:00", "2026-12-20 21:00"), live("y", "2026-12-20 19:00", "2026-12-20 19:02"), live("z", "2026-12-20 21:10", "2026-12-20 22:00")];
  assert.deepEqual(ids(agruparLives(mesmoInicio)), ids(agruparLives([...mesmoInicio].reverse())));
  // duas lives no ar ao mesmo tempo, sozinhas: continuam separadas
  assert.deepEqual(agruparLives([live("a", "2026-12-20 18:00", "2026-12-20 19:00"), live("b", "2026-12-20 18:30", "2026-12-20 19:30")]), []);
});

test("janela grande: o culto espera a janela + 15 min antes de ir ao Gemini (N-21)", () => {
  assert.equal(esperaFecharMs(60), ESPERA_FECHAR_MS, "janela padrão: 2 h");
  assert.equal(esperaFecharMs(240), 255 * 60e3);
  const culto = { fimMs: sp("2026-12-20 20:00") };
  assert.equal(cultoFechou(culto, culto.fimMs + 3 * 3600e3, false, 240), false, "3 h depois: a Parte 2 ainda pode começar");
  assert.equal(cultoFechou(culto, culto.fimMs + 255 * 60e3, false, 240), true);
  assert.equal(cultoFechou(culto, culto.fimMs + ESPERA_FECHAR_MS, false, 60), true);
});

test("parte ainda sem horário: o fim do culto fica desconhecido e ele espera (N-22)", () => {
  const [c] = cultosDoBanco([
    { video: "AAAAAAAAAAA", inicio_em: "2026-12-20T20:43:00Z", duracao: 5000, culto: "c1", parte: 1 },
    { video: "BBBBBBBBBBB", inicio_em: null, duracao: null, culto: "c1", parte: 2 },
  ]);
  assert.ok(Number.isNaN(c.fimMs));
  assert.equal(cultoFechou(c, Date.parse("2026-12-21T12:00:00Z")), false);
});
