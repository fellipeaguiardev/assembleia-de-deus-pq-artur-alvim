// Menus pelo teclado (AUD-31): o ☰ do celular prende o foco e devolve ao botão;
// o "Mais" do computador fecha com Esc e quando o foco sai dele.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
});

// O foco está no menu (ou no body, quando o navegador passa pela barra de endereço)
async function tabsDentroDoMenu(page, n) {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press("Tab");
    const onde = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body || document.getElementById("mobileMenu").contains(a)) return "";
      return a.outerHTML.slice(0, 80);
    });
    expect(onde, `Tab ${i + 1} saiu do menu`).toBe("");
  }
}

// WAV de silêncio (8 kHz, 8 bits, mono), para o player tocar sem baixar o MP3
function silencioWav(segundos) {
  const n = 8000 * segundos;
  const b = Buffer.alloc(44 + n, 0x80);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}

test("☰ com o podcast tocando: o player escondido sai do Tab e volta ao fechar (N-08)", async ({ page }, info) => {
  test.skip(info.project.name !== "celular", "o ☰ só aparece no celular");
  const audio = silencioWav(30);
  await page.route(/supabase\.co\//, (r) => {
    const req = r.request();
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return r.abort();
    if (req.resourceType() === "media") return r.fulfill({ status: 200, contentType: "audio/wav", body: audio });
    return r.continue();
  });
  await page.goto("/podcast");
  const ouvir = page.locator("#podcastList [data-ep-play]").first();
  await ouvir.waitFor({ timeout: 20_000 }).catch(() => {});
  test.skip(!(await ouvir.count()), "nenhum episódio com áudio publicado");
  await ouvir.click();
  const player = page.locator("#podcastPlayer");
  await expect(player).toHaveClass(/\bopen\b/);

  await page.locator(".hamburger").click();
  await expect.poll(() => page.evaluate(() => document.getElementById("mobileMenu").contains(document.activeElement))).toBe(true);
  expect(await player.evaluate((el) => el.inert)).toBe(true);
  expect(await page.locator(".skip-link").evaluate((el) => el.inert)).toBe(true);
  await tabsDentroDoMenu(page, 30);

  await page.keyboard.press("Escape");
  expect(await player.evaluate((el) => el.inert)).toBe(false);
  expect(await page.locator(".skip-link").evaluate((el) => el.inert)).toBe(false);

  // Player fechado continua inerte depois de abrir e fechar o menu
  await player.locator('[aria-label="Fechar player"]').click();
  expect(await player.evaluate((el) => el.inert)).toBe(true);
  await page.locator(".hamburger").click();
  await page.keyboard.press("Escape");
  expect(await player.evaluate((el) => el.inert)).toBe(true);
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
    // 40 Tabs: o foco fica sempre dentro do menu (N-08: nem o "Pular para o
    // conteúdo", que fica escondido atrás dele)
    await tabsDentroDoMenu(page, 40);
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
