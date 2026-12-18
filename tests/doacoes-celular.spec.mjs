// /doacoes em celulares estreitos: nada pode passar da borda direita e a chave PIX aparece inteira.
// Os dados das formas de contribuir são injetados na página (não depende do banco).
import { test, expect } from "@playwright/test";

const CHAVE_LONGA = "tesouraria.campanha.templo.novo@adbelemparquealvim.org.br";

for (const largura of [320, 360, 375, 390]) {
  test(`AUD-03: /doacoes cabe na tela a ${largura} px`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem("intro-vista", "1");
      localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
    });
    // Espera os dados do site chegarem: senão eles substituem os de teste logo depois.
    await page.goto("/doacoes", { waitUntil: "networkidle" });
    await page.waitForFunction(() => typeof renderSite === "function" && typeof mapDonationType === "function");
    await page.evaluate((chave) => {
      data.donationTypes = [
        mapDonationType({ id: "a", name: "Dízimos e Ofertas", pix_key: "62.769.500/0001-10", pix_name: "Igreja de teste", sort_order: 1 }),
        mapDonationType({ id: "b", name: "Campanha Templo Novo", pix_key: chave, pix_name: "Tesouraria", sort_order: 2 }),
      ];
      renderSite();
    }, CHAVE_LONGA);
    await expect(page.locator(".donation-card").first()).toBeVisible();
    const fora = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      // O brilho do fundo (aria-hidden) passa da borda de propósito e é cortado pela seção.
      return [...document.querySelectorAll(".donations-page *")]
        .filter((el) => !el.closest("[aria-hidden='true']"))
        .filter((el) => el.getClientRects().length && el.getBoundingClientRect().width && el.getBoundingClientRect().right > w + 0.5)
        .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}:${Math.round(el.getBoundingClientRect().right)}`)
        .slice(0, 5);
    });
    expect(fora, `elementos passando da borda: ${fora.join(" ")}`).toEqual([]);
    // A chave PIX longa aparece inteira (quebra linha, sem "…")
    const chave = page.locator(".copy-field > span", { hasText: "tesouraria" });
    await expect(chave).toHaveText(CHAVE_LONGA);
    expect(await chave.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}
