// ============================================================
// EBD no recesso: lições do trimestre que acabou ficam "Concluída", o próximo
// trimestre não aparece como anterior e some a explicação do 3º domingo.
// Dados e data de mentira; nada é gravado.
// ============================================================
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context, page }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00-03:00"));
  await page.goto("/ebd");
  await page.waitForFunction(() => typeof initEbdView === "function" && document.getElementById("ebdRoot"));
});

const abrir = (page, aviso) =>
  page.evaluate(async (a) => {
    const tri = (year, quarter, start_date) => ({ id: `${year}-${quarter}`, year, quarter, magazine: "Adultos", magazine_slug: "adultos", theme: `Tema ${quarter}/${year}`, start_date, lesson_count: 13, visible: true });
    const qs = [tri(2027, 1, "2027-01-03"), tri(2026, 4, "2026-10-04"), tri(2026, 3, "2026-07-05")];
    // Preenche a memória da aba (ebdMemo): as consultas usam estes dados, sem ir ao banco.
    const guarda = (chave, v) => ebdMemo.set(chave, { at: Date.now(), p: Promise.resolve(v) });
    guarda("quarters", qs);
    guarda("current", []);
    for (const q of qs) {
      guarda("q:" + q.id, Array.from({ length: 13 }, (_, k) => ({ id: `${q.id}-${k}`, number: k + 1, title: `Título ${k + 1}`, lesson_date: isoAddDays(q.start_date, 7 * k), golden_ref: "João 3.16", status: "publicado", publish_at: null })));
    }
    data.services = [
      { day: "Domingo", items: [{ time: "09:00", name: "Escola Bíblica Dominical", monthly: { week: 3, name: "Ceia do Senhor", moveTo: { day: "Terça-feira", time: "19:30" } } }] },
      { day: "Terça-feira", items: [{ time: "19:30", name: "Culto de Ensino" }] },
    ];
    data.ebdAviso = { ativo: true, texto: "Recesso", ate: "2027-01-03", pausa: true, ...a };
    await initEbdView("");
  }, aviso);

test("recesso: trimestre concluído, próximo trimestre separado e sem 3º domingo", async ({ page }) => {
  await abrir(page, {});
  const root = page.locator("#ebdRoot");
  await expect(root.locator(".ebd-feita")).toHaveCount(13);
  await expect(root.locator(".ebd-chip")).toHaveCount(0);
  await expect(root.locator(".ebd-schedule")).toContainText("em recesso, volta em 03/01");
  await expect(root).not.toContainText("3º domingo");
  await expect(root).not.toContainText("Ceia do Senhor");
  const secoes = root.locator(".ebd-archive");
  await expect(secoes).toHaveCount(2);
  await expect(secoes.nth(0)).toContainText("Próximo trimestre");
  await expect(secoes.nth(0)).toContainText("Tema 1/2027");
  await expect(secoes.nth(1)).toContainText("Trimestres anteriores");
  await expect(secoes.nth(1)).toContainText("Tema 3/2026");
  await expect(secoes.nth(1)).not.toContainText("2027");
});

test("sem recesso, ou sem data de volta: só as que passaram ficam concluídas", async ({ page }) => {
  for (const aviso of [{ ativo: false }, { ate: "" }]) {
    await abrir(page, aviso);
    await expect(page.locator("#ebdRoot .ebd-feita")).toHaveCount(12);
    await expect(page.locator("#ebdRoot .ebd-chip")).toHaveText("Próxima lição");
  }
});

test("virada do ano: o trimestre novo sobe sozinho e o que passou abre com as lições", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-31T23:59:00-03:00"));
  await abrir(page, {});
  const topo = page.locator("#ebdRoot .ebd-quarter-block");
  await expect(topo).toContainText("Tema 4/2026");

  await page.clock.setFixedTime(new Date("2027-01-01T00:01:00-03:00"));
  await abrir(page, {});
  await expect(topo).toHaveCount(1);
  await expect(topo).toContainText("Tema 1/2027");
  await expect(topo.locator(".ebd-chip")).toHaveText("Próxima lição");
  await expect(topo.locator(".ebd-feita")).toHaveCount(0);
  await expect(page.locator("#ebdRoot")).not.toContainText("Próximo trimestre");

  const cartoes = page.locator("#ebdRoot details.ebd-archive-card");
  await expect(cartoes).toHaveCount(2);
  const passado = cartoes.first();
  await expect(passado).toContainText("Tema 4/2026");
  await expect(passado.locator(".ebd-row")).toHaveCount(0);
  await passado.locator("summary").click();
  await expect(passado.locator(".ebd-row")).toHaveCount(13);
  await expect(passado.locator(".ebd-feita")).toHaveCount(13);
  await expect(passado.locator(".ebd-row").first()).toBeVisible();
  if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO, fullPage: true });
  await passado.locator("summary").click();
  await expect(passado.locator(".ebd-row").first()).toBeHidden();
});
