// ============================================================
// /ebd: voltar para a página dentro de 5 minutos não repete as consultas
// ao banco (AUD-89). Só leitura.
// ============================================================
import { test, expect } from "@playwright/test";

test("ir e voltar para /ebd não consulta o banco de novo", async ({ page, context }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  const consultas = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && /\/rest\/v1\/ebd_/.test(r.url())) consultas.push(r.url());
  });

  await page.goto("/ebd");
  await expect(page.locator("#ebdRoot h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const primeira = consultas.length;
  expect(primeira).toBeGreaterThan(0);

  await page.evaluate(() => navigateTo("/cultos"));
  await expect(page.locator("h1")).toContainText("Horários dos cultos");
  await page.evaluate(() => navigateTo("/ebd"));
  await expect(page.locator("#ebdRoot h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(consultas.length).toBe(primeira);

  // Pedidos iguais ao mesmo tempo dividem uma consulta só.
  const antes = consultas.length;
  await page.evaluate(async () => {
    ebdMemo.clear();
    await Promise.all([ebdLoadQuarters(), ebdLoadQuarters(), ebdLoadQuarters()]);
  });
  expect(consultas.length - antes).toBe(1);
});
