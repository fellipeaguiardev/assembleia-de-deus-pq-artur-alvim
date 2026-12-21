// Culto em várias partes (Fase 2): funções puras.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../js/compartilhado.js";

const { agruparPartes } = globalThis.SITE_SHARED;
const v = (id, culto = null, parte = null) => ({ id, culto, parte });

test("agruparPartes: as partes do mesmo culto viram um item, no lugar da mais nova, em ordem", () => {
  // lista como o site recebe: mais novo primeiro (Parte 2 antes da Parte 1)
  const itens = agruparPartes([v("p2", "c1", 2), v("p1", "c1", 1), v("solto"), v("q3", "c2", 3), v("q1", "c2", 1), v("q2", "c2", 2)]);
  assert.deepEqual(
    itens.map((g) => [g.rep.id, g.partes.map((p) => p.id)]),
    [
      ["p1", ["p1", "p2"]],
      ["solto", ["solto"]],
      ["q1", ["q1", "q2", "q3"]],
    ],
  );
});

test("agruparPartes: parte oculta some e as outras continuam juntas; culto com uma parte visível é um item comum", () => {
  const itens = agruparPartes([v("a3", "c", 3), v("a1", "c", 1), v("b2", "d", 2)]);
  assert.deepEqual(itens.map((g) => g.partes.map((p) => p.id)), [["a1", "a3"], ["b2"]]);
});

test("agruparPartes: lista vazia, nula ou com buracos", () => {
  assert.deepEqual(agruparPartes([]), []);
  assert.deepEqual(agruparPartes(null), []);
  assert.equal(agruparPartes([null, v("x"), undefined]).length, 1);
});
