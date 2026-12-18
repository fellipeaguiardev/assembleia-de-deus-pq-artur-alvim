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

test("AUD-64: erro de dentro do banco ou de outro serviço não volta ao painel", async () => {
  const { mensagemSegura } = await import("../../api/_lib/rotina.mjs");
  const deFora = Object.assign(new Error('rotina_painel: HTTP 400 {"message":"relation private.rotina_status does not exist"}'), { status: 400 });
  assert.equal(mensagemSegura(deFora), "Falhou. Veja os logs da Vercel.");
  assert.equal(mensagemSegura(new TypeError("fetch failed")), "Falhou. Veja os logs da Vercel.");
  const nosso = Object.assign(new Error("Falta RESEND_API_KEY na Vercel."), { status: 500 });
  assert.equal(mensagemSegura(nosso), "Falta RESEND_API_KEY na Vercel.");
});

test("AUD-64: recusa do Resend não traz o texto dele", async () => {
  const { enviarEmail } = await import("../../api/_lib/rotina.mjs");
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      enviarEmail({ to: ["a@exemplo.invalid"], subject: "x", html: "x", text: "x" }, { apiKey: "re_teste", fetchImpl: async () => new Response('{"message":"segredo interno"}', { status: 422 }) }),
      (e) => e.status === 502 && !e.message.includes("segredo") && /\(422\)/.test(e.message),
    );
  } finally {
    console.error = erroOriginal;
  }
});

test("AUD-73: e-mails da semana só com o primeiro nome e o livro (sem WhatsApp)", async () => {
  const { emailBiblioteca, emailResumo } = await import("../../api/_lib/rotina.mjs");
  const p = {
    hoje: "2026-12-14",
    pedidos_biblioteca: [{ nome: "Maria Silva", livro: "Livro 1" }],
    livros_atrasados: [{ livro: "Livro 2", leitor: "João Pereira Souza", telefone: "11988887777", vence: "2026-12-01" }],
    livros_vencendo: [{ livro: "Livro 3", leitor: "Ana Costa", telefone: "(11) 97777-6666", vence: "2026-12-16" }],
  };
  for (const e of [emailBiblioteca(p), emailResumo({ ...p, eventos: [], avisos: [] }, new Date("2026-12-14T12:00:00Z"))]) {
    const tudo = e.html + e.text + e.subject;
    assert.ok(!/98888|97777|wa\.me|Pereira|Souza|Costa|Silva/.test(tudo), "sem sobrenome nem telefone");
    assert.ok(tudo.includes("João") && tudo.includes("Ana") && tudo.includes("Livro 2"));
  }
});
