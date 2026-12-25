// Notificações no celular: botão, janela, ligar/desligar (com o navegador de mentira) e
// o envio pelo painel. Nada é gravado nem enviado de verdade.
import { test, expect } from "@playwright/test";

const CHAVE = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"; // exemplo da RFC 8291
let pedidos;
let resposta; // o que o "servidor" responde ao envio do painel
test.beforeEach(async ({ context, page }) => {
  pedidos = [];
  resposta = { ok: true, total: 3, enviadas: 3, falhas: 0 };
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    // Navegador de mentira: aceita a permissão e cria uma inscrição.
    let sub = null;
    window.permissao = "default";
    window.pediu = 0;
    Object.defineProperty(Notification, "permission", { get: () => window.permissao });
    Notification.requestPermission = async () => (window.pediu++, (window.permissao = window.vaiNegar ? "denied" : "granted"));
    const pushManager = {
      getSubscription: async () => sub,
      subscribe: async ({ applicationServerKey }) =>
        (sub = {
          endpoint: "https://fcm.googleapis.com/fcm/send/teste",
          options: { applicationServerKey },
          toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/teste", keys: { p256dh: "x", auth: "y" } }),
          unsubscribe: async () => ((sub = null), true),
        }),
    };
    Object.defineProperty(navigator.serviceWorker, "ready", { get: async () => ({ pushManager }) });
  });
  await context.route("**/*", (route) => {
    const r = route.request();
    if (/\/api\/dados\?o=push$/.test(r.url())) {
      if (r.method() === "GET") return route.fulfill({ json: { chave: CHAVE } });
      pedidos.push(r.postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    if (/\/api\/rotina\/notificar$/.test(r.url())) {
      pedidos.push(r.postDataJSON());
      return route.fulfill({ status: resposta.error ? 429 : 200, json: resposta });
    }
    return ["GET", "HEAD", "OPTIONS"].includes(r.method()) || /\/rpc\/library_status\b/.test(r.url()) ? route.continue() : route.abort();
  });
});

const abrirCultos = async (page) => {
  await page.goto("/cultos");
  await expect(page.locator("body")).toHaveClass(/can-notify/);
  // tira a trava "só leitura" do computador; a rota de cima responde no lugar do servidor
  await page.evaluate(() => (window.fetch = nativeFetch));
};

test("ligar, trocar a escolha e desligar", async ({ page }) => {
  await abrirCultos(page);
  expect(await page.evaluate(() => window.pediu)).toBe(0); // nunca pede sozinho
  const convite = page.locator(".notif-convite").getByRole("button", { name: "Receber avisos" });
  await convite.click();
  const janela = page.getByRole("dialog", { name: "Avisos no celular" });
  await expect(janela.getByRole("checkbox")).toHaveCount(2);
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/notif-${test.info().project.name}.png` });
  await janela.getByRole("checkbox", { name: /Avisos e mudanças/ }).uncheck();
  await janela.getByRole("button", { name: "Ativar" }).click();
  await expect(janela).toHaveCount(0);
  expect(pedidos).toEqual([{ acao: "ligar", inscricao: { endpoint: "https://fcm.googleapis.com/fcm/send/teste", keys: { p256dh: "x", auth: "y" } }, temas: ["aovivo"] }]);

  await convite.click();
  await expect(janela.getByRole("checkbox", { name: /Avisos e mudanças/ })).not.toBeChecked(); // lembra a escolha
  await janela.getByRole("button", { name: "Desligar os avisos" }).click();
  await expect(janela).toHaveCount(0);
  expect(pedidos[1].acao).toBe("desligar");
  expect(await page.evaluate(() => localStorage.getItem("notificacoes"))).toBeNull();
});

test("permissão negada: nada é enviado e a janela explica como liberar", async ({ page }) => {
  await abrirCultos(page);
  await page.evaluate(() => (window.vaiNegar = true));
  const convite = page.locator(".notif-convite").getByRole("button", { name: "Receber avisos" });
  await convite.click();
  await page.getByRole("button", { name: "Ativar" }).click();
  await expect(page.locator("#appToast")).toContainText("Sem a permissão");
  expect(pedidos).toEqual([]);
  await page.evaluate(() => closeModal({ instant: true }));
  await convite.click();
  await expect(page.getByRole("dialog")).toContainText("bloqueadas");
});

test("painel: envia a notificação escrita e a da mudança de culto, com confirmação", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  await page.evaluate(() => {
    window.fetch = nativeFetch; // a rota de cima responde no lugar do servidor
    adminEnsureAccess = async () => true;
    adminAuthed = true; adminGate = null; adminCheckedAt = Date.now();
    supabaseClient.rpc = async () => ({ data: { avisos: 3, aovivo: 2 }, error: null });
    supabaseClient.auth.getSession = async () => ({ data: { session: { access_token: "t" } } });
    adminTab = "announcements";
    renderAdmin();
  });
  await expect(page.locator("#pushCard")).toContainText("3 aparelho(s) os avisos e 2");
  const perguntas = [];
  page.on("dialog", (d) => (perguntas.push(d.message()), d.accept()));
  await page.getByPlaceholder("Ex.: Culto da Virada").fill("Ensaio");
  await page.locator("#pushCard textarea").fill("Hoje às 19h.");
  await page.locator("#pushCard select").selectOption("/eventos");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/push-painel-${test.info().project.name}.png` });
  await page.getByRole("button", { name: "Enviar notificação" }).click();
  await expect(page.locator("#appToast")).toContainText("3 de 3");
  expect(perguntas[0]).toContain("Hoje às 19h.");
  expect(pedidos).toEqual([{ titulo: "Ensaio", texto: "Hoje às 19h.", url: "/eventos" }]);

  await page.evaluate(() => {
    const data31 = somaDiasISO(SITE_SHARED.spToday(), 9);
    data.cultosDatas = [
      { id: "a", data: data31, tipo: "extra", culto: "", nome: "Culto da Virada", hora: "", confirmar: true, recado: "" },
      { id: "b", data: "", tipo: "muda", culto: "", nome: "", hora: "", confirmar: false, recado: "" },
    ];
    adminTab = "services";
    window.salvos = [];
    window.persist = (o) => { window.salvos.push(o); renderAdmin(); };
    renderAdmin();
  });
  const botao = page.getByRole("button", { name: "Avisar no celular" });
  await expect(botao).toHaveCount(1); // a que está incompleta não tem botão
  await botao.click();
  await expect.poll(() => pedidos.length).toBe(2);
  expect(pedidos[1]).toMatchObject({ texto: "Culto da Virada com horário a confirmar.", url: "/cultos" });
  // fica anotado na mudança, e só nela
  await expect(page.locator(".mudanca-aviso .badge-inline")).toHaveText(/^Avisado em \d\d\/\d\d às \d\d:\d\d$/);
  await expect(page.locator("#appToast")).toContainText("3 de 3");
  const [a, b] = await page.evaluate(() => data.cultosDatas);
  expect(a.aviso).toMatchObject({ titulo: pedidos[1].titulo, texto: pedidos[1].texto });
  expect(b.aviso).toBeUndefined();
  expect(await page.evaluate(() => window.salvos.length)).toBe(1);
});

test("painel: sem ninguém receber, com erro ou sem confirmar, a mudança continua sem aviso", async ({ page }) => {
  await page.goto("/admin");
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  await page.evaluate(() => {
    window.fetch = nativeFetch;
    adminEnsureAccess = async () => true;
    adminAuthed = true; adminGate = null; adminCheckedAt = Date.now();
    supabaseClient.auth.getSession = async () => ({ data: { session: { access_token: "t" } } });
    data.cultosDatas = [{ id: "a", data: somaDiasISO(SITE_SHARED.spToday(), 9), tipo: "extra", culto: "", nome: "Culto da Virada", hora: "", confirmar: true, recado: "" }];
    window.salvos = 0;
    window.persist = () => { window.salvos++; renderAdmin(); };
    adminTab = "services";
    renderAdmin();
  });
  let aceitar = true;
  page.on("dialog", (d) => (aceitar ? d.accept() : d.dismiss()));
  const botao = page.getByRole("button", { name: "Avisar no celular" });
  for (const [r, recado] of [
    [{ ok: true, total: 0, enviadas: 0, falhas: 0 }, "Ninguém ligou os avisos"],
    [{ ok: true, total: 2, enviadas: 0, falhas: 2 }, "0 de 2"],
    [{ error: "Espere 30 segundos" }, "Espere 30 segundos"],
  ]) {
    resposta = r;
    await botao.click();
    await expect(page.locator("#appToast")).toContainText(recado);
    await expect(botao).toBeEnabled();
  }
  aceitar = false;
  await botao.click();
  expect(pedidos.length).toBe(3); // sem confirmar, nem chama o servidor
  await expect(page.locator(".mudanca-aviso .badge-inline")).toHaveText("Ainda não avisado no celular");
  expect(await page.evaluate(() => [window.salvos, "aviso" in data.cultosDatas[0]])).toEqual([0, false]);
});
