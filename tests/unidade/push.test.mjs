// Notificações no celular: cifra (exemplo da RFC 8291), assinatura VAPID, endereços
// aceitos, funções do banco (PGlite) e os dois endereços do site. Nada sai para a internet.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash, createPublicKey, verify } from "node:crypto";
import { montarBanco, entrarNoPainel } from "../banco/montar.mjs";
import { chaves, cifrar, inscricaoValida, notificar, pedidoDoAparelho } from "../../api/_lib/push.mjs";

// Valores publicados no exemplo da RFC 8291 (não são a chave da igreja).
const UA_PUB = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";
const PRIV = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const insc = (n = 1, host = "fcm.googleapis.com") => ({ endpoint: `https://${host}/fcm/send/aparelho-${n}`, keys: { p256dh: UA_PUB, auth: AUTH } });
const mudo = async (fn) => {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await fn();
  } finally {
    Object.assign(console, { log, warn, error });
  }
};

test("cifra igual ao exemplo da RFC 8291", () => {
  const r = cifrar("When I grow up, I want to be a watermelon", { p256dh: UA_PUB, auth: AUTH }, { sal: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), privada: Buffer.from(PRIV, "base64url") });
  assert.equal(
    r.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("chave: pública certa, assinatura confere; chave estragada desliga", () => {
  const k = chaves(PRIV);
  assert.equal(k.publica, "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const p = Buffer.from(k.publica, "base64url");
  const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: p.subarray(1, 33).toString("base64url"), y: p.subarray(33).toString("base64url") } });
  assert.ok(verify("sha256", Buffer.from("oi"), { key, dsaEncoding: "ieee-p1363" }, k.assinar("oi")));
  for (const ruim of ["", "curta", "A".repeat(43), PRIV + "="]) assert.equal(chaves(ruim), null, ruim);
});

test("só aceita endereço dos serviços dos navegadores", () => {
  for (const h of ["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com", "wns2-bn3p.notify.windows.com"]) assert.ok(inscricaoValida(insc(1, h)), h);
  for (const h of ["exemplo.com", "fcm.googleapis.com.exemplo.com", "fcm.googleapis.com:8443", "a@fcm.googleapis.com", "127.0.0.1", "x.y.notify.windows.com"]) assert.equal(inscricaoValida(insc(1, h)), null, h);
  assert.equal(inscricaoValida({ ...insc(), endpoint: "http://fcm.googleapis.com/x" }), null);
  assert.equal(inscricaoValida({ ...insc(), keys: { p256dh: UA_PUB, auth: "curto" } }), null);
  assert.equal(inscricaoValida({ ...insc(), keys: { p256dh: AUTH, auth: AUTH } }), null);
  assert.equal(inscricaoValida(null), null);
});

/* ---------- Banco ---------- */
const ROTINA = "chave-de-teste-das-rotinas-com-mais-de-32-caracteres";
let db;
const chamar = async (fn, args) => {
  const nomes = Object.keys(args);
  await db.exec("set role anon");
  try {
    const r = await db.query(`select public.${fn}(${nomes.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`, Object.values(args));
    return r.rows[0].v;
  } finally {
    await db.exec("reset role");
  }
};
const quantas = async () => (await db.query("select count(*)::int n from private.push_inscricoes")).rows[0].n;
before(async () => {
  db = await montarBanco();
  const hash = createHash("sha256").update(ROTINA).digest("hex");
  await db.query("insert into private.rotina_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hash]);
});
after(() => db?.close());

test("banco: liga, avisa uma vez só, tira quem não existe mais e só o painel vê os números", async () => {
  const op = { rotina: ROTINA, chamar, k: chaves(PRIV) };
  const ligar = async (n, temas, mais = {}, host) => (await pedidoDoAparelho({ acao: "ligar", inscricao: insc(n, host), temas }, { ...op, ...mais })).status;
  assert.equal(await ligar(1, ["aovivo", "avisos", "lixo"]), 200);
  assert.equal(await ligar(2, ["avisos"]), 200);
  assert.equal(await ligar(3, ["avisos"]), 200);
  assert.equal(await ligar(3, ["aovivo"]), 200); // trocou a escolha: continua um aparelho só
  assert.equal(await quantas(), 3);
  assert.equal(await ligar(3, []), 400);
  assert.equal(await ligar(3, ["avisos"], {}, "exemplo.com"), 400);
  assert.equal(await ligar(3, ["avisos"], { k: null }), 503);

  const sair = await entrarNoPainel(db);
  assert.deepEqual((await db.query("select public.push_quantos() v")).rows[0].v, { avisos: 2, aovivo: 2 });
  await sair();
  await assert.rejects(chamar("push_quantos", {}), /permission denied/);
  await assert.rejects(chamar("push_reservar", { p_key: "errada", p_tema: "avisos", p_chave: "x" }), /ROTINA_CHAVE/);

  const pedidos = [];
  const fetchImpl = async (url, o) => {
    pedidos.push([url, o]);
    return new Response("", { status: url.endsWith("-3") ? 410 : 201 });
  };
  await mudo(async () => {
    const vivo = { tema: "aovivo", chave: "VIDEO1", titulo: "Ao vivo", texto: "Culto", url: "/videos" };
    assert.deepEqual(await notificar(vivo, { ...op, fetchImpl }), { total: 1, enviadas: 1, falhas: 0 });
    assert.equal(await notificar(vivo, { ...op, fetchImpl }), null, "o mesmo culto não avisa duas vezes");
    assert.equal(await notificar({ ...vivo, chave: "VIDEO2" }, { ...op, fetchImpl }), null, "live que caiu e voltou em 4 h");
    assert.equal(pedidos.length, 2);
    const aviso = { tema: "avisos", chave: "p1", titulo: "a", texto: "b" };
    assert.deepEqual(await notificar(aviso, { ...op, fetchImpl: async () => new Response("", { status: 500 }) }), { total: 2, enviadas: 0, falhas: 2 });
  });
  const { headers, body } = pedidos[0][1];
  assert.match(headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=B[\w-]+$/);
  const dados = JSON.parse(Buffer.from(headers.Authorization.split(".")[1], "base64url"));
  assert.equal(dados.aud, "https://fcm.googleapis.com");
  assert.ok(dados.exp * 1000 < Date.now() + 24 * 3600e3);
  assert.ok(!body.toString("latin1").includes("Culto"), "vai cifrado");
  assert.equal(await quantas(), 2); // o aparelho 3 respondeu 410
  assert.equal((await pedidoDoAparelho({ acao: "desligar", inscricao: insc(1) }, op)).status, 200);
  assert.equal(await quantas(), 1);
});

test("endereços: POST de outro site é recusado, e sem chave o site diz que está desligado", async () => {
  process.env.PUSH_CHAVE_PRIVADA = "";
  const { GET, POST } = await import("../../api/dados.mjs");
  const url = "https://site.teste/api/dados?o=push";
  assert.deepEqual(await (await GET(new Request(url))).json(), { chave: "" });
  const post = async (headers, body = "{}", u = url) => (await POST(new Request(u, { method: "POST", headers, body }))).status;
  const daqui = { origin: "https://site.teste" };
  assert.equal(await post({ origin: "https://outro.teste" }), 403);
  assert.equal(await post({}), 403);
  assert.equal(await post(daqui, "x".repeat(5000)), 413);
  assert.equal(await post(daqui, "{}", "https://site.teste/api/dados?o=outro"), 404);
  assert.equal(await post(daqui), 503);
});

test("sw.js: mostra a notificação e, ao tocar, só abre página do site (sem trocar a do painel)", async () => {
  const ouvintes = {};
  const mostradas = [];
  const idas = [];
  const aba = (url) => ({ url, focus: async () => {}, navigate: async (u) => idas.push(["troca", u]) });
  let abas = [];
  const self = {
    location: new URL("https://www.adbelemparquealvim.org.br/sw.js"),
    addEventListener: (t, fn) => (ouvintes[t] = fn),
    registration: { showNotification: async (t, o) => mostradas.push([t, o]) },
    clients: { matchAll: async () => abas, openWindow: async (u) => idas.push(["abre", u]) },
  };
  vm.runInNewContext(fs.readFileSync(new URL("../../sw.js", import.meta.url), "utf8"), { self, URL, console });
  const disparar = async (tipo, ev) => {
    let p;
    ouvintes[tipo]({ ...ev, waitUntil: (x) => (p = x) });
    await p;
  };
  await disparar("push", { data: { json: () => ({ titulo: "Oi", texto: "Culto", url: "/cultos", tag: "a" }) } });
  await disparar("push", { data: null }); // sem mensagem ainda mostra algo (regra dos navegadores)
  assert.equal(mostradas[0][0], "Oi");
  assert.equal(mostradas[0][1].body, "Culto");
  assert.match(mostradas[1][0], /AD Belém/);
  const tocar = (url) => disparar("notificationclick", { notification: { close() {}, data: { url } } });
  await tocar("/cultos");
  await tocar("https://outro.teste/x");
  abas = [aba("https://www.adbelemparquealvim.org.br/admin")];
  await tocar("/videos");
  abas.push(aba("https://www.adbelemparquealvim.org.br/ebd"));
  await tocar("/videos");
  const casa = "https://www.adbelemparquealvim.org.br";
  assert.deepEqual(idas, [["abre", `${casa}/cultos`], ["abre", casa], ["abre", `${casa}/videos`], ["troca", `${casa}/videos`]]);
});
