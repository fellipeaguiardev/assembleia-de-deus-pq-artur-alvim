// Nomes acessíveis (AUD-92), títulos (AUD-93), miniatura que saiu do ar (AUD-101)
// e convite para a primeira visita (AUD-124). Só leitura.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
});

test("AUD-92: logo e cartões começam o nome pelo texto visível", async ({ page }) => {
  await page.goto("/departamentos");
  await page.waitForFunction(() => storageReady === true);
  const logo = page.locator("header a.brand");
  await expect(logo).not.toHaveAttribute("aria-label", /.*/);
  await expect(logo).toContainText("página inicial");
  const r = await page.evaluate(() => ({
    ev: eventCardHTML({ id: "1", name: " Congresso ", date: "2026-12-20" }),
    min: ministryCardHTML({ id: "2", name: " Banda", description: "" }),
  }));
  expect(r.ev).toContain('aria-label="Congresso, ver detalhes"');
  // Departamento: o nome vem do texto do cartão, sem aria-label (N-27)
  expect(r.min).not.toContain("aria-label=");
  expect(r.min).toContain('<span class="sr-only">, ver departamento</span>');
});

test("N-27: cartões de /videos e /departamentos com nome que contém todo o texto visível", async ({ page }) => {
  await page.goto("/departamentos");
  await page.waitForFunction(() => storageReady === true);
  await page.evaluate(() => {
    document.getElementById("main").innerHTML =
      ministryCardHTML({ id: "m1", name: "Banda", responsible: "Pr. João", description: "Louvor aos domingos" }) +
      videoCardHTML({ rep: { id: "v1", title: "Cantata de Natal", category: "Jovens", date: "2026-12-13", youtubeUrl: "" }, partes: [{ id: "v1" }, { id: "v2" }] }, 5);
  });
  const min = page.locator(".ministry-card");
  await expect(min).not.toHaveAttribute("aria-label", /.*/);
  await expect(min).toHaveAccessibleName(/^Departamento Banda Pr\. João Louvor aos domingos ?, ver departamento$/);
  const vid = page.locator(".video-card");
  await expect(vid).not.toHaveAttribute("aria-label", /.*/);
  await expect(vid).toHaveAccessibleName(/^Jovens Cantata de Natal ?, em 2 partes 13 de dezembro de 2026 ?, assistir$/i);
});

test("N-40: a busca de /videos mostra o anel de foco de 2 px, como o resto do site", async ({ page }) => {
  await page.goto("/videos");
  const busca = page.locator("#videoSearch");
  await busca.waitFor();
  await busca.focus();
  const anel = await page.locator(".video-search").evaluate((el) => ({ estilo: getComputedStyle(el).outlineStyle, largura: getComputedStyle(el).outlineWidth }));
  expect(anel).toEqual({ estilo: "solid", largura: "2px" });
});

test("AUD-93: /eventos tem h2 e 'não encontrado' tem h1", async ({ page }) => {
  await page.goto("/eventos");
  await expect(page.locator("main h2", { hasText: "Próximos eventos" })).toBeAttached();
  await page.goto("/harpa/9999");
  await expect(page.locator("main h1", { hasText: "Hino não encontrado" })).toBeAttached();
  await page.goto("/noticias/nao-existe-nada-aqui");
  await expect(page.locator("main h1", { hasText: "Notícia não encontrada" })).toBeAttached();
});

test("AUD-101: miniatura indisponível some e fica o cartão com ▶", async ({ page }) => {
  await page.route(/img\.youtube\.com\/vi\/SAIUDOAR00/, (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/privacidade");
  await page.waitForFunction(() => storageReady === true);
  await page.evaluate(() => {
    const div = document.createElement("div");
    div.id = "teste-thumb";
    div.innerHTML = `<div class="thumb" style="position:relative;width:320px;height:180px">${ytThumbImg("https://www.youtube.com/watch?v=SAIUDOAR00x")}</div>`;
    document.querySelector("main").append(div);
  });
  await page.locator("#teste-thumb").scrollIntoViewIfNeeded(); // a imagem é "lazy"
  await expect(page.locator("#teste-thumb img")).toHaveCount(0);
});

test("AUD-124: convite traz a troca do mês e a 1ª frase do 'Como chegar' longo", async ({ page }) => {
  await page.goto("/primeira-visita");
  await page.waitForFunction(() => storageReady === true);
  const t = await page.evaluate(() => {
    data.services = [{ day: "Domingo", items: [{ name: "Escola Bíblica Dominical", time: "09:00", monthly: { week: 3, name: "Ceia do Senhor" } }] }];
    data.firstVisit = { ...data.firstVisit, directions: "Estamos pertinho do metrô Artur Alvim. " + "Detalhes do caminho a pé. ".repeat(20) };
    return conviteVisitaTexto();
  });
  expect(t).toContain("(no 3º domingo: Ceia do Senhor)");
  expect(t).toContain("🚶 Estamos pertinho do metrô Artur Alvim.");
  expect(t).not.toContain("Detalhes do caminho");
});
