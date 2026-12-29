// O site abriu com uma cópia antiga de /api/dados (a Vercel entrega a que tem e só então renova):
// ele pede de novo e, se algo mudou, a página se atualiza sozinha (atualizarPacoteVelho, js/core.js).
// No computador não há /api/dados: os pacotes são de mentira.
import { test, expect } from "@playwright/test";

const AGORA = "2026-12-28T15:00:00Z";
test.beforeEach(async ({ context, page }) => {
  await context.route("**/*", (route) => (["GET", "HEAD", "OPTIONS"].includes(route.request().method()) ? route.continue() : route.abort()));
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.clock.setFixedTime(new Date(AGORA));
});

// Abre a página já com a cópia antiga na tela; devolve como pedir a nova.
async function abrir(page, caminho) {
  await page.goto(caminho);
  await page.waitForFunction(() => typeof atualizarPacoteVelho === "function" && storageReady === true);
  await page.evaluate(async () => {
    window.pacote = (mudancas, geradoEm) => ({
      ...Object.fromEntries(["events", "videos", "announcements", "ministries", "news", "donationTypes", "podcasts"].map((k) => [k, { data: [], error: null }])),
      services: { data: [{ id: "q", day: "Quinta-feira", items: [{ name: "Culto Público", time: "19:30" }] }], error: null },
      settings: { data: { data: { cultosDatas: mudancas } }, error: null },
      geradoEm,
    });
    window.velho = pacote([], "2026-12-28T09:00:00Z");
    window.novo = pacote([{ id: "v", data: "2026-12-31", tipo: "muda", culto: "19:30", nome: "Culto da Virada", hora: "22:00" }], "2026-12-28T15:00:00Z");
    await loadData(velho);
    document.querySelector("#siteRoot main").dataset.marca = "antiga";
  });
}
// respostas: o que /api/dados devolve em cada nova tentativa. Conta quantas vezes perguntou.
const conferir = (page, de, respostas) =>
  page.evaluate(
    async ([d, r]) => {
      let vezes = 0;
      await atualizarPacoteVelho(window[d], async () => window[r[Math.min(vezes++, r.length - 1)]] || null, 20);
      return vezes;
    },
    [de, respostas],
  );
const marca = (page) => page.evaluate(() => document.querySelector("#siteRoot main").dataset.marca || "");

test("mudou o culto: a página que abriu com a cópia antiga se atualiza e mantém a rolagem", async ({ page }) => {
  await abrir(page, "/cultos");
  await expect(page.locator("main")).not.toContainText("Culto da Virada");
  await page.evaluate(() => scrollTo({ top: 120, behavior: "instant" }));
  // na primeira pergunta a Vercel ainda devolve a mesma cópia; na segunda, a nova
  expect(await conferir(page, "velho", ["velho", "novo"])).toBe(2);
  await expect(page.locator(".schedule-mudancas")).toContainText("Culto da Virada às 22:00");
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(120);
});

test("cópia recente: não pergunta de novo; cópia antiga sem novidade: a página fica como está", async ({ page }) => {
  await abrir(page, "/cultos");
  expect(await conferir(page, "novo", ["novo"])).toBe(0);
  await page.evaluate(() => (window.igual = { ...velho, geradoEm: "2026-12-28T15:00:00Z" }));
  expect(await conferir(page, "velho", ["igual"])).toBe(1);
  expect(await conferir(page, "velho", ["nada"])).toBe(3); // sem resposta: desiste depois de 3
  expect(await marca(page)).toBe("antiga");
});

test("janela aberta, campo preenchido ou página de leitura: não troca nada", async ({ page }) => {
  await abrir(page, "/videos");
  await page.evaluate(() => openModal("<p>Teste</p>", { label: "Teste" }));
  await conferir(page, "velho", ["novo"]);
  expect(await marca(page)).toBe("antiga");
  await page.evaluate(() => closeModal({ instant: true }));
  await page.evaluate(() => document.querySelector("#siteRoot main").insertAdjacentHTML("beforeend", '<textarea id="campo"></textarea>'));
  await page.locator("#campo").fill("Escrevendo…");
  await page.evaluate(() => document.activeElement.blur());
  await conferir(page, "velho", ["novo"]);
  expect(await marca(page)).toBe("antiga");
  await abrir(page, "/oracao");
  await conferir(page, "velho", ["novo"]);
  expect(await marca(page)).toBe("antiga");
});
