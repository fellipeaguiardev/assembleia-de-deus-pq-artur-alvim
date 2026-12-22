// Culto em várias partes (Fase 2), no banco local (PGlite):
//  - 20261221120000_culto_em_partes.sql: juntar/separar/ordem do painel e os
//    grupos automáticos do programa da pregação (pregacao_lives);
//  - 20261221130000_pregacao_trechos.sql: pregação em trechos, emendas e a
//    descrição do episódio;
//  - 20261221160000_videos_ordem_parte_oculta.sql: setas de ordem com parte oculta;
//  - 20261221170000_pregacao_lives_nunca_separa.sql: grupo menor não embaralha nem separa;
//  - 20261221180000_partes_ocultas.sql: live oculta não entra em culto nem vai ao Gemini.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { montarBanco } from "../banco/montar.mjs";

let db;
const CHAVE = randomBytes(32).toString("hex"); // chave de teste, só neste banco local
const URL_OK = (nome) => `https://rtludbkopxbhiwlwycid.supabase.co/storage/v1/object/public/images/${nome}`;

before(async () => {
  db = await montarBanco();
  await db.query("update private.pregacao_key set key_hash = $1 where id = 1", [createHash("sha256").update(CHAVE).digest("hex")]);
  // Só neste banco de teste: "é admin" = teste.admin ligado (o portão de verdade tem testes próprios).
  await db.exec("create or replace function public.is_site_admin() returns boolean language sql stable as $$ select current_setting('teste.admin', true) = '1' $$;");
});
after(() => db?.close());

const admin = (sim) => db.query("select set_config('teste.admin', $1, false)", [sim ? "1" : "0"]);
const id11 = (c) => c.repeat(11);
async function video(yt, { titulo = "Culto", data = "2026-12-20" } = {}) {
  return (await db.query("insert into public.videos (title, youtube_url, youtube_id, date, source) values ($1, $2, $3, $4, 'auto') returning id", [titulo, `https://www.youtube.com/watch?v=${yt}`, yt, data])).rows[0].id;
}
const partes = async (ids) =>
  (await db.query("select id, culto, parte, culto_manual from public.videos where id = any($1::uuid[]) order by parte nulls last, created_at", [ids])).rows;
const lives = (l, g = []) => db.query("select public.pregacao_lives($1, $2::jsonb, $3::jsonb) r", [CHAVE, JSON.stringify(l), JSON.stringify(g)]).then((r) => r.rows[0].r);

/* ---------- Painel: juntar, separar, ordem ---------- */
test("juntar: a live passa a ser a Parte 2 do culto da anterior; a 3ª vira a Parte 3", async () => {
  await admin(true);
  const [a, b, c] = [await video(id11("a")), await video(id11("b")), await video(id11("c"))];
  const culto = (await db.query("select public.videos_juntar($1, $2) c", [b, a])).rows[0].c;
  await db.query("select public.videos_juntar($1, $2)", [c, b]);
  const r = await partes([a, b, c]);
  assert.deepEqual(r.map((x) => [x.id, x.parte]), [[a, 1], [b, 2], [c, 3]]);
  assert.ok(r.every((x) => x.culto === culto && x.culto_manual), "mesmo culto, marcado como da equipe");
  // juntar de novo com o mesmo culto não muda nada
  await db.query("select public.videos_juntar($1, $2)", [c, a]);
  assert.deepEqual((await partes([a, b, c])).map((x) => x.parte), [1, 2, 3]);
});

test("ordem: troca a Parte 1 com a Parte 2 num update só; lista errada é recusada", async () => {
  await admin(true);
  const [a, b] = [await video(id11("d")), await video(id11("e"))];
  const culto = (await db.query("select public.videos_juntar($1, $2) c", [b, a])).rows[0].c;
  await db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [b, a]]);
  assert.deepEqual((await partes([a, b])).map((x) => x.id), [b, a]);
  await assert.rejects(db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [a]]), /VIDEOS_ORDEM/);
  await assert.rejects(db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [a, a]]), /VIDEOS_ORDEM/);
});

test("ordem com uma parte oculta (N-03): o painel manda só as visíveis; a oculta vai para o fim", async () => {
  await admin(true);
  const [a, b, c] = [await video(id11("A")), await video(id11("B")), await video(id11("C"))];
  const culto = (await db.query("select public.videos_juntar($1, $2) c", [b, a])).rows[0].c;
  await db.query("select public.videos_juntar($1, $2)", [c, b]);
  await db.query("update public.videos set hidden = true where id = $1", [b]); // "Ocultar do site" na Parte 2
  // o painel só vê a e c: c passa para a Parte 1
  await db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [c, a]]);
  assert.deepEqual((await partes([a, b, c])).map((x) => [x.id, x.parte]), [[c, 1], [a, 2], [b, 3]]);
  // a lista completa (com a oculta) continua valendo
  await db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [a, b, c]]);
  assert.deepEqual((await partes([a, b, c])).map((x) => x.id), [a, b, c]);
  // faltou uma visível, live de outro culto ou lista vazia: recusado
  const [x, y] = [await video(id11("D")), await video(id11("E"))];
  await db.query("select public.videos_juntar($1, $2)", [y, x]);
  await assert.rejects(db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [c]]), /VIDEOS_ORDEM/);
  await assert.rejects(db.query("select public.videos_ordem($1, $2::uuid[])", [culto, [c, a, x]]), /VIDEOS_ORDEM/);
  await assert.rejects(db.query("select public.videos_ordem($1, $2::uuid[])", [culto, []]), /VIDEOS_ORDEM/);
  assert.deepEqual((await partes([a, b, c])).map((x) => x.id), [a, b, c], "recusado não muda nada");
});

test("separar: as outras partes são renumeradas; culto que fica com uma live deixa de ser culto", async () => {
  await admin(true);
  const [a, b, c] = [await video(id11("f")), await video(id11("g")), await video(id11("h"))];
  await db.query("select public.videos_juntar($1, $2)", [b, a]);
  await db.query("select public.videos_juntar($1, $2)", [c, b]);
  await db.query("select public.videos_separar($1)", [b]);
  let r = await partes([a, b, c]);
  assert.deepEqual(r.map((x) => [x.id, x.parte]), [[a, 1], [c, 2], [b, null]]);
  await db.query("select public.videos_separar($1)", [c]);
  r = await partes([a, b, c]);
  assert.ok(r.every((x) => x.culto === null && x.parte === null), "nenhum culto sobrou");
  assert.ok(r.every((x) => x.culto_manual), "a regra automática não junta de novo");
});

test("no máximo 9 partes", async () => {
  await admin(true);
  const ids = [];
  for (const c of "ijklmnopq") ids.push(await video(id11(c)));
  for (let i = 1; i < 9; i++) await db.query("select public.videos_juntar($1, $2)", [ids[i], ids[i - 1]]);
  const decima = await video(id11("r"));
  await assert.rejects(db.query("select public.videos_juntar($1, $2)", [decima, ids[8]]), /VIDEOS_PARTES/);
});

test("quem não é admin não junta, e o visitante nem chama a função", async () => {
  const [a, b] = [await video(id11("s")), await video(id11("t"))];
  await admin(false);
  await assert.rejects(db.query("select public.videos_juntar($1, $2)", [b, a]), /Sem permissão/);
  await assert.rejects(db.query("select public.videos_separar($1)", [a]), /Sem permissão/);
  await db.exec("set role anon;");
  await assert.rejects(db.query("select public.videos_juntar($1, $2)", [b, a]), /permission denied/);
  await db.exec("reset role;");
});

/* ---------- Programa: horário e grupos automáticos ---------- */
test("pregacao_lives: grava o horário e junta pela regra; rodar de novo não muda nada", async () => {
  const [a, b] = [await video(id11("u")), await video(id11("v"))];
  const l = [
    { video: id11("u"), inicio_em: "2026-12-20T21:00:00Z", duracao: 3000 },
    { video: id11("v"), inicio_em: "2026-12-20T21:55:00Z", duracao: 4000 },
  ];
  assert.deepEqual(await lives(l, [[id11("u"), id11("v")]]), { gravadas: 2, agrupados: 1 });
  const r = await partes([a, b]);
  assert.deepEqual(r.map((x) => [x.id, x.parte, x.culto_manual]), [[a, 1, false], [b, 2, false]]);
  assert.deepEqual(await lives(l, [[id11("u"), id11("v")]]), { gravadas: 0, agrupados: 0 });
  const h = (await db.query("select duracao, inicio_em from public.videos where id = $1", [b])).rows[0];
  assert.equal(h.duracao, 4000);
  assert.equal(new Date(h.inicio_em).toISOString(), "2026-12-20T21:55:00.000Z");
});

test("pregacao_lives: não mexe no que a equipe juntou/separou, nem em live ainda não importada", async () => {
  await admin(true);
  const [a, b] = [await video(id11("w")), await video(id11("x"))];
  await db.query("select public.videos_juntar($1, $2)", [b, a]);
  await db.query("select public.videos_separar($1)", [b]);
  assert.equal((await lives([], [[id11("w"), id11("x")]])).agrupados, 0, "separado pela equipe fica separado");
  assert.equal((await lives([], [[id11("w"), id11("y")]])).agrupados, 0, "id11('y') não está na tabela");
});

test("pregacao_lives: grupo menor que o culto não embaralha nem separa (N-05, casos 50 a 52)", async () => {
  const yt = (c) => id11(c);
  const h = (c, ini, dur = 1800) => ({ video: yt(c), inicio_em: ini, duracao: dur });
  const ordem = async (c) =>
    (await db.query("select v2.youtube_id from public.videos v1 join public.videos v2 on v2.culto = v1.culto where v1.youtube_id = $1 order by v2.parte", [yt(c)])).rows.map((r) => r.youtube_id[0]);
  // caso 52: culto [F,G,H]; a equipe baixou a janela e chega o grupo [G,H] → a ordem não muda
  for (const c of "FGH") await video(yt(c));
  const fgh = [h("F", "2026-12-20T20:00:00Z"), h("G", "2026-12-20T21:10:00Z"), h("H", "2026-12-20T21:45:00Z")];
  assert.equal((await lives(fgh, [[yt("F"), yt("G"), yt("H")]])).agrupados, 1);
  assert.deepEqual(await ordem("F"), ["F", "G", "H"]);
  assert.deepEqual(await lives([], [[yt("G"), yt("H")]]), { gravadas: 0, agrupados: 0 }, "já está assim: não conta");
  assert.deepEqual(await ordem("F"), ["F", "G", "H"]);
  // caso 50: grupo [I,J] com J já no culto [J,K] → [I,J,K] (ninguém fica solto)
  for (const c of "IJK") await video(yt(c));
  await lives([h("I", "2026-12-13T19:00:00Z"), h("J", "2026-12-13T19:40:00Z"), h("K", "2026-12-13T20:20:00Z")], [[yt("J"), yt("K")]]);
  assert.deepEqual(await ordem("J"), ["J", "K"]);
  assert.equal((await lives([], [[yt("I"), yt("J")]])).agrupados, 1);
  assert.deepEqual(await ordem("K"), ["I", "J", "K"]);
  // caso 51: grupo [M,N] com M já no culto [L,M] → L continua Parte 1
  for (const c of "LMN") await video(yt(c));
  await lives([h("L", "2026-12-06T19:00:00Z"), h("M", "2026-12-06T19:40:00Z"), h("N", "2026-12-06T20:20:00Z")], [[yt("L"), yt("M")]]);
  assert.equal((await lives([], [[yt("M"), yt("N")]])).agrupados, 1);
  assert.deepEqual(await ordem("N"), ["L", "M", "N"]);
  const r = (await db.query("select count(distinct culto) c, bool_or(culto_manual) m from public.videos where youtube_id = any($1)", [[yt("L"), yt("M"), yt("N")]])).rows[0];
  assert.equal(Number(r.c), 1, "um culto só");
  assert.equal(r.m, false, "continua automático");
});

test("live oculta no site (N-23): o programa vê marcada, o grupo não a junta, o painel não junta e a que já estava fica no fim", async () => {
  const yt = (c) => id11(c);
  const h = (c, ini) => ({ video: yt(c), inicio_em: ini, duracao: 1800 });
  const ordem = async (c) =>
    (await db.query("select v2.youtube_id from public.videos v1 join public.videos v2 on v2.culto = v1.culto where v1.youtube_id = $1 order by v2.parte", [yt(c)])).rows.map((r) => r.youtube_id[0]);
  const [o, p] = [await video(yt("O"), { data: new Date().toISOString().slice(0, 10) }), await video(yt("P"), { data: new Date().toISOString().slice(0, 10) })];
  await db.query("update public.videos set hidden = true where id = $1", [p]);
  // pregacao_estado manda a oculta, marcada
  const est = (await db.query("select public.pregacao_estado($1) e", [CHAVE])).rows[0].e;
  const doEstado = (c) => est.lives.find((l) => l.video === yt(c));
  assert.equal(doEstado("O")?.oculta, false);
  assert.equal(doEstado("P")?.oculta, true);
  // grupo com a oculta: não junta
  assert.equal((await lives([h("O", "2026-12-21T20:00:00Z"), h("P", "2026-12-21T20:40:00Z")], [[yt("O"), yt("P")]])).agrupados, 0);
  assert.deepEqual(await ordem("O"), []);
  // painel: juntar com oculta é recusado
  await admin(true);
  await assert.rejects(db.query("select public.videos_juntar($1, $2)", [p, o]), /VIDEOS_OCULTO/);
  // culto [Q,R] (automático); R fica oculta; chega o grupo [Q,S] → Q, S e a oculta R no fim
  for (const c of "QRS") await video(yt(c));
  await lives([h("Q", "2026-12-14T19:00:00Z"), h("R", "2026-12-14T19:40:00Z"), h("S", "2026-12-14T20:20:00Z")], [[yt("Q"), yt("R")]]);
  await db.query("update public.videos set hidden = true where youtube_id = $1", [yt("R")]);
  assert.equal((await lives([], [[yt("Q"), yt("S")]])).agrupados, 1);
  assert.deepEqual(await ordem("Q"), ["Q", "S", "R"]);
  assert.equal((await lives([], [[yt("Q"), yt("S")]])).agrupados, 0, "rodar de novo não muda nada");
});

test("pregacao_lives: confere a chave e recusa dados estranhos", async () => {
  await assert.rejects(db.query("select public.pregacao_lives('x', '[]'::jsonb, '[]'::jsonb)"), /PREGACAO_CHAVE/);
  await assert.rejects(lives([{ video: "curto", inicio_em: "2026-12-20T21:00:00Z", duracao: 1 }]), /PREGACAO_LIVES/);
  await assert.rejects(lives([{ video: id11("u"), inicio_em: "2026-12-20T21:00:00Z", duracao: -5 }]), /PREGACAO_LIVES/);
  await assert.rejects(lives([], [[id11("u")]]), /PREGACAO_GRUPO/, "grupo de uma live só");
  await assert.rejects(lives([], [[id11("u"), id11("u")]]), /PREGACAO_GRUPO/, "repetida");
  await assert.rejects(lives([], [[id11("u"), "x'; drop--"]]), /PREGACAO_GRUPO/);
});

test("pregacao_lives: horário obrigatório e possível; o que já estava gravado não é apagado (N-15)", async () => {
  const yt = id11("T");
  await video(yt);
  await lives([{ video: yt, inicio_em: "2026-12-20T21:00:00.000Z", duracao: 3600 }]);
  for (const inicio_em of ["infinity", "200000-01-01T00:00:00Z", "2019-12-31T23:59:00Z", "2099-01-01T00:00:00Z", "", null, "2026-13-40T99:00:00Z"]) {
    await assert.rejects(lives([{ video: yt, inicio_em, duracao: 3600 }]), /PREGACAO_LIVES/, String(inicio_em));
  }
  await assert.rejects(lives([{ video: yt, duracao: 3600 }]), /PREGACAO_LIVES/, "sem horário");
  const h = (await db.query("select inicio_em from public.videos where youtube_id = $1", [yt])).rows[0];
  assert.equal(new Date(h.inicio_em).toISOString(), "2026-12-20T21:00:00.000Z", "o horário certo continua lá");
});

/* ---------- Pregação em trechos ---------- */
const salvar = (video, dados) => db.query("select public.pregacao_salvar($1, $2, $3::jsonb) s", [CHAVE, video, JSON.stringify(dados)]).then((r) => r.rows[0].s);
const P1 = id11("1");
const P2 = id11("2");
const P3 = id11("3");

test("pregação que caiu no meio: um registro só (na Parte 1), com os trechos; a Parte 2 fica 'conhecida'", async () => {
  const s = await salvar(P1, {
    titulo: "Culto da Família", culto_em: "2026-12-20T21:00:00Z", confianca: "alta", tema: "Fé", pregador: "Pr. Fulano",
    partes: [P1, P2, P3],
    trechos: [{ video: P1, inicio: 3600, fim: null }, { video: P2, inicio: 15, fim: 1500 }],
  });
  assert.equal(s, "fila");
  const p = (await db.query("select inicio, fim, trechos, partes from public.pregacoes where video_id = $1", [P1])).rows[0];
  assert.equal(p.inicio, 3600, "inicio repete o do 1º trecho");
  assert.equal(p.fim, null);
  assert.deepEqual(p.partes, [P1, P2, P3]);
  const estado = (await db.query("select public.pregacao_estado($1) e", [CHAVE])).rows[0].e;
  for (const v of [P1, P2, P3]) assert.ok(estado.conhecidos.includes(v), `${v} conhecido`);
  assert.ok(Array.isArray(estado.lives));
});

test("trechos inválidos são recusados (pela função e pela regra da tabela)", async () => {
  const base = { confianca: "alta", partes: [id11("4"), id11("5")] };
  const v = id11("4");
  await assert.rejects(salvar(v, { ...base, trechos: [{ video: v, inicio: 100, fim: 50 }] }), /PREGACAO_TRECHOS/, "fim antes do início");
  await assert.rejects(salvar(v, { ...base, trechos: [{ video: v, inicio: 100, fim: 500 }, { video: v, inicio: 400, fim: 900 }] }), /PREGACAO_TRECHOS/, "sobrepostos");
  await assert.rejects(salvar(v, { ...base, trechos: [{ video: v, inicio: -1 }] }), /PREGACAO_TRECHOS/, "tempo negativo");
  await assert.rejects(salvar(v, { ...base, trechos: [{ video: v, inicio: 1, x: 1 }] }), /PREGACAO_TRECHOS/, "campo estranho");
  await assert.rejects(salvar(v, { ...base, trechos: [{ video: id11("9"), inicio: 1 }] }), /PREGACAO_TRECHOS/, "vídeo fora das partes");
  await assert.rejects(salvar(id11("5"), { ...base }), /PREGACAO_PARTES/, "a linha é da Parte 1");
  await assert.rejects(
    db.query("insert into public.pregacoes (video_id, trechos) values ($1, $2::jsonb)", [id11("6"), JSON.stringify([{ video: "curto", inicio: 1 }])]),
    /pregacoes_trechos_check/,
  );
});

test("pregação toda na Parte 2: o link do episódio vai para a Parte 2; publicar grava as emendas", async () => {
  const [A, B] = [id11("7"), id11("8")];
  await salvar(A, { titulo: "Culto Público", confianca: "media", partes: [A, B], trechos: [{ video: B, inicio: 30, fim: 2400 }] });
  const nome = (await db.query("select public.pregacao_vale($1, $2) n", [CHAVE, A])).rows[0].n;
  await db.query("select public.pregacao_publicar($1, $2, $3, $4, $5::int[])", [CHAVE, A, nome, URL_OK(nome), []]);
  const ep = (await db.query("select e.youtube_url, e.description from public.podcasts e join public.pregacoes p on p.episodio = e.id where p.video_id = $1", [A])).rows[0];
  assert.equal(ep.youtube_url, `https://www.youtube.com/watch?v=${B}&t=30s`);
  assert.match(ep.description, /em 2 partes:\nParte 1: https:\/\/www\.youtube\.com\/watch\?v=7{11}\nParte 2: https:\/\/www\.youtube\.com\/watch\?v=8{11}/);
  assert.doesNotMatch(ep.description, /caiu durante a pregação/, "a pregação não foi partida");
});

test("pregação juntada: a descrição avisa e as emendas ficam gravadas; o programa antigo (4 argumentos) também publica", async () => {
  const nome = (await db.query("select public.pregacao_vale($1, $2) n", [CHAVE, P1])).rows[0].n;
  await assert.rejects(db.query("select public.pregacao_publicar($1, $2, $3, $4, $5::int[])", [CHAVE, P1, nome, URL_OK(nome), [-3]]), /PREGACAO_EMENDAS/);
  await db.query("select public.pregacao_publicar($1, $2, $3, $4, $5::int[])", [CHAVE, P1, nome, URL_OK(nome), [1420]]);
  const p = (await db.query("select p.emendas, e.description, e.youtube_url from public.pregacoes p join public.podcasts e on e.id = p.episodio where p.video_id = $1", [P1])).rows[0];
  assert.deepEqual(p.emendas, [1420]);
  assert.match(p.description, /caiu durante a pregação: este áudio junta as 2 partes/);
  assert.match(p.description, /em 3 partes:/);
  assert.equal(p.youtube_url, `https://www.youtube.com/watch?v=${P1}&t=3600s`);

  // pregação comum, chamada como o rodar.mjs de antes (sem p_emendas)
  const C = id11("0");
  await db.query("insert into public.pregacoes (video_id, titulo, culto_em, inicio, status) values ($1, 'Culto', now(), 60, 'fila')", [C]);
  const n2 = (await db.query("select public.pregacao_vale($1, $2) n", [CHAVE, C])).rows[0].n;
  await db.query("select public.pregacao_publicar(p_key => $1, p_video => $2, p_arquivo => $3, p_audio_url => $4)", [CHAVE, C, n2, URL_OK(n2)]);
  const c = (await db.query("select p.status, p.emendas, e.description from public.pregacoes p join public.podcasts e on e.id = p.episodio where p.video_id = $1", [C])).rows[0];
  assert.equal(c.status, "pronta");
  assert.deepEqual(c.emendas, []);
  assert.match(c.description, /Culto completo no YouTube: https:\/\/www\.youtube\.com\/watch\?v=0{11}$/, "igual a antes");
});

/* ---------- Cultos antigos (20261221140000_cultos_antigos_em_partes.sql) ---------- */
test("cultos antigos: junta os 6 cultos em ordem, grava o horário, não mexe no que a equipe fez e rodar de novo não muda nada", async () => {
  const { rodarArquivo } = await import("../banco/montar.mjs");
  const ids = ["5z8WUh4pgHI", "94q-d2GKV6s", "PZ6eBjUh9LI", "RgoArAjQcb8", "6b0NVHT8PvI", "LSWLnkD5-4A", "HYymAK-f9-c", "xSArM4ue5Mk", "CVr-zuvT1_4", "Mj3xEtBfgHw", "HRHSC_9eY1E", "PCCzBn90RMk", "j6URM09GBEY", "w2W1-bAcTuE", "mHKDPJpjGBk", "gwUIw9BZJGI"];
  for (const yt of ids) await video(yt);
  // a equipe já separou o de 24/09 no painel: o arquivo não mexe nele
  await db.query("update public.videos set culto_manual = true where youtube_id = 'PZ6eBjUh9LI'");
  await rodarArquivo(db, "20261221140000_cultos_antigos_em_partes.sql");
  const grupo = async (yt) => (await db.query("select v2.youtube_id, v2.parte from public.videos v1 join public.videos v2 on v2.culto = v1.culto where v1.youtube_id = $1 order by v2.parte", [yt])).rows.map((r) => r.youtube_id);
  assert.deepEqual(await grupo("CVr-zuvT1_4"), ["HYymAK-f9-c", "xSArM4ue5Mk", "CVr-zuvT1_4"]);
  assert.deepEqual(await grupo("HRHSC_9eY1E"), ["Mj3xEtBfgHw", "HRHSC_9eY1E"]);
  assert.deepEqual(await grupo("w2W1-bAcTuE"), ["PCCzBn90RMk", "j6URM09GBEY", "w2W1-bAcTuE"]);
  assert.deepEqual(await grupo("RgoArAjQcb8"), [], "24/09 ficou como a equipe deixou");
  assert.deepEqual(await grupo("gwUIw9BZJGI"), [], "Ceia de manhã e culto à noite: separados");
  const h = (await db.query("select inicio_em, duracao, culto_manual from public.videos where youtube_id = 'HRHSC_9eY1E'")).rows[0];
  assert.ok(h.inicio_em && h.duracao > 0);
  assert.equal(h.culto_manual, false, "fica como juntado automaticamente");
  const antes = (await db.query("select youtube_id, culto, parte, inicio_em, duracao from public.videos order by youtube_id")).rows;
  await rodarArquivo(db, "20261221140000_cultos_antigos_em_partes.sql");
  const depois = (await db.query("select youtube_id, culto, parte, inicio_em, duracao from public.videos order by youtube_id")).rows;
  assert.deepEqual(depois, antes);
});

/* ---------- Painel: gravar em pregacoes como o admin logado ----------
   A regra pregacoes_trechos_check chama private.pregacao_trechos_ok em toda gravação;
   sem EXECUTE para authenticated, o painel não gravava nada (2ª auditoria, R8-01).
   Os outros testes rodam como dono do banco e não pegavam isso. */
test("painel (admin logado) grava em pregacoes, com e sem trechos; trecho inválido é recusado", async () => {
  const [v, w] = [id11("w"), id11("x")];
  await admin(true);
  await db.exec("set role authenticated;");
  try {
    await db.query("insert into public.pregacoes (video_id, titulo, status, inicio) values ($1, 'Teste', 'fila', 100)", [v]);
    await db.query("update public.pregacoes set pregador = 'Pr. Teste' where video_id = $1", [v]);
    await db.query("update public.pregacoes set trechos = $2::jsonb, partes = $3 where video_id = $1", [
      v,
      JSON.stringify([
        { video: v, inicio: 100, fim: null },
        { video: w, inicio: 0, fim: 600 },
      ]),
      [v, w],
    ]);
    await assert.rejects(db.query(`update public.pregacoes set trechos = '[{"video":"curto","inicio":1}]'::jsonb where video_id = $1`, [v]), /pregacoes_trechos_check/);
    const { rows } = await db.query("select pregador, jsonb_array_length(trechos) n from public.pregacoes where video_id = $1", [v]);
    assert.deepEqual(rows[0], { pregador: "Pr. Teste", n: 2 });
  } finally {
    await db.exec("reset role;");
  }
});
