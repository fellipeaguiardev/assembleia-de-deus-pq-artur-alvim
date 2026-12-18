// Quem vigia as rotinas (api/_lib/rotina.mjs): EBD na virada do trimestre (AUD-24),
// avisos que anotam a si mesmos (AUD-25), pregações paradas (AUD-26), YouTube e
// "Ao vivo" (AUD-83, AUD-84). Sem rede: só as funções puras.
import { test } from "node:test";
import assert from "node:assert/strict";
import { problemas, avaliarEbd, emailResumo, decidirAlerta } from "../../api/_lib/rotina.mjs";

const agora = new Date("2026-12-18T15:00:00Z"); // sexta
const ha = (h) => new Date(agora - h * 3600e3).toISOString();
const chaves = (p, quando = agora) => problemas(p, quando).map((x) => x.chave);

/* ---------- AUD-24: EBD ---------- */
test("AUD-24: erro em uma revista já é falha (antes só contava se tudo falhasse)", () => {
  const r = avaliarEbd([
    { slug: "adultos", year: 2026, quarter: 4, inserted: 0 },
    { slug: "jovens", year: 2026, quarter: 4, error: "sumário sem lições (o escola-ebd mudou a página?)" },
  ], "2026-12-18");
  assert.equal(r.ok, false);
  assert.match(r.detalhe, /jovens 4º\/2026: sumário sem lições/);
});

test("AUD-24: revista do próximo trimestre ainda não publicada é normal longe da virada", () => {
  // 1º domingo do 1º trimestre de 2027: 03/01. Em 18/12 faltam 16 dias.
  assert.deepEqual(avaliarEbd([{ slug: "adultos", year: 2027, quarter: 1, skipped: "revista do trimestre ainda não publicada no escola-ebd" }], "2026-12-18"), { ok: true, detalhe: "" });
});

test("AUD-24: perto da virada (7 dias antes até 14 depois), revista que não apareceu é falha", () => {
  const pulou = [{ slug: "adultos", year: 2027, quarter: 1, skipped: "revista do trimestre ainda não publicada no escola-ebd" }];
  for (const hoje of ["2026-12-27", "2027-01-03", "2027-01-17"]) {
    const r = avaliarEbd(pulou, hoje);
    assert.equal(r.ok, false, hoje);
    assert.match(r.detalhe, /a 1ª lição é em 03\/01/);
  }
  // no meio do trimestre (o sumário saiu do ar, mas as lições já estão no banco): não alarma
  assert.equal(avaliarEbd(pulou, "2027-02-20").ok, true);
});

test("AUD-24: revista marcada sem trimestre no domingo entra no alerta de quinta a sábado", () => {
  const p = { domingo: "2027-01-03", ebd_sem_trimestre: ["adultos"], ebd_revistas: [], ebd: [] };
  const l = problemas(p, agora);
  assert.deepEqual(l.map((x) => x.chave), ["ebd-adultos-sem-trimestre"]);
  assert.match(l[0].titulo, /EBD Adultos: nenhum trimestre cadastrado para domingo \(03\/01\)/);
  // segunda-feira: o alerta da EBD espera a quinta
  assert.deepEqual(chaves(p, new Date("2026-12-14T15:00:00Z")), []);
});

/* ---------- AUD-25: o aviso e o resumo também são vigiados ---------- */
test("AUD-25: aviso diário falhando 2 vezes (Resend fora) entra na lista", () => {
  const p = { rotinas: { alertas: { ok: false, falhas: 2, em: ha(2), detalhe: "O Resend recusou o e-mail (500)." } } };
  assert.deepEqual(chaves(p), ["rotina-alertas"]);
});

test("AUD-25: aviso diário que parou de rodar (mais de 50 h) e resumo parado há mais de 8 dias", () => {
  assert.deepEqual(chaves({ rotinas: { alertas: { ok: true, falhas: 0, em: ha(51) } } }), ["rotina-alertas-parada"]);
  // o resumo é semanal: 7 dias é normal
  assert.deepEqual(chaves({ rotinas: { resumo: { ok: true, falhas: 0, em: ha(24 * 7) } } }), []);
  assert.deepEqual(chaves({ rotinas: { resumo: { ok: true, falhas: 0, em: ha(24 * 8 + 1) } } }), ["rotina-resumo-parada"]);
});

test("AUD-25: a linha 'alerta' (assinatura) não vira um problema", () => {
  assert.deepEqual(chaves({ rotinas: { alerta: { ok: false, falhas: 9, em: ha(24 * 9), detalhe: "abc" } } }), []);
  // e decidirAlerta continua lendo a assinatura dela
  const lista = [{ chave: "rotina-alertas" }];
  const d = decidirAlerta(lista, null, agora);
  assert.equal(d.enviar, true);
  assert.equal(decidirAlerta(lista, { detalhe: d.sig, em: ha(1) }, agora).enviar, false);
});

/* ---------- AUD-26: pregação ---------- */
test("AUD-26: computador da pregação parado há mais de 3 dias já avisa", () => {
  assert.deepEqual(chaves({ rotinas: { pregacao: { ok: true, falhas: 0, em: ha(48) } } }), []);
  assert.deepEqual(chaves({ rotinas: { pregacao: { ok: true, falhas: 0, em: ha(73) } } }), ["rotina-pregacao-parada"]);
});

test("AUD-26: o resumo da semana lista as pregações esperando a equipe", () => {
  const p = {
    hoje: "2026-12-14", domingo: "2026-12-20",
    pregacoes_esperando: [
      { titulo: "Culto de quarta", culto_em: "2026-12-10T00:30:00Z", situacao: "conferir" }, // 21h30 de quarta (09/12) em Brasília
      { titulo: "Culto de domingo", culto_em: "2026-12-13T22:00:00Z", situacao: "rascunho" },
    ],
  };
  const e = emailResumo(p, new Date("2026-12-14T10:00:00Z"));
  assert.match(e.text, /2 pregação\(ões\) esperando a equipe/);
  assert.match(e.text, /Culto de quarta \(09\/12\): conferir onde está a pregação/);
  assert.match(e.text, /Culto de domingo \(13\/12\): pronta, esperando publicar/);
  assert.match(e.html, /aba Vídeos/);
  assert.match(e.subject, /1 item pede atenção/);
});

/* ---------- AUD-84 / AUD-83: YouTube e "Ao vivo" ---------- */
test("AUD-84: com a busca do YouTube funcionando, canal sem vídeo novo não é alarme", () => {
  const parado = { ultimo_video: ha(24 * 6) };
  assert.deepEqual(chaves(parado), ["youtube"], "sem a linha da busca, o aviso antigo continua");
  assert.deepEqual(chaves({ ...parado, rotinas: { youtube: { ok: true, falhas: 0, em: ha(0.2) } } }), []);
  // busca anotada há muito tempo: volta o aviso antigo e o de "parou de rodar"
  assert.deepEqual(chaves({ ...parado, rotinas: { youtube: { ok: true, falhas: 0, em: ha(60) } } }).sort(), ["rotina-youtube-parada", "youtube"]);
});

test("AUD-84: a busca do YouTube só avisa depois de 2 horas de falha (12 seguidas)", () => {
  assert.deepEqual(chaves({ rotinas: { youtube: { ok: false, falhas: 3, em: ha(0.1) } } }), []);
  assert.deepEqual(chaves({ rotinas: { youtube: { ok: false, falhas: 12, em: ha(0.1), detalhe: "Feed do YouTube respondeu 500" } } }), ["rotina-youtube"]);
});

test("AUD-83: 'Ao vivo' sem conseguir ler o YouTube 2 vezes avisa; dias sem ninguém no site, não", () => {
  assert.deepEqual(chaves({ rotinas: { aovivo: { ok: false, falhas: 2, em: ha(1), detalhe: "página sem dados" } } }), ["rotina-aovivo"]);
  assert.deepEqual(chaves({ rotinas: { aovivo: { ok: true, falhas: 0, em: ha(24 * 10) } } }), []);
});

/* ---------- AUD-25 de ponta a ponta: o cron anota mesmo quando o Resend falha ---------- */
async function comFetch(responder, fn) {
  const original = globalThis.fetch;
  const chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    chamadas.push({ u, corpo: opts.body ? JSON.parse(opts.body) : null });
    const r = await responder(u, opts);
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
  };
  try {
    return await fn(chamadas);
  } finally {
    globalThis.fetch = original;
  }
}

test("AUD-25: cron do aviso diário com o Resend fora → 502 e anota 'alertas' com falha", async () => {
  Object.assign(process.env, { CRON_SECRET: "segredo-do-cron-de-teste", ROTINA_TOKEN: "chave-de-teste-das-rotinas-com-mais-de-32-caracteres", RESEND_API_KEY: "re_teste", RESUMO_PARA: "equipe@exemplo.invalid" });
  const { GET } = await import("../../api/rotina/[tarefa].mjs");
  await comFetch(
    (u) => {
      if (u.endsWith("/rpc/rotina_painel")) return { rotinas: { ebd: { ok: false, falhas: 3, em: new Date().toISOString(), detalhe: "x" } } };
      if (u.includes("api.resend.com")) return new Response("fora do ar", { status: 500 });
      return null;
    },
    async (chamadas) => {
      const r = await GET(new Request("https://x.test/api/rotina/alertas", { headers: { authorization: "Bearer segredo-do-cron-de-teste" } }));
      assert.equal(r.status, 502);
      const anotou = chamadas.filter((c) => c.u.endsWith("/rpc/rotina_registrar")).map((c) => c.corpo);
      assert.deepEqual(anotou.map((c) => [c.p_tarefa, c.p_ok]), [["alertas", false]]);
      assert.match(anotou[0].p_detalhe, /Resend recusou/);
      assert.ok(!anotou[0].p_detalhe.includes("fora do ar"), "sem o texto do Resend");
    },
  );
  // dando certo: anota ok
  await comFetch(
    (u) => (u.endsWith("/rpc/rotina_painel") ? { rotinas: {} } : null),
    async (chamadas) => {
      const r = await GET(new Request("https://x.test/api/rotina/alertas", { headers: { authorization: "Bearer segredo-do-cron-de-teste" } }));
      assert.equal(r.status, 200);
      const anotou = chamadas.filter((c) => c.u.endsWith("/rpc/rotina_registrar")).map((c) => [c.corpo.p_tarefa, c.corpo.p_ok, c.corpo.p_detalhe]);
      assert.deepEqual(anotou, [["alertas", true, "nada a avisar"]]);
    },
  );
});
