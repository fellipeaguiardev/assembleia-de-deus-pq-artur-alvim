// ============================================================
// /videos: 12 por vez, "Mostrar mais vídeos" e miniaturas leves (AUD-40).
// Os vídeos são de mentira (montados na página); nada é gravado.
// ============================================================
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page, context }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  // As miniaturas do YouTube não importam aqui (e não saem do computador).
  await context.route("https://img.youtube.com/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
});

test("mostra 12, depois mais 24, e a busca volta para 12", async ({ page }) => {
  await page.goto("/videos");
  await page.waitForFunction(() => typeof videosListHTML === "function" && document.getElementById("videosList"));
  await page.evaluate(() => {
    data.videos = Array.from({ length: 40 }, (_, i) => ({
      id: "v" + i,
      title: (i % 2 ? "Culto de domingo " : "Estudo bíblico ") + i,
      category: "Cultos",
      youtubeUrl: "https://www.youtube.com/watch?v=abcdefghij" + String(i).padStart(1, "0"),
      date: "2026-12-01",
    }));
    videosShown = VIDEOS_POR_VEZ;
    refreshVideoList();
  });
  const cards = page.locator("#videosList .video-card");
  await expect(cards).toHaveCount(12);

  // Miniatura leve na lista; as 2 primeiras sem "lazy", as outras com (confere o HTML;
  // a miniatura de mentira dá 404 e a imagem se retira, como num vídeo apagado).
  const html = await page.evaluate(() => [videoCardHTML(data.videos[0], 0), videoCardHTML(data.videos[5], 5)]);
  expect(html[0]).toMatch(/src="https:\/\/img\.youtube\.com\/vi\/[\w-]+\/mqdefault\.jpg"/);
  expect(html[0]).toMatch(/srcset="[^"]*mqdefault\.jpg 320w, [^"]*hqdefault\.jpg 480w"/);
  expect(html[0]).toContain('fetchpriority="high"');
  expect(html[0]).not.toContain('loading="lazy"');
  expect(html[1]).toContain('loading="lazy"');

  const mais = page.getByRole("button", { name: /Mostrar mais vídeos/ });
  await expect(mais).toContainText("(28)");
  await mais.click();
  await expect(cards).toHaveCount(36);
  await expect(cards.nth(12)).toBeFocused();
  await page.getByRole("button", { name: /Mostrar mais vídeos/ }).click();
  await expect(cards).toHaveCount(40);
  await expect(page.getByRole("button", { name: /Mostrar mais vídeos/ })).toHaveCount(0);

  // Busca: volta a mostrar 12 dos que combinam (20 "Culto de domingo").
  await page.fill("#videoSearch", "culto domingo");
  await expect(page.locator("#videosCount")).toContainText("20 resultados");
  await expect(cards).toHaveCount(12);
  await expect(page.getByRole("button", { name: /Mostrar mais vídeos/ })).toContainText("(8)");
});
