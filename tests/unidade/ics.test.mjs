// "Adicionar à agenda" (.ics e Google Agenda, js/extras.js): hora de Brasília com
// o fuso (AUD-95), dobra por bytes, "todo domingo/toda terça-feira" e duração por culto.
// Roda com: node --test   (sem rede: carrega js/compartilhado.js, js/core.js e
// js/extras.js num contexto isolado, com o mínimo de navegador de mentira)
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const raiz = new URL("../../", import.meta.url);
const noop = () => {};
const ctx = {
  console,
  URL,
  URLSearchParams,
  TextEncoder,
  structuredClone,
  setTimeout,
  clearTimeout,
  Intl,
  location: { href: "https://site.exemplo.invalid/cultos", origin: "https://site.exemplo.invalid", hostname: "site.exemplo.invalid", pathname: "/cultos", search: "", hash: "" },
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
for (const f of ["js/compartilhado.js", "js/core.js", "js/extras.js"]) {
  vm.runInContext(readFileSync(new URL(f, raiz), "utf8"), ctx, { filename: f });
}
vm.runInContext('data.church.name = "Igreja Teste"; data.church.address = "Rua São João, 100 — Água Rasa";', ctx);
const js = (code) => vm.runInContext(code, ctx);
const culto = (day, item, monthly = false, hoje = "2026-12-18") => js(`serviceCalendarInfo(${JSON.stringify(day)}, ${JSON.stringify(item)}, ${monthly}, ${JSON.stringify(hoje)})`);
const ics = (info) => js(`buildICS(${JSON.stringify(info)})`);
// Linha do evento (o VTIMEZONE também tem DTSTART: procura só dentro do VEVENT).
const linha = (texto, chave) => texto.slice(texto.indexOf("BEGIN:VEVENT")).split("\r\n").find((l) => l.startsWith(chave));
const bytes = (s) => Buffer.byteLength(s, "utf8");
// Desfaz a dobra (RFC 5545 §3.1): CRLF seguido de espaço some.
const desdobra = (s) => s.replace(/\r\n /g, "");

test("AUD-95: culto vai em hora de Brasília com TZID e VTIMEZONE (sem UTC)", () => {
  // 18/12/2026 é sexta: o próximo domingo é 20/12.
  const info = culto("Domingo", { time: "18:00", name: "Culto da Família" });
  const t = ics(info);
  assert.equal(linha(t, "DTSTART"), "DTSTART;TZID=America/Sao_Paulo:20261220T180000");
  assert.equal(linha(t, "DTEND"), "DTEND;TZID=America/Sao_Paulo:20261220T200000");
  assert.equal(linha(t, "RRULE"), "RRULE:FREQ=WEEKLY;BYDAY=SU");
  assert.match(t, /BEGIN:VTIMEZONE\r\nTZID:America\/Sao_Paulo\r\n/);
  assert.match(t, /TZOFFSETTO:-0300/);
  assert.ok(t.indexOf("END:VTIMEZONE") < t.indexOf("BEGIN:VEVENT"), "o fuso vem antes do evento");
  assert.match(linha(t, "DTSTAMP"), /^DTSTAMP:\d{8}T\d{6}Z$/, "DTSTAMP continua em UTC, como o padrão pede");
});

test("AUD-95: culto tarde da noite não muda de dia na repetição (F-05)", () => {
  // Vigília hipotética sexta 22:00: antes saía sábado 01:00 UTC com BYDAY=FR.
  const t = ics(culto("Sexta-Feira", { time: "22:00", name: "Vigília" }));
  assert.equal(linha(t, "DTSTART"), "DTSTART;TZID=America/Sao_Paulo:20261218T220000");
  assert.equal(linha(t, "DTEND"), "DTEND;TZID=America/Sao_Paulo:20261218T233000");
  assert.equal(linha(t, "RRULE"), "RRULE:FREQ=WEEKLY;BYDAY=FR");
  // Ceia hipotética às 21:30 no 3º domingo: continua no domingo.
  const ceia = ics(culto("Domingo", { time: "21:30", name: "Culto", monthly: { week: 3, name: "Ceia do Senhor" } }, true));
  assert.equal(linha(ceia, "DTSTART"), "DTSTART;TZID=America/Sao_Paulo:20261220T213000");
  assert.equal(linha(ceia, "RRULE"), "RRULE:FREQ=MONTHLY;BYDAY=3SU");
});

test("AUD-95: duração por culto: domingo 2 h, semana 1h30, campo duration opcional", () => {
  assert.equal(culto("Terça-Feira", { time: "19:30", name: "Culto de Ensino" }).end, "20261222T210000");
  assert.equal(culto("Segunda-Feira", { time: "14:30", name: "Círculo de Oração" }).end, "20261221T160000");
  assert.equal(culto("Domingo", { time: "09:00", name: "EBD" }).end, "20261220T110000");
  assert.equal(culto("Quarta-Feira", { time: "09:00", name: "Consagração", duration: 45 }).end, "20261223T094500");
  assert.equal(culto("Quarta-Feira", { time: "23:30", name: "Vigília", duration: 300 }).end, "20261224T043000", "passa da meia-noite");
  assert.equal(culto("Quarta-Feira", { time: "09:00", name: "X", duration: "abc" }).end, "20261223T103000", "valor inválido volta ao padrão");
  const ev = js(`eventCalendarInfo({ id: 7, name: "Cantata", date: "2026-12-24", time: "19:00", location: "", address: "" })`);
  assert.equal(ev.start, "20261224T190000");
  assert.equal(ev.end, "20261224T210000");
});

test("C-12: 'todo domingo' e 'toda terça-feira' na descrição", () => {
  assert.equal(culto("Domingo", { time: "18:00", name: "Culto da Família" }).description, "Culto da Família — todo domingo às 18:00.");
  assert.equal(culto("Terça-Feira", { time: "19:30", name: "Culto de Ensino" }).description, "Culto de Ensino — toda terça-feira às 19:30.");
  assert.equal(culto("Sábado", { time: "19:00", name: "Jovens" }).description, "Jovens — todo sábado às 19:00.");
  const ebd = { time: "09:00", name: "Escola Bíblica Dominical", monthly: { week: 3, name: "Ceia do Senhor" } };
  assert.equal(culto("Domingo", ebd).description, "Escola Bíblica Dominical — todo domingo às 09:00 (exceto no 3º domingo do mês: Ceia do Senhor).");
  assert.equal(culto("Domingo", ebd, true).description, "Ceia do Senhor — 3º domingo do mês, às 09:00.");
  const ter = { time: "19:30", name: "Culto", monthly: { week: 1, name: "Santa Ceia" } };
  assert.match(culto("Terça-Feira", ter).description, /toda terça-feira às 19:30 \(exceto na 1ª terça-feira do mês: Santa Ceia\)/);
  // Com a troca no 3º domingo, o horário normal pula 20/12 e vai para 27/12.
  assert.equal(culto("Domingo", ebd).start, "20261227T090000");
  assert.equal(culto("Domingo", ebd, true).start, "20261220T090000");
});

test("F-06: dobra de linha por bytes (até 75), sem cortar acento nem emoji", () => {
  const descricao = "Culto de ação de graças — à noite, com louvor, oração e a Palavra. Traga sua família: crianças, jovens, adultos e idosos são bem-vindos! 🙏 São João, Água Rasa, Conceição.";
  const t = ics({ uid: "x", title: "Celebração", start: "20261220T180000", end: "20261220T200000", location: "Igreja Teste — Rua São João, 100 — Água Rasa", description: descricao });
  const linhas = t.split("\r\n");
  for (const l of linhas) {
    assert.ok(bytes(l) <= 75, `linha com ${bytes(l)} bytes: ${l}`);
    assert.ok(!l.includes("�"), "nenhum caractere cortado no meio");
  }
  assert.ok(linhas.some((l) => l.startsWith(" ")), "a descrição longa foi dobrada");
  assert.ok(!/[^\r]\n/.test(t), "só CRLF como quebra de linha");
  assert.equal(linha(desdobra(t), "DESCRIPTION"), "DESCRIPTION:" + js(`icsText(${JSON.stringify(descricao)})`));
  // Linha curta não muda; 75 bytes exatos ficam numa linha só.
  assert.equal(js('icsFold("SUMMARY:Culto")'), "SUMMARY:Culto");
  const exata = "X".repeat(75);
  assert.equal(js(`icsFold(${JSON.stringify(exata)})`), exata);
  assert.equal(js(`icsFold(${JSON.stringify("ç".repeat(40))})`).split("\r\n")[0], "ç".repeat(37), "37 × 2 bytes = 74; o 38º não cabe");
});

test("F-17: Google Agenda recebe hora de Brasília e ctz=America/Sao_Paulo", () => {
  const url = new URL(js(`googleCalendarUrl(serviceCalendarInfo("Quinta-Feira", { time: "19:30", name: "Culto Público" }, false, "2026-12-18"))`));
  assert.equal(url.searchParams.get("dates"), "20261224T193000/20261224T210000");
  assert.equal(url.searchParams.get("ctz"), "America/Sao_Paulo");
  assert.equal(url.searchParams.get("recur"), "RRULE:FREQ=WEEKLY;BYDAY=TH");
});

test("evento de dia inteiro continua igual (sem fuso, sem hora)", () => {
  const info = js(`eventCalendarInfo({ id: 9, name: "Retiro", date: "2027-01-10", time: "", location: "Sítio", address: "" })`);
  const t = ics(info);
  assert.equal(linha(t, "DTSTART"), "DTSTART;VALUE=DATE:20270110");
  assert.equal(linha(t, "DTEND"), undefined);
  assert.ok(!t.includes("VTIMEZONE"));
  const url = new URL(js(`googleCalendarUrl(eventCalendarInfo({ id: 9, name: "Retiro", date: "2027-01-10", time: "" }))`));
  assert.equal(url.searchParams.get("dates"), "20270110/20270111");
  assert.equal(url.searchParams.get("ctz"), null);
});
