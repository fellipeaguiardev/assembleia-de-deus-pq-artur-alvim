// ============================================================
// AUD-10: o site público funciona com o Content-Security-Policy SEM
// 'unsafe-inline' (a política "Report-Only" do vercel.json, aplicada aqui
// para valer). Abre as páginas, usa os botões principais e confere que o
// navegador não barrou nada e que as ações (js/acoes.js) funcionam.
// Só leitura.
// ============================================================
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const ESTRITA = vercel.headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === "Content-Security-Policy-Report-Only")
  .value // em http://localhost, o upgrade-insecure-requests trocaria tudo para https
  .replace(/;\s*upgrade-insecure-requests/, "");

const ROTAS = ["/", "/cultos", "/eventos", "/videos", "/podcast", "/noticias", "/palavra", "/biblia", "/biblia/joao/3", "/harpa", "/harpa/15", "/plano", "/plano/evangelhos", "/ebd", "/biblioteca", "/doacoes", "/departamentos", "/sobre", "/primeira-visita", "/oracao", "/privacidade", "/nao-existe"];

test.beforeEach(async ({ page, context }) => {
  await context.route("**/*", async (route) => {
    const r = route.request();
    if (!["GET", "HEAD", "OPTIONS"].includes(r.method())) return route.abort();
    if (r.resourceType() !== "document" || !r.url().startsWith("http://localhost")) return route.continue();
    const resp = await route.fetch();
    return route.fulfill({ response: resp, headers: { ...resp.headers(), "content-security-policy": ESTRITA } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    window.__barrados = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__barrados.push(`${e.violatedDirective} ${e.blockedURI || ""} ${e.sample || ""} (${e.sourceFile || ""}:${e.lineNumber || ""})`));
  });
});

const barrados = (page) => page.evaluate(() => window.__barrados);

test("todas as páginas públicas abrem sem nada barrado", async ({ page }) => {
  test.setTimeout(300_000);
  for (const rota of ROTAS) {
    await page.goto(rota);
    // O conteúdo (ou o aviso de falha do banco, que também é do site) apareceu no <main>.
    await expect(page.locator("main#main :is(h1, strong)").first()).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    expect(await barrados(page), rota).toEqual([]);
  }
});

test("botões, campos e formulários funcionam pelas ações (data-on…)", async ({ page }) => {
  test.setTimeout(90_000);
  // Acessibilidade: abre o painel e aumenta a letra (onclick + onchange).
  await page.goto("/cultos");
  await page.locator(".a11y-btn").first().click();
  await page.locator("label.a11y-size").nth(1).click(); // o rótulo visível ("Grande")
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("acessibilidade") || "{}").texto)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-modal]")).toHaveCount(0); // fechar a janela também mexe no histórico

  // Bíblia: tocar num versículo marca (onclick) e o filtro de livros responde ao digitar (oninput).
  await page.goto("/biblia/joao/3");
  const verso = page.locator(".bible-verses .v").nth(15);
  await verso.click();
  await expect(verso).toHaveClass(/sel/);
  await page.goto("/biblia");
  const busca = page.locator('input[data-oninput^="filterBibleBooks"]');
  if (await busca.count()) {
    await busca.fill("Gên");
    await page.waitForTimeout(300);
  }

  // Harpa: busca (onsubmit com preventDefault não recarrega a página).
  await page.goto("/harpa");
  await page.evaluate(() => (window.__semRecarga = 1));
  const campo = page.locator('input[data-oninput^="harpaFilter"]');
  await campo.fill("15");
  await campo.press("Enter");
  await expect(page).toHaveURL(/\/harpa\/15$/);
  expect(await page.evaluate(() => window.__semRecarga)).toBe(1);

  // Vídeos: cartão abre a janela (pressable) e o fundo fecha (fecharNoFundo).
  await page.goto("/videos");
  const cartao = page.locator('[data-onclick^="openVideoModal"]').first();
  if (await cartao.count()) {
    await cartao.click();
    await expect(page.locator(".modal-backdrop")).toBeVisible();
    await page.locator(".modal-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".modal-backdrop")).toHaveCount(0);
  }

  // "Pular para o conteúdo" (teclado).
  await page.goto("/cultos");
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("main");

  expect(await barrados(page)).toEqual([]);
});

test("ações: o analisador recusa o que não é chamada simples", async ({ page }) => {
  await page.goto("/privacidade");
  const recusas = await page.evaluate(() =>
    ["eval('1')", "fetch('/x')", "this.innerHTML", "x=1", "a => a", "if(1)closeModal()", "setTimeout(closeModal)", "this.setAttribute('a','b')", "document.cookie"].map((t) => {
      try {
        ACOES.rodar(t, document.body, new Event("click"));
        return `${t}: passou`;
      } catch {
        return `${t}: recusado`;
      }
    }),
  );
  expect(recusas.filter((r) => r.endsWith("passou"))).toEqual([]);
});
