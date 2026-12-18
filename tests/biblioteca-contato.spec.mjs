// Pedido de livro (AUD-70, AUD-123): nome e WhatsApp só ficam no aparelho se a pessoa marcar,
// por 30 dias, com "Esquecer meus dados"; o formulário avisa sobre menores de 12 anos.
// Nada é enviado: o pedido ao banco é simulado.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
  await page.goto("/biblioteca");
  await page.waitForFunction(() => typeof libRequestFormHTML === "function");
  await page.evaluate(() => {
    supabaseClient.rpc = async () => ({ data: { ok: true, kind: "emprestimo" }, error: null });
  });
});

const abre = (page) =>
  page.evaluate(() => {
    document.getElementById("libRequest")?.remove();
    const box = document.createElement("div");
    box.id = "libRequest";
    box.innerHTML = libRequestFormHTML({ id: "b1" }, false);
    document.body.prepend(box);
  });
const guardado = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("biblioteca-contato") || "null"));

async function envia(page, { lembrar }) {
  const f = page.locator("#libRequest form");
  await f.locator("input[name=nome]").fill("Ana Lima");
  await f.locator("input[name=whatsapp]").fill("(11) 98888-7777");
  await f.locator("input[name=consent]").check();
  await f.locator("input[name=lembrar]").setChecked(lembrar);
  await f.locator("button[type=submit]").click();
  await expect(page.locator(".lib-sent")).toBeVisible();
}

test("AUD-70: sem marcar 'Lembrar', nada fica no aparelho (e o formato antigo é apagado)", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("biblioteca-contato", JSON.stringify({ name: "Antigo", phone: "11900000000" })));
  await abre(page);
  await expect(page.locator("#libRequest input[name=nome]")).toHaveValue("");
  await expect(page.locator("#libRequest input[name=lembrar]")).not.toBeChecked();
  await envia(page, { lembrar: false });
  expect(await guardado(page)).toBeNull();
});

test("AUD-70: marcando 'Lembrar', volta preenchido; 'Esquecer' apaga; vence em 30 dias", async ({ page }) => {
  await abre(page);
  await envia(page, { lembrar: true });
  const g = await guardado(page);
  expect(g).toMatchObject({ name: "Ana Lima", phone: "(11) 98888-7777" });
  expect(typeof g.at).toBe("number");

  await abre(page);
  await expect(page.locator("#libRequest input[name=nome]")).toHaveValue("Ana Lima");
  await expect(page.locator("#libRequest input[name=lembrar]")).toBeChecked();
  await page.getByRole("button", { name: "Esquecer meus dados neste aparelho" }).click();
  await expect(page.locator("#libRequest input[name=nome]")).toHaveValue("");
  expect(await guardado(page)).toBeNull();

  await page.evaluate(() => localStorage.setItem("biblioteca-contato", JSON.stringify({ name: "Ana", phone: "11988887777", at: Date.now() - 31 * 864e5 })));
  await abre(page);
  await expect(page.locator("#libRequest input[name=nome]")).toHaveValue("");
});

test("AUD-123: formulário avisa que menor de 12 anos pede com um responsável", async ({ page }) => {
  await abre(page);
  await expect(page.locator("#libRequest")).toContainText("Menor de 12 anos: peça junto com um responsável.");
});
