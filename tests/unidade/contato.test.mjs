// Formulário de contato (api/contato.mjs) com o banco e o Resend de mentira:
// nada sai do computador. AUD-12 (vaga devolvida, falha anotada), AUD-62, AUD-63, AUD-65.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

process.env.ROTINA_TOKEN = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
process.env.RESEND_API_KEY = "re_teste";
process.env.NOTIFY_TO = "secretaria@exemplo.invalid";
delete process.env.CONTATO_TOKEN;
const { POST } = await import("../../api/contato.mjs");

const fetchOriginal = globalThis.fetch;
after(() => { globalThis.fetch = fetchOriginal; });

let chamadas; // [{ alvo, corpo, headers }]
let resend; // função (n) => { status } para a n-ésima chamada ao Resend
let banco; // função (fn, corpo) => resposta JSON (ou lança)
beforeEach(() => {
  chamadas = [];
  resend = () => ({ status: 200 });
  banco = (fn) => (fn === "contato_pode_enviar" ? "ok" : null);
  let nResend = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const corpo = opts.body ? JSON.parse(opts.body) : null;
    if (u.startsWith("https://api.resend.com/")) {
      chamadas.push({ alvo: "resend", corpo, headers: opts.headers });
      const r = resend(nResend++);
      if (r.trava) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return new Response(r.status === 200 ? '{"id":"x"}' : '{"message":"recusado"}', { status: r.status });
    }
    const fn = (u.match(/\/rpc\/([a-z_]+)/) || [])[1];
    chamadas.push({ alvo: fn, corpo });
    const r = banco(fn, corpo);
    if (r instanceof Error) return new Response('{"message":"x"}', { status: 500 });
    return new Response(r == null ? "" : JSON.stringify(r), { status: 200 });
  };
});

let ipN = 0;
const pedido = (dados, { headers = {}, bruto } = {}) =>
  POST(new Request("https://www.adbelemparquealvim.org.br/api/contato", {
    method: "POST",
    headers: { origin: "https://www.adbelemparquealvim.org.br", "content-type": "application/json", "x-real-ip": `10.0.0.${++ipN}`, ...headers },
    body: bruto ?? JSON.stringify({ nome: "Ana", contato: "", tipo: "Pedido de oração", mensagem: "Peço oração.", consentimento: "sim", t: 5000, ...dados }),
  }));
const alvos = () => chamadas.map((c) => c.alvo);

test("envio normal: limite, Resend (com Idempotency-Key) e anota 'deu certo'", async () => {
  const r = await pedido({});
  assert.equal(r.status, 200);
  assert.deepEqual(alvos(), ["contato_pode_enviar", "resend", "contato_registrar"]);
  assert.match(chamadas[1].headers["Idempotency-Key"], /^contato-[0-9a-f-]{36}$/);
  assert.equal(chamadas[2].corpo.p_ok, true);
});

test("AUD-12: Resend fora do ar devolve a vaga e anota a falha (sem nada da mensagem)", async () => {
  resend = () => ({ status: 500 });
  const r = await pedido({ mensagem: "Texto sigiloso do pedido" });
  assert.equal(r.status, 502);
  assert.deepEqual(alvos().slice(0, 2), ["contato_pode_enviar", "resend"], "5xx: uma tentativa só");
  assert.deepEqual(alvos().slice(2).sort(), ["contato_liberar", "contato_registrar"]);
  const anot = chamadas.find((c) => c.alvo === "contato_registrar").corpo;
  assert.equal(anot.p_ok, false);
  assert.ok(!JSON.stringify(anot).includes("sigiloso"));
  assert.equal(chamadas.find((c) => c.alvo === "contato_liberar").corpo.p_ip_hash, chamadas[0].corpo.p_ip_hash);
});

test("AUD-65: prazo esgotado no Resend não manda de novo (evita e-mail duplicado)", async () => {
  resend = () => ({ trava: true });
  const r = await pedido({});
  assert.equal(r.status, 502);
  assert.equal(alvos().filter((a) => a === "resend").length, 1);
});

test("AUD-65: recusa de validação (422) tenta de novo sem o anexo, com outro id", async () => {
  resend = (n) => ({ status: n === 0 ? 422 : 200 });
  const r = await pedido({});
  assert.equal(r.status, 200);
  const envios = chamadas.filter((c) => c.alvo === "resend");
  assert.equal(envios.length, 2);
  assert.ok(envios[0].corpo.attachments && !envios[1].corpo.attachments);
  assert.notEqual(envios[0].headers["Idempotency-Key"], envios[1].headers["Idempotency-Key"]);
});

test("AUD-63: corpo grande sem Content-Length é recusado antes de ler o JSON", async () => {
  const grande = JSON.stringify({ mensagem: "x".repeat(20000), consentimento: "sim", t: 5000 });
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(grande)); c.close(); } });
  const r = await POST(new Request("https://www.adbelemparquealvim.org.br/api/contato", {
    method: "POST", headers: { origin: "https://www.adbelemparquealvim.org.br" }, body: stream, duplex: "half",
  }));
  assert.equal(r.status, 413);
  assert.equal(chamadas.length, 0);
});

test("AUD-62: quebra de linha no nome não chega ao assunto", async () => {
  await pedido({ nome: "Ana\r\nBcc: alvo@x.com" });
  const assunto = chamadas.find((c) => c.alvo === "resend").corpo.subject;
  assert.ok(!/[\r\n]/.test(assunto), assunto);
});

test("JSON que não é objeto: 400", async () => {
  assert.equal((await pedido(null, { bruto: "null" })).status, 400);
  assert.equal((await pedido(null, { bruto: "{x" })).status, 400);
});

test("limite geral: 503 e a equipe fica sabendo (anotado)", async () => {
  banco = (fn) => (fn === "contato_pode_enviar" ? "geral" : null);
  const r = await pedido({});
  assert.equal(r.status, 503);
  assert.ok(!alvos().includes("resend"));
  // o aviso "raro" sai no máximo a cada 10 min por instância (pode já ter saído neste processo)
  assert.ok(alvos().length <= 2);
});

test("N-19: endereços IPv6 da mesma rede /64 contam como um só (no banco e no freio da memória)", async () => {
  const hashes = [];
  banco = (fn, corpo) => {
    if (fn === "contato_pode_enviar") hashes.push(corpo.p_ip_hash);
    return fn === "contato_pode_enviar" ? "ok" : null;
  };
  for (const ip of ["2804:14c:5b:7::1", "2804:14c:5b:7:aaaa:bbbb:cccc:dddd", "2804:014c:005b:0007::99"]) {
    assert.equal((await pedido({}, { headers: { "x-real-ip": ip } })).status, 200, ip);
  }
  assert.equal(new Set(hashes).size, 1, "a mesma rede vai com o mesmo código");
  await pedido({}, { headers: { "x-real-ip": "2804:14c:5b:8::1" } }); // outra rede /64
  assert.equal(new Set(hashes).size, 2);
  // freio da memória (5 em 10 min): a 6ª mensagem da mesma rede é barrada, mesmo trocando o fim do endereço
  for (const fim of ["2", "3"]) await pedido({}, { headers: { "x-real-ip": `2804:14c:5b:7::${fim}` } });
  const r = await pedido({}, { headers: { "x-real-ip": "2804:14c:5b:7::ffff" } });
  assert.equal(r.status, 429);
});
