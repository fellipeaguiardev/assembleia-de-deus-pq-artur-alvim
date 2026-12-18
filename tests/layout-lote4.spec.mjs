// EBD e layout (lote 4 da auditoria): AUD-29, AUD-33, AUD-34 e AUD-114.
// Só leitura: os dados vêm do banco de produção (GET) e qualquer gravação no
// Supabase é bloqueada. Os testes de 360 px rodam no projeto "celular" e os de
// 1280/1024 px no "computador".
import { test, expect } from "@playwright/test";

const LICAO = "/ebd/2026/4/adultos/11";
const LETRAS = ["Normal", "Grande", "Maior", "Muito grande"]; // índices de A11Y_TEXTO (js/acessibilidade.js)

async function prepara(page, { texto = 0, tema = "claro", largura = 360 } = {}) {
  await page.setViewportSize({ width: largura, height: 800 });
  await page.addInitScript((prefs) => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
    localStorage.setItem("acessibilidade", JSON.stringify(prefs));
  }, { texto, tema });
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
}

// Elementos visíveis do <main> que passam da borda direita da tela. Ignora o que
// está dentro de um bloco que rola ou corta de propósito (carrossel, tabela...).
async function passamDaBorda(page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const cortadoDePropósito = (el) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return true;
      }
      return false;
    };
    return [...document.querySelectorAll("main *")]
      .filter((el) => !el.closest("[aria-hidden='true']"))
      .filter((el) => el.getClientRects().length && el.getBoundingClientRect().width && el.getBoundingClientRect().right > w + 0.5)
      .filter((el) => !cortadoDePropósito(el))
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}:${Math.round(el.getBoundingClientRect().right)}`)
      .slice(0, 5);
  });
}

// Contraste (WCAG) entre a cor da letra do elemento e o fundo efetivo atrás dele.
// As cores passam por um <canvas> para aceitar qualquer formato (rgb, color-mix...).
async function contraste(locator) {
  return locator.evaluate((el) => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const rgba = (cor) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = cor;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const sobre = (cima, baixo) => cima.slice(0, 3).map((c, i) => c * cima[3] + baixo[i] * (1 - cima[3])).concat(1);
    const fundos = [];
    for (let p = el; p; p = p.parentElement) {
      const f = rgba(getComputedStyle(p).backgroundColor);
      if (f[3] > 0) fundos.push(f);
      if (f[3] >= 1) break;
    }
    let fundo = [255, 255, 255, 1];
    for (const f of fundos.reverse()) fundo = sobre(f, fundo);
    const letra = sobre(rgba(getComputedStyle(el).color), fundo);
    const lum = ([r, g, b]) =>
      [r, g, b].map((c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
    const [l1, l2] = [lum(letra), lum(fundo)].sort((a, b) => b - a);
    return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
  });
}

// ---------- AUD-29: "Lição anterior/próxima" legível no tema escuro ----------
for (const tema of ["claro", "escuro"]) {
  for (const largura of [360, 1280]) {
    test(`AUD-29: lição anterior/próxima com contraste ≥ 4,5 (tema ${tema}, ${largura} px)`, async ({ page, isMobile }) => {
      test.skip(isMobile !== (largura === 360), "cada largura roda num projeto só");
      await prepara(page, { tema, largura });
      await page.goto(LICAO);
      const links = page.locator(".ebd-lesson-nav .bible-nav-link");
      await expect(links.first()).toBeVisible();
      for (const link of await links.all()) {
        for (const parte of [link, link.locator("small")]) {
          const c = await contraste(parte);
          expect(c, `contraste de "${(await parte.innerText()).split("\n")[0]}"`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
}

// ---------- AUD-33: letra maior a 360 px não empurra nada para fora da tela ----------
for (const texto of [0, 1, 2, 3]) {
  test(`AUD-33: lição da EBD cabe a 360 px com letra ${LETRAS[texto]}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "só no celular");
    await prepara(page, { texto });
    await page.goto(LICAO);
    const botao = page.locator(".ebd-actions a.btn", { hasText: "Ler a lição completa" });
    await expect(botao).toBeVisible();
    expect(await passamDaBorda(page)).toEqual([]);
    // O texto do botão aparece inteiro (quebra linha em vez de ser cortado)
    expect(await botao.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}

for (const [rota, espera] of [
  ["/ebd", ".ebd-list .ebd-row"],
  ["/privacidade", ".legal h2"],
]) {
  test(`AUD-33: ${rota} cabe a 360 px com letra Muito grande`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "só no celular");
    await prepara(page, { texto: 3 });
    await page.goto(rota);
    await expect(page.locator(espera).first()).toBeVisible();
    expect(await passamDaBorda(page)).toEqual([]);
  });
}

test("AUD-33: a 1280 px o botão da lição continua numa linha só", async ({ page, isMobile }) => {
  test.skip(isMobile, "só no computador");
  await prepara(page, { largura: 1280 });
  await page.goto(LICAO);
  const botao = page.locator(".ebd-actions a.btn", { hasText: "Ler a lição completa" });
  await expect(botao).toBeVisible();
  const alturas = await page.locator(".ebd-actions .btn").evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
  expect(new Set(alturas).size, `alturas dos botões: ${alturas}`).toBe(1); // todos do mesmo tamanho (btn-sm)
});

// ---------- AUD-34: títulos das lições inteiros no celular ----------
for (const texto of [0, 3]) {
  test(`AUD-34: títulos da lista da EBD sem "…" a 360 px (letra ${LETRAS[texto]})`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "só no celular");
    await prepara(page, { texto });
    await page.goto("/ebd");
    const titulos = page.locator(".ebd-row-main strong");
    await expect(titulos.first()).toBeVisible();
    const cortados = await titulos.evaluateAll((els) =>
      els
        .filter((el) => getComputedStyle(el).textOverflow === "ellipsis" || el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
        .map((el) => el.textContent),
    );
    expect(cortados).toEqual([]);
    // O selo "Lição de hoje"/"Próxima lição" não rouba a largura do título:
    // fica embaixo dele, e o título da linha em destaque tem pelo menos 150 px.
    const destaque = page.locator(".ebd-row:has(.ebd-chip)").first();
    if (await destaque.count()) {
      const [t, chip] = await Promise.all([destaque.locator("strong").boundingBox(), destaque.locator(".ebd-chip").boundingBox()]);
      expect(t.width).toBeGreaterThanOrEqual(150);
      expect(chip.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
    }
  });
}

test("AUD-34: a 1280 px o selo continua ao lado do título", async ({ page, isMobile }) => {
  test.skip(isMobile, "só no computador");
  await prepara(page, { largura: 1280 });
  await page.goto("/ebd");
  await expect(page.locator(".ebd-list .ebd-row").first()).toBeVisible();
  const destaque = page.locator(".ebd-row:has(.ebd-chip)").first();
  test.skip(!(await destaque.count()), "nenhuma lição em destaque agora");
  const [t, chip] = await Promise.all([destaque.locator("strong").boundingBox(), destaque.locator(".ebd-chip").boundingBox()]);
  expect(chip.x).toBeGreaterThan(t.x + t.width - 1);
});

// ---------- Só pelo teclado: o botão da lição e "anterior/próxima" são alcançáveis e visíveis ----------
for (const tema of ["claro", "escuro"]) {
  test(`teclado: Tab chega ao botão da lição e à lição seguinte (360 px, letra Muito grande, ${tema})`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "só no celular");
    await prepara(page, { texto: 3, tema });
    await page.goto(LICAO);
    await expect(page.locator(".ebd-lesson-nav .bible-nav-link").first()).toBeVisible();
    const alvos = { botao: false, nav: false };
    for (let i = 0; i < 150 && !(alvos.botao && alvos.nav); i++) {
      await page.keyboard.press("Tab");
      const foco = await page.evaluate(() => {
        const el = document.activeElement;
        const r = el.getBoundingClientRect();
        return {
          botao: el.matches(".ebd-actions a.btn-primary"),
          nav: el.matches(".ebd-lesson-nav .bible-nav-link"),
          dentro: r.left >= -0.5 && r.right <= document.documentElement.clientWidth + 0.5,
          contorno: getComputedStyle(el).outlineStyle !== "none",
        };
      });
      if (foco.botao || foco.nav) {
        expect(foco.dentro, "o elemento com foco está dentro da tela").toBe(true);
        expect(foco.contorno, "o foco aparece").toBe(true);
        if (foco.botao) alvos.botao = true;
        if (foco.nav) alvos.nav = true;
      }
    }
    expect(alvos).toEqual({ botao: true, nav: true });
  });
}

// ---------- AUD-93: "Trimestre não encontrado" tem um h1 ----------
test("AUD-93: tela de trimestre não encontrado tem título h1", async ({ page, isMobile }) => {
  test.skip(isMobile, "só no computador");
  await prepara(page, { largura: 1280 });
  await page.goto("/ebd/1999/1/adultos");
  await expect(page.getByRole("heading", { level: 1, name: "Trimestre não encontrado" })).toHaveCount(1);
  await expect(page.locator("main h1")).toHaveCount(1);
});

// ---------- AUD-114 ----------
test("AUD-114: botão principal do topo com contraste forte (claro e escuro)", async ({ page, isMobile }) => {
  test.skip(isMobile, "só no computador");
  for (const tema of ["claro", "escuro"]) {
    await prepara(page, { tema, largura: 1280 });
    await page.goto("/");
    const botao = page.locator(".hero .btn-accent").first();
    await expect(botao).toBeVisible();
    expect(await contraste(botao)).toBeGreaterThanOrEqual(7);
  }
});

test("AUD-114: carrossel mede a largura pelo bloco, não pela janela (1024 px)", async ({ page, isMobile }) => {
  test.skip(isMobile, "só no computador");
  await prepara(page, { largura: 1024 });
  await page.goto("/sobre");
  await page.waitForFunction(() => typeof carouselHTML === "function" && document.querySelector("main"));
  // Nenhuma página usa o carrossel com os dados de hoje: monta um de teste.
  const medidas = await page.evaluate(() => {
    const box = document.createElement("div");
    box.className = "container";
    box.innerHTML = carouselHTML("carrosselTeste", Array.from({ length: 5 }, (_, i) => `<div class="carousel-slide">Card ${i + 1}</div>`));
    document.querySelector("main").prepend(box);
    const c = document.getElementById("carrosselTeste");
    const cs = getComputedStyle(c);
    const conteudo = c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const slides = [...c.querySelectorAll(".carousel-slide")].map((s) => s.getBoundingClientRect().width);
    return { conteudo, slide: slides[0] };
  });
  // 3 cards e 2 espaços de 22 px ocupam exatamente a largura útil do carrossel
  expect(Math.abs(medidas.slide * 3 + 44 - medidas.conteudo)).toBeLessThanOrEqual(1);
});
