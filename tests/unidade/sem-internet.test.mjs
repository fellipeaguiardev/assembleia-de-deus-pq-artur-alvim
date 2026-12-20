// Aviso "sem internet" com a data da cópia salva (AUD-116), no fuso de São Paulo.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../js/core.js", import.meta.url), "utf8");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src.slice(src.indexOf("function textoSemInternet"), src.indexOf("function restoreSnapshot")), ctx);

test("mostra dia e hora de Brasília da cópia salva", () => {
  assert.equal(ctx.textoSemInternet("2026-12-19T00:40:00.000Z"), "Você está sem internet. Mostrando as informações de 18/12, às 21:40.");
});

test("cópia sem data (antiga ou estragada): texto de antes", () => {
  for (const at of [undefined, "", "lixo"]) assert.equal(ctx.textoSemInternet(at), "Você está sem internet. Mostrando as últimas informações salvas.");
});
