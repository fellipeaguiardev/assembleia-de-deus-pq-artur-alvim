// Arquivamento das pregações (pregacao_arquivar_antigas, AUD-14) e endereço do áudio
// (pregacao_publicar, parte do AUD-08), no banco local.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";

let db;
const CHAVE = randomBytes(32).toString("hex"); // chave de teste, só neste banco local
const URL_OK = (nome) => `https://rtludbkopxbhiwlwycid.supabase.co/storage/v1/object/public/images/${nome}`;

before(async () => {
  db = await montarBanco();
  const hash = createHash("sha256").update(CHAVE).digest("hex");
  await db.query("update private.pregacao_key set key_hash = $1 where id = 1", [hash]);
});
after(() => db?.close());

const arquivar = async () => (await db.query("select public.pregacao_arquivar_antigas($1, 90) as r", [CHAVE])).rows[0].r;
const pregacao = async (v) => (await db.query("select status, episodio, arquivo, lixo from public.pregacoes where video_id = $1", [v])).rows[0];

// Pregação "pronta" com episódio no podcast; dias = idade do culto; numero = episode_number.
async function criar(video, { dias = 120, numero = 0, noPodcastHaDias = null } = {}) {
  const ep = (await db.query("insert into public.podcasts (title, episode_number, status) values ('Pregação', $1, 'Publicado') returning id", [numero])).rows[0].id;
  await db.query(
    `insert into public.pregacoes (video_id, titulo, culto_em, inicio, status, episodio, arquivo, no_podcast_desde)
     values ($1, 'Culto', now() - make_interval(days => $2), 60, 'pronta', $3, $4, $5)`,
    [video, dias, ep, `pregacoes/${video}-1.mp3`, noPodcastHaDias === null ? null : new Date(Date.now() - noPodcastHaDias * 864e5).toISOString()],
  );
  return ep;
}

test("AUD-14: pregação antiga sai do podcast e o MP3 vai para o lixo (como antes)", async () => {
  const ep = await criar("AAAAAAAAAAA");
  const r = await arquivar();
  assert.equal(r.antigas, 1);
  const p = await pregacao("AAAAAAAAAAA");
  assert.equal(p.status, "arquivada");
  assert.deepEqual(p.lixo, ["pregacoes/AAAAAAAAAAA-1.mp3"]);
  assert.equal((await db.query("select count(*)::int n from public.podcasts where id = $1", [ep])).rows[0].n, 0);
});

test("AUD-14: episódio numerado pela equipe continua no ar COM o áudio", async () => {
  const ep = await criar("BBBBBBBBBBB", { numero: 12 });
  const r = await arquivar();
  assert.equal(r.mantidas, 1);
  const p = await pregacao("BBBBBBBBBBB");
  assert.equal(p.status, "pronta");
  assert.equal(p.arquivo, "pregacoes/BBBBBBBBBBB-1.mp3", "o MP3 não vai para o lixo");
  assert.deepEqual(p.lixo, []);
  assert.equal(p.episodio, ep);
});

test("AUD-14: 'Gerar o áudio' de um culto antigo não é desfeito no dia seguinte", async () => {
  // culto de 200 dias, mas o áudio entrou no podcast ontem
  await criar("CCCCCCCCCCC", { dias: 200, noPodcastHaDias: 1 });
  await arquivar();
  assert.equal((await pregacao("CCCCCCCCCCC")).status, "pronta");
});

test("AUD-08: pregacao_publicar só aceita o Storage do próprio projeto e grava a data", async () => {
  await db.query("insert into public.pregacoes (video_id, titulo, culto_em, inicio, status) values ('DDDDDDDDDDD', 'Culto', now(), 60, 'fila')");
  const nome = (await db.query("select public.pregacao_vale($1, 'DDDDDDDDDDD') as n", [CHAVE])).rows[0].n;
  await assert.rejects(db.query("select public.pregacao_publicar($1, 'DDDDDDDDDDD', $2, $3)", [CHAVE, nome, `https://golpe.example.com/${nome}`]), /PREGACAO_URL/);
  // Storage de OUTRO projeto do Supabase também não (N-12)
  await assert.rejects(db.query("select public.pregacao_publicar($1, 'DDDDDDDDDDD', $2, $3)", [CHAVE, nome, `https://outroprojeto123.supabase.co/storage/v1/object/public/images/${nome}`]), /PREGACAO_URL/);
  await db.query("select public.pregacao_publicar($1, 'DDDDDDDDDDD', $2, $3)", [CHAVE, nome, URL_OK(nome)]);
  const p = (await db.query("select status, no_podcast_desde from public.pregacoes where video_id = 'DDDDDDDDDDD'")).rows[0];
  assert.equal(p.status, "pronta");
  assert.ok(p.no_podcast_desde, "grava quando entrou no podcast");
  const ep = (await db.query("select e.status from public.podcasts e join public.pregacoes p on p.episodio = e.id where p.video_id = 'DDDDDDDDDDD'")).rows[0];
  assert.equal(ep.status, "Rascunho", "continua entrando em rascunho (09/12)");
});
