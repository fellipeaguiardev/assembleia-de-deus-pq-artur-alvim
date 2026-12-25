// Duas pessoas no painel: a gravação junta o que mudou nesta tela com o que está no banco
// (juntarMudancas, js/core.js). Sem rede: carrega os arquivos num contexto isolado.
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
// base = como a tela leu; tela = como está agora; banco = como a outra pessoa deixou
const juntar = (base, tela, banco) => JSON.parse(js(`JSON.stringify(juntarMudancas(${[base, tela, banco].map((x) => JSON.stringify(x)).join(", ")}))`));

const BASE = { church: { name: "Igreja", phone: "", whatsapp: "" }, hero: { title: "Bem-vindo" } };

test("campos diferentes: ficam as duas mudanças, na mesma seção ou em outra", () => {
  assert.deepEqual(juntar(BASE, { ...BASE, church: { ...BASE.church, phone: "1111" } }, { ...BASE, hero: { title: "Novo" } }), { church: { name: "Igreja", phone: "1111", whatsapp: "" }, hero: { title: "Novo" } });
  assert.deepEqual(juntar(BASE, { ...BASE, church: { ...BASE.church, phone: "1111" } }, { ...BASE, church: { ...BASE.church, whatsapp: "wa.me/1" } }).church, { name: "Igreja", phone: "1111", whatsapp: "wa.me/1" });
});

test("o mesmo campo nas duas telas: vale quem salvou por último", () => {
  assert.equal(juntar(BASE, { ...BASE, hero: { title: "Meu" } }, { ...BASE, hero: { title: "Dela" } }).hero.title, "Meu");
});

test("tela sem mudança não desfaz nada; a ordem dos campos do Postgres não conta como mudança", () => {
  const banco = { hero: { title: "Novo" }, church: { phone: "", whatsapp: "", name: "Igreja" } };
  assert.deepEqual(juntar(BASE, BASE, banco), banco);
  const r = juntar(BASE, { ...BASE, church: { ...BASE.church, name: "" } }, { hero: BASE.hero, church: { whatsapp: "", name: "Igreja", phone: "" } });
  assert.deepEqual(r, { church: { name: "", phone: "", whatsapp: "" }, hero: { title: "Bem-vindo" } });
});

test("campo novo do banco fica; campo apagado aqui sai", () => {
  assert.deepEqual(juntar({ a: { x: 1, y: 2 } }, { a: { x: 1 } }, { a: { x: 1, y: 2, z: 3 } }), { a: { x: 1, z: 3 } });
});

test("mudanças de culto (lista com id): cada data é uma, mesmo com as duas pessoas mexendo", () => {
  const natal = { id: "n", data: "2026-12-24", recado: "" };
  const virada = { id: "v", data: "2026-12-31", hora: "" };
  const extra = { id: "e", data: "2027-01-10", nome: "Vigília" };
  const base = [natal, virada];
  // eu ponho a hora da virada; a outra pessoa inclui a vigília e escreve no Natal
  assert.deepEqual(juntar(base, [natal, { ...virada, hora: "22:00" }], [{ ...natal, recado: "Até 20h30" }, virada, extra]), [{ ...natal, recado: "Até 20h30" }, { ...virada, hora: "22:00" }, extra]);
  // eu apago o Natal; ela mexe na virada
  assert.deepEqual(juntar(base, [virada], [natal, { ...virada, hora: "22:00" }]), [{ ...virada, hora: "22:00" }]);
  // ela apagou o Natal: se eu não mexi nele, sai; se mexi, fica
  assert.deepEqual(juntar(base, [natal, { ...virada, hora: "21:00" }], [virada]), [{ ...virada, hora: "21:00" }]);
  assert.deepEqual(juntar(base, [{ ...natal, recado: "X" }, virada], [virada]), [virada, { ...natal, recado: "X" }]);
});

test("seções da página inicial: uma pessoa muda a ordem e a outra liga ou desliga", () => {
  const s = (id, enabled = true) => ({ id, enabled });
  const base = [s("a"), s("b"), s("c")];
  const movida = [s("b"), s("a"), s("c")];
  const desligada = [s("a"), s("b"), s("c", false)];
  const esperado = [s("b"), s("a"), s("c", false)];
  assert.deepEqual(juntar(base, desligada, movida), esperado);
  assert.deepEqual(juntar(base, movida, desligada), esperado);
});

test("lista sem id (valores, regras): é uma coisa só", () => {
  assert.deepEqual(juntar({ v: ["a"] }, { v: ["a"] }, { v: ["a", "b"] }), { v: ["a", "b"] });
  assert.deepEqual(juntar({ v: ["a"] }, { v: ["c"] }, { v: ["a", "b"] }), { v: ["c"] });
});

test("as configurações do banco vêm completas, inclusive os links do podcast", () => {
  const r = JSON.parse(js('JSON.stringify(settingsComPadrao({ church: { phone: "1" }, podcastFeed: { rssUrl: "https://x.invalid/rss" } }))'));
  assert.deepEqual(Object.keys(r), JSON.parse(js("JSON.stringify(SETTINGS_KEYS)")));
  assert.equal(r.church.phone, "1");
  assert.equal(r.church.name, js("defaultData.church.name"));
  assert.equal(r.podcastFeed.rssUrl, "https://x.invalid/rss"); // antes, voltava sempre o endereço padrão
  assert.equal(r.podcastFeed.spotifyUrl, js("defaultData.podcastFeed.spotifyUrl"));
  assert.deepEqual(r.cultosDatas, []);
});
