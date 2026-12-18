// safeUrl: link digitado no painel não vira link externo disfarçado nem script (AUD-67).
import { test, expect } from "@playwright/test";

test("AUD-67: safeUrl recusa /<TAB>/site e mantém os links bons", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.goto("/privacidade");
  await page.waitForFunction(() => typeof safeUrl === "function");
  const r = await page.evaluate(() => ({
    tab: safeUrl("/\t/exemplo.invalid"),
    quebra: safeUrl("/\n/exemplo.invalid"),
    barra: safeUrl("//exemplo.invalid"),
    js: safeUrl("java\tscript:alert(1)"),
    interno: safeUrl("/cultos"),
    externo: safeUrl("https://exemplo.invalid/x"),
    semEsquema: safeUrl("exemplo.invalid"),
  }));
  expect(r.tab).not.toMatch(/^\/\//);
  expect(r.quebra).not.toMatch(/^\/\//);
  expect(r.barra).toBe("");
  expect(r.js).toBe("");
  expect(r.interno).toBe("/cultos");
  expect(r.externo).toBe("https://exemplo.invalid/x");
  expect(r.semEsquema).toBe("https://exemplo.invalid");
});
