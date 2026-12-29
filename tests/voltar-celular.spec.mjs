// O "voltar" do celular (botão do Android, gesto do iPhone) com uma janela ou o menu ☰
// aberto fecha só o que está por cima, sem sair da página (acertarHistorico, js/site.js).
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context, page }) => {
  // Só leitura, e nada do YouTube: a janela abre com o aviso "Carregar YouTube".
  await context.route("**/*", (route) => (["GET", "HEAD", "OPTIONS"].includes(route.request().method()) ? route.continue() : route.abort()));
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
});

const janela = (page) => page.locator("#modalRoot [data-modal]:not(.closing)");
const menu = (page) => page.locator("#mobileMenu.open");
const caminho = (page) => page.evaluate(() => location.pathname);
const pronto = (page) => page.waitForFunction(() => typeof openModal === "function" && storageReady === true && document.querySelector("#siteRoot main"));

// Conteúdo de mentira: não depende do que estiver publicado no dia.
const VIDEO = { id: "v1", title: "Culto de teste", youtubeUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa", category: "Cultos", date: "2026-01-04", description: "" };
const EPISODIO = { id: "ep1", title: "Pregação de teste", description: "Texto.", episode_number: 1, cover_url: "", audio_url: "", spotify_url: "", youtube_url: "", published_at: "2026-01-04T12:00:00Z", status: "Publicado", created_at: "" };
const preparar = async (page) => {
  await pronto(page);
  await page.evaluate(
    ([v, p]) => {
      ["videos", "podcasts", "news"].forEach((t) => fullLists.add(t));
      data.videos = [v];
      data.podcasts = [p];
      window.mostrarResumo = async () => {}; // o resumo é lido do banco
      renderSite();
    },
    [VIDEO, EPISODIO],
  );
};
// Começa no início e entra na página por dentro do site, para o voltar ter para onde ir.
const entrar = async (page, para) => {
  await page.goto("/");
  await preparar(page);
  await page.evaluate((p) => navigateTo(p), para);
  await expect.poll(() => caminho(page)).toBe(para);
};

test("vídeo aberto: o voltar fecha a janela, fica na página e não muda a rolagem", async ({ page }) => {
  await entrar(page, "/videos");
  await page.evaluate(() => (document.querySelector("#siteRoot main").dataset.marca = "mesma"));
  await page.waitForTimeout(100); // a página nova ainda sobe para o topo no quadro seguinte
  await page.evaluate(() => {
    document.getElementById("siteRoot").style.paddingBottom = "2000px";
    scrollTo({ top: 150, behavior: "instant" });
  });
  await page.evaluate(() => openVideoModal("v1"));
  await expect(janela(page)).toHaveCount(1);
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  expect(await caminho(page)).toBe("/videos");
  expect(await page.evaluate(() => [document.querySelector("#siteRoot main").dataset.marca, Math.round(scrollY)])).toEqual(["mesma", 150]);
  await page.goBack(); // sem janela: agora sim, a página de antes
  await expect.poll(() => caminho(page)).toBe("/");
});

for (const como of ["no X", "com Esc", "no fundo escuro"]) {
  test(`janela fechada ${como} não deixa um "voltar" sobrando`, async ({ page }) => {
    await entrar(page, "/videos");
    await page.evaluate(() => openVideoModal("v1"));
    await expect(janela(page)).toHaveCount(1);
    if (como === "no X") await page.locator(".modal-close").click();
    else if (como === "com Esc") await page.keyboard.press("Escape");
    else await page.locator("[data-modal]").click({ position: { x: 5, y: 5 } });
    await expect(page.locator("[data-modal]")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state?.janelas || 0)).toBe(0);
    expect(await caminho(page)).toBe("/videos");
    await page.goBack();
    await expect.poll(() => caminho(page)).toBe("/");
  });
}

test("menu ☰: o voltar fecha o menu; pelo link do menu, o voltar cai na página de antes", async ({ page }, info) => {
  test.skip(info.project.name !== "celular", "o ☰ só existe no celular");
  await entrar(page, "/cultos");
  await page.locator(".hamburger").click();
  await expect(menu(page)).toHaveCount(1);
  await page.goBack();
  await expect(menu(page)).toHaveCount(0);
  expect(await caminho(page)).toBe("/cultos");
  expect(await page.evaluate(() => [document.body.classList.contains("mobile-menu-open"), document.querySelector("#siteRoot main").inert])).toEqual([false, false]);

  await page.locator(".hamburger").click();
  await page.locator('#mobileMenu a[href="/sobre"]').click();
  await expect.poll(() => caminho(page)).toBe("/sobre");
  await expect(menu(page)).toHaveCount(0);
  await page.goBack(); // um toque só: não para na entrada do menu
  await expect.poll(() => caminho(page)).toBe("/cultos");
  await expect(page.locator("h1")).toHaveText("Horários dos cultos");
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.janelas || 0)).toBe(0);
  await page.goForward(); // e o avançar também não
  await expect.poll(() => caminho(page)).toBe("/sobre");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/cultos");
  await expect.poll(() => page.evaluate(() => history.state?.janelas || 0)).toBe(0);
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});

test("janela aberta pelo menu: o voltar fecha uma de cada vez", async ({ page }, info) => {
  test.skip(info.project.name !== "celular", "o ☰ só existe no celular");
  await entrar(page, "/cultos");
  await page.locator(".hamburger").click();
  await page.evaluate(() => openModal("<p>Teste</p>", { label: "Teste" }));
  await expect(janela(page)).toHaveCount(1);
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  await expect(menu(page)).toHaveCount(1);
  await page.goBack();
  await expect(menu(page)).toHaveCount(0);
  expect(await caminho(page)).toBe("/cultos");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});

test("foto ampliada: o voltar fecha a foto, depois a janela", async ({ page }) => {
  await entrar(page, "/departamentos");
  await page.evaluate(() => {
    openModal("<p>Departamento</p>", { label: "Departamento" });
    window.currentMinistryPhotos = [{ image_url: "/assets/img/logo-adbelem.png", caption: "Foto" }];
    openPhotoLightbox(0);
  });
  await page.goBack();
  await expect(page.locator("#photoLightbox")).toHaveCount(0);
  await expect(janela(page)).toHaveCount(1);
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  expect(await caminho(page)).toBe("/departamentos");
});

test("episódio aberto na lista: endereço próprio, e o voltar fecha e devolve /podcast", async ({ page }) => {
  await entrar(page, "/podcast");
  await page.evaluate(() => openPodcastModal("ep1"));
  await expect.poll(() => caminho(page)).toBe("/podcast/ep1");
  await page.goBack();
  await expect(page.locator("[data-modal]")).toHaveCount(0);
  expect(await caminho(page)).toBe("/podcast");
  // Um versículo citado: lê na Bíblia, e o voltar traz o episódio de volta
  await page.evaluate(() => openPodcastModal("ep1"));
  await expect(janela(page)).toHaveCount(1);
  await page.evaluate(() => navigateTo("/sobre"));
  await expect(janela(page)).toHaveCount(0);
  await page.goBack();
  await expect(janela(page)).toHaveCount(1);
  expect(await caminho(page)).toBe("/podcast/ep1");
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  await expect.poll(() => caminho(page)).toBe("/podcast");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});

test("episódio aberto por um link: o voltar sai para a página de antes, como em qualquer página", async ({ page }) => {
  await entrar(page, "/podcast/ep1");
  await expect(janela(page)).toHaveCount(1);
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
  await expect(janela(page)).toHaveCount(0);
  await page.goForward();
  await expect(janela(page)).toHaveCount(1);
  await page.locator(".modal-close").click();
  await expect.poll(() => caminho(page)).toBe("/podcast");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});

test("fechar uma janela e abrir outra no mesmo toque continua com uma entrada só", async ({ page }) => {
  await entrar(page, "/cultos");
  await page.evaluate(() => openModal("<p>Primeira</p>", { label: "Primeira" }));
  await page.evaluate(() => {
    closeModal({ instant: true });
    openModal("<p>Segunda</p>", { label: "Segunda" });
  });
  await page.waitForTimeout(100);
  await expect(janela(page)).toContainText("Segunda");
  expect(await page.evaluate(() => history.state.janelas)).toBe(1);
  // fecha e abre outra antes de o navegador terminar de voltar
  await page.evaluate(() => {
    closeModal({ instant: true });
    setTimeout(() => openModal("<p>Terceira</p>", { label: "Terceira" }), 1);
  });
  await page.waitForTimeout(200);
  await expect(janela(page)).toContainText("Terceira");
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  expect(await caminho(page)).toBe("/cultos");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});

test("link tocado logo depois de fechar a janela abre a página, e o voltar cai na de antes", async ({ page }) => {
  await entrar(page, "/cultos");
  for (const espera of [0, 1, 5]) {
    await page.evaluate(
      (ms) =>
        new Promise((ok) => {
          openModal("<p>Teste</p>", { label: "Teste" });
          setTimeout(() => {
            closeModal();
            setTimeout(() => ok(navigateTo("/sobre")), ms); // o navegador ainda está tirando a entrada da janela
          }, 50);
        }),
      espera,
    );
    await expect.poll(() => caminho(page)).toBe("/sobre");
    await page.waitForTimeout(250);
    expect(await caminho(page)).toBe("/sobre");
    await expect(page.locator("[data-modal]")).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => caminho(page)).toBe("/cultos");
    await expect.poll(() => page.evaluate(() => history.state?.janelas || 0)).toBe(0);
  }
});

test("página recarregada com a janela aberta: não sobra um voltar sem efeito", async ({ page }) => {
  await entrar(page, "/cultos");
  await page.evaluate(() => openModal("<p>Teste</p>", { label: "Teste" }));
  await page.reload();
  await pronto(page);
  await expect.poll(() => page.evaluate(() => history.state?.janelas || 0)).toBe(0);
  expect(await caminho(page)).toBe("/cultos");
  await page.goBack();
  await expect.poll(() => caminho(page)).toBe("/");
});
