// "Ao vivo" que quebra em silêncio (AUD-83) e o endpoint de saúde das rotinas
// (AUD-25), com o YouTube e o banco de mentira. Sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerStatus } from "../../api/_lib/aovivo.mjs";

const CANAL = "UCabcdefghijklmnopqrstuv";

test("AUD-83: página sem nenhum bloco de dados (tela de robô) → semDados", () => {
  const robo = "<html><body>Confirme que você não é um robô</body></html>";
  assert.deepEqual(lerStatus(robo, CANAL), { aoVivo: false, semDados: true });
  // página do canal (sem transmissão): tem ytInitialData, é normal
  const canal = `<script>var ytInitialData = {"contents":{"twoColumnBrowseResultsRenderer":{}}};</script>`;
  assert.deepEqual(lerStatus(canal, CANAL), { aoVivo: false });
});

async function comFetch(responder, fn) {
  const original = globalThis.fetch;
  const chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    chamadas.push({ u, corpo: opts.body ? JSON.parse(opts.body) : null });
    return responder(u, opts);
  };
  try {
    return await fn(chamadas);
  } finally {
    globalThis.fetch = original;
  }
}
const json = (x, status = 200) => new Response(JSON.stringify(x), { status });

test("AUD-83: leitura sem dados anota 'aovivo' com falha; a seguinte igual não grava de novo", async () => {
  process.env.ROTINA_TOKEN = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
  const { GET } = await import("../../api/dados.mjs?aovivo-1");
  await comFetch(
    (u) => (u.includes("/rest/v1/settings") ? json([{ canal: CANAL }]) : u.includes("youtube.com") ? new Response("<html>robô</html>") : json(null)),
    async (chamadas) => {
      const r = await GET(new Request("https://x.test/api/dados?o=ao-vivo"));
      assert.equal(r.status, 200);
      const corpo = await r.json();
      assert.equal(corpo.aoVivo, false);
      assert.equal(corpo.semDados, undefined, "o visitante não vê o detalhe");
      assert.match(r.headers.get("cache-control"), /s-maxage=30, stale-while-revalidate=15/);
      await GET(new Request("https://x.test/api/dados?o=ao-vivo"));
      const anotou = chamadas.filter((c) => c.u.endsWith("/rpc/rotina_registrar")).map((c) => [c.corpo.p_tarefa, c.corpo.p_ok]);
      assert.deepEqual(anotou, [["aovivo", false]], "uma vez só");
    },
  );
});

test("AUD-25: /api/dados?o=saude devolve só ok e horas, guardado 30 min", async () => {
  process.env.ROTINA_TOKEN = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
  const { GET } = await import("../../api/dados.mjs?saude-1");
  await comFetch(
    (u) => (u.endsWith("/rpc/rotina_saude") ? json({ alertas: { ok: true, horas: 5 } }) : json(null)),
    async (chamadas) => {
      const r = await GET(new Request("https://x.test/api/dados?o=saude"));
      assert.equal(r.status, 200);
      assert.deepEqual((await r.json()).rotinas, { alertas: { ok: true, horas: 5 } });
      assert.match(r.headers.get("cache-control"), /s-maxage=1800/);
      assert.equal(chamadas.length, 1);
    },
  );
  // banco fora: 503 curto, sem detalhe
  await comFetch(
    () => json({ message: "erro interno com detalhe" }, 500),
    async () => {
      const r = await GET(new Request("https://x.test/api/dados?o=saude"));
      assert.equal(r.status, 503);
      assert.deepEqual(await r.json(), { error: "indisponível" });
    },
  );
});
