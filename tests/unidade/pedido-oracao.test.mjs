// E-mail do formulário de contato (api/_lib/pedido-oracao.mjs). Só monta o texto: nada é enviado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrayerEmail, AVISO_SIGILO } from "../../api/_lib/pedido-oracao.mjs";

const dados = { nome: "Maria Aparecida da Silva", contato: "(11) 98888-7777", tipo: "Pedido de oração", mensagem: "Peço oração pela minha família." };

test("AUD-17: assunto só com o primeiro nome", () => {
  const e = buildPrayerEmail(dados, "2026-12-18T22:30:00Z");
  assert.match(e.subject, /— Maria · /);
  assert.ok(!e.subject.includes("Aparecida") && !e.subject.includes("Silva"));
  // sem nome: sem travessão
  const anon = buildPrayerEmail({ ...dados, nome: "" }, "2026-12-18T22:30:00Z");
  assert.ok(!anon.subject.includes("—"));
});

test("AUD-17: versões HTML e texto dizem a mesma coisa sobre guardar a mensagem", () => {
  const e = buildPrayerEmail(dados, "2026-12-18T22:30:00Z");
  assert.ok(e.text.includes(AVISO_SIGILO));
  assert.ok(e.html.includes("A mensagem não fica guardada no site"));
  assert.ok(!/apagada automaticamente do site/.test(e.text + e.html), "não promete apagar do site o que nem fica no site");
  assert.match(AVISO_SIGILO, /sem o nome e sem o contato/);
});

test("o nome completo continua no corpo para a equipe responder", () => {
  const e = buildPrayerEmail(dados, "2026-12-18T22:30:00Z");
  assert.ok(e.text.includes("Nome: Maria Aparecida da Silva"));
  assert.ok(e.html.includes("Maria Aparecida da Silva"));
});

test("AUD-123: o e-mail registra o consentimento e a data da política", () => {
  const e = buildPrayerEmail(dados, "2026-12-18T22:30:00Z");
  const data = globalThis.SITE_SHARED.PRIVACY_UPDATED.split("-").reverse().join("/");
  assert.match(e.text, new RegExp(`Consentimento: Marcado no formulário em sexta-feira, 18 de dezembro de 2026.*política de privacidade de ${data}`));
  assert.ok(e.html.includes("Consentimento") && e.html.includes(`política de privacidade de ${data}`));
});
