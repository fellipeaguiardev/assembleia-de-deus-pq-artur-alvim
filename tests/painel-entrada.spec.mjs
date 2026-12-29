// /admin: login dentro de <main> com o site por baixo fora do teclado (AUD-94) e,
// sem internet, "O painel precisa de internet" no lugar da página inicial (AUD-88).
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
});

test("AUD-94: login em <main> e site por baixo inerte enquanto o painel está aberto", async ({ page }) => {
  await page.goto("/admin");
  const login = page.locator("main.login-screen");
  await expect(login).toBeVisible();
  await expect(login).toHaveAttribute("aria-labelledby", "adminLoginTitulo");
  expect(await page.evaluate(() => document.getElementById("siteRoot").inert)).toBe(true);
  await page.getByRole("button", { name: "Voltar ao site" }).click();
  await expect(login).toBeHidden();
  expect(await page.evaluate(() => document.getElementById("siteRoot").inert)).toBe(false);
});

test("AUD-88: sem internet, /admin avisa que o painel precisa de internet", async ({ page, context }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof onRouteChange === "function" && storageReady === true);
  await context.setOffline(true);
  await page.evaluate(() => {
    history.pushState({}, "", "/admin");
    onRouteChange();
  });
  await expect(page.getByText("O painel precisa de internet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  await context.setOffline(false);
});

test.describe("sem o service worker", () => {
  // Com ele no ar, quem baixa o js/admin.js é ele, e o page.route não vê (nem barra) o pedido.
  test.use({ serviceWorkers: "block" });

  test("AUD-88: se o código do painel não baixar, o aviso aparece em vez da página inicial", async ({ page }) => {
    await page.route(/\/js\/admin\.js/, (r) => r.abort());
    await page.goto("/admin");
    await expect(page.getByText("O painel precisa de internet")).toBeVisible();
  });
});
