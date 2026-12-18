// Copiar com plano B e um "Compartilhar" só para o site todo (AUD-100).
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    // Computador sem janela de compartilhar; área de transferência que recusa
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    window.__copiado = [];
    document.execCommand = (cmd) => {
      if (cmd === "copy") window.__copiado.push(document.activeElement?.value ?? "");
      return true;
    };
    window.open = (u) => (window.__aberto = u);
  });
  await page.goto("/privacidade");
  await page.waitForFunction(() => typeof compartilhar === "function");
  await page.evaluate(() => {
    if (navigator.clipboard) navigator.clipboard.writeText = () => Promise.reject(new DOMException("negado", "NotAllowedError"));
  });
});

test("copyText segue para o jeito antigo quando a área de transferência recusa", async ({ page }) => {
  const r = await page.evaluate(async () => {
    await copyText("chave-pix-teste");
    return window.__copiado;
  });
  expect(r).toEqual(["chave-pix-teste"]);
});

test("compartilhar sem janela do aparelho copia o link e avisa", async ({ page }) => {
  const ok = await page.evaluate(() => compartilhar({ title: "Hino 1", url: "https://exemplo.invalid/harpa/1" }));
  expect(ok).toBe(true);
  expect(await page.evaluate(() => window.__copiado)).toEqual(["https://exemplo.invalid/harpa/1"]);
  await expect(page.locator("#appToast")).toContainText("Link copiado");
});

test("compartilhar com fallback whatsapp abre o WhatsApp com texto e link", async ({ page }) => {
  await page.evaluate(() => compartilhar({ text: "Leia isto", url: "https://exemplo.invalid/x", fallback: "whatsapp" }));
  const aberto = await page.evaluate(() => window.__aberto);
  expect(aberto).toContain("https://wa.me/?text=");
  expect(decodeURIComponent(aberto.split("text=")[1])).toBe("Leia isto\nhttps://exemplo.invalid/x");
});
