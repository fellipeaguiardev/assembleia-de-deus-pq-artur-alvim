// "Próximo culto": horário de Brasília em qualquer fuso (AUD-37), evento que já acabou
// não fica como próximo (AUD-36) e evento só com endereço mostra o endereço (AUD-96).
import { test, expect } from "@playwright/test";

// Aparelho em Lisboa (3 h à frente de Brasília). Domingo, 20/12/2026, 18:30 em Brasília.
test.use({ timezoneId: "Europe/Lisbon" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.clock.setFixedTime(new Date("2026-12-20T21:30:00Z"));
  await page.goto("/privacidade");
  await page.waitForFunction(() => typeof nextHighlight === "function" && storageReady === true);
});

test("AUD-37: culto das 19:00 de Brasília é 'Hoje', às 22:00 UTC, mesmo com o aparelho em Lisboa", async ({ page }) => {
  const r = await page.evaluate(() => {
    data.services = [
      { day: "Domingo", items: [{ name: "Culto da Família", time: "19:00" }] },
      { day: "Quarta-feira", items: [{ name: "Culto de Ensino", time: "20h" }] },
    ];
    data.events = [];
    const s = nextScheduledService();
    return { utc: s.date.toISOString(), rotulo: relativeDayLabel(s.date), dia: spFormata(s.date, { day: "numeric" }) };
  });
  expect(r.utc).toBe("2026-12-20T22:00:00.000Z");
  expect(r.rotulo).toBe("Hoje");
  expect(r.dia).toBe("20");
});

test("AUD-37: culto das 18:00 ainda é 'atual' até 90 min depois; o das 09:00 já passou e vai para o domingo seguinte", async ({ page }) => {
  const r = await page.evaluate(() => {
    data.services = [{ day: "Domingo", items: [{ name: "Culto", time: "18:00" }] }];
    data.events = [];
    const atual = nextScheduledService().date.toISOString();
    data.services = [{ day: "Domingo", items: [{ name: "Culto", time: "09:00" }] }];
    const passou = nextScheduledService();
    return { atual, passou: passou.date.toISOString(), rotulo: relativeDayLabel(passou.date) };
  });
  expect(r.atual).toBe("2026-12-20T21:00:00.000Z");
  expect(r.passou).toBe("2026-12-27T12:00:00.000Z");
  expect(r.rotulo).toBe("domingo");
});

test("AUD-36: evento de hoje que já acabou dá lugar ao próximo culto", async ({ page }) => {
  const r = await page.evaluate(() => {
    data.services = [{ day: "Domingo", items: [{ name: "Culto da Família", time: "19:00" }] }];
    data.events = [{ id: "e1", name: "Café da manhã", date: "2026-12-20", time: "08:00", active: true }];
    return nextHighlight().kind;
  });
  expect(r).toBe("service");
});

test("AUD-96: evento só com endereço mostra o endereço no cartão", async ({ page }) => {
  const r = await page.evaluate(() => {
    data.services = [];
    data.events = [{ id: "e2", name: "Batismo", date: "2026-12-21", time: "10:00", location: "", address: "Rua Exemplo, 100", active: true }];
    return nextHighlight().location;
  });
  expect(r).toBe("Rua Exemplo, 100");
});
