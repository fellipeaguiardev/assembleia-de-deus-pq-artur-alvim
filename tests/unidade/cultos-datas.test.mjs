// Programação dos cultos por data (js/core.js): recesso da EBD.
// Sem rede: carrega js/compartilhado.js e js/core.js num contexto isolado.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const raiz = new URL("../../", import.meta.url);
const noop = () => {};
const ctx = {
  console, URL, URLSearchParams, structuredClone, setTimeout, clearTimeout, Intl,
  location: { href: "https://site.exemplo.invalid/", origin: "https://site.exemplo.invalid", hostname: "site.exemplo.invalid", pathname: "/", search: "", hash: "" },
  navigator: { userAgent: "node" },
  history: { replaceState: noop, state: null },
  document: { addEventListener: noop, getElementById: () => null, querySelector: () => null },
  addEventListener: noop,
  matchMedia: () => ({ matches: false }),
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext("var IS_LOCALHOST = false;", ctx);
for (const f of ["js/compartilhado.js", "js/core.js"]) vm.runInContext(readFileSync(new URL(f, raiz), "utf8"), ctx, { filename: f });
ctx.capitalize = (t) => (t ? t[0].toUpperCase() + t.slice(1) : ""); // js/site.js
const js = (code) => vm.runInContext(code, ctx);

// Programação real da igreja: EBD no domingo 09:00; no 3º domingo é Ceia e a lição vai para a terça.
js(`data.services = [
  { day: "Domingo", items: [
    { time: "09:00", name: "Escola Bíblica Dominical", monthly: { week: 3, name: "Ceia do Senhor", moveTo: { day: "Terça-feira", time: "19:30" } } },
    { time: "18:00", name: "Culto da Família" } ] },
  { day: "Terça-feira", items: [{ time: "19:30", name: "Culto de Ensino" }] },
  { day: "Quinta-feira", items: [{ time: "19:30", name: "Culto Público" }] },
];`);
const aviso = (a) => js(`data.ebdAviso = ${JSON.stringify({ ativo: true, texto: "Recesso", ate: "2027-01-03", pausa: true, ...a })};`);
// próximo culto num momento (hora de Brasília)
const proximo = (quando) => {
  const n = js(`nextScheduledService(new Date("${quando}:00-03:00"))`);
  return n && { nome: n.name, quando: n.date.toISOString(), com: n.with };
};

test("recesso: o culto de terça depois da Ceia não diz 'com a lição da EBD'", () => {
  aviso();
  assert.deepEqual(proximo("2026-12-22T18:00"), { nome: "Culto de Ensino", quando: "2026-12-22T22:30:00.000Z", com: "" });
  aviso({ pausa: false });
  assert.equal(proximo("2026-12-22T18:00").com, "Escola Bíblica Dominical");
  aviso({ ativo: false });
  assert.equal(proximo("2026-12-22T18:00").com, "Escola Bíblica Dominical");
});

test("recesso: a EBD não é o próximo culto; volta no dia marcado; a Ceia no mesmo horário vale", () => {
  aviso();
  assert.equal(proximo("2026-12-26T12:00").nome, "Culto da Família"); // domingo 27/12, às 18:00
  assert.deepEqual(proximo("2027-01-02T12:00"), { nome: "Escola Bíblica Dominical", quando: "2027-01-03T12:00:00.000Z", com: "" });
  aviso({ ate: "" });
  assert.equal(proximo("2026-12-19T12:00").nome, "Ceia do Senhor"); // 3º domingo
  js(`guardada = data.services; data.services = [{ day: "Domingo", items: [{ time: "09:00", name: "EBD" }] }];`);
  assert.equal(proximo("2026-12-26T12:00"), null); // sem data para voltar: não inventa
  js("data.services = guardada;");
});

test("recesso: a programação escreve 'em recesso, volta em 03/01' na linha da EBD", () => {
  // SITE_SHARED é congelado: troca por uma cópia com a data fixa.
  js(`var siteOriginal = SITE_SHARED; SITE_SHARED = { ...SITE_SHARED, spToday: () => "2026-12-22" };`);
  aviso();
  assert.equal(js("ebdRecessoNota()"), "em recesso, volta em 03/01");
  assert.equal(js("serviceLines(data.services[0])[0].note"), "em recesso, volta em 03/01");
  assert.equal(js("serviceLines(data.services[0])[1].note"), "3º domingo do mês");
  assert.equal(js("serviceLines(data.services[1])[0].extra"), "");
  aviso({ ate: "" });
  assert.equal(js("ebdRecessoNota()"), "em recesso");
  aviso({ ativo: false });
  assert.equal(js("serviceLines(data.services[0])[0].note"), "exceto no 3º domingo do mês");
  assert.match(js("serviceLines(data.services[1])[0].extra"), /com a lição da EBD/);
  js("SITE_SHARED = siteOriginal;");
});

/* ---------- Mudanças em datas especiais ---------- */
const datas = (lista) => {
  aviso();
  js(`data.cultosDatas = ${JSON.stringify(lista)};`);
};
const textos = (de, dias) => js(`mudancasDeCulto("${de}", ${dias}).map((m) => mudancaDia(m) + ": " + mudancaTexto(m))`);
const VIRADA = { id: "v", data: "2026-12-31", tipo: "muda", culto: "19:30", nome: "Culto da Virada", confirmar: true };

test("data especial: Culto da Virada com horário a confirmar no lugar do culto da quinta", () => {
  datas([VIRADA]);
  const n = js('nextScheduledService(new Date("2026-12-31T20:00:00-03:00"))');
  assert.deepEqual([n.name, n.aConfirmar, n.time], ["Culto da Virada", true, ""]);
  assert.deepEqual([...textos("2026-12-24", 7)], ["Quinta-feira, 31/12: Culto da Virada com horário a confirmar (no lugar de Culto Público, 19:30)."]);
  datas([{ ...VIRADA, confirmar: false, hora: "22:00", recado: "Traga a família." }]);
  assert.equal(js('nextScheduledService(new Date("2026-12-31T20:00:00-03:00")).date.toISOString()'), "2027-01-01T01:00:00.000Z");
  assert.deepEqual([...textos("2026-12-31", 0)], ["Quinta-feira, 31/12: Culto da Virada às 22:00 (no lugar de Culto Público, 19:30). Traga a família."]);
  assert.equal(textos("2027-01-01", 60).length, 0); // passou o dia: some
});

test("data especial: culto cancelado sai do próximo culto; culto a mais entra", () => {
  datas([{ id: "a", data: "2026-12-24", tipo: "cancela", culto: "19:30" }, { id: "b", data: "2026-12-25", tipo: "extra", nome: "Culto de Natal", hora: "10:00" }]);
  assert.deepEqual(proximo("2026-12-24T12:00"), { nome: "Culto de Natal", quando: "2026-12-25T13:00:00.000Z", com: "" });
  assert.deepEqual([...textos("2026-12-24", 7)], ["Quinta-feira, 24/12: não haverá Culto Público (19:30).", "Sexta-feira, 25/12: Culto de Natal às 10:00."]);
});

test("data especial: só o horário, só o recado, e incompleta (não conta)", () => {
  const m = { id: "a", data: "2026-12-24", tipo: "muda", culto: "19:30" };
  datas([{ ...m, hora: "18:00" }]);
  assert.deepEqual([...textos("2026-12-24", 0)], ["Quinta-feira, 24/12: Culto Público às 18:00, e não às 19:30."]);
  datas([{ ...m, recado: "Vai acabar mais cedo." }]);
  assert.deepEqual([...textos("2026-12-24", 0)], ["Quinta-feira, 24/12: Culto Público às 19:30. Vai acabar mais cedo."]);
  for (const x of [m, { ...m, culto: "", nome: "X" }, { ...m, tipo: "extra" }, { ...m, data: "lixo", nome: "X" }, null]) {
    datas([x]);
    assert.equal(textos("2026-12-01", 60).length, 0, JSON.stringify(x));
    assert.equal(proximo("2026-12-24T12:00").nome, "Culto Público");
  }
});
