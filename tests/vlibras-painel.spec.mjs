// ============================================================
// VLibras (script do Governo Federal) nunca roda no painel nem num navegador
// com a sessão do painel guardada (AUD-09). O script de verdade não é baixado:
// um falso responde no lugar. Só leitura.
// ============================================================
import { test, expect } from "@playwright/test";

const FALSO = `window.VLibras = { Widget: function () { window.VLibrasWidget = { open() {} }; } };`;

async function preparar(page, context) {
  const pedidos = [];
  await context.route("**/*", (route) => {
    const r = route.request();
    if (/vlibras\.gov\.br/.test(r.url())) {
      pedidos.push(r.url());
      return route.fulfill({ status: 200, contentType: "text/javascript", body: FALSO });
    }
    return ["GET", "HEAD", "OPTIONS"].includes(r.method()) ? route.continue() : route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("acessibilidade", JSON.stringify({ libras: true }));
  });
  return pedidos;
}

const carregado = (page) => page.evaluate(() => !!document.querySelector('script[src*="vlibras"]'));

test("quem ligou o Libras: carrega no site, e ir para o /admin recarrega sem ele", async ({ page, context }) => {
  const pedidos = await preparar(page, context);
  await page.goto("/cultos");
  await expect.poll(() => pedidos.length).toBeGreaterThan(0);
  expect(await carregado(page)).toBe(true);

  // A troca de página recarrega tudo (o evaluate é interrompido pela recarga: normal).
  await Promise.all([page.waitForEvent("load"), page.evaluate(() => navigateTo("/admin")).catch(() => {})]);
  expect(new URL(page.url()).pathname).toBe("/admin");
  await page.waitForTimeout(2500); // o carregamento "quando der" do VLibras teria rodado
  expect(await carregado(page)).toBe(false);
});

test("abrir o /admin direto não baixa o VLibras", async ({ page, context }) => {
  const pedidos = await preparar(page, context);
  await page.goto("/admin");
  await page.waitForTimeout(2500);
  expect(pedidos.length).toBe(0);
  expect(await carregado(page)).toBe(false);
});

test("com a sessão do painel guardada, o VLibras fica desligado no site", async ({ page, context }) => {
  // A chave da sessão depende do projeto do Supabase (APP_CONFIG): grava depois de abrir.
  // Sessão de mentira, válida por 1 h (o supabase-js não tenta renovar nem apaga).
  const pedidos = await preparar(page, context);
  await page.goto("/privacidade");
  await page.evaluate(() => {
    const ref = new URL(window.APP_CONFIG.SUPABASE_URL).hostname.split(".")[0];
    const fim = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({ access_token: "x", refresh_token: "y", token_type: "bearer", expires_in: 3600, expires_at: fim, user: { id: "00000000-0000-0000-0000-000000000000" } }));
  });
  pedidos.length = 0;
  await page.reload();
  await page.waitForTimeout(2500);
  expect(pedidos.length).toBe(0);
  expect(await carregado(page)).toBe(false);

  // Ligar pelo painel de acessibilidade também não baixa: só avisa.
  await page.evaluate(() => a11yMudar("libras", true));
  await expect(page.locator(".toast").filter({ hasText: "tradutor de Libras fica desligado" })).toBeVisible();
  expect(pedidos.length).toBe(0);
});
