// Player do podcast (AUD-91), pedido de oração (AUD-115/AUD-93) e "Adicionar à
// agenda" (AUD-95). Só lê dados de produção: o áudio é trocado por um silêncio
// gerado aqui, o envio do formulário é interceptado (resposta falsa) e nenhuma
// gravação sai do navegador.
import { test, expect } from "@playwright/test";

// WAV de silêncio (8 kHz, 8 bits, mono) com a duração pedida.
function silencioWav(segundos) {
  const taxa = 8000;
  const n = taxa * segundos;
  const b = Buffer.alloc(44 + n, 0x80);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(taxa, 24);
  b.writeUInt32LE(taxa, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}
const AUDIO = silencioWav(180); // 3 minutos

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.route(/supabase\.co\//, (r) => {
    const req = r.request();
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return r.abort();
    // Áudio dos episódios: silêncio local, sem baixar o MP3 de verdade. Responde
    // aos pedidos por partes (Range), senão o navegador não deixa mudar a posição.
    if (req.resourceType() === "media") {
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers()["range"] || "");
      if (!m) return r.fulfill({ status: 200, contentType: "audio/wav", headers: { "Accept-Ranges": "bytes" }, body: AUDIO });
      const ini = +m[1];
      const fim = m[2] ? Math.min(+m[2], AUDIO.length - 1) : AUDIO.length - 1;
      return r.fulfill({
        status: 206,
        contentType: "audio/wav",
        headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes ${ini}-${fim}/${AUDIO.length}` },
        body: AUDIO.subarray(ini, fim + 1),
      });
    }
    return r.continue();
  });
  // Nenhuma função de api/ que grava é chamada de verdade: o envio do formulário
  // recebe uma resposta falsa e qualquer outro POST é barrado.
  await page.route("**/api/**", (r) => {
    if (["GET", "HEAD", "OPTIONS"].includes(r.request().method())) return r.continue();
    if (new URL(r.request().url()).pathname === "/api/contato") return r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    return r.abort();
  });
});

const focoAtual = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return { tag: a?.tagName, epPlay: a?.dataset?.epPlay || null, noPlayer: !!a?.closest("#podcastPlayer"), classe: a?.className || "" };
  });

test.describe("player do podcast (AUD-91)", () => {
  test("barra com aria-valuetext e passo de 1%; ao fechar, o foco volta ao 'Ouvir'", async ({ page }) => {
    await page.goto("/podcast");
    const ouvir = page.locator("#podcastList [data-ep-play]").first();
    await ouvir.waitFor({ timeout: 20_000 }).catch(() => {});
    test.skip(!(await ouvir.count()), "nenhum episódio com áudio publicado");
    const id = await ouvir.getAttribute("data-ep-play");

    // Abre pelo teclado
    await ouvir.focus();
    await page.keyboard.press("Enter");
    const player = page.locator("#podcastPlayer");
    await expect(player).toHaveClass(/\bopen\b/);
    expect(await player.evaluate((el) => el.inert)).toBe(false);

    const barra = player.locator(".player-range");
    await expect(barra).toHaveAttribute("step", "10");
    await expect(barra).toHaveAttribute("aria-valuetext", /^\d+ segundos? de 3 minutos$/);

    // Mudar a posição atualiza o texto falado
    await page.evaluate(() => player.audio.pause());
    await barra.evaluate((el) => {
      el.value = "500";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(barra).toHaveAttribute("aria-valuetext", "1 minuto e 30 segundos de 3 minutos");
    // Setas (a barra só aparece em tela larga): cada uma anda 1% (1,8 s de 3 min)
    if (await barra.isVisible()) {
      await barra.focus();
      await page.keyboard.press("ArrowRight");
      await expect(barra).toHaveValue("510");
      await expect(barra).toHaveAttribute("aria-valuetext", "1 minuto e 31 segundos de 3 minutos");
    }

    // Fecha pelo teclado: o foco vai para o botão "Ouvir" do mesmo episódio
    await player.locator(".player-close").focus();
    await page.keyboard.press("Enter");
    await expect(player).not.toHaveClass(/\bopen\b/);
    await expect.poll(() => focoAtual(page)).toMatchObject({ epPlay: id, noPlayer: false });
    expect(await player.evaluate((el) => el.inert)).toBe(true);

    // O Tab não entra mais nos botões escondidos do player
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Shift+Tab");
      expect((await focoAtual(page)).noPlayer).toBe(false);
    }
    await ouvir.focus();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect((await focoAtual(page)).noPlayer).toBe(false);
    }

    // Abre de novo: o player volta a aceitar foco
    await ouvir.focus();
    await page.keyboard.press("Enter");
    await expect(player).toHaveClass(/\bopen\b/);
    expect(await player.evaluate((el) => el.inert)).toBe(false);
    await player.locator(".player-close").focus();
    await expect.poll(() => focoAtual(page)).toMatchObject({ noPlayer: true });
  });

  test("tempo falado: horas, minutos e segundos no singular e no plural", async ({ page }) => {
    await page.goto("/podcast");
    await page.waitForFunction(() => typeof tempoFalado === "function");
    const r = await page.evaluate(() => [0, 1, 59, 60, 61, 125, 3600, 3660, 7322].map(tempoFalado));
    expect(r).toEqual(["0 segundos", "1 segundo", "59 segundos", "1 minuto", "1 minuto e 1 segundo", "2 minutos e 5 segundos", "1 hora", "1 hora e 1 minuto", "2 horas e 2 minutos"]);
  });
});

test.describe("pedido de oração (AUD-115, AUD-93)", () => {
  test("/oracao: título h2, aviso anunciado só no sucesso e foco no título", async ({ page }) => {
    await page.goto("/oracao");
    // No computador o site barra o envio antes de sair (modo só leitura, js/config.js);
    // aqui o envio pode sair porque o page.route acima responde no lugar da API.
    await page.waitForFunction(() => typeof nativeFetch === "function");
    await page.evaluate(() => (window.fetch = nativeFetch));
    const card = page.locator(".prayer-card");
    const done = card.locator(".prayer-done");
    await expect(done.locator("h2.prayer-done-title")).toHaveCount(1);
    await expect(done).not.toHaveAttribute("aria-live", /.*/);
    await expect(page.locator("#srStatus")).not.toContainText("orar por você");

    await card.locator("textarea[name=mensagem]").fill("Teste automático: não enviar.");
    await card.locator("input[name=consentimento]").check();
    const envio = page.waitForRequest((r) => r.url().endsWith("/api/contato") && r.method() === "POST");
    await card.locator("button[type=submit]").focus();
    await page.keyboard.press("Enter");
    await envio;

    await expect(card).toHaveClass(/\bsent\b/);
    await expect(done.locator(".prayer-done-title")).toBeFocused();
    await expect(page.locator("#srStatus")).toContainText("Nossa equipe vai orar por você");
    expect(await card.locator(".prayer-form").evaluate((f) => f.inert)).toBe(true);

    // "Enviar outra mensagem": o foco volta para o formulário
    await done.getByRole("button", { name: "Enviar outra mensagem" }).focus();
    await page.keyboard.press("Enter");
    await expect(card).not.toHaveClass(/\bsent\b/);
    await expect(card.locator("textarea[name=mensagem]")).toBeFocused();
    expect(await card.locator(".prayer-form").evaluate((f) => f.inert)).toBe(false);
  });

  test("/primeira-visita: o aviso continua h3 (vem depois de um h2)", async ({ page }) => {
    await page.goto("/primeira-visita");
    await expect(page.locator(".prayer-done h3.prayer-done-title")).toHaveCount(1);
    await expect(page.locator(".prayer-done h2")).toHaveCount(0);
  });

  test("/primeira-visita: sem WhatsApp nem telefone, a recepção leva ao formulário da página", async ({ page }) => {
    await page.goto("/primeira-visita");
    await page.waitForFunction(() => typeof nativeFetch === "function" && storageReady === true);
    const contato = (whatsapp, phone) =>
      page.evaluate(([w, p]) => { Object.assign(data.church, { whatsapp: w, phone: p }); renderSite(); }, [whatsapp, phone]);
    const cartao = page.locator(".fv-card", { hasText: "Fale com a recepção" });
    await contato("https://wa.me/5511999999999", "");
    await expect(cartao.locator("a, button")).toHaveText(["WhatsApp"]);
    await contato("", "(11) 2222-3333");
    await expect(cartao.locator("a, button")).toHaveText(["Ligar"]);
    await contato("", "");
    await cartao.getByRole("button", { name: "Deixar um recado" }).click();
    await expect(page.locator("#recado h2")).toBeFocused();
    await expect(page.locator("#recado h2")).toBeInViewport();

    // A resposta combina com o assunto, e a falha não manda para um WhatsApp que não existe
    const form = page.locator("#recado .prayer-form");
    await page.evaluate(() => (window.fetch = async () => new Response("{}", { status: 502 })));
    await form.locator("textarea[name=mensagem]").fill("Teste automático: não enviar.");
    await form.locator("input[name=consentimento]").check();
    await form.locator("button[type=submit]").click();
    await expect(form.locator(".pf-error")).toHaveText("Não foi possível enviar agora. Tente novamente em instantes.");
    await page.evaluate(() => (window.fetch = async () => new Response('{"ok":true}', { status: 200 })));
    await form.locator("button[type=submit]").click();
    await expect(page.locator("#recado .prayer-done p")).toHaveText("Vai ser uma alegria receber você. Se você deixou um contato, retornaremos em breve.");
  });
});

test.describe("adicionar à agenda (AUD-95)", () => {
  test("/cultos: .ics com fuso de Brasília, CRLF, linhas de até 75 bytes e 'todo/toda'", async ({ page }) => {
    await page.goto("/cultos");
    const botoes = page.locator(".cal-btn");
    await botoes.first().waitFor({ timeout: 20_000 });
    // O site apaga o endereço do arquivo 2 s depois do clique; com vários testes
    // ao mesmo tempo o download pode demorar mais que isso e ser cancelado.
    await page.evaluate(() => (URL.revokeObjectURL = () => {}));
    const total = await botoes.count();
    const textos = [];
    for (let i = 0; i < total; i++) {
      const baixou = page.waitForEvent("download");
      await botoes.nth(i).click();
      const arq = await baixou;
      const caminho = await arq.path();
      const { readFileSync } = await import("node:fs");
      textos.push(readFileSync(caminho, "utf8"));
    }
    for (const t of textos) {
      expect(t.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
      expect(/[^\r]\n/.test(t)).toBe(false);
      for (const l of t.split("\r\n")) expect(Buffer.byteLength(l, "utf8"), l).toBeLessThanOrEqual(75);
      const ev = t.slice(t.indexOf("BEGIN:VEVENT")).replace(/\r\n /g, "");
      expect(ev).toMatch(/\r\nDTSTART;TZID=America\/Sao_Paulo:\d{8}T\d{6}\r\n/);
      expect(ev).toMatch(/\r\nDTEND;TZID=America\/Sao_Paulo:\d{8}T\d{6}\r\n/);
      expect(t).toContain("BEGIN:VTIMEZONE");
      expect(ev).not.toMatch(/toda (Domingo|domingo|Sábado|sábado)/);
      expect(ev).not.toMatch(/toda [A-ZÁÉÍÓÚ]/);
    }
    // Duração: domingo 2 h, durante a semana 1h30 (sem "duration" nos dados)
    const minutos = (t, campo) => {
      const [, hh, mm] = t.slice(t.indexOf("BEGIN:VEVENT")).match(new RegExp(`${campo};TZID=[^:]+:\\d{8}T(\\d{2})(\\d{2})`));
      return +hh * 60 + +mm;
    };
    const dur = (t) => (minutos(t, "DTEND") - minutos(t, "DTSTART") + 1440) % 1440;
    for (const t of textos) {
      const domingo = /BYDAY=(\d)?SU/.test(t);
      expect(dur(t)).toBe(domingo ? 120 : 90);
    }
  });

  test("link do Google Agenda dos eventos leva ctz=America/Sao_Paulo", async ({ page }) => {
    await page.goto("/eventos");
    await page.waitForFunction(() => typeof googleCalendarUrl === "function");
    const url = await page.evaluate(() => googleCalendarUrl(eventCalendarInfo({ id: 1, name: "Teste", date: "2027-03-05", time: "22:00" })));
    const p = new URL(url).searchParams;
    expect(p.get("dates")).toBe("20270305T220000/20270306T000000");
    expect(p.get("ctz")).toBe("America/Sao_Paulo");
  });
});
