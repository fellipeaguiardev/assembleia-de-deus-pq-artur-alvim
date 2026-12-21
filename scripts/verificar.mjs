#!/usr/bin/env node
// ============================================================
// Checagem automática do repositório (roda no GitHub Actions a cada push
// e também no computador:  node scripts/verificar.mjs ).
//
//  1. Sintaxe: node --check em js/*.js, sw.js e api/**/*.mjs.
//  2. Arquivos citados: tudo que index.html, sw.js (lista SHELL) e
//     manifest.webmanifest carregam precisa existir no repositório, e
//     também os /js/… e /css/… citados no próprio JS (ex.: o painel,
//     carregado sob demanda por js/core.js). version.json fica de fora:
//     é gerado na publicação.
//  2b. Rotas: as páginas de ROUTE_BASES (js/compartilhado.js) e os "case"
//     do roteador (pageHTML em js/site.js) são as mesmas.
//  2d. Funções: no máximo 12 em api/ (limite do plano grátis da Vercel por
//     publicação; acima disso a Vercel recusa a publicação inteira).
//  2f. vendor/: o sha256 de cada arquivo bate com vendor/VERSIONS.txt.
//  2g. Ações: o site público sem onclick="…" inline; cada data-on… é entendido
//     por js/acoes.js e só chama funções declaradas (AUD-10).
//  2e. Colunas: as listas públicas (notícias, podcasts, vídeos) pedem ao banco
//     todas as colunas que o site usa (js/core.js e api/dados.mjs).
//  2c. Migrations: supabase/migrations/ só com nomes que o CLI do Supabase
//     aceita (14 dígitos + _nome.sql, versões sem repetir) e o baseline primeiro.
//  3. Segredos: chave secreta do Supabase (sb_secret_…), JWT com papel
//     service_role, "service_role" com valor, blocos -----BEGIN … e
//     arquivos .env no git.
//
// Sem dependências: só Node e git. Termina com código 1 se algo falhar.
// ============================================================
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const ESTE = relative(RAIZ, fileURLToPath(import.meta.url)).split(sep).join("/");
const falhas = [];
const falhar = (grupo, msg) => falhas.push(`[${grupo}] ${msg}`);
const ler = (arq) => readFileSync(join(RAIZ, arq), "utf8");

// ---------- 1) Sintaxe ----------
function listar(pasta, filtro) {
  const out = [];
  for (const nome of readdirSync(join(RAIZ, pasta))) {
    const rel = `${pasta}/${nome}`;
    if (statSync(join(RAIZ, rel)).isDirectory()) out.push(...listar(rel, filtro));
    else if (filtro(nome)) out.push(rel);
  }
  return out;
}
const paraChecar = [
  ...readdirSync(join(RAIZ, "js")).filter((n) => n.endsWith(".js")).map((n) => `js/${n}`),
  "sw.js",
  ...listar("api", (n) => n.endsWith(".mjs")),
];
for (const arq of paraChecar) {
  const r = spawnSync(process.execPath, ["--check", join(RAIZ, arq)], { encoding: "utf8" });
  if (r.status !== 0) falhar("sintaxe", `${arq}\n${(r.stderr || "").trim().split("\n").slice(0, 6).join("\n")}`);
}
console.log(`Sintaxe: ${paraChecar.length} arquivos conferidos.`);

// ---------- 2) Arquivos citados ----------
// Endereços do próprio site (absolutos) também contam, ex.: og:image.
const DOMINIOS = [/^https:\/\/(www\.)?adbelemparquealvim\.org\.br/, /^https:\/\/assembleia-de-deus-pq-artur-alvim\.vercel\.app/];
const GERADOS = new Set(["/version.json"]);
function caminhoLocal(valor) {
  let v = String(valor).trim();
  for (const d of DOMINIOS) v = v.replace(d, "");
  if (!v.startsWith("/") || v.startsWith("//")) return null; // externo ou relativo a outra coisa
  v = v.split(/[?#]/)[0];
  if (v === "/") return "/index.html";
  // Rotas do site (/cultos, /palavra…) não são arquivos: só confere o que tem extensão.
  return /\.[a-z0-9]+$/i.test(v.split("/").pop()) ? v : null;
}
function conferir(origem, valores) {
  let n = 0;
  for (const valor of valores) {
    const p = caminhoLocal(valor);
    if (!p || GERADOS.has(p)) continue;
    n++;
    if (!existsSync(join(RAIZ, decodeURIComponent(p)))) falhar("arquivos", `${origem} cita ${p}, que não existe`);
  }
  return n;
}
// index.html: src, href, content (og:image), srcset
const html = ler("index.html");
const doHtml = [];
for (const m of html.matchAll(/\s(?:src|href|content)\s*=\s*"([^"]*)"/g)) doHtml.push(m[1]);
for (const m of html.matchAll(/\ssrcset\s*=\s*"([^"]*)"/g)) doHtml.push(...m[1].split(",").map((s) => s.trim().split(/\s+/)[0]));
const nHtml = conferir("index.html", doHtml);
// sw.js: só a lista SHELL (o resto são prefixos de caminho, não arquivos)
const sw = ler("sw.js");
const shell = sw.match(/const SHELL\s*=\s*\[([\s\S]*?)\];/);
if (!shell) falhar("arquivos", "sw.js: não achei a lista SHELL");
const nSw = shell ? conferir("sw.js", [...shell[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1])) : 0;
// manifest.webmanifest: todo "src" e "url", em qualquer nível
let nManifest = 0;
try {
  const valores = [];
  (function andar(o) {
    if (Array.isArray(o)) return o.forEach(andar);
    if (o && typeof o === "object")
      for (const [k, v] of Object.entries(o)) {
        if ((k === "src" || k === "url") && typeof v === "string") valores.push(v);
        else andar(v);
      }
  })(JSON.parse(ler("manifest.webmanifest")));
  nManifest = conferir("manifest.webmanifest", valores);
} catch (e) {
  falhar("arquivos", `manifest.webmanifest não é um JSON válido: ${e.message}`);
}
// JS do site: caminhos "/js/…" e "/css/…" escritos no código (carregamento sob demanda)
let nJs = 0;
for (const arq of readdirSync(join(RAIZ, "js")).filter((n) => n.endsWith(".js"))) {
  const valores = [...ler(`js/${arq}`).matchAll(/["'`](\/(?:js|css)\/[\w./-]+\.(?:js|css))["'`]/g)].map((m) => m[1]);
  nJs += conferir(`js/${arq}`, valores);
}
console.log(`Arquivos citados: ${nHtml} no index.html, ${nSw} no sw.js, ${nManifest} no manifest, ${nJs} no JS.`);

// ---------- 2b) Rotas: a lista única (js/compartilhado.js) bate com o roteador ----------
await import(new URL("../js/compartilhado.js", import.meta.url));
const bases = globalThis.SITE_SHARED?.ROUTE_BASES || [];
const roteador = ler("js/site.js");
const corpo = roteador.slice(roteador.indexOf("function pageHTML("), roteador.indexOf("function notFoundPageHTML("));
const casos = new Set([...corpo.matchAll(/case\s+"([^"]+)"/g)].map((m) => m[1]));
for (const b of bases) if (!casos.has(b)) falhar("rotas", `"${b}" está em ROUTE_BASES (js/compartilhado.js) mas não tem case em pageHTML (js/site.js)`);
for (const c of casos) if (!bases.includes(c)) falhar("rotas", `pageHTML (js/site.js) tem case "${c}", que falta em ROUTE_BASES (js/compartilhado.js)`);
console.log(`Rotas: ${bases.length} páginas na lista única, todas no roteador.`);

// ---------- 2c) Migrations no formato do CLI do Supabase ----------
const MIG = "supabase/migrations";
const migs = readdirSync(join(RAIZ, MIG)).filter((f) => !f.startsWith(".")).sort();
const versoes = new Set();
for (const f of migs) {
  const m = f.match(/^(\d{14})_[a-z0-9_]+\.sql$/);
  if (!m) falhar("migrations", `${MIG}/${f}: nome fora do padrão do CLI (use: npx supabase@3 migration new <nome>)`);
  else if (versoes.has(m[1])) falhar("migrations", `${MIG}/${f}: versão ${m[1]} repetida`);
  else versoes.add(m[1]);
}
if (migs[0] !== "00000000000000_baseline.sql") falhar("migrations", `${MIG}: o primeiro arquivo precisa ser o 00000000000000_baseline.sql`);
console.log(`Migrations: ${migs.length} arquivos no formato do CLI.`);

// ---------- 2d) Funções da Vercel: no máximo 12 (plano grátis) ----------
const MAX_FUNCOES = 12;
function funcoes(pasta) {
  return readdirSync(join(RAIZ, pasta), { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith("_") || e.name.startsWith(".")) return []; // _lib, _fontes: não são funções
    const rel = `${pasta}/${e.name}`;
    if (e.isDirectory()) return funcoes(rel);
    return /\.(mjs|js|ts)$/.test(e.name) ? [rel] : [];
  });
}
const listaFuncoes = funcoes("api");
if (listaFuncoes.length > MAX_FUNCOES) falhar("funções", `${listaFuncoes.length} funções em api/ (o plano grátis da Vercel aceita ${MAX_FUNCOES}): junte alguma em outra`);
console.log(`Funções: ${listaFuncoes.length} de ${MAX_FUNCOES} (plano grátis da Vercel).`);

// ---------- 2f) vendor/: cada arquivo com o sha256 anotado em vendor/VERSIONS.txt ----------
// As bibliotecas de terceiros (supabase-js, qrcode) ficam no repositório. Uma troca
// (por engano ou de propósito) só passa se a lista de hashes também mudar (AUD-122).
const hashesVendor = new Map([...ler("vendor/VERSIONS.txt").matchAll(/^sha256 ([0-9a-f]{64})\s+(\S+)$/gm)].map((m) => [m[2], m[1]]));
for (const arq of readdirSync(join(RAIZ, "vendor")).filter((a) => a !== "VERSIONS.txt")) {
  const esperado = hashesVendor.get(arq);
  const real = createHash("sha256").update(readFileSync(join(RAIZ, "vendor", arq))).digest("hex");
  if (!esperado) falhar("vendor", `vendor/${arq} sem sha256 em vendor/VERSIONS.txt`);
  else if (esperado !== real) falhar("vendor", `vendor/${arq} mudou (sha256 ${real.slice(0, 12)}…, esperado ${esperado.slice(0, 12)}…)`);
}
for (const arq of hashesVendor.keys()) if (!existsSync(join(RAIZ, "vendor", arq))) falhar("vendor", `vendor/VERSIONS.txt cita ${arq}, que não existe`);
console.log(`vendor/: ${hashesVendor.size} arquivo(s) com sha256 conferido.`);

// ---------- 2g) Ações sem código inline (AUD-10) ----------
// O site público (os js/*.js que o index.html carrega) não usa onclick="…": usa
// data-onclick="…", lido por js/acoes.js. Cada ação precisa ser entendida pelo
// analisador e só chamar funções declaradas com "function" nos js/*.js.
await import(new URL("../js/acoes.js", import.meta.url));
const ACOES = globalThis.ACOES;
// Valor do atributo no código-fonte, pulando os ${…} (que podem ter aspas dentro).
function atributosAcao(txt) {
  const out = [];
  const re = /\bdata-on([a-z]+)="/g;
  let m;
  while ((m = re.exec(txt))) {
    let i = re.lastIndex;
    let v = "";
    while (i < txt.length && txt[i] !== '"') {
      if (txt[i] === "$" && txt[i + 1] === "{") {
        let nivel = 0;
        let j = i + 1;
        for (; j < txt.length; j++) {
          if (txt[j] === "{") nivel++;
          else if (txt[j] === "}" && --nivel === 0) break;
        }
        v += "\u0000"; // marca de "valor montado na hora"
        i = j + 1;
      } else v += txt[i++];
    }
    out.push({ evento: m[1], valor: v });
    re.lastIndex = i + 1;
  }
  return out;
}
const scriptsPublicos = [...ler("index.html").matchAll(/<script[^>]*\ssrc="\/(js\/[^"?]+\.js)/g)].map((m) => m[1]);
const declaradas = new Set(listar("js", (a) => a.endsWith(".js")).flatMap((a) => [...ler(a).matchAll(/^(?:async\s+)?function\s+([\w$]+)\s*\(/gm)].map((m) => m[1])));
let totalAcoes = 0;
for (const arq of ["index.html", ...scriptsPublicos]) {
  const txt = ler(arq);
  for (const m of txt.matchAll(/\son(click|change|input|submit|load|error|keydown|keyup|focus|blur|mouse\w+|touch\w+|pointer\w+)="/g))
    falhar("ações", `${arq}: on${m[1]}="…" (código inline); use data-on${m[1]}="…" (js/acoes.js)`);
  for (const { evento, valor } of atributosAcao(txt)) {
    totalAcoes++;
    if (!ACOES.EVENTOS.includes(evento)) falhar("ações", `${arq}: data-on${evento} não é ouvido por js/acoes.js`);
    // Dentro de aspas, o pedaço montado na hora é texto; fora, um nome (ex.: ${fn}).
    const exemplo = valor.replace(/('[^']*'|"[^"]*")|\u0000/g, (q, aspas) => aspas || "X");
    let lista;
    try {
      lista = ACOES.analisar(exemplo.replace(/\u0000/g, "x"));
    } catch (e) {
      falhar("ações", `${arq}: data-on${evento}="${valor.replace(/\u0000/g, "${…}")}": ${e.message}`);
      continue;
    }
    const nomes = [];
    const andar = (n) => {
      if (!n || typeof n !== "object") return;
      if (n.k === "nome") nomes.push(n.v);
      Object.values(n).forEach((v) => (Array.isArray(v) ? v.forEach((x) => (Array.isArray(x) ? x.forEach(andar) : andar(x))) : andar(v)));
    };
    lista.forEach(andar);
    for (const nome of nomes)
      if (!["this", "event", "document", "X"].includes(nome) && !declaradas.has(nome))
        falhar("ações", `${arq}: data-on${evento} chama "${nome}", que não é uma function declarada em js/*.js`);
  }
}
console.log(`Ações: ${totalAcoes} data-on… no site público, todas entendidas por js/acoes.js.`);
// Hash de cada <script> inline do index.html na política sem 'unsafe-inline' (scripts/csp.mjs).
const { conferirCsp } = await import(new URL("./csp.mjs", import.meta.url));
for (const p of conferirCsp(RAIZ)) falhar("csp", p);

// ---------- 2e) Colunas das listas públicas ----------
// O site não pede "select=*": cada lista diz as colunas (js/core.js LIST_QUERIES e
// api/dados.mjs). Coluna que o map* lê e a lista não pede chega vazia — foi assim
// que as notícias sumiram em 25/11/2026: sem expires_at, valia a validade padrão.
const core = ler("js/core.js");
const dados = ler("api/dados.mjs");
const LISTAS = [
  { tabela: "news", mapa: "mapNews", noDados: "NEWS" },
  { tabela: "podcasts", mapa: "mapPodcast", noDados: "PODCASTS" },
  { tabela: "videos", mapa: "mapVideo", noDados: "VIDEOS" },
];
let nColunas = 0;
for (const { tabela, mapa, noDados } of LISTAS) {
  const ini = core.indexOf(`const ${mapa} = `);
  const corpoMapa = ini < 0 ? "" : core.slice(ini, core.indexOf("\n});", ini));
  const lidas = new Set([...corpoMapa.matchAll(/\b[a-z]\.([a-z_]+)\b/g)].map((m) => m[1]));
  const doCore = core.match(new RegExp(`\\n  ${tabela}: \\{\\s*cols: "([^"]+)"`))?.[1];
  const doDados = dados.match(new RegExp(`const ${noDados} = "([^"]+)"`))?.[1];
  if (!corpoMapa || !doCore || !doDados) {
    falhar("colunas", `não achei ${mapa} / LIST_QUERIES.${tabela} / ${noDados} (mudou de nome?)`);
    continue;
  }
  for (const [onde, lista] of [[`js/core.js (LIST_QUERIES.${tabela})`, doCore], [`api/dados.mjs (${noDados})`, doDados]]) {
    const pedidas = new Set(lista.split(","));
    const faltam = [...lidas].filter((c) => !pedidas.has(c));
    if (faltam.length) falhar("colunas", `${onde} não pede ${faltam.join(", ")}, que ${mapa} usa`);
  }
  nColunas++;
}
console.log(`Colunas: ${nColunas} listas públicas conferidas.`);

// ---------- 3) Segredos ----------
// Os padrões são montados em partes para este arquivo não acusar a si mesmo.
const PAD = {
  supabaseSecret: new RegExp("sb_" + "secret_[A-Za-z0-9_-]{8,}"),
  bloco: new RegExp("-----" + "BEGIN [A-Z0-9 ]+-----"),
  serviceRoleValor: new RegExp("service_" + "role[\\w\"' ]{0,20}[:=]\\s*[\"'`][^\"'`\\s]{20,}", "i"),
  jwt: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
};
const BINARIO = /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|pdf|mp3|mp4|zip)$/i;
const rastreados = execFileSync("git", ["ls-files", "-z"], { cwd: RAIZ, encoding: "utf8" }).split("\0").filter(Boolean);
let nLidos = 0;
for (const arq of rastreados) {
  const nome = arq.split("/").pop();
  if (/^\.env(\..+)?$/.test(nome) && !/\.example$/.test(nome)) falhar("segredos", `${arq}: arquivo .env no git`);
  if (arq === ESTE || BINARIO.test(arq) || !existsSync(join(RAIZ, arq))) continue;
  let txt;
  try {
    txt = ler(arq);
  } catch {
    continue;
  }
  nLidos++;
  const linhaDe = (i) => txt.slice(0, i).split("\n").length;
  for (const [tipo, re] of Object.entries({ supabaseSecret: PAD.supabaseSecret, bloco: PAD.bloco, serviceRoleValor: PAD.serviceRoleValor })) {
    const m = re.exec(txt);
    if (m) falhar("segredos", `${arq}:${linhaDe(m.index)}: ${tipo === "bloco" ? "bloco -----BEGIN" : tipo === "supabaseSecret" ? "chave secreta do Supabase" : "service_role com valor"}`);
  }
  // JWT: só acusa os de papel service_role (a chave anon é pública por natureza)
  for (const m of txt.matchAll(PAD.jwt)) {
    try {
      const corpo = JSON.parse(Buffer.from(m[0].split(".")[1], "base64url").toString("utf8"));
      if (corpo.role === "service_role") falhar("segredos", `${arq}:${linhaDe(m.index)}: JWT com papel service_role`);
    } catch {}
  }
}
console.log(`Segredos: ${nLidos} arquivos do git conferidos.`);

// ---------- Resultado ----------
if (falhas.length) {
  console.error(`\n${falhas.length} problema(s):\n` + falhas.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log("\nTudo certo.");
