// ============================================================
// Aviso da equipe na EBD (ex.: "Estamos de férias da EBD"): Painel → EBD.
// Só leitura: nenhum pedido que grave algo passa (o painel não é aberto).
// ============================================================
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
});

test("ebdAvisoTexto: ligado, desligado, vazio e data de tirar", async ({ page }) => {
  await page.goto("/ebd");
  await page.waitForFunction(() => typeof ebdAvisoTexto === "function");
  const r = await page.evaluate(() => {
    const com = (a, hoje) => {
      data.ebdAviso = a;
      return ebdAvisoTexto(hoje);
    };
    return [
      com({ ativo: true, texto: " Férias! ", ate: "" }, "2026-12-20"),
      com({ ativo: false, texto: "Férias!", ate: "" }, "2026-12-20"),
      com({ ativo: true, texto: "   ", ate: "" }, "2026-12-20"),
      com({ ativo: true, texto: "Férias!", ate: "2027-01-03" }, "2027-01-02"),
      com({ ativo: true, texto: "Férias!", ate: "2027-01-03" }, "2027-01-03"),
      com({ ativo: true, texto: "Férias!", ate: "lixo" }, "2030-01-01"),
    ];
  });
  expect(r).toEqual(["Férias!", "", "", "Férias!", "", "Férias!"]);
});

test("o aviso aparece no topo da EBD e na página inicial, com o texto escapado", async ({ page }) => {
  await page.goto("/ebd");
  await page.waitForFunction(() => typeof initEbdView === "function" && document.getElementById("ebdRoot"));
  await page.evaluate(async () => {
    data.ebdAviso = { ativo: true, texto: "Estamos de <b>férias</b> da EBD!", ate: "" };
    await initEbdView("");
  });
  const recado = page.locator("#ebdRoot .ebd-recado");
  await expect(recado).toHaveText("Estamos de <b>férias</b> da EBD!");
  await expect(recado).toHaveAttribute("role", "note");
  // Férias ("pausa", ligada por padrão): sem o cartão "Próxima lição".
  await expect(page.locator("#ebdRoot .ebd-current-grid")).toHaveCount(0);
  expect(await page.evaluate(() => ebdEmPausa())).toBe(true);
  expect(await page.evaluate(() => ((data.ebdAviso.pausa = false), ebdEmPausa()))).toBe(false);

  // Desligado: some.
  await page.evaluate(async () => {
    data.ebdAviso = { ativo: false, texto: "x", ate: "" };
    await initEbdView("");
  });
  await expect(page.locator("#ebdRoot h1")).toBeVisible();
  await expect(page.locator("#ebdRoot .ebd-recado")).toHaveCount(0);

  // Página inicial: a seção da EBD aparece com o aviso.
  await page.evaluate(async () => {
    data.ebdAviso = { ativo: true, texto: "Voltamos em janeiro", ate: "" };
    document.body.insertAdjacentHTML("beforeend", ebdHomeHTML());
    await initEbdHome();
  });
  await expect(page.locator("#ebdHome")).toBeVisible();
  await expect(page.locator("#ebdHomeAviso .ebd-recado")).toHaveText("Voltamos em janeiro");
  await expect(page.locator("#ebdHomeCards")).toBeEmpty();
});
