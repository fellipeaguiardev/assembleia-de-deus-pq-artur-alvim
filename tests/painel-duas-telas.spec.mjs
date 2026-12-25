// Duas pessoas no painel ao mesmo tempo (ou uma aba aberta desde ontem): a gravação das
// configurações junta as mudanças em vez de mandar o JSON inteiro da tela (gravarSettings,
// js/core.js). A linha de "settings" é de mentira, na memória deste teste: nada vai ao banco.
import { test, expect } from "@playwright/test";

const LEITURA = /\/rpc\/(library_status|admin_papel|admin_session_status|is_site_admin)\b/;

// banco: { linha, fila, max, falhar, demora }
async function abrirTela(browser, banco) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) || LEITURA.test(r.request().url()) ? r.continue() : r.abort()));
  const page = await context.newPage();
  await page.exposeFunction("bancoDeMentira", async (acao, valor) => {
    if (banco.falhar) return { error: { message: "sem internet" } };
    banco.fila++;
    banco.max = Math.max(banco.max, banco.fila);
    await new Promise((ok) => setTimeout(ok, banco.demora));
    if (acao === "gravar") banco.linha = structuredClone(valor);
    banco.fila--;
    return { data: { data: structuredClone(banco.linha) }, error: null };
  });
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.goto("/admin");
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  const inicial = await page.evaluate(() => {
    const deVerdade = supabaseClient.from.bind(supabaseClient);
    supabaseClient.from = (tabela) =>
      tabela !== "settings"
        ? deVerdade(tabela)
        : {
            select: () => ({ eq: () => ({ maybeSingle: () => bancoDeMentira("ler") }) }),
            upsert: (linha) => bancoDeMentira("gravar", linha.data),
          };
    adminAuthed = true;
    adminGate = null;
    adminCheckedAt = Date.now();
    adminTab = "church";
    renderAdmin();
    return copiaSettings();
  });
  banco.linha ||= inicial;
  return page;
}
const novoBanco = (mais = {}) => ({ linha: null, fila: 0, max: 0, falhar: false, demora: 5, ...mais });
const aviso = (page) => page.locator("#appToast");

test("a mudança de uma pessoa não apaga a da outra", async ({ browser }) => {
  const banco = novoBanco();
  const ana = await abrirTela(browser, banco);
  const bia = await abrirTela(browser, banco);
  await ana.evaluate(() => updateChurch("phone", "(11) 1111-1111"));
  await expect(aviso(ana)).toHaveText("Alterações salvas");
  // A Bia está com a tela aberta desde antes: não vê o telefone, e não pode apagá-lo
  await bia.evaluate(() => updateHero("title", "Título da Bia"));
  await expect(aviso(bia)).toContainText("O painel também foi mudado em outro aparelho");
  expect([banco.linha.church.phone, banco.linha.hero.title]).toEqual(["(11) 1111-1111", "Título da Bia"]);
  // e continua valendo na segunda gravação dela
  await bia.evaluate(() => updateChurch("whatsapp", "https://wa.me/5511999999999"));
  await expect.poll(() => banco.linha.church.whatsapp).toBe("https://wa.me/5511999999999");
  expect(banco.linha.church.phone).toBe("(11) 1111-1111");
  // o mesmo campo nas duas telas: vale quem salvou por último
  await ana.evaluate(() => updateHero("title", "Título da Ana"));
  await expect.poll(() => banco.linha.hero.title).toBe("Título da Ana");
  await Promise.all([ana, bia].map((p) => p.context().close()));
});

test("ao entrar, o painel relê as configurações do banco (o site pode ter aberto com uma cópia antiga)", async ({ browser }) => {
  const banco = novoBanco();
  const page = await abrirTela(browser, banco);
  banco.linha.church.phone = "(11) 2222-2222"; // mudou depois da cópia que esta tela recebeu
  await page.evaluate(() => loadAdminSettings());
  expect(await page.evaluate(() => data.church.phone)).toBe("(11) 2222-2222");
  await page.evaluate(() => updateHero("title", "Outro título"));
  await expect(aviso(page)).toHaveText("Alterações salvas"); // a tela já mostra tudo: nada a recarregar
  expect([banco.linha.church.phone, banco.linha.hero.title]).toEqual(["(11) 2222-2222", "Outro título"]);
  await page.context().close();
});

test("internet lenta: uma gravação de cada vez, sem perder a mudança feita no meio", async ({ browser }) => {
  const banco = novoBanco({ demora: 700 });
  const page = await abrirTela(browser, banco);
  await page.evaluate(() => updateChurch("phone", "(11) 3333-3333"));
  await page.waitForTimeout(700); // a primeira ainda está gravando
  await page.evaluate(() => updateHero("title", "No meio"));
  await expect.poll(() => [banco.linha.church.phone, banco.linha.hero.title]).toEqual(["(11) 3333-3333", "No meio"]);
  expect(banco.max).toBe(1);
  await page.context().close();
});

test("sem conexão: avisa, não grava nada e a próxima gravação leva tudo", async ({ browser }) => {
  const banco = novoBanco();
  const page = await abrirTela(browser, banco);
  const antes = structuredClone(banco.linha);
  banco.falhar = true;
  await page.evaluate(() => updateChurch("phone", "(11) 4444-4444"));
  await expect(aviso(page)).toHaveText("Erro ao salvar. Verifique sua conexão.");
  expect(banco.linha).toEqual(antes);
  banco.falhar = false;
  await page.evaluate(() => updateHero("title", "Voltou"));
  await expect.poll(() => [banco.linha.church.phone, banco.linha.hero.title]).toEqual(["(11) 4444-4444", "Voltou"]);
  await page.context().close();
});
