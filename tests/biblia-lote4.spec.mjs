// Bíblia, lote 4 da auditoria: seleção de versículos (AUD-32), modo ouvir "armado"
// (AUD-38), contraste no leitor escuro (AUD-90), busca (AUD-98), Palavra Diária com
// data inválida (AUD-99), "Passagem não encontrada" com h1 (AUD-93) e nomes
// acessíveis que começam pelo texto visível (AUD-92).
// Só leitura: nenhum formulário é enviado e nada sai do navegador além de GET.
import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" }); // o teste de falha de rede precisa que nada venha do cache do SW

async function preparar(page, { tema = "claro", leitor = "claro" } = {}) {
  await page.addInitScript(
    ([tema, leitor]) => {
      localStorage.setItem("intro-vista", "1");
      localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
      localStorage.setItem("acessibilidade", JSON.stringify({ tema }));
      localStorage.setItem("bible-prefs", JSON.stringify({ size: 2, theme: leitor }));
    },
    [tema, leitor],
  );
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
}

// Contraste real na tela: as cores (rgb, oklab, color-mix…) são pintadas num canvas,
// com a transparência do fundo de cada camada, e comparadas pixel a pixel.
async function contraste(locator) {
  return locator.evaluate((el) => {
    const camadas = [];
    for (let n = el; n; n = n.parentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") camadas.unshift(bg);
    }
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const pinta = (cores) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1, 1);
      for (const c of cores) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fundo = lum(pinta(camadas));
    const texto = lum(pinta([...camadas, getComputedStyle(el).color]));
    const [a, b] = fundo > texto ? [fundo, texto] : [texto, fundo];
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  });
}

test.describe("AUD-32: seleção de versículos", () => {
  test("botões com nome, seleção anunciada, Alt+C e Esc pelo teclado", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/joao/3");
    const verso = page.locator("#v2");
    await verso.focus();
    await page.keyboard.press("Enter");
    const barra = page.getByRole("region", { name: "Versículos selecionados" });
    await expect(barra).toHaveClass(/open/);
    for (const nome of ["Copiar", "Compartilhar", "Copiar link", "Versões: ler em outra versão", "Limpar seleção"]) {
      await expect(barra.getByRole("button", { name: nome, exact: true })).toBeVisible();
    }
    await expect(page.locator("#srStatus")).toContainText("Selecionado: João 3:2");
    await expect(page.locator("#srStatus")).toContainText("Alt+C");

    // mais um versículo: anuncia a seleção nova
    await page.locator("#v3").focus();
    await page.keyboard.press("Space");
    await expect(page.locator("#srStatus")).toHaveText("Selecionado: João 3:2-3");

    // Alt+C leva à barra e volta ao versículo
    await page.keyboard.press("Alt+KeyC");
    await expect(barra.getByRole("button", { name: "Copiar", exact: true })).toBeFocused();
    await page.keyboard.press("Alt+KeyC");
    await expect(page.locator("#v3")).toBeFocused();

    // Esc dentro da barra limpa e devolve o foco ao versículo
    await page.keyboard.press("Alt+KeyC");
    await page.keyboard.press("Escape");
    await expect(barra).not.toHaveClass(/open/);
    await expect(page.locator(".bible-verses .v.sel")).toHaveCount(0);
    await expect(page.locator("#v3")).toBeFocused();
    await expect(page.locator("#v2")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#srStatus")).toHaveText("Seleção limpa");
  });

  test("o X da barra limpa e o foco não se perde", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/joao/3");
    await page.locator("#v16").click();
    const limpar = page.getByRole("button", { name: "Limpar seleção" });
    await limpar.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".bible-verses .v.sel")).toHaveCount(0);
    await expect(page.locator("#v16")).toBeFocused();
  });

  test("Esc com a janela de versões aberta fecha só a janela", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/joao/3");
    await page.locator("#v16").click();
    await page.getByRole("button", { name: "Versões: ler em outra versão" }).click();
    await expect(page.locator("[data-modal]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-modal]")).toHaveCount(0);
    await expect(page.locator(".bible-verses .v.sel")).toHaveCount(1);
  });
});

test.describe("AUD-38: modo ouvir não fica armado", () => {
  test("próximo capítulo falhou: desarma e não começa a falar depois", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/obadias/1");
    await expect(page.locator(".bible-chapter-title")).toBeVisible();
    await page.evaluate(() => {
      window.__falas = 0;
      window.listenStart = () => window.__falas++; // nada é falado de verdade
      listen.segs = [{ text: "x", el: 0 }];
    });
    await page.route(/\/data\/bible\/blivre\/JON\.json/, (r) => r.abort());
    // fim do capítulo: a leitura abre o próximo sozinha
    await page.evaluate(() => {
      listen.next = "/biblia/jonas/1";
      listenFinished();
    });
    await expect(page.getByText("Não foi possível abrir a Bíblia agora")).toBeVisible();
    expect(await page.evaluate(() => listen.autoNext)).toBe(false);
    await page.unroute(/\/data\/bible\/blivre\/JON\.json/);
    await page.evaluate(() => navigateTo("/harpa"));
    await page.evaluate(() => navigateTo("/biblia/joao/1"));
    await expect(page.locator(".bible-chapter-title")).toContainText("João");
    expect(await page.evaluate(() => [window.__falas, listen.playing])).toEqual([0, false]);
  });

  test("saiu para outra página antes de o próximo carregar: desarma", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/obadias/1");
    await expect(page.locator(".bible-chapter-title")).toBeVisible();
    await page.evaluate(() => {
      window.__falas = 0;
      window.listenStart = () => window.__falas++;
      listen.autoNext = true;
      listen.next = "/biblia/jonas/1";
      navigateTo("/harpa");
    });
    expect(await page.evaluate(() => listen.autoNext)).toBe(false);
    await page.evaluate(() => navigateTo("/biblia/jonas/1"));
    await expect(page.locator(".bible-chapter-title")).toContainText("Jonas");
    expect(await page.evaluate(() => window.__falas)).toBe(0);
  });

  test("a continuidade normal segue funcionando", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/obadias/1");
    await expect(page.locator(".bible-chapter-title")).toBeVisible();
    await page.evaluate(() => {
      window.__falas = 0;
      window.listenStart = () => window.__falas++;
      listen.segs = [{ text: "x", el: 0 }];
      listen.next = "/biblia/jonas/1";
      listenFinished();
    });
    await expect(page.locator(".bible-chapter-title")).toContainText("Jonas");
    await expect.poll(() => page.evaluate(() => window.__falas)).toBe(1);
  });
});

test.describe("AUD-90: contraste do leitor", () => {
  for (const tema of ["claro", "escuro"]) {
    for (const leitor of ["claro", "escuro"]) {
      test(`site ${tema}, leitor ${leitor}: letras do Salmo 119 e "ARA · NVI · NTLH" ≥ 4,5:1`, async ({ page }) => {
        await preparar(page, { tema, leitor });
        await page.goto("/biblia/salmos/119");
        await expect(page.locator(".bible-reader")).toHaveAttribute("data-theme", leitor);
        await expect(page.locator("html")).toHaveClass(tema === "escuro" ? /tema-escuro/ : /tema-claro/);
        const letra = page.locator(".bible-ps-letter").first();
        await expect(letra).toHaveText(/Álefe/i);
        expect(await contraste(letra)).toBeGreaterThanOrEqual(4.5);
        const small = page.locator(".bible-ver-btn small");
        if (await small.isVisible()) expect(await contraste(small)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  test("o botão de lua troca o tema do leitor pelo teclado", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/salmos/119");
    const lua = page.getByRole("button", { name: "Alternar tema escuro" });
    await lua.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".bible-reader")).toHaveAttribute("data-theme", "escuro");
    // a troca de tema tem transição de 0,3 s: mede quando as cores assentam
    await expect.poll(() => contraste(page.locator(".bible-ps-letter").first())).toBeGreaterThanOrEqual(4.5);
  });
});

test.describe("AUD-98: busca", () => {
  for (const [texto, destino] of [
    ["João 3:16-18,20", "/biblia/joao/3/16-18,20"],
    ["Jo 3 16", "/biblia/joao/3/16"],
    ["I Coríntios 13", "/biblia/1-corintios/13"],
  ]) {
    test(`"${texto}" abre ${destino}`, async ({ page }) => {
      await preparar(page);
      await page.goto("/biblia");
      const campo = page.getByLabel("Buscar livro ou referência");
      await campo.fill(texto);
      await campo.press("Enter");
      await expect(page).toHaveURL(new RegExp(destino.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"));
      await expect(page.locator(".bible-chapter-title")).toBeVisible();
    });
  }

  test("Salmo 151 diz quantos capítulos Salmos tem", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia");
    const campo = page.getByLabel("Buscar livro ou referência");
    await campo.fill("Salmo 151");
    await campo.press("Enter");
    await expect(page.locator("#bibleSearchError")).toHaveText(/Salmos tem 150 capítulos/);
  });

  test("filtro mostra o livro digitado com número romano", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia");
    await page.getByLabel("Buscar livro ou referência").fill("II Reis 2");
    await expect(page.locator(".bible-book:visible")).toHaveCount(1);
    await expect(page.locator(".bible-book:visible strong")).toHaveText("2 Reis");
  });
});

test.describe("AUD-99: Palavra Diária com data inválida", () => {
  for (const data of ["2026-02-31", "0000-00-00"]) {
    test(`/palavra/${data} mostra a Palavra de hoje, sem erro`, async ({ page }) => {
      const erros = [];
      page.on("pageerror", (e) => erros.push(String(e)));
      page.on("console", (m) => m.type() === "error" && /TypeError/.test(m.text()) && erros.push(m.text()));
      await preparar(page);
      await page.goto(`/palavra/${data}`);
      await expect(page.locator(".palavra-verse")).toBeVisible();
      await expect(page.locator("#palavraRoot h1")).toHaveText("Palavra Diária");
      await expect(page.getByText("Não foi possível abrir a Palavra agora")).toHaveCount(0);
      await expect(page.locator(".palavra-hero")).not.toContainText("março");
      expect(erros).toEqual([]);
    });
  }
});

test.describe("AUD-92 e AUD-93", () => {
  test("nome acessível começa pelo texto visível", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/joao/3");
    await expect(page.getByRole("link", { name: /^João 3, escolher outro capítulo$/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Ler na NVI/ })).toBeVisible();
  });

  test("Passagem não encontrada tem h1", async ({ page }) => {
    await preparar(page);
    await page.goto("/biblia/joao/99");
    await expect(page.getByRole("heading", { level: 1, name: "Passagem não encontrada" })).toHaveCount(1);
    await expect(page.getByText("João tem 21 capítulos.")).toBeVisible();
  });
});
