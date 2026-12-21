// ============================================================
// Culto em várias partes (Fase 2): um card só no /videos, botões Parte 1 ·
// Parte 2, "a Parte 2 começa em 5 s" e os botões do painel. Os vídeos são de
// mentira (montados na página); nada é gravado e o YouTube não é carregado
// (sem permissão de cookies, fica o aviso no lugar do player).
// ============================================================
import { test, expect } from "@playwright/test";

const VIDEOS = [
  { id: "p2", title: "Culto da Família - 20 de dezembro de 2026 (parte 2)", description: "Pregação sobre a esperança", category: "Cultos", youtubeUrl: "https://www.youtube.com/watch?v=BBBBBBBBBBB", youtube_id: "BBBBBBBBBBB", date: "2026-12-20", culto: "c1", parte: 2 },
  { id: "p1", title: "Culto da Família - 20 de dezembro de 2026", description: "", category: "Cultos", youtubeUrl: "https://www.youtube.com/watch?v=AAAAAAAAAAA", youtube_id: "AAAAAAAAAAA", date: "2026-12-20", culto: "c1", parte: 1 },
  { id: "s1", title: "Ceia do Senhor - 20 de dezembro de 2026", description: "", category: "Ceia", youtubeUrl: "https://www.youtube.com/watch?v=CCCCCCCCCCC", youtube_id: "CCCCCCCCCCC", date: "2026-12-20", culto: null, parte: null },
];

test.beforeEach(async ({ page, context }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  await context.route("https://img.youtube.com/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
});

async function abrirVideos(page) {
  await page.goto("/videos");
  await page.waitForFunction(() => typeof videosListHTML === "function" && document.getElementById("videosList"));
  await page.evaluate((lista) => {
    data.videos = lista;
    videosShown = VIDEOS_POR_VEZ;
    refreshVideoList();
  }, VIDEOS);
}

test("um card por culto, com o selo '2 partes'; a busca acha palavra da Parte 2", async ({ page }) => {
  await abrirVideos(page);
  const cards = page.locator("#videosList .video-card");
  await expect(cards).toHaveCount(2);
  await expect(page.locator("#videosCount")).toHaveText("2 vídeos");
  await expect(cards.first().locator(".partes-tag")).toHaveText(/2 partes/);
  await expect(cards.first()).toHaveAttribute("aria-label", /em 2 partes/);
  await expect(cards.first().locator("h3")).toHaveText("Culto da Família - 20 de dezembro de 2026", { useInnerText: true });
  await expect(cards.nth(1).locator(".partes-tag")).toHaveCount(0);

  await page.fill("#videoSearch", "esperança");
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator(".partes-tag")).toHaveText(/2 partes/);
});

test("a janela tem Parte 1 · Parte 2 e o botão da próxima parte", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAttribute("aria-label", /em 2 partes/);
  await expect(dialog.getByText("este culto ficou em 2 partes")).toBeVisible();
  const p1 = dialog.getByRole("button", { name: "Parte 1", exact: true });
  const p2 = dialog.getByRole("button", { name: "Parte 2", exact: true });
  await expect(p1).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/AAAAAAAAAAA\?.*enablejsapi=1/);

  await dialog.getByRole("button", { name: "Assistir a Parte 2" }).click();
  await expect(p2).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/BBBBBBBBBBB\?/);
  await expect(dialog.getByRole("button", { name: /Assistir a Parte/ })).toHaveCount(0);

  await p1.click();
  await expect(p1).toHaveAttribute("aria-pressed", "true");
  await expect(p1).toBeFocused();
});

test("quando a Parte 1 termina: conta 5 s e segue; Cancelar para; mensagem de outro site é ignorada", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");

  // mensagem que não vem do player do YouTube: nada acontece
  await page.evaluate(() => window.dispatchEvent(new MessageEvent("message", { origin: "https://golpe.example", data: '{"event":"onStateChange","info":0}' })));
  await expect(dialog.getByText(/começa em/)).toHaveCount(0);

  await page.evaluate(() => videoParteTerminou());
  await expect(dialog.getByRole("status")).toHaveText(/A Parte 2 começa em \d s/);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog.getByText(/começa em/)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Assistir a Parte 2" })).toBeFocused();

  await page.evaluate(() => videoParteTerminou());
  await expect(dialog.getByRole("button", { name: "Parte 2", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 8000 });
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/BBBBBBBBBBB\?/);

  // fechar a janela para tudo (sem erro depois)
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => videoPartes)).toBeNull();
});

test("vídeo sozinho abre como antes, sem botões de parte", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").nth(1).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-src]")).toHaveAttribute("data-src", /embed\/CCCCCCCCCCC\?autoplay=1&rel=0/);
  await expect(dialog.locator("[data-src]")).not.toHaveAttribute("data-src", /enablejsapi/);
  await expect(dialog.getByRole("button", { name: /Parte/ })).toHaveCount(0);
});

test("início: 'Última transmissão' mostra o culto em partes", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof latestVideoHTML === "function");
  const html = await page.evaluate((lista) => {
    data.videos = lista;
    return latestVideoHTML();
  }, VIDEOS);
  expect(html).toContain("· 2 partes");
  expect(html).toContain('data-id="p1"');
});

test("painel: selo 'Parte 1 de 2', juntar/separar/setas chamam as funções do banco", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof partesAdminHTML === "function", null, { timeout: 30000 });
  const r = await page.evaluate((lista) => {
    data.videos = lista;
    const chamadas = [];
    supabaseClient.rpc = async (nome, args) => (chamadas.push([nome, args]), { data: null, error: null });
    window.confirm = () => true;
    window.recarregarVideosAdmin = async () => {};
    return { chamadas, p2: partesAdminHTML(data.videos[0], 0), p1: partesAdminHTML(data.videos[1], 1), solto: partesAdminHTML(data.videos[2], 2) };
  }, VIDEOS);
  expect(r.p2).toContain("Parte 2 de 2");
  expect(r.p2).toContain("juntada automaticamente");
  expect(r.p2).toContain("moverParte(0, -1)");
  expect(r.p2).not.toContain("juntarComAnterior"); // a anterior já é do mesmo culto
  expect(r.p1).toContain("Parte 1 de 2");
  expect(r.p1).toContain("juntarComAnterior(1)"); // a anterior (a Ceia) é outro culto
  expect(r.solto).toBe(""); // última da lista, sozinha: nada a juntar

  const chamadas = await page.evaluate(async () => {
    const log = [];
    supabaseClient.rpc = async (nome, args) => (log.push([nome, args]), { data: null, error: null });
    await juntarComAnterior(1);
    await separarParte(0);
    await moverParte(0, -1);
    return log;
  });
  expect(chamadas).toEqual([
    ["videos_juntar", { p_video: "p1", p_com: "s1" }],
    ["videos_separar", { p_video: "p2" }],
    ["videos_ordem", { p_culto: "c1", p_ids: ["p2", "p1"] }],
  ]);
});
