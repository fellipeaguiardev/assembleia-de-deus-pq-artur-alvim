// Funções sem rede nem banco que ainda não tinham teste (AUD-49): rota do servidor,
// leitura das páginas da escola-ebd (HTML de exemplo no formato do site de lá),
// notícias da sede, pregação, PIX, textos e o analisador das ações (AUD-10).
// Roda com: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../js/compartilhado.js";
import "../../js/acoes.js";
import { separarRota } from "../../api/_lib/paginas.mjs";
import { parseQuarter, parseLesson, cleanRef, quartersToSync, firstSunday } from "../../api/_lib/fonte.mjs";
import { classificar, slugDe } from "../../api/_lib/noticias-sede.mjs";
import { segundos, limparPregacao } from "../../api/_lib/pregacao.mjs";
import { sameSecret } from "../../api/_lib/site.mjs";

const S = globalThis.SITE_SHARED;
const ACOES = globalThis.ACOES;

test("separarRota: base, parâmetro, barras e % quebrado", () => {
  assert.deepEqual(separarRota("/"), { path: "/", base: "home", param: "", malformado: false });
  assert.deepEqual(separarRota("/biblia/joao/3/16?x=1#y"), { path: "/biblia/joao/3/16", base: "biblia", param: "joao/3/16", malformado: false });
  assert.deepEqual(separarRota("//harpa/15/"), { path: "/harpa/15", base: "harpa", param: "15", malformado: false });
  assert.equal(separarRota("/biblia/%C3%A9xodo").param, "éxodo");
  assert.equal(separarRota("/biblia/%E0").malformado, true);
});

// Revista do trimestre, como o WordPress da escola-ebd monta (traço como entidade,
// lição com link e lição ainda sem página).
const REVISTA = `<html><head><title>Sumário da revista</title></head><body>
<nav>Menu · Sumário · Contato</nav>
<article>
<h2><strong>Titulo:</strong> <strong>O DEUS DA ALIANÇA</strong></h2>
<p><strong>Comentarista:</strong> Pr. Fulano de Tal</p>
<h3>SUMÁRIO</h3>
<p><a href="https://escola-ebd.com.br/ebd/licao-01-o-chamado.html">01 &#8211; O chamado de Abraão</a><br>
<a href="https://escola-ebd.com.br/ebd/licao-02-a-promessa.html"><strong>02 – A promessa</strong></a><br>
03 – A fé que obedece<br>
04 — Lição sem página ainda</p>
<h3>VEJA TAMBÉM</h3>
<p><a href="https://escola-ebd.com.br/ebd/licao-09-x.html">09 – Não é desta revista</a></p>
</article></body></html>`;

test("parseQuarter: tema, comentarista e lições (com e sem link), só dentro do sumário", () => {
  const q = parseQuarter(REVISTA);
  assert.ok(q.lessons.every((l) => !l.url || l.url.startsWith("https://escola-ebd.com.br/")));
  assert.equal(q.theme, "O DEUS DA ALIANÇA");
  assert.equal(q.commentator, "Pr. Fulano de Tal");
  assert.deepEqual(
    q.lessons.map((l) => [l.number, l.title, !!l.url]),
    [
      [1, "O chamado de Abraão", true],
      [2, "A promessa", true],
      [3, "A fé que obedece", false],
      [4, "Lição sem página ainda", false],
    ],
  );
});

// Revistas de 2027 (escola-ebd mudou o formato): "TEMA:" + "SUBTÍTULO:", e as lições como
// "01: Título." (Adultos) ou "lição 01- Título" (Jovens).
const REVISTA_2027_ADULTOS = `<html><body><article><div class="entry-content">
<h2><a href="https://escola-ebd.com.br/x/"><img src="capa.webp" alt="Revista"></a></h2>
<h2><b>TEMA:</b> Tornai para mim e Eu Tornarei para vós</h2>
<p><b>SUBTÍTULO:</b> Arrependimento, Restauração e o Reino de Cristo no Livro de Zacarias<br />
<b>COMENTARISTA:</b> Pastor Ezequias Soares<br />
<b>SUMÁRIO :</b></p>
<h3><a href="https://escola-ebd.com.br/ebd/licao-01-o-chamado-ao-arrependimento-e-a-esperanca.html">01: O Chamado ao Arrependimento e à Esperança.</a></h3>
<p>02: Deus Está Presente entre o seu Povo.<br />
13: O Futuro Glorioso de Israel e a Aparição do Messias.<br />
<a href="https://escola-ebd.com.br/revista-de-adultos-4-trimestre-2026-cpad/"><img src="anterior.webp" alt="Revista anterior"></a></p>
</div></article>
<div id="comments"><p>10: comentário de visitante que não é lição</p></div></body></html>`;
const REVISTA_2027_JOVENS = `<html><body><article><div class="entry-content">
<h2><b>TEMA:</b> O TRONO DA GRAÇA</h2>
<p><b>SUBTÍTULO:</b> Encontrando Misericórdia e Ajuda na Supremacia de Cristo<br />
<b>COMENTARISTA: Alexandre Coelho </b><br />
<b>SUMÁRIO :</b></p>
<h3><a href="https://escola-ebd.com.br/ebd/licao-01-a-carta-aos-hebreus.html">lição 01- A Carta aos Hebreus</a></h3>
<p>lição 02- Preste atenção nas palavras de Deus<br />
lição 03-Não tenha um coração mau e infiel<br />
Lição 13 – Finalizando a carreira</p>
</div></article></body></html>`;

test("parseQuarter: formato das revistas de 2027 (Adultos e Jovens)", () => {
  const ad = parseQuarter(REVISTA_2027_ADULTOS);
  assert.equal(ad.theme, "Tornai para mim e Eu Tornarei para vós — Arrependimento, Restauração e o Reino de Cristo no Livro de Zacarias");
  assert.equal(ad.commentator, "Pastor Ezequias Soares");
  assert.deepEqual(
    ad.lessons.map((l) => [l.number, l.title, l.url]),
    [
      [1, "O Chamado ao Arrependimento e à Esperança", "https://escola-ebd.com.br/ebd/licao-01-o-chamado-ao-arrependimento-e-a-esperanca.html"],
      [2, "Deus Está Presente entre o seu Povo", ""],
      [13, "O Futuro Glorioso de Israel e a Aparição do Messias", ""],
    ],
  );
  const jo = parseQuarter(REVISTA_2027_JOVENS);
  assert.equal(jo.theme, "O TRONO DA GRAÇA — Encontrando Misericórdia e Ajuda na Supremacia de Cristo");
  assert.equal(jo.commentator, "Alexandre Coelho");
  assert.deepEqual(
    jo.lessons.map((l) => [l.number, l.title, !!l.url]),
    [
      [1, "A Carta aos Hebreus", true],
      [2, "Preste atenção nas palavras de Deus", false],
      [3, "Não tenha um coração mau e infiel", false],
      [13, "Finalizando a carreira", false],
    ],
  );
});

const LICAO = `<html><body><div class="menu">Adultos · Jovens</div>
<h2>Adultos 4° trimestre 2026</h2>
<p>Lição 1</p>
<p>Data: 4 de outubro de 2026</p>
<p><strong>TEXTO ÁUREO</strong></p>
<p>“Sabe, pois, hoje, e considera no teu coração…” (Dt 4:39)</p>
<p><strong>VERDADE PRÁTICA</strong></p>
<p>Deus é fiel.</p>
<p><strong>LEITURA DIÁRIA</strong></p>
<p>Segunda – Gn 12.1-3 O chamado</p>
<p>Terça – Gn 15.6 A fé</p>
<p>Quarta-feira — Hb 11.8,9 Peregrino</p>
<p>Quinta – Rm 4.3 Justiça</p>
<p>Sexta – Gl 3.6-9 Bênção</p>
<p>Sábado – Tg 2.23 Amigo de Deus</p>
<p><strong>LEITURA BÍBLICA EM CLASSE</strong></p>
<p>Gênesis 12.1-9</p>
<p>1 – Ora, o Senhor disse a Abrão…</p>
</body></html>`;

test("parseLesson: data, texto áureo, leitura diária e leitura em classe", () => {
  const l = parseLesson(LICAO);
  assert.equal(l.lesson_date, "2026-10-04");
  assert.equal(l.golden_ref, "Dt 4.39");
  assert.deepEqual(l.daily_refs, ["Gn 12.1-3", "Gn 15.6", "Hb 11.8,9", "Rm 4.3", "Gl 3.6-9", "Tg 2.23"]);
  assert.equal(l.reading_ref, "Gênesis 12.1-9");
});

test("cleanRef: só referência; texto sem número some", () => {
  assert.equal(cleanRef("(Dt 4:39)"), "Dt 4.39");
  assert.equal(cleanRef("Jo 3.16 ; Rm 5.8."), "Jo 3.16; Rm 5.8");
  assert.equal(cleanRef("28.1-6 , 15-19"), "28.1-6,15-19");
  assert.equal(cleanRef("sem referência"), "");
});

test("quartersToSync e firstSunday: o próximo trimestre entra 21 dias antes", () => {
  assert.equal(firstSunday(2027, 1), "2027-01-03");
  assert.deepEqual(quartersToSync("2026-11-01"), [{ year: 2026, quarter: 4 }]);
  assert.deepEqual(quartersToSync("2026-12-20"), [
    { year: 2026, quarter: 4 },
    { year: 2027, quarter: 1 },
  ]);
});

test("classificar (notícias da sede): assunto da igreja entra; pessoal e boletim, não", () => {
  assert.equal(classificar("Santa Ceia reúne milhares no templo sede").entra, true);
  assert.equal(classificar("Batismo nas águas em dezembro").entra, true);
  assert.deepEqual(classificar("Pastor comemora 80 anos de vida"), { entra: false, motivo: "aniversário" });
  assert.equal(classificar("Nota de falecimento").entra, false);
  assert.deepEqual(classificar("Jogo de futebol no domingo"), { entra: false, motivo: "sem assunto da igreja" });
  assert.match(slugDe("Ceia do Senhor: milhares!", 42), /^sede-42-ceia-do-senhor-milhares$/);
});

test("segundos e limparPregacao: tempos, trecho curto e campos aparados", () => {
  assert.equal(segundos("1:22:10"), 4930);
  assert.equal(segundos("82:10"), 4930);
  assert.equal(segundos("1:60:00"), null);
  assert.equal(segundos("abc"), null);
  const boa = limparPregacao({ inicio: "0:40:00", fim: "1:20:00", duracao_video: "2:00:00", confianca: "alta", pregador: "  Pr.   João  ", tema: "x".repeat(300) });
  assert.equal(boa.inicio, 2400);
  assert.equal(boa.fim, 4800);
  assert.equal(boa.confianca, "alta");
  assert.equal(boa.pregador, "Pr. João");
  assert.equal(boa.tema.length, 160);
  assert.deepEqual(boa.avisos, []);
  const curta = limparPregacao({ inicio: "0:10:00", fim: "0:15:00", confianca: "alta" });
  assert.equal(curta.confianca, "baixa"); // 5 min: saudação, não pregação
  assert.ok(curta.avisos.some((a) => a.includes("5 min")));
  const invertida = limparPregacao({ inicio: "1:00:00", fim: "0:30:00", confianca: "qualquer" });
  assert.equal(invertida.fim, null);
  assert.equal(invertida.confianca, "baixa");
  assert.ok(invertida.avisos.some((a) => a.includes("antes do início")));
});

test("PIX: CRC do exemplo do manual do Banco Central e campos com o tamanho certo", () => {
  const exemplo = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304";
  assert.equal(S.crc16(exemplo), "1D3D");
  const p = S.pixPayload("+5511987654321", "Assembléia de Deus Belém – Parque Artur Alvim", "São Paulo");
  assert.equal(p.slice(-8, -4), "6304");
  assert.equal(S.crc16(p.slice(0, -4)), p.slice(-4));
  // Lê os campos de volta (ID + tamanho + valor) e confere o que o banco lê.
  const campos = {};
  for (let i = 0; i < p.length - 8; ) {
    const id = p.slice(i, i + 2);
    const n = Number(p.slice(i + 2, i + 4));
    campos[id] = p.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  assert.equal(campos["26"], "0014BR.GOV.BCB.PIX0114+5511987654321");
  assert.equal(campos["59"], "ASSEMBLEIA DE DEUS BELEM "); // 25 letras, sem acento nem traço
  assert.equal(campos["60"], "SAO PAULO");
  assert.equal(campos["53"], "986");
});

test("textos: esc, semAcento, soDigitos", () => {
  assert.equal(S.esc(`<a href="x" title='y'>&</a>`), "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  assert.equal(S.esc(null), "");
  assert.equal(S.semAcento("Açaí, Pão e Jó"), "Acai, Pao e Jo");
  assert.equal(S.soDigitos("(11) 98765-4321"), "11987654321");
});

test("sameSecret: só o segredo exato; vazio nunca vale", () => {
  assert.equal(sameSecret("Bearer abc", "Bearer abc"), true);
  assert.equal(sameSecret("Bearer abd", "Bearer abc"), false);
  assert.equal(sameSecret("Bearer ab", "Bearer abc"), false);
  assert.equal(sameSecret("", ""), false);
  assert.equal(sameSecret(undefined, "Bearer undefined"), false);
});

test("ações (js/acoes.js): o analisador aceita chamadas simples e recusa o resto", () => {
  const ok = ["closeModal()", "closeModal({ instant: true });installApp()", "openVideoModal(this.dataset.id)", "event.preventDefault();this.querySelector('input').blur()", 'abrirImagemVersiculo(\'palavra=2026-12-20\', "João 3:16")', "seekBy(-15)", "a11yMudar('tema', 'escuro')"];
  for (const t of ok) assert.doesNotThrow(() => ACOES.analisar(t), t);
  const ruins = ["x = 1", "a => a", "if(1)closeModal()", "this.innerHTML", "eval('1')", "fetch('/x')", "closeModal() + 1", "this['src']", "`texto`", "closeModal(", "document.cookie()"];
  for (const t of ruins) assert.throws(() => ACOES.analisar(t), undefined, t);
  // Executa chamando só funções do site (não nativas) e passando this/event.
  globalThis.__acaoTeste = (id, ev) => `${id}:${ev.type}`;
  let visto;
  globalThis.__acaoGuarda = (v) => (visto = v);
  ACOES.rodar("__acaoGuarda(__acaoTeste(this.dataset.id, event))", { dataset: { id: "7" } }, { type: "click" });
  assert.equal(visto, "7:click");
  assert.throws(() => ACOES.rodar("setTimeout(__acaoGuarda)", {}, {}));
});
