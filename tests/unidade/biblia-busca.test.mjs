// Busca da Bíblia (AUD-98) e data da Palavra Diária (AUD-99).
// Roda com: node --test   (sem rede: o índice da Bíblia vem dos arquivos do site)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import "../../js/compartilhado.js";

const RAIZ = fileURLToPath(new URL("../..", import.meta.url));
const S = globalThis.SITE_SHARED;

// js/bible.js é um script do navegador: roda aqui num contexto separado, com o
// mínimo de navegador que ele usa ao carregar (document) e um fetch que lê os arquivos.
async function carregarBiblia() {
  const ctx = {
    SITE_SHARED: S,
    console,
    document: { addEventListener() {} },
    fetch: async (url) => {
      const corpo = readFileSync(RAIZ + String(url).replace(/^\//, ""), "utf8");
      return { ok: true, status: 200, json: async () => JSON.parse(corpo) };
    },
  };
  vm.createContext(ctx);
  new vm.Script(readFileSync(RAIZ + "js/bible.js", "utf8"), { filename: "js/bible.js" }).runInContext(ctx);
  await ctx.bibleIndex();
  return ctx;
}
const B = await carregarBiblia();
const caminho = (t) => B.bibleRefPath(B.parseBibleRef(t));

test("AUD-98: lista com vírgula, o formato que o link de seleção gera", () => {
  assert.equal(caminho("João 3:16-18,20"), "/biblia/joao/3/16-18,20");
  assert.equal(B.bibleRefLabel(B.parseBibleRef("João 3:16-18,20")), "João 3:16-18,20");
  assert.equal(caminho("Rm 8.28, 29"), "/biblia/romanos/8/28-29");
});

test("AUD-98: espaço entre capítulo e versículo", () => {
  assert.equal(caminho("Jo 3 16"), "/biblia/joao/3/16");
  assert.equal(caminho("1 Jo 4 8"), "/biblia/1-joao/4/8");
});

test("AUD-98: livros com número romano ou ordinal", () => {
  assert.equal(caminho("I Coríntios 13"), "/biblia/1-corintios/13");
  assert.equal(caminho("II Reis 2"), "/biblia/2-reis/2");
  assert.equal(caminho("iii joão 1:4"), "/biblia/3-joao/1/4");
  assert.equal(caminho("1ª Coríntios 13:4-7"), "/biblia/1-corintios/13/4-7");
  assert.equal(B.findBook(B.normalizeBibleQuery("II Samuel")).slug, "2-samuel");
  // "Is" (Isaías) não pode virar número romano
  assert.equal(caminho("Is 41:10"), "/biblia/isaias/41/10");
});

test("AUD-98: intervalo invertido e meio versículo", () => {
  assert.equal(caminho("Jo 3:18-16"), "/biblia/joao/3/16-18");
  assert.equal(caminho("Fp 1.27a"), "/biblia/filipenses/1/27");
  assert.equal(caminho("Mt 5:3–10"), "/biblia/mateus/5/3-10");
});

test("AUD-98: o que já funcionava continua igual", () => {
  for (const [t, p] of [
    ["Jo 3.16", "/biblia/joao/3/16"],
    ["Sl 23", "/biblia/salmos/23"],
    ["1Co 13", "/biblia/1-corintios/13"],
    ["Jó 1", "/biblia/jo/1"],
    ["jo 1", "/biblia/joao/1"],
    ["  joao   3 : 16  ", "/biblia/joao/3/16"],
    ["1joao 4:8", "/biblia/1-joao/4/8"],
    ["Lc 2.10-11", "/biblia/lucas/2/10-11"],
    ["Joao3", "/biblia/joao/3"],
    ["Jo 3,16", "/biblia/joao/3/16"],
  ])
    assert.equal(caminho(t), p, t);
});

test("AUD-98: capítulo que não existe não abre, mas o livro é reconhecido", () => {
  assert.equal(B.parseBibleRef("Salmo 151"), null);
  assert.equal(B.parseBibleRef("Gn 51"), null);
  assert.equal(B.splitBibleRef("Salmo 151").book.chapters, 150);
  assert.equal(B.parseBibleRef("xyz 3:16"), null);
  assert.equal(B.parseBibleRef("Jo 3:16 18"), null);
});

test("AUD-99: só datas que existem", () => {
  assert.equal(S.isoValido("2026-02-28"), true);
  assert.equal(S.isoValido("2024-02-29"), true);
  for (const d of ["2026-02-31", "2025-02-29", "0000-00-00", "2026-13-01", "2026-1-1", "", null, undefined, "abc"]) assert.equal(S.isoValido(d), false, String(d));
});

test("AUD-99: data inválida, antiga ou futura vira o dia de hoje", () => {
  const hoje = "2026-12-18";
  assert.equal(S.palavraDia("2026-12-01", hoje), "2026-12-01");
  assert.equal(S.palavraDia("2026-02-31", hoje), hoje);
  assert.equal(S.palavraDia("0000-00-00", hoje), hoje);
  assert.equal(S.palavraDia("2019-12-31", hoje), hoje);
  assert.equal(S.palavraDia("2027-01-01", hoje), hoje);
  assert.equal(S.palavraDia(undefined, hoje), hoje);
});

test("AUD-99: palavraRefFor nunca devolve undefined", () => {
  for (const d of ["0000-00-00", "2026-02-31", "lixo", undefined]) assert.ok(S.PALAVRA_REFS.includes(S.palavraRefFor(d)), String(d));
  assert.equal(S.palavraRefFor("2026-03-01"), S.palavraRefFor("2026-03-01"));
});
