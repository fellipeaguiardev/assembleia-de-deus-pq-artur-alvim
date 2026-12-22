// Resumo da pregação: janela do episódio (visitante) e caixa da pregação (painel),
// e o link do e-mail /admin?pregacao=<id>. Nada é gravado.
import { test, expect } from "@playwright/test";

const V = "AAAAAAAAAAA";
const RESUMO = { texto: "Deus é o <b>oleiro</b>.", versiculos: ["Isaías 64:8", "coisa estranha"], perguntas: ["O que mudou em você?"] };
test.beforeEach(async ({ context, page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await context.route("**/*", (route) => {
    const r = route.request();
    if (/\/rest\/v1\/podcasts\?select=resumo/.test(r.url())) return route.fulfill({ json: [{ resumo: RESUMO }] });
    if (/\/rest\/v1\/pregacoes/.test(r.url())) {
      const linha = { video_id: V, titulo: "Culto", inicio: 600, fim: 3000, pregador: "Pr. A", tema: "T", texto: "Is 64", status: "pronta", episodio: "e1", resumo: RESUMO, lixo: [] };
      return r.method() === "GET" ? route.fulfill({ json: [linha] }) : route.abort();
    }
    return ["GET", "HEAD", "OPTIONS"].includes(r.method()) || /\/rpc\/library_status\b/.test(r.url()) ? route.continue() : route.abort();
  });
});

test("episódio: resumo, versículos com link para a Bíblia e perguntas, com o texto escapado", async ({ page }) => {
  await page.goto("/podcast");
  await page.waitForFunction(() => typeof openPodcastModal === "function" && storageReady === true);
  await page.evaluate(() => {
    data.podcasts = [{ id: "e1", title: "O Vaso", description: "d", status: "Publicado", audio_url: "", published_at: "2026-12-06T12:00:00Z" }];
    openPodcastModal("e1");
  });
  const cx = page.locator(".episode-resumo");
  await expect(cx).toContainText("Deus é o <b>oleiro</b>.");
  await expect(cx.getByRole("link", { name: "Isaías 64:8" })).toHaveAttribute("href", "/biblia/isaias/64/8");
  await expect(cx.getByRole("link")).toHaveCount(1); // o que não é referência fica sem link
  await expect(cx).toContainText("O que mudou em você?");
  await expect(cx).toContainText("inteligência artificial");
});

test("painel: o link do e-mail abre na live, e o resumo corrigido é gravado", async ({ page }) => {
  await page.goto(`/admin?pregacao=${V}`);
  await page.waitForFunction(() => typeof renderAdmin === "function" && storageReady === true);
  await page.evaluate((v) => {
    const video = (id, title) => ({ id, title, youtube_id: id, youtubeUrl: `https://youtu.be/${id}`, category: "Cultos", date: "2026-12-06" });
    data.videos = [video("BBBBBBBBBBB", "Outro"), video("CCCCCCCCCCC", "Outro 2"), video(v, "Culto")];
    data.podcasts = [{ id: "e1", title: "T", status: "Rascunho", audio_url: "https://x.invalid/a.mp3" }];
    adminEnsureAccess = async () => true;
    adminAuthed = true; adminGate = null; adminCheckedAt = Date.now();
    renderAdmin();
  }, V);
  const caixa = page.locator(`#video-${V} .pregacao-box`);
  await expect(caixa).toBeInViewport();
  await expect(page).toHaveURL(/\/admin$/);
  const resumo = caixa.locator("textarea").first();
  await expect(resumo).toHaveValue(RESUMO.texto);
  await resumo.fill("Texto da equipe.");
  await caixa.getByRole("button", { name: "Publicar no podcast" }).click();
  await expect(page.locator(".toast, [role=alert], [role=status]").filter({ hasText: "Você mudou algum campo" }).first()).toBeVisible(); // precisa salvar antes
  // daqui em diante a gravação é de mentira (no computador, o site só lê o banco)
  await page.evaluate(() => {
    window.gravado = [];
    supabaseClient.from = (t) => ({
      upsert: (linha) => (gravado.push([t, linha]), { select: () => ({ single: async () => ({ data: linha, error: null }) }) }),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
    });
    supabaseClient.rpc = async () => ({ error: null });
  });
  await caixa.getByRole("button", { name: "Salvar" }).click();
  await expect.poll(() => page.evaluate(() => gravado.length)).toBe(1);
  const [, linha] = await page.evaluate(() => gravado[0]);
  expect(linha.resumo.texto).toBe("Texto da equipe.");
  expect(linha.status).toBe("pronta"); // mudou só o texto: não gera o áudio de novo
  expect(linha.resumo.versiculos).toEqual(RESUMO.versiculos);
});
