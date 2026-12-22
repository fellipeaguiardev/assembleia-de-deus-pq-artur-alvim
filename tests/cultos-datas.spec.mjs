// Mudanças de culto em datas especiais: site (página inicial e /cultos) e painel → Cultos.
// Nada é gravado: todo pedido que não seja leitura é barrado.
import { test, expect } from "@playwright/test";

test.setTimeout(30000);
test.beforeEach(async ({ context, page }) => {
  await context.route("**/*", (route) => (["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rpc\/library_status\b/.test(route.request().url()) ? route.continue() : route.abort()));
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.clock.setFixedTime(new Date("2026-12-28T15:00:00Z"));
});

const preparar = (page) =>
  page.evaluate(() => {
    data.services = [{ day: "Quinta-feira", items: [{ name: "Culto Público", time: "19:30" }] }];
    data.events = [];
    data.announcements = [];
    data.cultosDatas = [{ id: "v", data: "2026-12-31", tipo: "muda", culto: "19:30", nome: "Culto da <b>Virada</b>", hora: "", confirmar: true, recado: "Traga a família." }];
    renderSite();
  });

test("página inicial e /cultos mostram a mudança, com o texto escapado", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof mudancasDeCulto === "function" && storageReady === true);
  await preparar(page);
  await expect(page.locator(".next-card h2")).toHaveText("Culto da <b>Virada</b>");
  await expect(page.locator(".next-card")).toContainText("horário a confirmar");
  await expect(page.locator(".next-card")).not.toContainText("Lembrar toda semana");
  await expect(page.locator(".announce").first()).toContainText("Quinta-feira, 31/12: Culto da <b>Virada</b> com horário a confirmar");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/inicio-${test.info().project.name}.png`, fullPage: true });
  await page.goto("/cultos");
  await page.waitForFunction(() => storageReady === true);
  await preparar(page);
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/cultos-${test.info().project.name}.png`, fullPage: true });
  await expect(page.locator(".schedule-mudancas")).toContainText("Traga a família.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("painel: adicionar uma data mostra como fica no site; incompleta não aparece", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  await page.evaluate(() => {
    data.services = [{ id: "s", day: "Quinta-feira", items: [{ name: "Culto Público", time: "19:30" }] }];
    data.cultosDatas = [];
    window.salvos = 0;
    window.persist = () => { window.salvos++; renderAdmin(); };
    adminAuthed = true; adminGate = null; adminCheckedAt = Date.now(); adminTab = "services";
    renderAdmin();
  });
  const cx = page.locator("#mudancasCulto");
  await cx.getByRole("button", { name: "+ Adicionar data" }).click();
  expect(await page.evaluate(() => window.salvos)).toBe(0);
  await cx.locator('input[type="date"]').fill("2026-12-31");
  await cx.locator('input[type="date"]').dispatchEvent("change");
  await expect(cx.locator(".mudanca-previa")).toContainText("Ainda não aparece no site"); // culto da quinta já veio escolhido
  await cx.getByPlaceholder("Ex.: Culto da Virada").fill("Culto da Virada");
  await cx.getByPlaceholder("Ex.: Culto da Virada").dispatchEvent("change");
  await cx.getByRole("checkbox").check();
  await expect(cx.locator(".mudanca-previa")).toContainText("Quinta-feira, 31/12: Culto da Virada com horário a confirmar");
  await cx.locator("select").first().selectOption("cancela");
  await expect(cx.locator(".mudanca-previa")).toContainText("não haverá Culto Público (19:30)");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/painel-${test.info().project.name}.png` });
  expect(await page.evaluate(() => { const m = document.querySelector(".admin-main"); return m.scrollWidth <= m.clientWidth; })).toBe(true);
});
