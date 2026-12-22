// Pedido de liberação do painel: cidade malformada não derruba (AUD-61) e o IP
// sai só com o começo, mais um código embaralhado para o freio por rede (AUD-05).
import { test } from "node:test";
import assert from "node:assert/strict";
import { infoDoPedido, mascararIp, buildAccessEmail } from "../../api/_lib/acesso.mjs";

const cab = (o) => new Headers(o);

test("AUD-61: cidade com % malformado vira vazio, sem erro", () => {
  const i = infoDoPedido(cab({ "x-vercel-ip-city": "%E0%A4%A", "x-forwarded-for": "203.0.113.9" }), "sal");
  assert.equal(i.cidade, "");
  assert.equal(infoDoPedido(cab({ "x-vercel-ip-city": "S%C3%A3o%20Paulo" }), "sal").cidade, "São Paulo");
});

test("AUD-05: IP mascarado e rede embaralhada (muda com o sal, igual para o mesmo IP)", () => {
  const a = infoDoPedido(cab({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), "sal");
  const b = infoDoPedido(cab({ "x-forwarded-for": "203.0.113.9" }), "sal");
  const c = infoDoPedido(cab({ "x-forwarded-for": "203.0.113.9" }), "outro");
  assert.equal(a.ip, "203.0.113.x");
  assert.match(a.rede, /^[0-9a-f]{16}$/);
  assert.equal(a.rede, b.rede);
  assert.notEqual(a.rede, c.rede);
  assert.ok(!JSON.stringify(a).includes("203.0.113.9"), "o IP inteiro não é guardado");
  assert.equal(infoDoPedido(cab({}), "sal").rede, "");
});

test("N-19: no painel, a rede do IPv6 é a /64 (o mesmo aparelho trocando o fim do endereço conta junto)", () => {
  const a = infoDoPedido(cab({ "x-forwarded-for": "2804:14c:5b:7::1" }), "sal");
  const b = infoDoPedido(cab({ "x-forwarded-for": "2804:14c:5b:7:aaaa:bbbb:cccc:dddd" }), "sal");
  const c = infoDoPedido(cab({ "x-forwarded-for": "2804:14c:5b:8::1" }), "sal");
  assert.equal(a.rede, b.rede);
  assert.notEqual(a.rede, c.rede);
  // IPv4 continua endereço por endereço
  assert.notEqual(infoDoPedido(cab({ "x-forwarded-for": "203.0.113.9" }), "sal").rede, infoDoPedido(cab({ "x-forwarded-for": "203.0.113.10" }), "sal").rede);
});

test("mascararIp: IPv6, já mascarado e lixo", () => {
  assert.equal(mascararIp("2804:14c:5b81:9a00::1"), "2804:14c:5b81::…");
  assert.equal(mascararIp("203.0.113.x"), "203.0.113.x");
  assert.equal(mascararIp("<script>"), "");
});

test("e-mail mostra a rede mascarada e avisa da trava de 6 horas", () => {
  const e = buildAccessEmail({ email: "a@exemplo.invalid", info: { aparelho: "Chrome · Android", ip: "203.0.113.x" }, token: "t".repeat(43) });
  assert.match(e.html, /203\.0\.113\.x/);
  assert.match(e.text, /Rede \(IP\): 203\.0\.113\.x/);
  assert.match(e.text, /6 horas/);
});
