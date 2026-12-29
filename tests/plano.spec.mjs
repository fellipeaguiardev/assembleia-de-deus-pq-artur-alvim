// Plano de leitura: começar, marcar na página e na Bíblia, sequência, início e lembrete.
// Tudo fica no aparelho: qualquer pedido que gravaria algo é barrado.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const foto = async (page, nome) => {
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/plano-${nome}-${test.info().project.name}.png`, fullPage: true });
};
const semRolagemLateral = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.beforeEach(async ({ context, page }) => {
  await context.route("**/*", (route) => (["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rpc\/library_status\b/.test(route.request().url()) ? route.continue() : route.abort()));
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ v: 1, embeds: false })); // sem o aviso por cima dos botões
  });
  await page.clock.setFixedTime(new Date("2027-01-04T12:00:00Z"));
});

test("começar, ler na Bíblia, concluir o dia e ver a sequência", async ({ page }) => {
  await page.goto("/plano");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Plano de leitura");
  await expect(page.locator(".plano-card")).toHaveCount(4);
  await foto(page, "lista");
  await page.locator(".plano-card", { hasText: "Bíblia em 1 ano" }).click();
  await expect(page.locator(".plano-caps input")).toHaveCount(0); // só marca depois de começar
  await page.getByRole("button", { name: "Começar este plano" }).click();
  await expect(page.locator(".plano-numeros")).toContainText("0 de 365 dias");
  await expect(page.locator(".plano-caps a")).toHaveText([/Gênesis 1/, /Gênesis 2/, /Mateus 1/]);

  // na Bíblia: marca e vai para a próxima leitura do dia, mesmo em outro livro
  await page.locator(".plano-caps a").first().click();
  const leitor = page.locator(".plano-leitor");
  await expect(leitor).toContainText("Dia 1: 0 de 3 capítulos lidos");
  await leitor.getByRole("button", { name: "Lido! Ir para Gênesis 2" }).click();
  await expect(page).toHaveURL(/\/biblia\/genesis\/2$/);
  await leitor.getByRole("button", { name: "Lido! Ir para Mateus 1" }).click();
  await expect(page).toHaveURL(/\/biblia\/mateus\/1$/);
  await leitor.scrollIntoViewIfNeeded();
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/plano-leitor-${test.info().project.name}.png` });
  await leitor.getByRole("button", { name: "Lido! Concluir o dia" }).click();
  await expect(leitor).toContainText("Dia 1 concluído! 1 dia de leitura.");
  await expect(page.locator("#planoLeitorTxt")).toBeFocused();

  await leitor.getByRole("link", { name: "Ver o meu plano" }).click();
  await expect(page.locator(".plano-dia .eyebrow")).toHaveText("Leitura de hoje feita");
  await expect(page.locator(".plano-numeros")).toContainText("1 de 365 dias");
  await expect(page.getByRole("button", { name: "Adiantar o dia 2" })).toBeVisible();
  await foto(page, "feito");
  expect(await semRolagemLateral(page)).toBe(true);

  // no dia seguinte: dia 2, e a sequência continua
  await page.clock.setFixedTime(new Date("2027-01-05T12:00:00Z"));
  await page.goto("/");
  await expect(page.locator("#planoHome")).toContainText("dia 2 de 365");
  await expect(page.locator("#planoHome")).toContainText("Hoje: Gênesis 3–4 e Mateus 2");
  if (process.env.FOTO) await page.locator("#planoHome").screenshot({ path: `${process.env.FOTO}/plano-inicio-${test.info().project.name}.png` });
  await page.locator("#planoHome a").click();
  await page.getByRole("button", { name: "Marcar o dia todo" }).click();
  await expect(page.locator(".plano-seq")).toContainText("2 dias seguidos");
  await expect(page.locator("#appToast")).toContainText("Dia 2 concluído! 2 dias seguidos.");
});

test("marcar e desmarcar na página, navegar pelos dias e recomeçar", async ({ page }) => {
  await page.goto("/plano/evangelhos");
  await page.getByRole("button", { name: "Começar este plano" }).click();
  const caixa = page.getByRole("checkbox", { name: "Marcar Mateus 1 como lido" });
  await caixa.check();
  await expect(caixa).toBeFocused(); // redesenhou, mas o foco ficou no lugar
  await expect(page.locator(".plano-seq")).toContainText("1 dia de leitura");
  await caixa.uncheck();
  await expect(page.locator(".plano-seq")).toContainText("Comece hoje");

  await page.getByRole("button", { name: "Próximo dia" }).click();
  await expect(page.locator("#planoHoje")).toHaveText("Dia 2");
  await page.getByText("Todos os dias").click();
  await page.locator("#planoTodos button").nth(29).click();
  await expect(page.locator("#planoHoje")).toHaveText("Dia 30");
  await expect(page.getByRole("button", { name: "Próximo dia" })).toBeDisabled();
  await expect(page.locator("#planoTodos")).toHaveAttribute("open", ""); // não fecha a lista
  await page.getByRole("button", { name: "Ir para o dia 1" }).click();
  await page.getByRole("button", { name: "Marcar o dia todo" }).click();
  await foto(page, "dias");

  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Recomeçar do dia 1" }).click();
  await expect(page.locator(".plano-numeros")).toContainText("0 de 30 dias");
  await expect(page.locator(".plano-seq")).toContainText("1 dia de leitura"); // a sequência fica
});

test("o cartão na Bíblia só aparece na leitura do dia, e quem não tem plano não vê nada", async ({ page }) => {
  await page.goto("/biblia/mateus/1");
  await expect(page.locator(".bible-nav")).toBeVisible();
  await expect(page.locator(".plano-leitor")).toHaveCount(0);
  await page.goto("/");
  await expect(page.locator("#planoHome")).toBeHidden();
  await page.goto("/biblia");
  await expect(page.locator(".plano-convite")).toHaveAttribute("href", "/plano");
  await page.goto("/plano/evangelhos");
  await page.getByRole("button", { name: "Começar este plano" }).click();
  await page.goto("/biblia/mateus/1");
  await expect(page.locator(".plano-leitor")).toHaveCount(1);
  await page.goto("/biblia/joao/3"); // é do plano, mas de outro dia
  await expect(page.locator(".bible-nav")).toBeVisible();
  await expect(page.locator(".plano-leitor")).toHaveCount(0);
});

test("lembrete diário na agenda, no horário escolhido; plano que não existe", async ({ page }) => {
  await page.goto("/plano/evangelhos");
  await page.getByRole("button", { name: "Começar este plano" }).click();
  await page.getByLabel("Horário").fill("06:30");
  const [arq] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Colocar na agenda" }).click()]);
  const ics = readFileSync(await arq.path(), "utf8");
  expect(ics).toContain("DTSTART;TZID=America/Sao_Paulo:20270104T063000");
  expect(ics).toContain("RRULE:FREQ=DAILY;COUNT=30");
  expect(ics).toContain("TRIGGER:PT0M");
  await page.goto("/plano/xyz");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Plano não encontrado");
});

test("tema escuro e letra grande não quebram a página", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("acessibilidade", JSON.stringify({ tema: "escuro" })));
  await page.goto("/plano/biblia-em-1-ano");
  await page.getByRole("button", { name: "Começar este plano" }).click();
  await page.evaluate(() => document.documentElement.style.setProperty("--fs", "1.4"));
  expect(await semRolagemLateral(page)).toBe(true);
  await foto(page, "escuro");
});
