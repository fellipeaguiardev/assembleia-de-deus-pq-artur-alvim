// ============================================================
// Bíblia: versões da API.Bible (respostas de mentira, sem rede).
// Na versão da API: sem "Ouvir", sem copiar/compartilhar/imagem, sem
// seleção de texto, com aviso de direitos e link da API.Bible. Se não abrir,
// volta para a Bíblia Livre com aviso.
// ============================================================
import { test, expect } from "@playwright/test";

const CAPITULO = {
  sigla: "NVT",
  nome: "Bíblia Sagrada, Nova Versão Transformadora",
  copyright: "© 2016 Editora Mundo Cristão. Todos os direitos reservados.",
  site: "https://www.mundocristao.com.br",
  blocos: [{ t: "Jesus e Nicodemos" }, { n: 1, x: "Havia um homem chamado Nicodemos." }, { n: 16, x: "Porque Deus amou tanto o mundo." }],
  fums: "tok123",
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.route("**/api/dados?o=biblia-versoes", (r) => r.fulfill({ json: { versoes: [{ sigla: "NVT", nome: CAPITULO.nome }, { sigla: "ARC", nome: "Almeida Revista e Corrigida" }] } }));
});

test("escolher a NVT: texto da API, sem Ouvir nem copiar, com os avisos", async ({ page }) => {
  await page.route("**/api/dados?o=biblia&v=NVT&c=JOH.3", (r) => r.fulfill({ json: CAPITULO }));
  await page.goto("/biblia/joao/3");
  await expect(page.locator(".bible-verses")).toContainText("Porque Deus amou ao mundo de tal maneira");
  await page.getByRole("button", { name: /Outras versões/ }).click();
  await page.locator(".bible-version", { hasText: "NVT" }).click();
  await expect(page.locator(".bible-verses")).toContainText("Porque Deus amou tanto o mundo.");
  await expect(page.locator(".bible-sec")).toHaveText("Jesus e Nicodemos");
  await expect(page.locator(".bible-ver-current")).toContainText("NVT");
  await expect(page.locator(".bible-credit").first()).toContainText("Editora Mundo Cristão");
  await expect(page.locator('.bible-credit a[href="https://api.bible"]')).toBeVisible();
  await expect(page.locator(".bible-reader.bible-protegida")).toHaveCount(1);
  await expect(page.locator(".listen-trigger")).toHaveCount(0);
  await expect(page.locator("[data-listen]")).toHaveCount(0);
  expect(await page.locator(".bible-verses").evaluate((el) => getComputedStyle(el).userSelect)).toBe("none");
  await page.locator("#v16").click();
  await expect(page.locator("#bibleSelection")).toHaveClass(/open/);
  await expect(page.locator("#bibleSelection button", { hasText: "Copiar" })).toHaveCount(0);
  await expect(page.locator("#bibleSelection button", { hasText: "Link" })).toHaveCount(1);
  // A escolha fica: o próximo capítulo também pede a NVT.
  const pedido = page.waitForRequest("**/api/dados?o=biblia&v=NVT&c=JOH.4");
  await page.route("**/api/dados?o=biblia&v=NVT&c=JOH.4", (r) => r.fulfill({ status: 503, json: { error: "Limite do dia." } }));
  await page.locator(".bible-nav-link.next").click();
  await pedido;
  // Não abriu: Bíblia Livre com aviso, e o Ouvir volta.
  await expect(page.locator(".bible-aviso")).toContainText("Não foi possível abrir a NVT agora");
  await expect(page.locator(".bible-ver-current")).toContainText("Bíblia Livre");
  await expect(page.locator(".bible-reader.bible-protegida")).toHaveCount(0);
});

test("voltar à Bíblia Livre", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bible-prefs", JSON.stringify({ versao: "NVT" })));
  await page.route("**/api/dados?o=biblia&v=NVT&c=JOH.3", (r) => r.fulfill({ json: CAPITULO }));
  await page.goto("/biblia/joao/3/16");
  await expect(page.locator("#v16.hl")).toContainText("Porque Deus amou tanto o mundo.");
  await page.getByRole("button", { name: "Voltar à Bíblia Livre" }).click();
  await expect(page.locator(".bible-verses")).toContainText("Porque Deus amou ao mundo de tal maneira");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bible-prefs")).versao)).toBeUndefined();
});
