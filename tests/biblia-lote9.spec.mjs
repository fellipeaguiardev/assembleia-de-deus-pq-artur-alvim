// ============================================================
// Bíblia: capítulo e versículo inválidos (AUD-97). Só leitura.
// ============================================================
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
});

test("versículo que não existe: capítulo aberto, aviso e fora do Google", async ({ page }) => {
  await page.goto("/biblia/joao/3/99");
  await expect(page.locator("h1.bible-chapter-title")).toContainText("João");
  const aviso = page.locator(".bible-aviso");
  await expect(aviso).toContainText("Versículo não encontrado: João 3 vai do versículo 1 ao 36");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  // Nenhum versículo destacado; o texto do capítulo está lá.
  await expect(page.locator(".bible-verses")).toContainText("Porque Deus amou ao mundo de tal maneira");
});

test("versículo válido: sem aviso e indexável", async ({ page }) => {
  await page.goto("/biblia/joao/3/16");
  await expect(page.locator("h1.bible-chapter-title")).toContainText("João");
  await expect(page.locator(".bible-aviso")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
});

test('capítulo "3.5" não abre o capítulo 3', async ({ page }) => {
  await page.goto("/biblia/joao/3.5");
  await expect(page.locator("h1")).toContainText("Passagem não encontrada");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
});
