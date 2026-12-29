#!/usr/bin/env node
// ============================================================
// Divide os planos de leitura em dias e escreve js/plano-dados.js.
//   node scripts/gerar-planos.mjs
// Só rode de novo se mudar um plano aqui. Os planos (nome, descrição e
// total de dias) ficam em js/compartilhado.js (PLANOS); aqui, a ordem dos
// livros. Cada dia tem capítulos inteiros, e a divisão procura deixar os dias
// com tamanho parecido (conta as letras do texto, não os capítulos).
// CUIDADO: mudar a divisão muda o dia em que está quem já começou (os
// capítulos marcados continuam marcados).
// ============================================================
import { readFileSync, writeFileSync } from "node:fs";
import "../js/compartilhado.js";

const RAIZ = new URL("..", import.meta.url);
const ler = (p) => JSON.parse(readFileSync(new URL(p, RAIZ), "utf8"));
const livros = ler("data/bible/blivre/index.json").books;
const LETRAS_POR_MIN = 1000; // leitura calma, ~180 palavras por minuto

const letras = new Map();
for (const b of livros)
  ler(`data/bible/blivre/${b.code}.json`).chapters.forEach((versos, i) => letras.set(`${b.code}.${i + 1}`, versos.reduce((n, v) => n + (v?.length || 0), 0)));

const total = new Map(livros.map((b) => [b.code, b.chapters]));
const faixa = (code, de = 1, ate = total.get(code)) => Array.from({ length: ate - de + 1 }, (_, i) => `${code}.${de + i}`);
const inteiros = (codes) => codes.split(" ").flatMap((c) => faixa(c));
const doTestamento = (t, menos = []) => livros.filter((b) => b.testament === t && !menos.includes(b.code)).flatMap((b) => faixa(b.code));

// Cada plano: uma ou mais trilhas lidas em paralelo (uma parte de cada por dia).
const TRILHAS = {
  evangelhos: [inteiros("MAT MAR LUK JOH")],
  "novo-testamento": [doTestamento("NT")],
  "salmos-proverbios": [inteiros("PSA PRO")],
  // Todo dia um trecho do Antigo Testamento e outro do Novo, dos Salmos ou de Provérbios.
  "biblia-em-1-ano": [
    doTestamento("AT", ["PSA", "PRO"]),
    [
      ...inteiros("MAT MAR"), ...faixa("PSA", 1, 41),
      ...inteiros("LUK JOH"), ...faixa("PSA", 42, 72),
      ...inteiros("ACT ROM 1CO 2CO"), ...faixa("PSA", 73, 106),
      ...inteiros("GAL EPH PHI COL 1TH 2TH 1TI 2TI TIT PHM"), ...faixa("PSA", 107, 150),
      ...inteiros("HEB JAM 1PE 2PE 1JO 2JO 3JO JUD"), ...inteiros("PRO"), ...inteiros("REV"),
    ],
  ],
};

// Divide a lista em n partes seguidas, nenhuma vazia, com a menor soma dos quadrados
// da diferença para a média (programação dinâmica).
function dividir(caps, n) {
  const soma = [0];
  for (const c of caps) soma.push(soma.at(-1) + letras.get(c));
  const media = soma.at(-1) / n;
  const m = caps.length;
  let antes = Array(m + 1).fill(Infinity);
  antes[0] = 0;
  const corte = [];
  for (let k = 1; k <= n; k++) {
    const agora = Array(m + 1).fill(Infinity);
    const de = new Int32Array(m + 1);
    for (let j = k; j <= m - (n - k); j++)
      for (let i = j - 1; i >= k - 1; i--) {
        const tam = soma[j] - soma[i];
        const custo = antes[i] + (tam - media) ** 2;
        if (custo < agora[j]) (agora[j] = custo), (de[j] = i);
        if (tam > media && (tam - media) ** 2 > agora[j]) break;
      }
    corte.push(de);
    antes = agora;
  }
  const out = [];
  for (let k = n, j = m; k > 0; k--) {
    const i = corte[k - 1][j];
    out.unshift(caps.slice(i, j));
    j = i;
  }
  return out;
}

// ["GEN.1","GEN.2","MAT.1"] → "GEN.1-2 MAT.1"
function resumir(caps) {
  const out = [];
  for (const c of caps) {
    const [code, n] = [c.slice(0, 3), Number(c.slice(4))];
    const u = out.at(-1);
    if (u && u[0] === code && u[2] === n - 1) u[2] = n;
    else out.push([code, n, n]);
  }
  return out.map(([c, a, b]) => `${c}.${a}${b > a ? "-" + b : ""}`).join(" ");
}

const dados = {};
for (const p of globalThis.SITE_SHARED.PLANOS) {
  const trilhas = TRILHAS[p.id].map((t) => dividir(t, p.dias));
  const dias = Array.from({ length: p.dias }, (_, d) => trilhas.flatMap((t) => t[d]));
  const min = dias.map((caps) => Math.max(1, Math.round(caps.reduce((n, c) => n + letras.get(c), 0) / LETRAS_POR_MIN)));
  dados[p.id] = { dias: dias.map(resumir), min };
  const ord = [...min].sort((a, b) => a - b);
  console.log(`${p.id}: ${p.dias} dias, ${dias.flat().length} capítulos, ${ord[0]} a ${ord.at(-1)} min (metade até ${ord[ord.length >> 1]})`);
}
writeFileSync(
  new URL("js/plano-dados.js", RAIZ),
  `/* GERADO por scripts/gerar-planos.mjs: não edite à mão.
   dias: os capítulos de cada dia ("GEN.1-2 MAT.1" = Gênesis 1 e 2 e Mateus 1).
   min: tempo de leitura calculado, em minutos. */
const PLANO_DADOS = {
${Object.entries(dados)
  .map(([id, d]) => `  ${JSON.stringify(id)}: {\n    dias: "${d.dias.join("|")}".split("|"),\n    min: [${d.min.join(",")}],\n  },`)
  .join("\n")}
};
`,
);
