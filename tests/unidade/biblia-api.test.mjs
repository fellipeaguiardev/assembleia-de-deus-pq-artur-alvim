// Versões da Bíblia pela API.Bible (api/_lib/biblia-api.mjs). Sem rede: a API
// e o freio do dia são de mentira.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { pedidoValido, blocosDoCapitulo, versoesDaConta, capitulo, esquecerVersoes, codigoApi, siteDaEditora, SemCota } from "../../api/_lib/biblia-api.mjs";

const txt = (text, verseId) => ({ text, type: "text", ...(verseId ? { attrs: { verseId } } : {}) });
const verso = (n) => ({ name: "verse", type: "tag", attrs: { number: String(n), style: "v" }, items: [txt(String(n))] });
const para = (style, items) => ({ name: "para", type: "tag", attrs: { style }, items });

const CONTEUDO = [
  para("s1", [txt("O amor de Deus")]),
  para("p", [verso(16), txt("Porque Deus amou o mundo ", "JHN.3.16"), { name: "char", type: "tag", attrs: { style: "wj" }, items: [txt("de tal maneira", "JHN.3.16")] }, txt(".", "JHN.3.16")]),
  para("r", [txt("(Rm 5.8)")]),
  para("q1", [verso(17), txt("Deus não enviou o seu Filho", "JHN.3.17")]),
  para("q2", [txt("para condenar o mundo.", "JHN.3.17")]),
  para("s1", [txt("Título no fim, sem versículo")]),
];

test("capítulo: subtítulo antes do versículo, texto sem mudar, notas e referências fora", () => {
  assert.deepEqual(blocosDoCapitulo(CONTEUDO), [
    { t: "O amor de Deus" },
    { n: 16, x: "Porque Deus amou o mundo de tal maneira." },
    { n: 17, x: "Deus não enviou o seu Filho para condenar o mundo." },
  ]);
  assert.deepEqual(blocosDoCapitulo(null), []);
});

test("pedido: só o formato exato, versão conhecida e capítulo que existe", async () => {
  assert.deepEqual(await pedidoValido("?o=biblia&v=NVT&c=JOH.3"), { sigla: "NVT", code: "JOH", cap: 3 });
  for (const ruim of ["?o=biblia&v=NVI&c=JOH.3", "?o=biblia&v=NVT&c=JOH.22", "?o=biblia&v=NVT&c=JOH.03", "?o=biblia&c=JOH.3&v=NVT", "?o=biblia&v=NVT&c=XXX.1", "?o=biblia&v=NVT&c=JOH.3&x=1", "?o=biblia&v=nvt&c=JOH.3"]) {
    assert.equal(await pedidoValido(ruim), null, ruim);
  }
  assert.equal(codigoApi("JOH"), "JHN");
  assert.equal(codigoApi("SOL"), "SNG");
  assert.equal(codigoApi("GEN"), "GEN");
});

test("site da editora pelo aviso de direitos autorais", () => {
  assert.equal(siteDaEditora("Copyright © 2017 Sociedade Bíblica do Brasil"), "https://www.sbb.org.br");
  assert.equal(siteDaEditora("© 2016 Editora Mundo Cristão"), "https://www.mundocristao.com.br");
  assert.equal(siteDaEditora("outro"), "");
});

const BIBLIAS = [
  { id: "aaaaaaaaaaaaaaaa-01", abbreviation: "NVT", abbreviationLocal: "NVT", name: "Nova Versão Transformadora", nameLocal: "Bíblia Sagrada, Nova Versão Transformadora", copyright: "© 2016 Editora Mundo Cristão" },
  { id: "bbbbbbbbbbbbbbbb-01", abbreviation: "NVI", abbreviationLocal: "NVI", name: "NVI", copyright: "Copyright © Biblica, Inc." },
  { id: "cccccccccccccccc-01", abbreviation: "BLT", abbreviationLocal: "BLT", name: "Outra" },
  { id: "dddddddddddddddd-01", abbreviation: "ARC", abbreviationLocal: "ARC", name: "Almeida Revista e Corrigida", copyright: "<p>Sociedade Bíblica do Brasil</p>" },
];

let chamadas;
function apiFalsa(url, opts) {
  chamadas.push({ url, chave: opts.headers["api-key"] });
  if (url.includes("/bibles?")) return Promise.resolve(Response.json({ data: BIBLIAS }));
  if (url.includes("/chapters/JHN.3?")) return Promise.resolve(Response.json({ data: { content: CONTEUDO, copyright: "© 2016 Editora Mundo Cristão. Todos os direitos reservados." }, meta: { fumsToken: "tok123" } }));
  return Promise.resolve(new Response("{}", { status: 404 }));
}
const liberado = async () => true;

beforeEach(() => {
  chamadas = [];
  esquecerVersoes();
  process.env.API_BIBLE_KEY = "chave-de-teste";
});
afterEach(() => delete process.env.API_BIBLE_KEY);

test("versões: só as do site, sem a Biblica, na ordem do site; a lista fica guardada", async () => {
  const vs = await versoesDaConta(apiFalsa, liberado);
  assert.deepEqual(vs.map((v) => v.sigla), ["NVT", "ARC"]);
  assert.equal(vs[1].copyright, "Sociedade Bíblica do Brasil");
  await versoesDaConta(apiFalsa, liberado);
  assert.equal(chamadas.length, 1, "segunda vez sem consulta");
  assert.equal(chamadas[0].chave, "chave-de-teste");
});

test("capítulo: código da API, aviso, site da editora e fumsToken", async () => {
  const cap = await capitulo({ sigla: "NVT", code: "JOH", cap: 3 }, apiFalsa, liberado);
  assert.match(chamadas[1].url, /\/bibles\/aaaaaaaaaaaaaaaa-01\/chapters\/JHN\.3\?content-type=json&include-notes=false/);
  assert.equal(cap.fums, "tok123");
  assert.equal(cap.site, "https://www.mundocristao.com.br");
  assert.equal(cap.blocos[1].n, 16);
  assert.equal(await capitulo({ sigla: "NAA", code: "JOH", cap: 3 }, apiFalsa, liberado), null, "versão que a conta não tem");
});

test("freio do dia e falta da chave: não consulta a API", async () => {
  await assert.rejects(versoesDaConta(apiFalsa, async () => false), SemCota);
  assert.equal(chamadas.length, 0);
  delete process.env.API_BIBLE_KEY;
  assert.deepEqual(await versoesDaConta(apiFalsa, liberado), []);
  assert.equal(chamadas.length, 0);
});
