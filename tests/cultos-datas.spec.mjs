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

test("Culto da Virada na agenda: das 22:00 à meia-noite, só naquele dia", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof mudancasDeCulto === "function" && storageReady === true);
  await preparar(page);
  const ics = await page.evaluate(() => {
    Object.assign(data.cultosDatas[0], { nome: "Culto da Virada", hora: "22:00", confirmar: false });
    window.downloadICS = (info) => (window.agenda = info);
    addHighlightToCalendar();
    return window.agenda;
  });
  expect([ics.title, ics.start, ics.end, ics.rrule]).toEqual(["Culto da Virada", "20261231T220000", "20270101T000000", undefined]);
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
  await expect(cx.locator(".mudanca-aviso")).toHaveCount(0); // incompleta: nada para avisar
  await cx.getByPlaceholder("Ex.: Culto da Virada").fill("Culto da Virada");
  await cx.getByPlaceholder("Ex.: Culto da Virada").dispatchEvent("change");
  await cx.getByRole("checkbox").check();
  await expect(cx.locator(".mudanca-previa")).toContainText("Quinta-feira, 31/12: Culto da Virada com horário a confirmar");
  await expect(cx.locator(".mudanca-aviso")).toContainText("Ainda não avisado no celular");
  await expect(cx.getByRole("button", { name: "Avisar no celular" })).toHaveClass(/btn-primary/);
  await cx.locator("select").first().selectOption("cancela");
  await expect(cx.locator(".mudanca-previa")).toContainText("não haverá Culto Público (19:30)");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/painel-${test.info().project.name}.png` });
  expect(await page.evaluate(() => { const m = document.querySelector(".admin-main"); return m.scrollWidth <= m.clientWidth; })).toBe(true);
});

test("painel: avisado, mudou depois do aviso, e data que já passou", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  await page.evaluate(() => {
    data.services = [{ id: "s", day: "Quinta-feira", items: [{ name: "Culto Público", time: "19:30" }] }];
    const m = { id: "a", data: "2026-12-31", tipo: "muda", culto: "19:30", nome: "", hora: "18:00", confirmar: false, recado: "" };
    m.aviso = { em: "2026-12-28T02:05:00Z", titulo: "Quinta-feira, 31/12", texto: "Culto Público às 18:00, e não às 19:30." };
    data.cultosDatas = [m, { ...m, id: "p", data: "2026-12-24" }];
    window.persist = () => renderAdmin();
    adminAuthed = true; adminGate = null; adminCheckedAt = Date.now(); adminTab = "services";
    renderAdmin();
  });
  const aviso = page.locator("#mudancasCulto .mudanca-aviso");
  await expect(aviso).toHaveCount(1); // a de 24/12 já passou
  await expect(aviso.locator(".badge-inline")).toHaveText("Avisado em 27/12 às 23:05"); // horário de São Paulo
  await expect(aviso.getByRole("button")).toHaveClass(/btn-ghost/);
  const hora = page.locator('#mudancasCulto input[type="time"]').first();
  await hora.fill("17:00");
  await hora.dispatchEvent("change");
  await expect(aviso.locator(".badge-inline")).toHaveText("Mudou depois do aviso");
  await expect(aviso).toContainText("às 18:00, e não às 19:30."); // o que as pessoas receberam
  await expect(aviso.getByRole("button", { name: "Avisar de novo" })).toHaveClass(/btn-primary/);
  if (process.env.FOTO) await page.locator("#mudancasCulto").screenshot({ path: `${process.env.FOTO}/mudou-${test.info().project.name}.png` });
  expect(await page.evaluate(() => { const m = document.querySelector(".admin-main"); return m.scrollWidth <= m.clientWidth; })).toBe(true);
  // voltou ao que foi avisado: não precisa avisar de novo
  await hora.fill("18:00");
  await hora.dispatchEvent("change");
  await expect(aviso.locator(".badge-inline")).toHaveText("Avisado em 27/12 às 23:05");
});
