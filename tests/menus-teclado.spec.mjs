// Menus pelo teclado (AUD-31): o ☰ do celular prende o foco e devolve ao botão;
// o "Mais" do computador fecha com Esc e quando o foco sai dele.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
});

for (const movimento of ["no-preference", "reduce"]) {
  test(`☰ do celular pelo teclado (movimento: ${movimento})`, async ({ page }, info) => {
    test.skip(info.project.name !== "celular", "o ☰ só aparece no celular");
    await page.emulateMedia({ reducedMotion: movimento });
    await page.goto("/cultos");
    await page.locator(".hamburger").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.getElementById("mobileMenu").contains(document.activeElement))).toBe(true);
    expect(await page.evaluate(() => document.querySelector("#siteRoot > main").inert)).toBe(true);
    // 40 Tabs: o foco nunca vai para a página escondida atrás do menu
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const fora = await page.evaluate(() => !!document.activeElement?.closest("#siteRoot > header, #siteRoot > main, #siteRoot > footer"));
      expect(fora, `Tab ${i + 1} foi para a página de trás`).toBe(false);
    }
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains("hamburger"))).toBe(true);
    expect(await page.evaluate(() => document.querySelector("#siteRoot > main").inert)).toBe(false);
  });
}

test("'Mais' do computador fecha com Esc e quando o Tab sai dele", async ({ page }, info) => {
  test.skip(info.project.name !== "computador", "o 'Mais' só aparece no computador");
  await page.goto("/cultos");
  const btn = page.locator(".nav-more-btn");
  await btn.focus();
  await page.keyboard.press("Enter");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await expect(btn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  const itens = await page.locator("#navMoreMenu a").count();
  for (let i = 0; i <= itens; i++) await page.keyboard.press("Tab");
  await expect(btn).toHaveAttribute("aria-expanded", "false");
});
