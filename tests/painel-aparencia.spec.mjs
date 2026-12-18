// Painel Aparência (AUD-30): cor ilegível não é aceita e há "Restaurar cores padrão".
// Não faz login nem grava nada: o acesso é simulado e nenhuma gravação sai do navegador.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
  await page.goto("/admin");
  // O painel só abre depois do último arquivo (admin-podcast.js): antes disso, abas como a da
  // biblioteca ainda não existem.
  await page.waitForFunction(() => typeof setAdminTab === "function" && document.getElementById("adminRoot")?.classList.contains("open"));
  await page.evaluate(() => {
    adminAuthed = true;
    adminEnsureAccess = async () => false; // nada é salvo no banco
    window.confirm = () => true;
    setAdminTab("appearance");
  });
});

async function escolheCor(page, indice, cor) {
  const input = page.locator(".admin-main input[type=color]").nth(indice);
  await input.evaluate((el, c) => {
    el.value = c;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, cor);
  return input;
}

test("as cores padrão passam na conferência de contraste", async ({ page }) => {
  expect(await page.evaluate(() => problemasDeCor(defaultData.theme))).toEqual([]);
});

test("secundária branca é recusada, com aviso, e a cor anterior volta", async ({ page }) => {
  const antes = await page.evaluate(() => data.theme.secondary);
  const input = await escolheCor(page, 1, "#ffffff");
  await expect(page.locator("#corAviso")).toBeVisible();
  await expect(page.locator("#corAviso")).toContainText("Secundária");
  expect(await page.evaluate(() => data.theme.secondary)).toBe(antes);
  await expect(input).toHaveValue(antes.toLowerCase());
});

test("cor legível é aceita e 'Restaurar' volta às originais", async ({ page }) => {
  await escolheCor(page, 0, "#1a237e");
  await expect(page.locator("#corAviso")).toBeHidden();
  expect(await page.evaluate(() => data.theme.primary)).toBe("#1a237e");
  await page.getByRole("button", { name: "Restaurar cores e fontes padrão" }).click();
  expect(await page.evaluate(() => data.theme.primary === defaultData.theme.primary)).toBe(true);
});
