// Biblioteca no painel (AUD-16, AUD-73): excluir leitor leva junto os pedidos dele, pedido
// concluído tem "Apagar pedido" e a planilha de empréstimos só leva WhatsApp se pedirem.
// Nada é gravado: o acesso ao banco é trocado por um gravador que só anota as exclusões.
import { test, expect } from "@playwright/test";
import fs from "node:fs";

const agora = new Date().toISOString();
const pedido = (id, nome, extra = {}) => ({ id, book_id: "b1", kind: "fila", name: nome, phone: "", message: "", status: "atendido", source: "site", reader_id: null, created_at: agora, updated_at: agora, ...extra });

const apagados = (page) => page.evaluate(() => window.__apagados);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("intro-vista", "1");
    localStorage.setItem("cookie-consent-v1", JSON.stringify({ embeds: false, v: 1, at: Date.now() }));
  });
  await page.route(/supabase\.co\//, (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
  await page.goto("/admin");
  await page.waitForFunction(() => typeof setAdminTab === "function" && document.getElementById("adminRoot")?.classList.contains("open"));
  await page.evaluate((dados) => {
    adminAuthed = true;
    adminEnsureAccess = async () => true;
    loadLibAdmin = async () => {}; // não relê do banco
    // Gravador no lugar do banco: "tabela:operação:filtro".
    window.__apagados = [];
    supabaseClient.from = (tabela) => {
      const q = { op: "", filtro: [] };
      const b = {
        delete: () => ((q.op = "delete"), b),
        update: () => ((q.op = "update"), b),
        eq: (c, v) => (q.filtro.push(`${c}=${v}`), b),
        in: (c, v) => (q.filtro.push(`${c} in ${v.join(",")}`), b),
        not: () => b,
        then: (ok) => {
          if (q.op === "delete") window.__apagados.push(`${tabela}:${q.filtro.join("&")}`);
          return Promise.resolve({ data: null, error: null }).then(ok);
        },
      };
      return b;
    };
    Object.assign(libAdmin, { loaded: true, loading: false, missing: false, error: "", ...dados });
  }, {
    books: [{ id: "b1", title: "Livro de teste", author: "", category: "", visible: true }],
    readers: [{ id: "r1", name: "Ana Lima", phone: "(11) 98888-7777", notes: "", created_at: agora, updated_at: agora }],
    loans: [{ id: "l1", book_id: "b1", reader_id: "r1", loaned_on: "2026-10-01", due_on: "2026-10-15", returned_on: "2026-10-10", renewals: 0 }],
    requests: [
      pedido("q1", "Ana", { reader_id: "r1" }),
      pedido("q2", "Ana L.", { phone: "11988887777", status: "novo" }),
      pedido("q3", "Outra pessoa", { phone: "11911112222" }),
    ],
  });
});

test("AUD-16: excluir leitor apaga também os pedidos dele (cadastro ou mesmo WhatsApp)", async ({ page }) => {
  const perguntas = [];
  page.on("dialog", (d) => {
    perguntas.push(d.message());
    d.accept();
  });
  await page.evaluate(() => libDeleteReader("r1"));
  await expect.poll(async () => (await apagados(page)).length).toBe(3);
  const lista = await apagados(page);
  expect(perguntas[0]).toMatch(/2 pedido\(s\) de livro/);
  const pedidos = lista.find((u) => u.startsWith("library_requests"));
  expect(pedidos).toContain("q1");
  expect(pedidos).toContain("q2");
  expect(pedidos).not.toContain("q3");
  expect(lista).toContain("library_readers:id=r1");
  expect(lista).toContain("library_loans:reader_id=r1");
  expect(await page.evaluate(() => libAdmin.requests.map((x) => x.id))).toEqual(["q3"]);
});

test("AUD-16: pedido concluído tem 'Apagar pedido'", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  const html = await page.evaluate(() => libRequestRowHTML(libAdmin.requests.find((x) => x.id === "q3")));
  expect(html).toContain("Apagar pedido");
  await page.evaluate(() => libDeleteRequest("q3"));
  await expect.poll(() => apagados(page)).toEqual(["library_requests:id=q3"]);
});

test("AUD-73: planilha de empréstimos sem WhatsApp, a não ser que peçam", async ({ page }) => {
  const respostas = [true, false]; // aceita o aviso; não inclui o WhatsApp
  page.on("dialog", (d) => (respostas.shift() ? d.accept() : d.dismiss()));
  const [baixado] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => libExportCSV("emprestimos"))]);
  const texto = fs.readFileSync(await baixado.path(), "utf8");
  expect(texto).toContain("Ana Lima");
  expect(texto).not.toContain("WhatsApp");
  expect(texto).not.toContain("98888");
});
