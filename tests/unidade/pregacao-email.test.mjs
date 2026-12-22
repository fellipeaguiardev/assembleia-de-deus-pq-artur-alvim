// E-mail da pregação com o culto em várias partes (api/_lib/rotina.mjs, emailPregacao).
// Só monta o texto: nada é enviado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emailPregacao, trechosDaPregacao } from "../../api/_lib/rotina.mjs";

const A = "AAAAAAAAAAA";
const B = "BBBBBBBBBBB";
const base = { video_id: A, titulo: "Culto da Família", pregador: "Pr. João", episodio_titulo: "Esperança", episodio_status: "Rascunho", episodio_audio: "https://x.supabase.co/a.mp3", status: "pronta" };

test("caiu durante a pregação: o e-mail 'Confira' traz as partes e o minuto da emenda no áudio", () => {
  const p = { ...base, inicio: 4200, fim: null, partes: [A, B], trechos: [{ video: A, inicio: 4200, fim: null }, { video: B, inicio: 20, fim: 1800 }], emendas: [583] };
  const e = emailPregacao(p);
  assert.match(e.text, /Trecho: Parte 1, de 1:10:00 até o fim da parte \+ Parte 2, de 0:00:20 até 0:30:00\./);
  assert.match(e.text, /A transmissão caiu durante a pregação: o áudio junta 2 partes\. Ouça a emenda em 0:09:43 do áudio \(entre a Parte 1 e a Parte 2\)\./);
  assert.match(e.text, /na live “Culto da Família” \(Parte 1\)/);
  assert.match(e.html, /watch\?v=BBBBBBBBBBB&amp;t=1770s/); // "Conferir o fim" vai para a Parte 2 (30 s antes do fim, como antes)
});

test("pregação inteira na Parte 2: o link do início vai para a Parte 2, sem aviso de emenda", () => {
  const p = { ...base, inicio: 600, fim: 3000, partes: [A, B], trechos: [{ video: B, inicio: 600, fim: 3000 }], emendas: [] };
  const e = emailPregacao(p);
  assert.match(e.text, /Trecho: Parte 2, de 0:10:00 até 0:50:00\./);
  assert.match(e.text, /watch\?v=BBBBBBBBBBB&t=585s/);
  assert.doesNotMatch(e.text, /caiu durante/);
});

test("conferir: a soma das partes decide o aviso de saudação", () => {
  const p = { ...base, status: "conferir", inicio: 3300, fim: null, partes: [A, B], trechos: [{ video: A, inicio: 3300, fim: 3600 }, { video: B, inicio: 0, fim: 360 }] };
  const e = emailPregacao(p);
  assert.match(e.text, /Somando as partes, a pregação tem só 11 min/);
  assert.match(e.text, /confira a emenda entre as partes/);
  assert.match(e.text, /YouTube: .*AAAAAAAAAAA.* · .*BBBBBBBBBBB/);
});

test("N-30: dois trechos da mesma live também têm emenda, sem dizer que a transmissão caiu", () => {
  const p = { ...base, inicio: 600, fim: 1200, partes: [], trechos: [{ video: A, inicio: 600, fim: 1200 }, { video: A, inicio: 1500, fim: 3000 }], emendas: [599] };
  const e = emailPregacao(p);
  assert.match(e.text, /O áudio junta 2 trechos da pregação\. Ouça a emenda em 0:09:59 do áudio \(entre o trecho 1 e o trecho 2\)\./);
  assert.doesNotMatch(e.text, /caiu durante|Parte \d/);
  const c = emailPregacao({ ...p, status: "conferir", emendas: [], trechos: [{ video: A, inicio: 600, fim: 700 }, { video: A, inicio: 800, fim: 1000 }] });
  assert.match(c.text, /Somando os trechos, a pregação tem/);
  assert.match(c.html, /Ver o trecho 1/);
  assert.match(c.html, /Ver o trecho 2/);
});

test("N-30: num culto em partes, a emenda dentro da mesma parte diz qual parte", () => {
  const p = { ...base, inicio: 600, fim: 1200, partes: [A, B], trechos: [{ video: A, inicio: 600, fim: 1200 }, { video: A, inicio: 1500, fim: null }, { video: B, inicio: 0, fim: 900 }], emendas: [599, 2000] };
  const e = emailPregacao(p);
  assert.match(e.text, /A transmissão caiu durante a pregação: o áudio junta 2 partes\. Ouça a emenda em 0:09:59 do áudio \(entre o trecho 1 e o trecho 2, os dois da Parte 1\) e em 0:33:20 do áudio \(entre a Parte 1 e a Parte 2\)\./);
});

test("live sozinha: o e-mail continua igual", () => {
  const p = { ...base, inicio: 3600, fim: 6000, partes: [], trechos: null, emendas: [] };
  const e = emailPregacao(p);
  assert.match(e.text, /Trecho: 1:00:00 até 1:40:00 da live\./);
  assert.doesNotMatch(e.text, /Parte/);
  assert.equal(trechosDaPregacao(p).emPartes, false);
});
