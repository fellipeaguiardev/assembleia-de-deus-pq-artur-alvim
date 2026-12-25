// Plano de leitura: divisão dos dias, "dia atual" e sequência (js/plano.js). Sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { metaDaRota } from "../../api/_lib/paginas.mjs";

const raiz = new URL("../../", import.meta.url);
const ler = (f) => readFileSync(new URL(f, raiz), "utf8");
const livros = JSON.parse(ler("data/bible/blivre/index.json")).books;

let guardado = {};
const ctx = {
  console, URL, URLSearchParams, structuredClone, setTimeout, clearTimeout, Intl,
  localStorage: { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => (guardado[k] = v) },
  showToast: () => {},
  somaDiasISO: (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10),
};
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["js/compartilhado.js", "js/plano-dados.js", "js/plano.js"]) vm.runInContext(ler(f), ctx, { filename: f });
const js = (code) => vm.runInContext(code, ctx);
const json = (code) => JSON.parse(js(`JSON.stringify(${code})`));

const PLANOS = globalThis.SITE_SHARED.PLANOS;
const todos = (codes) => livros.filter((b) => codes(b)).flatMap((b) => Array.from({ length: b.chapters }, (_, i) => `${b.code}.${i + 1}`));
const ESPERADO = {
  evangelhos: todos((b) => ["MAT", "MAR", "LUK", "JOH"].includes(b.code)),
  "salmos-proverbios": todos((b) => ["PSA", "PRO"].includes(b.code)),
  "novo-testamento": todos((b) => b.testament === "NT"),
  "biblia-em-1-ano": todos(() => true),
};

test("cada plano tem todos os capítulos, uma vez só, e nenhum dia vazio", () => {
  assert.deepEqual(PLANOS.map((p) => p.id).sort(), Object.keys(ESPERADO).sort());
  for (const p of PLANOS) {
    const dias = json(`Array.from({ length: ${p.dias} }, (_, i) => planoCapitulos("${p.id}", i + 1))`);
    assert.equal(json(`PLANO_DADOS["${p.id}"].dias.length`), p.dias);
    assert.equal(json(`PLANO_DADOS["${p.id}"].min.length`), p.dias);
    assert.ok(dias.every((d) => d.length), p.id);
    assert.deepEqual(dias.flat().sort(), [...ESPERADO[p.id]].sort(), p.id);
  }
});

const estado = (lidos, extra = {}) => ({ ativo: "evangelhos", planos: { evangelhos: { inicio: "2026-12-01", lidos } }, dias: [], ...extra });
const marcar = (n, dia) => Object.fromEntries(json(`planoCapitulos("evangelhos", ${n})`).map((c) => [c, dia]));
const resumo = (s, hoje) => json(`planoResumo("evangelhos", ${JSON.stringify(s)}, "${hoje}")`);
const seq = (s, hoje) => json(`planoSequencia(${JSON.stringify(s)}, "${hoje}")`);

test("dia atual: o primeiro por fazer, sem cobrar os dias falhados", () => {
  assert.deepEqual(resumo(estado({}), "2026-12-24"), { atual: 1, feitos: 0, hoje: 0, total: 30 });
  const s = estado({ ...marcar(1, "2026-12-01"), ...marcar(2, "2026-12-24") });
  assert.deepEqual(resumo(s, "2026-12-24"), { atual: 3, feitos: 2, hoje: 2, total: 30 });
  assert.deepEqual(resumo(s, "2027-01-20"), { atual: 3, feitos: 2, hoje: 0, total: 30 });
  // um capítulo só não conclui o dia; adiantar um dia não pula o que falta
  assert.equal(resumo(estado({ "MAT.1": "2026-12-24", ...marcar(2, "2026-12-24") }), "2026-12-24").atual, 1);
  const tudo = estado(Object.fromEntries(ESPERADO.evangelhos.map((c) => [c, "2026-12-20"])));
  assert.deepEqual(resumo(tudo, "2026-12-24"), { atual: 0, feitos: 30, hoje: 0, total: 30 });
});

test("sequência: dias seguidos, na virada do ano, e hoje sem ler ainda não quebra", () => {
  const s = estado({ "MAT.1": "2026-12-30", "MAT.2": "2026-12-31", "MAT.3": "2027-01-01" });
  assert.deepEqual(seq(s, "2027-01-01"), { dias: 3, hoje: true });
  assert.deepEqual(seq(s, "2027-01-02"), { dias: 3, hoje: false });
  assert.deepEqual(seq(s, "2027-01-03"), { dias: 0, hoje: false });
  assert.deepEqual(seq(estado({}), "2027-01-01"), { dias: 0, hoje: false });
  // dias de um plano recomeçado continuam valendo
  assert.equal(seq({ ...s, dias: ["2026-12-28", "2026-12-29"] }, "2027-01-01").dias, 5);
});

test("dados estragados no aparelho não derrubam a página", () => {
  for (const lixo of ["{", "null", "[]", '"x"', '{"ativo":"nao-existe","planos":{"nao-existe":{}}}', '{"ativo":"evangelhos","planos":[],"dias":"x"}']) {
    guardado = { "plano-leitura": lixo };
    assert.deepEqual(json("planoEstado()"), { ativo: "", planos: {}, dias: [] }, lixo);
  }
  guardado = { "plano-leitura": JSON.stringify(estado({ "MAT.1": "2026-12-24", "<b>": "2026-12-24", "MAT.2": "<i>" }, { dias: ["x", "2026-12-01"] })) };
  const s = json("planoEstado()");
  assert.deepEqual(s.planos.evangelhos.lidos, { "MAT.1": "2026-12-24" });
  assert.deepEqual(s.dias, ["2026-12-01"]);
});

test("servidor: título de cada plano, e plano que não existe é 404", async () => {
  const m = await metaDaRota("/plano/novo-testamento");
  assert.equal(m.title, "Novo Testamento em 90 dias");
  assert.equal(m.status, 200);
  assert.equal((await metaDaRota("/plano")).title, "Plano de leitura");
  assert.equal((await metaDaRota("/plano/xyz")).status, 404);
});
