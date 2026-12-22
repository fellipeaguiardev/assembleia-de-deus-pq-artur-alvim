// Freios de quem já tem acesso (AUD-08, AUD-120): banco local, canal do vídeo,
// link lido pelo Gemini, assinatura do alerta e página do "Não fui eu". Sem rede.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";
import { canalNaPagina } from "../../api/_lib/aovivo.mjs";
import { linkValido, limparCampos } from "../../api/_lib/cartaz.mjs";
import { decidirAlerta, assinatura } from "../../api/_lib/rotina.mjs";

const CHAVE = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
const hex = (t) => createHash("sha256").update(t).digest("hex");
let db;
before(async () => {
  db = await montarBanco();
  await db.query("insert into private.rotina_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(CHAVE)]);
});
after(() => db?.close());
const usa = async (acao, intervalo, porDia, chave = CHAVE) =>
  (await db.query("select public.rotina_uso_ok($1, $2, $3, $4) r", [chave, acao, intervalo, porDia])).rows[0].r;

test("AUD-120: botão do painel — 1 por minuto", async () => {
  assert.equal(await usa("botao-resumo", 60, 20), true);
  assert.equal(await usa("botao-resumo", 60, 20), false, "segundo clique no mesmo minuto");
  assert.equal(await usa("botao-alerta", 60, 20), true, "outra ação não é afetada");
  await db.exec("update private.rotina_uso set em = em - interval '2 minutes' where acao = 'botao-resumo'");
  assert.equal(await usa("botao-resumo", 60, 20), true, "depois de 1 minuto, pode");
});

test("AUD-08 / N-10: programa da pregação — até 20 vídeos analisados por dia", async () => {
  for (let i = 0; i < 20; i++) assert.equal(await usa("gemini-programa", 0, 20), true, `vídeo ${i + 1}`);
  assert.equal(await usa("gemini-programa", 0, 20), false);
});

test("N-10: painel com culto em 3 partes — o 1º uso respeita o minuto, os outros só contam no dia", async () => {
  assert.equal(await usa("gemini-painel", 60, 20), true);
  assert.equal(await usa("gemini-painel", 0, 20), true, "Parte 2 no mesmo pedido");
  assert.equal(await usa("gemini-painel", 0, 20), true, "Parte 3 no mesmo pedido");
  assert.equal(await usa("gemini-painel", 60, 20), false, "outro pedido no mesmo minuto");
});

test("AUD-120: resumo pelo cron entregue duas vezes sai uma vez só", async () => {
  assert.equal(await usa("cron-resumo", 6 * 3600, 1), true);
  assert.equal(await usa("cron-resumo", 6 * 3600, 1), false);
});

test("freio: chave errada e nome de ação estranho são recusados", async () => {
  await assert.rejects(usa("botao-x", 60, 1, "chave-errada-mas-com-mais-de-32-caracteres!!"), /ROTINA_CHAVE/);
  await assert.rejects(usa("Botão; drop", 60, 1), /ROTINA_ACAO/);
  const { rows } = await db.query("select has_table_privilege('anon', 'private.rotina_uso', 'select') t");
  assert.equal(rows[0].t, false);
});

test("AUD-08: regra do Storage do programa da pregação exige .mp3", async () => {
  const { rows } = await db.query("select with_check from pg_policies where schemaname = 'storage' and policyname = 'Programa da pregação envia o áudio'");
  assert.match(rows[0].with_check, /mp3/);
});

test("AUD-08: canal do vídeo — só o do próprio vídeo, nunca o de um recomendado", () => {
  const igreja = "UCabcdefghijklmnopqrstuv";
  const outro = "UCzzzzzzzzzzzzzzzzzzzzzz";
  assert.equal(canalNaPagina(`<meta itemprop="channelId" content="${igreja}">`, "abcdefghijk"), igreja);
  const player = `var ytInitialPlayerResponse = {"videoDetails":{"videoId":"abcdefghijk","title":"Culto {domingo}","channelId":"${igreja}"}};`;
  assert.equal(canalNaPagina(player, "abcdefghijk"), igreja);
  // página cortada para robôs ou outro vídeo no bloco: sem resposta (não recusa)
  assert.equal(canalNaPagina(`{"videoDetails":{"videoId":"zzzzzzzzzzz","channelId":"${outro}"}}`, "abcdefghijk"), null);
  assert.equal(canalNaPagina("<html>confirme que você não é um robô</html>", "abcdefghijk"), null);
});

test("AUD-120: link lido pelo Gemini só https, e link de fora pede conferência", () => {
  assert.equal(linkValido("http://exemplo.com.br/inscricao"), "https://exemplo.com.br/inscricao");
  assert.equal(linkValido("javascript:alert(1)"), "");
  assert.equal(linkValido("ftp://exemplo.com"), "");
  const fora = limparCampos({ nome: "Congresso", link: "http://phishing.example/pix" }, "2026-12-18");
  assert.equal(fora.link, "https://phishing.example/pix");
  assert.ok(fora.avisos.some((a) => /Confira o link.*phishing\.example/.test(a)), fora.avisos.join(" | "));
  const zap = limparCampos({ nome: "Congresso", link: "https://wa.me/5511999998888" }, "2026-12-18");
  assert.ok(!zap.avisos.some((a) => /Confira o link/.test(a)));
});

test("AUD-120: assinatura do alerta guardada como hash (não passa de 500 letras)", () => {
  const lista = Array.from({ length: 40 }, (_, i) => ({ chave: `ebd-revista-numero-${i}-falta` }));
  const d = decidirAlerta(lista, null);
  assert.equal(d.enviar, true);
  assert.match(d.sig, /^[0-9a-f]{64}$/);
  const amanha = new Date(Date.now() + 864e5);
  assert.equal(decidirAlerta(lista, { detalhe: d.sig, em: new Date().toISOString() }, amanha).enviar, false, "mesma lista no dia seguinte: não repete");
  // registro antigo (a lista em texto) ainda vale
  const curta = [{ chave: "youtube" }];
  assert.equal(decidirAlerta(curta, { detalhe: assinatura(curta), em: new Date().toISOString() }).enviar, false);
  // tudo resolvido
  assert.deepEqual(decidirAlerta([], { detalhe: d.sig, em: new Date().toISOString() }), { enviar: true, resolvido: true, sig: "" });
});

test("AUD-120: vindo de \"Não fui eu\", a página mostra só o bloquear", async () => {
  process.env.ADMIN_ACCESS_TOKEN = "chave-de-teste-do-painel-com-mais-de-32-caracteres";
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, status: "pendente", email: "admin@exemplo.invalid", info: {} }), { status: 200 });
  try {
    const { GET } = await import("../../api/admin-aprovar.mjs");
    const t = "a".repeat(43);
    const negar = await (await GET(new Request(`https://x.test/api/admin-aprovar?t=${t}&acao=negar`))).text();
    assert.ok(negar.includes('value="negar"') && !negar.includes('value="liberar"'));
    assert.ok(negar.includes("Foi engano?"));
    const normal = await (await GET(new Request(`https://x.test/api/admin-aprovar?t=${t}`))).text();
    assert.ok(normal.includes('value="negar"') && normal.includes('value="liberar"'));
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("N-16: depois do \"Não fui eu\", a página conta as outras entradas encerradas; liberar na trava explica", async () => {
  process.env.ADMIN_ACCESS_TOKEN = "chave-de-teste-do-painel-com-mais-de-32-caracteres";
  const fetchOriginal = globalThis.fetch;
  let resposta;
  globalThis.fetch = async () => new Response(JSON.stringify(resposta), { status: 200 });
  const enviar = async (acao) => {
    const { POST } = await import("../../api/admin-aprovar.mjs");
    const corpo = `t=${"a".repeat(43)}&acao=${acao}`;
    return (await POST(new Request("https://x.test/api/admin-aprovar", { method: "POST", body: corpo }))).text();
  };
  try {
    resposta = { ok: true, status: "negado", email: "admin@exemplo.invalid", encerradas: 2 };
    assert.match(await enviar("negar"), /Outras 2 entradas desta conta que estavam abertas também foram encerradas/);
    resposta = { ok: true, status: "negado", email: "admin@exemplo.invalid", encerradas: 0 };
    assert.doesNotMatch(await enviar("negar"), /também foi encerrada|também foram encerradas/);
    resposta = { ok: false, motivo: "bloqueado" };
    assert.match(await enviar("liberar"), /Conta travada/);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

// Rotas de api/rotina com o banco, o YouTube e o Gemini de mentira.
async function comFetch(responder, fn) {
  const original = globalThis.fetch;
  const chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    chamadas.push(u);
    const r = await responder(u, opts);
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
  };
  try {
    return await fn(chamadas);
  } finally {
    globalThis.fetch = original;
  }
}
const IGREJA = "UCabcdefghijklmnopqrstuv";

test("AUD-120: segundo clique em \"Enviar resumo agora\" no mesmo minuto → 429, sem e-mail", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  const { POST } = await import("../../api/rotina/[tarefa].mjs");
  await comFetch(
    (u) => (u.includes("/rpc/is_site_admin") ? true : u.includes("/rpc/rotina_uso_ok") ? false : new Response("inesperado", { status: 500 })),
    async (chamadas) => {
      const r = await POST(new Request("https://x.test/api/rotina/resumo", { method: "POST", headers: { authorization: "Bearer jwt-de-teste" } }));
      assert.equal(r.status, 429);
      assert.match((await r.json()).error, /1 minuto/);
      assert.ok(!chamadas.some((u) => u.includes("resend") || u.includes("rotina_painel")));
    },
  );
});

test("AUD-08: programa pedindo análise de vídeo de outro canal → 403, sem Gemini", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  process.env.GEMINI_API_KEY = "teste";
  const { POST } = await import("../../api/rotina/[tarefa].mjs");
  await comFetch(
    (u) => {
      if (u.includes("/rpc/pregacao_chave_ok")) return true;
      if (u.includes("/rest/v1/settings")) return [{ canal: IGREJA }];
      if (u.startsWith("https://www.youtube.com/watch")) return new Response('<meta itemprop="channelId" content="UCzzzzzzzzzzzzzzzzzzzzzz">');
      return new Response("inesperado", { status: 500 });
    },
    async (chamadas) => {
      const r = await POST(new Request("https://x.test/api/rotina/pregacao", { method: "POST", headers: { authorization: "Bearer preg_teste" }, body: JSON.stringify({ acao: "analisar", video: "abcdefghijk" }) }));
      assert.equal(r.status, 403);
      assert.ok(!chamadas.some((u) => u.includes("generativelanguage")));
    },
  );
});

test("AUD-08: programa no limite do dia → 429 com \"limite\" (o programa para e tenta amanhã)", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  const { POST } = await import("../../api/rotina/[tarefa].mjs");
  await comFetch(
    (u) => {
      if (u.includes("/rpc/pregacao_chave_ok")) return true;
      if (u.includes("/rest/v1/settings")) return [{ canal: IGREJA }];
      if (u.startsWith("https://www.youtube.com/watch")) return new Response("<html>página cortada</html>");
      if (u.includes("/rpc/rotina_uso_ok")) return false;
      return new Response("inesperado", { status: 500 });
    },
    async (chamadas) => {
      const r = await POST(new Request("https://x.test/api/rotina/pregacao", { method: "POST", headers: { authorization: "Bearer preg_teste" }, body: JSON.stringify({ acao: "analisar", video: "abcdefghijk" }) }));
      assert.equal(r.status, 429);
      assert.match((await r.json()).error, /limite/);
      assert.ok(!chamadas.some((u) => u.includes("generativelanguage")));
    },
  );
});

test("N-10: o limite do programa conta vídeos: culto em 3 partes gasta 3; no 3º sem vaga → 429, sem Gemini", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  const { POST } = await import("../../api/rotina/[tarefa].mjs");
  const usos = [];
  await comFetch(
    (u, opts) => {
      if (u.includes("/rpc/pregacao_chave_ok")) return true;
      if (u.includes("/rest/v1/settings")) return [{ canal: IGREJA }];
      if (u.startsWith("https://www.youtube.com/watch")) return new Response("<html>página cortada</html>");
      if (u.includes("/rpc/rotina_uso_ok")) return usos.push(JSON.parse(opts.body)) < 3;
      return new Response("inesperado", { status: 500 });
    },
    async (chamadas) => {
      const corpo = { acao: "analisar", video: "aaaaaaaaaaa", videos: ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"] };
      const r = await POST(new Request("https://x.test/api/rotina/pregacao", { method: "POST", headers: { authorization: "Bearer preg_teste" }, body: JSON.stringify(corpo) }));
      assert.equal(r.status, 429);
      assert.equal(usos.length, 3);
      assert.ok(usos.every((x) => x.p_acao === "gemini-programa" && x.p_por_dia === 20));
      assert.ok(!chamadas.some((u) => u.includes("generativelanguage")));
    },
  );
});

test("N-10: painel com partes de cultos diferentes → 400, sem gastar o limite nem o Gemini", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  process.env.GEMINI_API_KEY = "teste";
  const { POST, partesDoMesmoCulto } = await import("../../api/rotina/[tarefa].mjs");
  const linhas = [{ youtube_id: "aaaaaaaaaaa", culto: "c1" }, { youtube_id: "bbbbbbbbbbb", culto: "c2" }];
  await comFetch(
    (u) => {
      if (u.includes("/rpc/is_site_admin")) return true;
      if (u.includes("/rest/v1/videos?")) return linhas;
      return new Response("inesperado", { status: 500 });
    },
    async (chamadas) => {
      const r = await POST(new Request("https://x.test/api/rotina/pregacao", { method: "POST", headers: { authorization: "Bearer jwt-de-teste" }, body: JSON.stringify({ video: "aaaaaaaaaaa", videos: ["aaaaaaaaaaa", "bbbbbbbbbbb"] }) }));
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, /mesmo culto/);
      assert.ok(!chamadas.some((u) => u.includes("rotina_uso_ok") || u.includes("generativelanguage")));
    },
  );
  const falso = (l) => async () => new Response(JSON.stringify(l));
  assert.equal(await partesDoMesmoCulto(["aaaaaaaaaaa"], falso([])), true, "um vídeo só não precisa conferir");
  assert.equal(await partesDoMesmoCulto(["aaaaaaaaaaa", "bbbbbbbbbbb"], falso([{ youtube_id: "aaaaaaaaaaa", culto: "c1" }, { youtube_id: "bbbbbbbbbbb", culto: "c1" }])), true);
  assert.equal(await partesDoMesmoCulto(["aaaaaaaaaaa", "bbbbbbbbbbb"], falso([{ youtube_id: "aaaaaaaaaaa", culto: "c1" }])), false, "parte que não está na tabela");
  assert.equal(await partesDoMesmoCulto(["aaaaaaaaaaa", "bbbbbbbbbbb"], falso([{ youtube_id: "aaaaaaaaaaa", culto: null }, { youtube_id: "bbbbbbbbbbb", culto: null }])), false, "sem culto");
});

test("N-11: no limite do dia, nenhuma consulta ao YouTube; com 3 partes, o canal da igreja é lido uma vez só", async () => {
  process.env.ROTINA_TOKEN = CHAVE;
  const { POST } = await import("../../api/rotina/[tarefa].mjs");
  const corpo = JSON.stringify({ acao: "analisar", video: "aaaaaaaaaaa", videos: ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"] });
  const pedir = () => POST(new Request("https://x.test/api/rotina/pregacao", { method: "POST", headers: { authorization: "Bearer preg_teste" }, body: corpo }));
  await comFetch(
    (u) => (u.includes("/rpc/pregacao_chave_ok") ? true : u.includes("/rpc/rotina_uso_ok") ? false : new Response("inesperado", { status: 500 })),
    async (chamadas) => {
      assert.equal((await pedir()).status, 429);
      assert.ok(!chamadas.some((u) => u.includes("youtube.com") || u.includes("/rest/v1/settings")));
    },
  );
  await comFetch(
    (u) => {
      if (u.includes("/rpc/pregacao_chave_ok") || u.includes("/rpc/rotina_uso_ok")) return true;
      if (u.includes("/rest/v1/settings")) return [{ canal: IGREJA }];
      if (u.startsWith("https://www.youtube.com/watch")) return new Response(u.includes("ccccccccccc") ? '<meta itemprop="channelId" content="UCzzzzzzzzzzzzzzzzzzzzzz">' : `<meta itemprop="channelId" content="${IGREJA}">`);
      return new Response("inesperado", { status: 500 });
    },
    async (chamadas) => {
      assert.equal((await pedir()).status, 403, "a Parte 3 é de outro canal");
      assert.equal(chamadas.filter((u) => u.includes("/rest/v1/settings")).length, 1);
      assert.equal(chamadas.filter((u) => u.startsWith("https://www.youtube.com/watch")).length, 3);
      assert.ok(!chamadas.some((u) => u.includes("generativelanguage")));
    },
  );
});
