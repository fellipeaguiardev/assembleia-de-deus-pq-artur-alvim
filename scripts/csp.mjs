// ============================================================
// Hashes dos <script> inline do index.html no Content-Security-Policy (AUD-10).
//
// A política sem 'unsafe-inline' só deixa rodar o <script> inline cujo sha256
// está nela. Se alguém mudar uma letra de um desses scripts (o do tema, o do
// manifesto, o que adianta o /api/dados), o hash muda e o navegador o barra.
// Este arquivo confere que todo script inline executável tem o hash no
// vercel.json e que não sobrou hash velho.
//
//   node scripts/csp.mjs            → confere o repositório
//   node scripts/csp.mjs <pasta>    → confere a pasta montada pelo publicar.sh
//   node scripts/csp.mjs --mostrar  → mostra os hashes certos (para colar)
//
// Também usado pelo scripts/verificar.mjs (conferirCsp).
// ============================================================
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CABECALHOS = ["Content-Security-Policy", "Content-Security-Policy-Report-Only"];

export function hashesInline(html) {
  return [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\ssrc=/.test(m[1] || "") && !/type="application\/ld\+json"/.test(m[1] || ""))
    .map((m) => `'sha256-${createHash("sha256").update(m[2]).digest("base64")}'`);
}

// Devolve a lista de problemas (vazia = tudo certo).
export function conferirCsp(raiz) {
  const problemas = [];
  const html = readFileSync(join(raiz, "index.html"), "utf8");
  const vercel = JSON.parse(readFileSync(join(raiz, "vercel.json"), "utf8"));
  const certos = hashesInline(html);
  const politicas = vercel.headers.flatMap((h) => h.headers.filter((x) => CABECALHOS.includes(x.key)).map((x) => ({ origem: `${x.key} em ${h.source}`, valor: x.value })));
  for (const { origem, valor } of politicas) {
    const scriptSrc = (/(?:^|;\s*)script-src ([^;]*)/.exec(valor) || [])[1] || "";
    if (scriptSrc.includes("'unsafe-inline'")) continue; // política antiga, que ainda aceita tudo
    const usados = scriptSrc.split(/\s+/).filter((t) => t.startsWith("'sha256-"));
    for (const h of certos) if (!usados.includes(h)) problemas.push(`${origem}: falta ${h} (um <script> inline do index.html mudou?)`);
    for (const h of usados) if (!certos.includes(h)) problemas.push(`${origem}: ${h} não é de nenhum <script> inline do index.html (sobrou de uma versão antiga)`);
  }
  return problemas;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = process.argv[2];
  const raiz = arg && arg !== "--mostrar" ? arg : fileURLToPath(new URL("..", import.meta.url));
  if (arg === "--mostrar") {
    console.log(hashesInline(readFileSync(join(raiz, "index.html"), "utf8")).join(" "));
  } else {
    const p = conferirCsp(raiz);
    if (p.length) {
      console.error("CSP:\n" + p.map((x) => "  - " + x).join("\n"));
      process.exit(1);
    }
    console.log("CSP: hashes dos scripts inline conferidos.");
  }
}
