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
  js(`SITE_SHARED.spToday = () => "2026-12-22";`);
  aviso();
  assert.equal(js("ebdRecessoNota()"), "em recesso, volta em 03/01");
  assert.equal(js("serviceLines(data.services[0])[0].note"), "exceto no 3º domingo do mês; em recesso, volta em 03/01");
  assert.equal(js("serviceLines(data.services[0])[1].note"), "3º domingo do mês");
  assert.equal(js("serviceLines(data.services[1])[0].extra"), "");
  aviso({ ate: "" });
  assert.equal(js("ebdRecessoNota()"), "em recesso");
  aviso({ ativo: false });
  assert.equal(js("serviceLines(data.services[0])[0].note"), "exceto no 3º domingo do mês");
  assert.match(js("serviceLines(data.services[1])[0].extra"), /com a lição da EBD/);
});
