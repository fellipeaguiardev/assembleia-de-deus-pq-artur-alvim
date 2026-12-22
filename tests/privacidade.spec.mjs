// Política de privacidade e aviso de cookies (AUD-18, AUD-71, AUD-72, AUD-123).
import { test, expect } from "@playwright/test";

test("AUD-71/18/72: a política cita o que o site faz hoje, com a data nova", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.goto("/privacidade");
  const legal = page.locator(".legal");
  await expect(legal).toContainText("Atualizada em 22 de dezembro de 2026");
  for (const trecho of [
    "analisa a gravação pública das transmissões dos cultos", // AUD-18
    "responsável pela biblioteca", // AUD-71
    "Open Library",
    "O áudio das pregações fica nos arquivos do próprio site",
    "intro-vista",
    "podcast-velocidade",
    "ebd-off",
    "Quem fica 24 meses sem pegar", // AUD-72
    "Esquecer meus dados", // AUD-70
    "registra que a caixa foi marcada", // AUD-123
    "guardamos o endereço de entrega que o seu navegador cria", // avisos no celular
  ]) {
    await expect(legal, trecho).toContainText(trecho);
  }
});

test("AUD-123: 'Só essenciais' e 'Aceitar todos' com o mesmo destaque", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.goto("/");
  const banner = page.locator("#cookieBanner");
  await expect(banner).toBeVisible();
  const so = banner.getByRole("button", { name: "Só essenciais" });
  const todos = banner.getByRole("button", { name: "Aceitar todos" });
  expect(await so.getAttribute("class")).toBe(await todos.getAttribute("class"));
  const cor = (l) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await cor(so)).toBe(await cor(todos));
});
