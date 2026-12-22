// ============================================================
// Culto em várias partes (Fase 2): um card só no /videos, botões Parte 1 ·
// Parte 2, "a Parte 2 começa em 5 s" e os botões do painel. Os vídeos são de
// mentira (montados na página); nada é gravado e o YouTube não é carregado
// (sem permissão de cookies, fica o aviso no lugar do player).
// ============================================================
import { test, expect } from "@playwright/test";

const VIDEOS = [
  { id: "p2", title: "Culto da Família - 20 de dezembro de 2026 (parte 2)", description: "Pregação sobre a esperança", category: "Cultos", youtubeUrl: "https://www.youtube.com/watch?v=BBBBBBBBBBB", youtube_id: "BBBBBBBBBBB", date: "2026-12-20", culto: "c1", parte: 2 },
  { id: "p1", title: "Culto da Família - 20 de dezembro de 2026", description: "", category: "Cultos", youtubeUrl: "https://www.youtube.com/watch?v=AAAAAAAAAAA", youtube_id: "AAAAAAAAAAA", date: "2026-12-20", culto: "c1", parte: 1 },
  { id: "s1", title: "Ceia do Senhor - 20 de dezembro de 2026", description: "", category: "Ceia", youtubeUrl: "https://www.youtube.com/watch?v=CCCCCCCCCCC", youtube_id: "CCCCCCCCCCC", date: "2026-12-20", culto: null, parte: null },
];

test.beforeEach(async ({ page, context }) => {
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) || /\/rest\/v1\/rpc\/library_status\b/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  await context.route("https://img.youtube.com/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
});

async function abrirVideos(page) {
  await page.goto("/videos");
  await page.waitForFunction(() => typeof videosListHTML === "function" && document.getElementById("videosList"));
  await page.evaluate((lista) => {
    data.videos = lista;
    videosShown = VIDEOS_POR_VEZ;
    refreshVideoList();
  }, VIDEOS);
}

test("um card por culto, com o selo '2 partes'; a busca acha palavra da Parte 2", async ({ page }) => {
  await abrirVideos(page);
  const cards = page.locator("#videosList .video-card");
  await expect(cards).toHaveCount(2);
  await expect(page.locator("#videosCount")).toHaveText("2 vídeos");
  await expect(cards.first().locator(".partes-tag")).toHaveText(/2 partes/);
  await expect(cards.first()).toHaveAccessibleName(/^Cultos Culto da Família - 20 de dezembro de 2026 ?, em 2 partes 20 de dezembro de 2026 ?, assistir$/);
  // o "em 2 partes" do título é só para o leitor de tela (N-27)
  await expect(cards.first().locator("h3")).toHaveText("Culto da Família - 20 de dezembro de 2026, em 2 partes");
  await expect(cards.first().locator("h3 .sr-only")).toHaveText(", em 2 partes");
  await expect(cards.nth(1).locator(".partes-tag")).toHaveCount(0);

  await page.fill("#videoSearch", "esperança");
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator(".partes-tag")).toHaveText(/2 partes/);
});

test("filtro e busca olham o culto inteiro: chip só da categoria do card; palavras de partes diferentes acham (N-24)", async ({ page }) => {
  await abrirVideos(page);
  await page.evaluate((lista) => {
    data.videos = lista.map((v) => (v.id === "p2" ? { ...v, category: "Pregações" } : v.id === "p1" ? { ...v, description: "Louvor e avisos" } : v));
    renderSite();
  }, VIDEOS);
  // "Pregações" só existe na Parte 2: o card mostra "Cultos", então não há chip que dê lista vazia
  await expect(page.locator(".filter-row .filter-chip", { hasText: "Pregações" })).toHaveCount(0);
  await expect(page.locator(".filter-row .filter-chip", { hasText: "Cultos" })).toHaveCount(1);
  // "louvor" está na Parte 1 e "esperança" na Parte 2
  await page.fill("#videoSearch", "louvor esperança");
  const cards = page.locator("#videosList .video-card");
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator(".partes-tag")).toHaveText(/2 partes/);
});

test("a janela tem Parte 1 · Parte 2 e o botão da próxima parte", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAttribute("aria-label", /em 2 partes/);
  await expect(dialog.getByText("este culto ficou em 2 partes")).toBeVisible();
  const p1 = dialog.getByRole("button", { name: "Parte 1", exact: true });
  const p2 = dialog.getByRole("button", { name: "Parte 2", exact: true });
  await expect(p1).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/AAAAAAAAAAA\?.*enablejsapi=1/);

  await dialog.getByRole("button", { name: "Assistir a Parte 2" }).click();
  await expect(p2).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/BBBBBBBBBBB\?/);
  await expect(dialog.getByRole("button", { name: /Assistir a Parte/ })).toHaveCount(0);

  await p1.click();
  await expect(p1).toHaveAttribute("aria-pressed", "true");
  await expect(p1).toBeFocused();
});

test("trocar de parte mostra a descrição dela e avisa o leitor de tela; o título fica o do culto (N-25, N-41)", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");
  const titulo = dialog.locator("h3");
  await expect(titulo).toHaveText("Culto da Família - 20 de dezembro de 2026");
  // a Parte 1 não tem descrição: nada de mostrar a da Parte 2
  await expect(dialog.locator("#parteDesc")).toBeHidden();
  await expect(dialog.locator("#parteAnuncio")).toHaveText("");

  await dialog.getByRole("button", { name: "Parte 2", exact: true }).click();
  await expect(dialog.locator("#parteDesc")).toHaveText("Pregação sobre a esperança");
  await expect(dialog.locator("#parteDesc")).toBeVisible();
  await expect(titulo).toHaveText("Culto da Família - 20 de dezembro de 2026");
  await expect(dialog.locator("#parteAnuncio")).toHaveText("Tocando a Parte 2 de 2.");

  await dialog.getByRole("button", { name: "Parte 1", exact: true }).click();
  await expect(dialog.locator("#parteDesc")).toBeHidden();
  await expect(dialog.locator("#parteAnuncio")).toHaveText("Tocando a Parte 1 de 2.");

  // aberta direto na Parte 2 (ex.: link da Parte 2): já mostra a descrição dela
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => openVideoModal("p2"));
  await expect(page.getByRole("dialog").locator("#parteDesc")).toHaveText("Pregação sobre a esperança");
});

test("quando a Parte 1 termina: conta 5 s e segue; Cancelar para; mensagem de outro site é ignorada", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");

  // mensagem que não vem do player do YouTube: nada acontece
  await page.evaluate(() => window.dispatchEvent(new MessageEvent("message", { origin: "https://golpe.example", data: '{"event":"onStateChange","info":0}' })));
  await expect(dialog.getByText(/começa em/)).toHaveCount(0);

  // o foco estava em "Assistir a Parte 2", que some: passa para "Assistir agora" (N-26)
  await dialog.getByRole("button", { name: "Assistir a Parte 2" }).focus();
  await page.evaluate(() => videoParteTerminou());
  await expect(dialog.locator(".partes-segue")).toHaveText(/A Parte 2 começa em \d s/);
  await expect(dialog.getByRole("button", { name: "Assistir agora" })).toBeFocused();
  // uma região viva só, com a frase uma vez; o número que desce não é lido (N-26)
  await expect(dialog.locator("#parteAnuncio")).toHaveText("A Parte 2 começa em 5 segundos. Para ficar nesta parte, use o botão Cancelar.");
  expect(await dialog.locator(".partes-segue").evaluate((el) => !!el.closest("[aria-live], [role=status]"))).toBe(false);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog.getByText(/começa em/)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Assistir a Parte 2" })).toBeFocused();
  await expect(dialog.locator("#parteAnuncio")).toHaveText("Contagem cancelada. Você continua na Parte 1.");

  // depois de Cancelar, outro "terminou" da mesma parte não recomeça (N-47)...
  await page.evaluate(() => videoParteTerminou());
  await page.waitForTimeout(300);
  await expect(dialog.getByText(/começa em/)).toHaveCount(0);
  // ...até a pessoa dar play de novo
  await page.evaluate(() => {
    videoParteTocando();
    videoParteTerminou();
  });
  await expect(dialog.getByRole("button", { name: "Parte 2", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 8000 });
  await expect(dialog.locator("#parteFrame [data-src]")).toHaveAttribute("data-src", /embed\/BBBBBBBBBBB\?/);

  // fechar a janela para tudo (sem erro depois)
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => videoPartes)).toBeNull();
});

test("sem 'Sempre permitir': quem tocou em 'Carregar YouTube' na Parte 1 não vê o aviso de novo na Parte 2 (N-04)", async ({ page, context }) => {
  // o YouTube não é carregado: o player vira uma página vazia
  await context.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>player</title>" }));
  await abrirVideos(page);
  await page.locator("#videosList .video-card").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#parteFrame .embed-gate")).toHaveCount(1);
  await dialog.locator("#parteFrame").getByRole("button", { name: "Carregar YouTube" }).click();
  await expect(dialog.locator("#parteFrame iframe")).toHaveAttribute("src", /embed\/AAAAAAAAAAA\?/);

  // a Parte 1 terminou: a Parte 2 entra tocando, sem o aviso de cookies
  await page.evaluate(() => videoParteTerminou());
  await expect(dialog.getByRole("button", { name: "Parte 2", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 8000 });
  await expect(dialog.locator("#parteFrame iframe")).toHaveAttribute("src", /embed\/BBBBBBBBBBB\?.*autoplay=1/);
  await expect(dialog.locator("#parteFrame .embed-gate")).toHaveCount(0);

  // tirou a permissão (o player sai da tela): a outra parte volta a pedir
  await page.evaluate(() => unloadThirdPartyIframes());
  await dialog.getByRole("button", { name: "Parte 1", exact: true }).click();
  await expect(dialog.locator("#parteFrame .embed-gate")).toHaveCount(1);
  await expect(dialog.locator("#parteFrame iframe")).toHaveCount(0);
});

test("vídeo sozinho abre como antes, sem botões de parte", async ({ page }) => {
  await abrirVideos(page);
  await page.locator("#videosList .video-card").nth(1).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-src]")).toHaveAttribute("data-src", /embed\/CCCCCCCCCCC\?autoplay=1&rel=0/);
  await expect(dialog.locator("[data-src]")).not.toHaveAttribute("data-src", /enablejsapi/);
  await expect(dialog.getByRole("button", { name: /Parte/ })).toHaveCount(0);
});

test("início: 'Última transmissão' mostra o culto em partes", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof latestVideoHTML === "function");
  const html = await page.evaluate((lista) => {
    data.videos = lista;
    return latestVideoHTML();
  }, VIDEOS);
  expect(html).toContain("· 2 partes");
  expect(html).toContain('data-id="p1"');
  // o botão da miniatura diz que são partes, como o card de /videos (N-49)
  expect(html).toContain('aria-label="Culto da Família - 20 de dezembro de 2026, em 2 partes, assistir"');
});

test("início: com a lista curta, a Parte 1 de fora não some da janela: busca a lista completa antes (N-49)", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof openVideoModal === "function" && storageReady === true);
  await page.evaluate((lista) => {
    // a lista curta (12) só pegou a Parte 2; a completa tem as duas
    data.videos = lista.filter((v) => v.id === "p2");
    fullLists.delete("videos");
    window.ensureFullList = async () => {
      data.videos = lista;
      fullLists.add("videos");
      return true;
    };
    openVideoModal("p2");
  }, VIDEOS);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAttribute("aria-label", /em 2 partes/);
  await expect(dialog.getByRole("button", { name: "Parte 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Parte 1", exact: true })).toBeVisible();
});

test("painel: selo 'Parte 1 de 2', juntar/separar/setas chamam as funções do banco", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof partesAdminHTML === "function", null, { timeout: 30000 });
  const r = await page.evaluate((lista) => {
    data.videos = lista;
    const chamadas = [];
    supabaseClient.rpc = async (nome, args) => (chamadas.push([nome, args]), { data: null, error: null });
    window.confirm = () => true;
    window.recarregarVideosAdmin = async () => {};
    return { chamadas, p2: partesAdminHTML(data.videos[0], 0), p1: partesAdminHTML(data.videos[1], 1), solto: partesAdminHTML(data.videos[2], 2) };
  }, VIDEOS);
  expect(r.p2).toContain("Parte 2 de 2");
  expect(r.p2).toContain("juntada automaticamente");
  expect(r.p2).toContain("moverParte(0, -1)");
  expect(r.p2).not.toContain("juntarComAnterior"); // a anterior já é do mesmo culto
  expect(r.p1).toContain("Parte 1 de 2");
  expect(r.p1).toContain("juntarComAnterior(1)"); // a anterior (a Ceia) é outro culto
  expect(r.solto).toBe(""); // última da lista, sozinha: nada a juntar

  const chamadas = await page.evaluate(async () => {
    const log = [];
    supabaseClient.rpc = async (nome, args) => (log.push([nome, args]), { data: null, error: null });
    await juntarComAnterior(1);
    await separarParte(0);
    await moverParte(0, -1);
    return log;
  });
  expect(chamadas).toEqual([
    ["videos_juntar", { p_video: "p1", p_com: "s1" }],
    ["videos_separar", { p_video: "p2" }],
    ["videos_ordem", { p_culto: "c1", p_ids: ["p2", "p1"] }],
  ]);
});

test("painel: pregação em trechos na Parte 1 (+ adicionar parte, Remover, Salvar grava os trechos)", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof trechosPregacaoHTML === "function", null, { timeout: 30000 });
  await page.evaluate((lista) => {
    data.videos = lista;
    data.podcasts = [];
    pregRows = {
      AAAAAAAAAAA: { video_id: "AAAAAAAAAAA", titulo: "Culto da Família", status: "conferir", inicio: 4200, fim: null, pregador: "", tema: "", texto: "", partes: ["AAAAAAAAAAA", "BBBBBBBBBBB"], trechos: null },
    };
    window.gravado = [];
    supabaseClient.from = (t) => ({ upsert: (linha) => (gravado.push([t, linha]), { select: () => ({ single: async () => ({ data: linha, error: null }) }) }) });
    window.adminEnsureAccess = async () => true;
    const caixa = document.createElement("div");
    caixa.id = "teste-preg";
    caixa.style.cssText = "position:relative;z-index:99999;background:#fff";
    document.body.prepend(caixa);
    window.renderAdmin = () => {
      caixa.innerHTML = `<div id="cx-p2">${pregacaoHTML(data.videos[0], 0)}</div><div id="cx-p1">${pregacaoHTML(data.videos[1], 1)}</div>`;
    };
    renderAdmin();
  }, VIDEOS);

  // Parte 2: só o aviso; Parte 1: a caixa com um trecho
  await expect(page.locator("#cx-p2")).toHaveText(/A pregação deste culto fica na Parte 1/);
  const p1 = page.locator("#cx-p1");
  await expect(p1.locator(".preg-trecho")).toHaveCount(1);
  await expect(p1.locator("#preg-tv-1-0")).toHaveValue("AAAAAAAAAAA");
  await expect(p1.locator("#preg-ti-1-0")).toHaveValue("1:10:00");
  await expect(p1.locator("#preg-ini-1")).toHaveCount(0); // sem os campos de vídeo sozinho

  // o que foi digitado continua depois de "+ adicionar parte"
  await p1.locator("#preg-pregador-1").fill("Pr. João");
  await p1.getByRole("button", { name: "+ adicionar parte" }).dispatchEvent("click");
  await expect(p1.locator(".preg-trecho")).toHaveCount(2);
  await expect(p1.locator("#preg-tv-1-1")).toHaveValue("BBBBBBBBBBB"); // a parte seguinte
  await expect(p1.locator("#preg-ti-1-1")).toHaveValue("0:00:00");
  await expect(p1.locator("#preg-pregador-1")).toHaveValue("Pr. João");
  await expect(p1.locator("#preg-ti-1-1")).toBeFocused();

  // terceiro trecho e Remover
  await p1.getByRole("button", { name: "+ adicionar parte" }).dispatchEvent("click");
  await expect(p1.locator(".preg-trecho")).toHaveCount(3);
  await p1.getByRole("button", { name: "Remover o trecho 3" }).dispatchEvent("click");
  await expect(p1.locator(".preg-trecho")).toHaveCount(2);

  // sobreposição na mesma parte: não grava
  const erro = await page.evaluate(() => validarTrechos([{ video: "AAAAAAAAAAA", inicio: 100, fim: 500 }, { video: "AAAAAAAAAAA", inicio: 400, fim: 900 }], ["AAAAAAAAAAA", "BBBBBBBBBBB"]));
  expect(erro).toMatch(/mesma parte e se sobrepõem/);
  // fora de sequência (trechos 1 e 3, com outra parte no meio): também não grava (N-14)
  const erro2 = await page.evaluate(() =>
    validarTrechos(
      [{ video: "AAAAAAAAAAA", inicio: 100, fim: 500 }, { video: "BBBBBBBBBBB", inicio: 0, fim: 60 }, { video: "AAAAAAAAAAA", inicio: 300, fim: 900 }],
      ["AAAAAAAAAAA", "BBBBBBBBBBB"],
    ),
  );
  expect(erro2).toBe("Os trechos 1 e 3 são da mesma parte e se sobrepõem.");

  await p1.locator("#preg-tf-1-1").fill("0:30:00");
  await p1.getByRole("button", { name: "Gerar o áudio" }).dispatchEvent("click");
  await expect.poll(() => page.evaluate(() => gravado.length)).toBe(1);
  const [tabela, linha] = await page.evaluate(() => gravado[0]);
  expect(tabela).toBe("pregacoes");
  expect(linha).toMatchObject({
    video_id: "AAAAAAAAAAA",
    inicio: 4200,
    fim: null,
    status: "fila",
    pregador: "Pr. João",
    partes: ["AAAAAAAAAAA", "BBBBBBBBBBB"],
    trechos: [
      { video: "AAAAAAAAAAA", inicio: 4200, fim: null },
      { video: "BBBBBBBBBBB", inicio: 0, fim: 1800 },
    ],
  });
});

test("painel: um trecho só, na Parte 1, grava como sempre (início e fim, sem trechos)", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof trechosPregacaoHTML === "function", null, { timeout: 30000 });
  const linha = await page.evaluate(async (lista) => {
    data.videos = lista;
    data.podcasts = [];
    pregRows = {};
    pregacoes.AAAAAAAAAAA = { inicio: 3600, fim: 6000, pregador: "", tema: "", texto_biblico: "", confianca: "alta", avisos: [] };
    let gravada = null;
    supabaseClient.from = () => ({ upsert: (l) => ((gravada = l), { select: () => ({ single: async () => ({ data: l, error: null }) }) }) });
    window.adminEnsureAccess = async () => true;
    const caixa = document.createElement("div");
    document.body.prepend(caixa);
    window.renderAdmin = () => (caixa.innerHTML = pregacaoHTML(data.videos[1], 1));
    renderAdmin();
    await salvarPregacao(1);
    return gravada;
  }, VIDEOS);
  expect(linha).toMatchObject({ video_id: "AAAAAAAAAAA", inicio: 3600, fim: 6000, trechos: null, partes: ["AAAAAAAAAAA", "BBBBBBBBBBB"] });
});
