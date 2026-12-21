// Culto em várias partes: a pregação em trechos (api/_lib/pregacao.mjs).
// O Gemini é de mentira (fetchImpl): nada sai do computador.
import { test } from "node:test";
import assert from "node:assert/strict";
import { juntarTrechos, juntarAnalises, acharPregacao, limparPregacao, menorConfianca, promptPartes } from "../../api/_lib/pregacao.mjs";

const P = ["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC"];
const min = (m) => m * 60;

test("caiu durante a pregação: dois trechos, a soma passa dos 15 min", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 2),
    duracoes: [min(80), min(40)],
    trechos: [
      { parte: 1, inicio: min(70), fim: null }, // 10 min até o fim da Parte 1
      { parte: 2, inicio: 20, fim: min(30) }, // ~30 min no começo da Parte 2
    ],
    confianca: "alta",
    pregador: "Pr. João",
  });
  assert.deepEqual(r.trechos, [
    { video: P[0], inicio: min(70), fim: null },
    { video: P[1], inicio: 20, fim: min(30) },
  ]);
  assert.equal(r.confianca, "alta"); // sozinha, cada parte teria menos de 15 min; a soma tem 40
  assert.equal(r.minutos, 40);
  assert.equal(r.inicio, min(70));
  assert.equal(r.fim, null); // vários trechos: o fim fica nos trechos
  assert.deepEqual(r.partes, P.slice(0, 2));
  assert.deepEqual(r.avisos, []);
});

test("caiu antes da pregação: ela está inteira na Parte 2", () => {
  const r = juntarTrechos({ partes: P.slice(0, 2), duracoes: [min(50), min(70)], trechos: [{ parte: 2, inicio: min(12), fim: min(58) }], confianca: "media" });
  assert.deepEqual(r.trechos, [{ video: P[1], inicio: min(12), fim: min(58) }]);
  assert.equal(r.inicio, min(12));
  assert.equal(r.fim, min(58));
  assert.equal(r.confianca, "media");
});

test("3 partes: a pregação passa pelas três", () => {
  const r = juntarTrechos({
    partes: P,
    duracoes: [min(60), min(10), min(50)],
    trechos: [
      { parte: 3, inicio: 0, fim: min(20) },
      { parte: 1, inicio: min(55), fim: null },
      { parte: 2, inicio: 0, fim: null },
    ],
    confianca: "alta",
  });
  assert.deepEqual(r.trechos.map((t) => t.video), P); // em ordem de parte
  assert.equal(r.minutos, 35);
});

test("parte com menos de 2 min de pregação não vira trecho (e avisa)", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 2),
    duracoes: [min(80), min(60)],
    trechos: [
      { parte: 1, inicio: min(79), fim: null }, // 1 min: a live caiu logo
      { parte: 2, inicio: 30, fim: min(45) },
    ],
    confianca: "alta",
  });
  assert.deepEqual(r.trechos, [{ video: P[1], inicio: 30, fim: min(45) }]);
  assert.match(r.avisos.join(" "), /Parte 1: só 60 s de pregação, ficou de fora/);
});

test("a soma dos trechos com menos de 15 min vira confiança baixa (saudação)", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 2),
    duracoes: [min(60), min(60)],
    trechos: [
      { parte: 1, inicio: min(55), fim: null },
      { parte: 2, inicio: 0, fim: min(6) },
    ],
    confianca: "alta",
  });
  assert.equal(r.minutos, 11);
  assert.equal(r.confianca, "baixa");
  assert.match(r.avisos.join(" "), /só 11 min somando as partes/);
});

test("emenda estranha avisa; trechos que se sobrepõem na mesma parte ficam só o primeiro", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 2),
    duracoes: [min(60), min(60)],
    trechos: [
      { parte: 1, inicio: min(20), fim: min(40) }, // termina 20 min antes do fim da Parte 1
      { parte: 1, inicio: min(30), fim: min(45) }, // sobrepõe: sai
      { parte: 2, inicio: min(5), fim: min(25) },
    ],
    confianca: "alta",
  });
  assert.equal(r.trechos.length, 2);
  assert.match(r.avisos.join(" "), /Confira a emenda entre a Parte 1 e a Parte 2/);
});

test("Parte 2 repete o fim da Parte 1: o trecho dela começa depois da repetição (a equipe ajusta no painel)", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 2),
    duracoes: [min(60), min(60)],
    trechos: [
      { parte: 1, inicio: min(40), fim: null },
      { parte: 2, inicio: 45, fim: min(30) }, // os primeiros 45 s repetem a Parte 1
    ],
    confianca: "media",
  });
  assert.deepEqual(r.trechos[1], { video: P[1], inicio: 45, fim: min(30) });
  assert.deepEqual(r.avisos, []); // 45 s ainda é "logo no começo"
});

test("sem pregação: sem trechos, confiança baixa", () => {
  const r = juntarTrechos({ partes: P.slice(0, 2), duracoes: [null, null], trechos: [], confianca: "alta" });
  assert.deepEqual(r.trechos, []);
  assert.equal(r.inicio, null);
  assert.equal(r.confianca, "baixa");
});

test("juntarAnalises (uma parte por vez): junta as vizinhas na emenda e fica com a menor confiança", () => {
  const p1 = limparPregacao({ duracao_video: "1:20:00", inicio: "1:08:00", fim: "", pregador: "", tema: "", texto_biblico: "", confianca: "alta", como_identificou: "x" }, { minMinutos: 0 });
  const p2 = limparPregacao({ duracao_video: "0:50:00", inicio: "0:00:00", fim: "0:31:00", pregador: "Pr. João", tema: "Fé", texto_biblico: "Hb 11", confianca: "media", como_identificou: "Pregador no púlpito" }, { minMinutos: 0 });
  const r = juntarAnalises(P.slice(0, 2), [p1, p2]);
  assert.deepEqual(r.trechos, [
    { video: P[0], inicio: min(68), fim: null },
    { video: P[1], inicio: 0, fim: min(31) },
  ]);
  assert.equal(r.confianca, "media");
  assert.equal(r.pregador, "Pr. João");
  assert.equal(r.minutos, 43);
});

test("juntarAnalises: duas falas em partes diferentes e longe da emenda → fica a mais longa", () => {
  const curta = limparPregacao({ duracao_video: "1:00:00", inicio: "0:20:00", fim: "0:30:00", confianca: "alta" }, { minMinutos: 0 });
  const longa = limparPregacao({ duracao_video: "1:00:00", inicio: "0:10:00", fim: "0:50:00", confianca: "alta" }, { minMinutos: 0 });
  const r = juntarAnalises(P.slice(0, 2), [curta, longa]);
  assert.deepEqual(r.trechos, [{ video: P[1], inicio: min(10), fim: min(50) }]);
});

test("menorConfianca", () => {
  assert.equal(menorConfianca(["alta", "media"]), "media");
  assert.equal(menorConfianca(["alta", "baixa", "media"]), "baixa");
  assert.equal(menorConfianca(["alta"]), "alta");
});

// Gemini de mentira: responde (lista, em ordem, ou função do pedido) e guarda o que recebeu
function geminiFalso(respostas) {
  const pedidos = [];
  const fetchImpl = async (url, init) => {
    const pedido = JSON.parse(init.body);
    pedidos.push(pedido);
    const videos = pedido.contents[0].parts.filter((p) => p.fileData).map((p) => p.fileData.fileUri.slice(-11));
    const [status, obj] = typeof respostas === "function" ? respostas(videos) : respostas.shift() || [500, null];
    const corpo = status === 200 ? { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] } : { error: { message: "recusado" } };
    return new Response(JSON.stringify(corpo), { status });
  };
  return { fetchImpl, pedidos };
}

test("acharPregacao com 2 partes: uma pergunta só, com os dois vídeos", async () => {
  const { fetchImpl, pedidos } = geminiFalso([
    [200, { duracoes: ["1:20:00", "0:40:00"], trechos: [{ parte: 1, inicio: "1:10:00", fim: "" }, { parte: 2, inicio: "0:00:20", fim: "0:30:00" }], pregador: "Pr. João", tema: "Esperança", texto_biblico: "Rm 5", confianca: "alta", como_identificou: "y" }],
  ]);
  const r = await acharPregacao({ videoId: P[0], videos: P.slice(0, 2), chave: "teste", modelos: ["m1"], fetchImpl });
  assert.equal(pedidos.length, 1);
  const partes = pedidos[0].contents[0].parts;
  assert.deepEqual(partes.filter((p) => p.fileData).map((p) => p.fileData.fileUri), [`https://www.youtube.com/watch?v=${P[0]}`, `https://www.youtube.com/watch?v=${P[1]}`]);
  assert.deepEqual(partes.filter((p) => p.text && /^Parte \d:$/.test(p.text)).map((p) => p.text), ["Parte 1:", "Parte 2:"]);
  assert.ok(pedidos[0].generationConfig.responseJsonSchema.properties.trechos);
  assert.equal(r.juntas, true);
  assert.deepEqual(r.trechos, [
    { video: P[0], inicio: min(70), fim: null },
    { video: P[1], inicio: 20, fim: min(30) },
  ]);
  assert.equal(r.confianca, "alta");
});

test("acharPregacao: as partes juntas dão 400 em todas as formas → pergunta uma por vez e junta", async () => {
  const sozinhas = {
    [P[0]]: { duracao_video: "1:20:00", inicio: "1:12:00", fim: "", pregador: "", tema: "", texto_biblico: "", confianca: "alta", como_identificou: "a" },
    [P[1]]: { duracao_video: "0:40:00", inicio: "0:00:00", fim: "0:25:00", pregador: "Pr. Ana", tema: "", texto_biblico: "", confianca: "baixa", como_identificou: "b" },
  };
  // vários vídeos: 400 em todos os modelos e formas; um vídeo: responde
  const { fetchImpl, pedidos } = geminiFalso((videos) => (videos.length > 1 ? [400, null] : [200, sozinhas[videos[0]]]));
  const r = await acharPregacao({ videos: P.slice(0, 2), videoId: P[0], chave: "teste", modelos: ["m1"], fetchImpl });
  const comUm = pedidos.filter((p) => p.contents[0].parts.filter((x) => x.fileData).length === 1);
  assert.equal(comUm.length, 2); // uma pergunta por parte
  assert.ok(pedidos.length > 2);
  assert.equal(r.juntas, false);
  assert.equal(r.trechos.length, 2);
  assert.equal(r.minutos, 33); // 8 min + 25 min: cada parte sozinha teria menos de 15
  assert.equal(r.confianca, "baixa"); // a menor das duas
  assert.equal(r.pregador, "Pr. Ana");
});

test("acharPregacao: cota do Gemini (429) não tenta uma por vez", async () => {
  const { fetchImpl, pedidos } = geminiFalso(() => [429, null]);
  await assert.rejects(acharPregacao({ videos: P.slice(0, 2), videoId: P[0], chave: "teste", modelos: ["m1"], fetchImpl }), (e) => e.status === 429);
  assert.ok(pedidos.every((p) => p.contents[0].parts.filter((x) => x.fileData).length === 2)); // cada modelo uma vez, sempre as 2 juntas
});

test("acharPregacao: vídeo sozinho continua igual (sem trechos)", async () => {
  const { fetchImpl, pedidos } = geminiFalso([[200, { duracao_video: "1:30:00", inicio: "1:00:00", fim: "1:40:00", pregador: "", tema: "", texto_biblico: "", confianca: "alta", como_identificou: "" }]]);
  const r = await acharPregacao({ videoId: P[0], chave: "teste", modelos: ["m1"], fetchImpl });
  assert.equal(pedidos[0].contents[0].parts.filter((p) => p.fileData).length, 1);
  assert.equal(r.trechos, undefined);
  assert.equal(r.inicio, min(60));
});

test("acharPregacao recusa lista de partes inválida", async () => {
  await assert.rejects(acharPregacao({ videos: [P[0], P[0]], chave: "x" }), (e) => e.status === 400);
  await assert.rejects(acharPregacao({ videos: [P[0], "curto"], chave: "x" }), (e) => e.status === 400);
  await assert.rejects(acharPregacao({ videos: Array.from({ length: 10 }, (_, k) => `AAAAAAAAAA${k}`), chave: "x" }), (e) => e.status === 400);
});

test("o prompt das partes explica a emenda e a repetição", () => {
  const p = promptPartes(3);
  assert.match(p, /3 vídeos/);
  assert.match(p, /repete o fim da anterior/);
});

/* ---------- N-06: só manda ao banco o que ele aceita ---------- */
test("juntarTrechos: sobreposição conferida com o último trecho que ficou (não com o anterior da lista)", () => {
  const r = juntarTrechos({
    partes: P.slice(0, 1),
    duracoes: [min(70)],
    trechos: [
      { parte: 1, inicio: 100, fim: 3000 },
      { parte: 1, inicio: 500, fim: 1000 }, // dentro do 1º: sai
      { parte: 1, inicio: 2000, fim: 2500 }, // depois do 2º, mas dentro do 1º: sai também
      { parte: 1, inicio: 3100, fim: 3600 },
    ],
    confianca: "alta",
  });
  assert.deepEqual(r.trechos.map((t) => [t.inicio, t.fim]), [[100, 3000], [3100, 3600]]);
});

test("juntarTrechos: tempo acima de 99999 s fica de fora; no máximo 9 trechos (com aviso)", () => {
  const fora = juntarTrechos({ partes: P.slice(0, 2), duracoes: [null, null], trechos: [{ parte: 1, inicio: 600, fim: 3000 }, { parte: 2, inicio: 100000, fim: 100500 }], confianca: "alta" });
  assert.deepEqual(fora.trechos.map((t) => t.video), [P[0]]);
  assert.ok(fora.avisos.some((a) => /Parte 2: tempo fora do vídeo/.test(a)));
  const muitos = juntarTrechos({
    partes: P.slice(0, 1),
    duracoes: [10000],
    trechos: Array.from({ length: 11 }, (_, k) => ({ parte: 1, inicio: k * 400, fim: k * 400 + 300 })),
    confianca: "alta",
  });
  assert.equal(muitos.trechos.length, 9);
  assert.ok(muitos.avisos.some((a) => /achou 11 trechos; ficaram os 9 primeiros/.test(a)));
});

test("salvarPregacao: banco recusou os trechos → grava sem eles, para conferir; outro erro continua sendo erro", async () => {
  const { salvarPregacao } = await import("../../api/rotina/[tarefa].mjs");
  const chamadas = [];
  const chamar = async (fn, args) => {
    chamadas.push(args.p_dados);
    if (chamadas.length === 1) throw new Error('pregacao_salvar: HTTP 400 {"message":"PREGACAO_TRECHOS"}');
    return "conferir";
  };
  const r = { avisos: [] };
  const dados = { inicio: 600, fim: null, confianca: "alta", trechos: [{ video: P[0], inicio: 600, fim: null }], partes: P.slice(0, 2) };
  assert.equal(await salvarPregacao("preg_x", P[0], dados, r, chamar), "conferir");
  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas[1].trechos, []);
  assert.equal(chamadas[1].confianca, "baixa");
  assert.deepEqual(chamadas[1].partes, P.slice(0, 2), "as partes continuam");
  assert.ok(r.avisos.some((a) => /recusou os trechos/.test(a)));
  await assert.rejects(salvarPregacao("preg_x", P[0], dados, {}, async () => { throw new Error("pregacao_salvar: HTTP 401 chave"); }), /401/);
});

test("acharPregacao: resposta ilegível (422) com as partes juntas não pergunta de novo parte por parte (N-10)", async () => {
  const { fetchImpl, pedidos } = geminiFalso(() => [200, null]); // "null": não dá para ler
  await assert.rejects(acharPregacao({ videos: P.slice(0, 3), videoId: P[0], chave: "teste", modelos: ["m1"], fetchImpl }), (e) => e.status === 422);
  assert.ok(pedidos.every((p) => p.contents[0].parts.filter((x) => x.fileData).length === 3), "nenhum pedido de uma parte só");
});
