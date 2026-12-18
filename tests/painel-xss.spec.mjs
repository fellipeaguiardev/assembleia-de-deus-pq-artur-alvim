// Painel: texto digitado pela equipe não pode virar código na tela (XSS armazenado).
// Não faz login nem grava nada: o acesso é simulado no navegador e o Supabase não é chamado para gravar.
import { test, expect } from "@playwright/test";

const PAYLOAD = `Domingo<img src=x onerror="window.__xss=(window.__xss||0)+1">`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  // Nenhuma gravação sai do navegador neste teste.
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
});

test("AUD-51: nome do dia na aba Cultos não executa código", async ({ page }) => {
  await page.goto("/admin");
  // O painel só abre depois do último arquivo (admin-podcast.js): antes disso, abas como a da
  // biblioteca ainda não existem.
  await page.waitForFunction(() => typeof setAdminTab === "function" && document.getElementById("adminRoot")?.classList.contains("open"));
  await page.evaluate((dia) => {
    adminAuthed = true;
    adminEnsureAccess = async () => true;
    data.services = [{ id: "s1", day: dia, items: [{ name: "Culto da Família", time: "18:00", monthly: { week: 3, name: "Ceia do Senhor" } }] }];
    setAdminTab("services");
  }, PAYLOAD);
  await expect(page.locator(".admin-main select").first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__xss || 0)).toBe(0);
  // O texto aparece literal (escapado) nas opções da semana do mês
  await expect(page.locator(".admin-main option", { hasText: "onerror" }).first()).toBeAttached();
});
