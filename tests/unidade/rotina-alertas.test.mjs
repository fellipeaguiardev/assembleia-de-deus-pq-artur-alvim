// Alerta diário (api/_lib/rotina.mjs → problemas): o que entra no e-mail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { problemas } from "../../api/_lib/rotina.mjs";

const agora = new Date("2026-12-18T15:00:00Z"); // sexta
const ha = (h) => new Date(agora - h * 3600e3).toISOString();

test("AUD-12: duas falhas seguidas do formulário de contato entram no alerta", () => {
  const p = { rotinas: { contato: { ok: false, falhas: 2, em: ha(1), detalhe: "o Resend recusou (HTTP 500)" } } };
  const l = problemas(p, agora);
  assert.equal(l.length, 1);
  assert.equal(l[0].chave, "rotina-contato");
  assert.match(l[0].texto, /Resend recusou/);
  // uma falha só (pode ser passageira): ainda não
  assert.equal(problemas({ rotinas: { contato: { ok: false, falhas: 1, em: ha(1) } } }, agora).length, 0);
});

test("AUD-12: semana sem mensagem no formulário não é problema", () => {
  assert.deepEqual(problemas({ rotinas: { contato: { ok: true, falhas: 0, em: ha(24 * 30) } } }, agora), []);
});

test("as rotinas diárias continuam avisando quando param", () => {
  const l = problemas({ rotinas: { ebd: { ok: true, falhas: 0, em: ha(60) } } }, agora);
  assert.deepEqual(l.map((x) => x.chave), ["rotina-ebd-parada"]);
});
