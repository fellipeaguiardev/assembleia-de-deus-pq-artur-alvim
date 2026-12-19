// Service worker na troca de versão (AUD-39): a Bíblia lida continua guardada depois de
// uma publicação, e uma versão que não consegue baixar o esqueleto inteiro não substitui
// a anterior. Servidor próprio do teste (lê o repositório, sem gravar nada), que troca o
// CACHE_VERSION do sw.js como o scripts/publicar.sh faz.
import { test, expect } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

let servidor;
let base;
const estado = { versao: "A", falhar: "" };

test.beforeAll(async () => {
  servidor = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let arq = decodeURIComponent(url.pathname);
    if (estado.falhar && arq === estado.falhar) return res.writeHead(503).end("fora");
    if (arq.startsWith("/api/")) return res.writeHead(404, { "content-type": "application/json" }).end("{}");
    if (!path.extname(arq)) arq = "/index.html"; // como o "serve -s": toda página é o index.html
    const cheio = path.join(RAIZ, arq);
    if (!cheio.startsWith(RAIZ) || !fs.existsSync(cheio) || fs.statSync(cheio).isDirectory()) return res.writeHead(404).end();
    let corpo = fs.readFileSync(cheio);
    if (arq === "/sw.js") corpo = corpo.toString().replace(/const CACHE_VERSION = "[^"]*";/, `const CACHE_VERSION = "adbelem-${estado.versao}";`);
    res.writeHead(200, { "content-type": TIPOS[path.extname(arq)] || "application/octet-stream", "cache-control": "no-cache" }).end(corpo);
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${servidor.address().port}`;
});
test.afterAll(() => new Promise((ok) => servidor.close(ok)));

const caches = (page) => page.evaluate(() => caches.keys());
const guardado = (page, nome, caminho) => page.evaluate(([n, c]) => caches.open(n).then((x) => x.match(c)).then((r) => !!r), [nome, caminho]);
const atualizar = (page) => page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).catch((e) => String(e)));

test("AUD-39: publicação nova não apaga a Bíblia guardada; versão incompleta não entra", async ({ page }, info) => {
  test.skip(info.project.name !== "computador", "um navegador basta");
  test.setTimeout(90_000);
  estado.versao = "A";
  estado.falhar = "";
  await page.goto(`${base}/biblia/joao/3`);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => caches(page), { timeout: 20_000 }).toContain("adbelem-A");
  // o capítulo aberto vai para o conteúdo (pode ter sido baixado antes de o SW assumir: abre de novo)
  await page.goto(`${base}/biblia/joao/3`);
  await expect.poll(() => guardado(page, "adbelem-conteudo-v1", "/data/bible/blivre/JOH.json"), { timeout: 20_000 }).toBe(true);

  // "Publicação" B: o esqueleto novo entra e o antigo sai, mas a Bíblia fica
  estado.versao = "B";
  await atualizar(page);
  await expect.poll(() => caches(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(["adbelem-B", "adbelem-conteudo-v1"]));
  await expect.poll(() => caches(page), { timeout: 10_000 }).not.toContain("adbelem-A");
  expect(await guardado(page, "adbelem-conteudo-v1", "/data/bible/blivre/JOH.json")).toBe(true);

  // Versão C com um arquivo do esqueleto fora do ar: a instalação falha e a B continua inteira
  estado.versao = "C";
  estado.falhar = "/js/harpa.js";
  await atualizar(page);
  await page.waitForTimeout(3000);
  const depois = await caches(page);
  expect(depois).toContain("adbelem-B");
  expect(depois).not.toContain("adbelem-C");
  expect(await guardado(page, "adbelem-B", "/js/harpa.js")).toBe(true);

  // Sem internet, o capítulo guardado abre
  estado.falhar = "";
  await page.context().setOffline(true);
  await page.goto(`${base}/biblia/joao/3`).catch(() => {});
  await expect(page.locator("#siteRoot")).toContainText(/Porque Deus amou ao mundo de tal maneira/, { timeout: 20_000 });
  await page.context().setOffline(false);
});
