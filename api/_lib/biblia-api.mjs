// ============================================================
// Outras versões da Bíblia pela API.Bible (Sociedade Bíblica Americana)
// ------------------------------------------------------------
// Plano Starter (grátis, não comercial): 5.000 consultas por mês, até 3
// versões com direitos autorais escolhidas no painel da API.Bible. A chave
// fica só na Vercel (API_BIBLE_KEY), nunca no navegador nem no repositório.
//
// Regras dos termos que este código segue (o resto está em js/bible.js):
// - O texto não muda: só tiramos as marcas (parágrafo, notas) e montamos
//   "versículo → texto", na ordem da API.
// - Cópia guardada por no máximo 21 dias (cache da Vercel), dentro dos 30
//   dias que os termos permitem (seção 11).
// - Cada resposta traz o fumsToken, que o navegador informa à API.Bible
//   (contagem anônima de leituras, seção 14).
// - Ficam de fora as versões da Biblica (NVI, OL, ONBV): o contrato delas
//   exige aprovação prévia de cada recurso novo do site.
// - Freio: no máximo 150 consultas por dia (≈ 4.500 por mês), contadas no
//   banco (rotina_uso_ok, a mesma do freio das rotinas). Passou disso, o
//   site mostra a Bíblia Livre até o dia seguinte.
// ============================================================
import { readFile } from "node:fs/promises";
import { SUPABASE_KEY, rpc } from "./fonte.mjs";

export const API_BIBLE = "https://rest.api.bible/v1";
// Versões que o site aceita, na ordem em que aparecem. Só aparecem as que a
// conta da igreja tiver liberado na API.Bible.
export const VERSOES_SITE = ["NVT", "NAA", "ARC", "ARA", "NTLH"];
export const POR_DIA = 150;

// Código dos livros no site (index.json da Bíblia Livre) → código da API.Bible (USFM)
const USFM = { SOL: "SNG", EZE: "EZK", JOE: "JOL", NAH: "NAM", MAR: "MRK", JOH: "JHN", PHI: "PHP", JAM: "JAS", "1JO": "1JN", "2JO": "2JN", "3JO": "3JN" };
export const codigoApi = (code) => USFM[code] || code;

let indice = null;
async function livros() {
  indice ||= JSON.parse(await readFile(new URL("../../data/bible/blivre/index.json", import.meta.url), "utf8"));
  return indice.books;
}

// "?o=biblia&v=NVT&c=JOH.3" → { sigla, code, cap } ou null. Só no formato exato
// (com qualquer outra coisa a CDN guardaria cópias repetidas; AUD-11).
export async function pedidoValido(busca) {
  const m = /^\?o=biblia&v=([A-Z]{2,5})&c=([0-9A-Z]{3})\.(\d{1,3})$/.exec(busca);
  if (!m || !VERSOES_SITE.includes(m[1]) || m[3].startsWith("0")) return null;
  const livro = (await livros()).find((b) => b.code === m[2]);
  const cap = Number(m[3]);
  if (!livro || cap < 1 || cap > livro.chapters) return null;
  return { sigla: m[1], code: livro.code, cap };
}

const semTags = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const siglaDe = (b) => String(b.abbreviationLocal || b.abbreviation || "").toUpperCase().replace(/[^A-Z]/g, "");

// Site da editora, pedido junto do aviso de direitos autorais (seção 7.1).
export function siteDaEditora(copyright) {
  const c = String(copyright || "");
  if (/Sociedade B[íi]blica do Brasil/i.test(c)) return "https://www.sbb.org.br";
  if (/Mundo Crist[ãa]o/i.test(c)) return "https://www.mundocristao.com.br";
  if (/Tyndale/i.test(c)) return "https://www.tyndale.com";
  return "";
}

// Freio do dia. Sem a chave das rotinas ou sem resposta do banco: não gasta.
async function podeGastar() {
  const chave = process.env.ROTINA_TOKEN;
  if (!chave) return false;
  try {
    return (await rpc("rotina_uso_ok", { p_key: chave, p_acao: "biblia-api", p_intervalo_s: 0, p_por_dia: POR_DIA }, SUPABASE_KEY, 2500)) === true;
  } catch (e) {
    console.warn("biblia-api: freio sem resposta:", e.message);
    return false;
  }
}

export class SemCota extends Error {}

async function chamar(caminho, fetchImpl, freio) {
  const chave = process.env.API_BIBLE_KEY;
  if (!chave) throw new Error("falta API_BIBLE_KEY");
  if (!(await freio())) throw new SemCota("limite do dia");
  const res = await fetchImpl(`${API_BIBLE}${caminho}`, { headers: { "api-key": chave, Accept: "application/json" }, signal: AbortSignal.timeout(3500) });
  if (!res.ok) {
    const e = new Error(`API.Bible HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

// Lista das versões liberadas para a conta, guardada 6 h nesta instância.
let lista = { em: 0, versoes: null };
export function esquecerVersoes() {
  lista = { em: 0, versoes: null };
}

export async function versoesDaConta(fetchImpl = fetch, freio = podeGastar) {
  if (!process.env.API_BIBLE_KEY) return [];
  if (lista.versoes && Date.now() - lista.em < 6 * 3600e3) return lista.versoes;
  const { data } = await chamar("/bibles?language=por&include-full-details=true", fetchImpl, freio);
  const achadas = new Map();
  for (const b of Array.isArray(data) ? data : []) {
    const sigla = siglaDe(b);
    if (!VERSOES_SITE.includes(sigla) || achadas.has(sigla)) continue;
    if (/biblica/i.test(`${b.copyright || ""} ${b.info || ""}`)) continue;
    achadas.set(sigla, { sigla, nome: semTags(b.nameLocal || b.name) || sigla, id: String(b.id), copyright: semTags(b.copyright) });
  }
  const versoes = VERSOES_SITE.filter((s) => achadas.has(s)).map((s) => achadas.get(s));
  lista = { em: Date.now(), versoes };
  return versoes;
}

// Conteúdo do capítulo (content-type=json) → [{ t: "subtítulo" } | { n: 1, x: "texto" }].
// Os pedaços de texto já vêm com os próprios espaços; só o fim de parágrafo ganha um.
// Texto com verseId vai para o versículo; texto sem verseId só entra se for de um
// subtítulo (estilos s, ms, mr, d, qa, sp). Referências cruzadas e notas ficam de fora.
const TITULO = /^(s\d?|ms\d?|mr|sr|d|qa|sp)$/;
const PULAR = /^(r|f|fe|x|ef|ex)$/;
export function blocosDoCapitulo(content) {
  const blocos = [];
  const porVerso = new Map();
  let pendentes = [];
  let ultimo = null; // versículo que recebeu texto por último
  const versoDe = (id) => {
    const n = parseInt(String(id).split(".")[2], 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  function andar(nos, titulo) {
    for (const no of Array.isArray(nos) ? nos : []) {
      if (!no || typeof no !== "object") continue;
      if (no.type === "text") {
        const n = no.attrs?.verseId ? versoDe(no.attrs.verseId) : null;
        if (n) {
          let b = porVerso.get(n);
          if (!b) {
            blocos.push(...pendentes.map((t) => ({ t })));
            pendentes = [];
            b = { n, x: "" };
            porVerso.set(n, b);
            blocos.push(b);
          }
          b.x += String(no.text ?? "");
          ultimo = b;
        } else if (titulo) {
          titulo.push(String(no.text ?? ""));
        }
        continue;
      }
      const estilo = String(no.attrs?.style || "");
      if (no.name === "verse" || no.name === "note" || PULAR.test(estilo)) continue;
      if (no.name === "para" && TITULO.test(estilo)) {
        const partes = [];
        andar(no.items, partes);
        const t = partes.join(" ").replace(/\s+/g, " ").trim();
        if (t) pendentes.push(t);
        continue;
      }
      andar(no.items, titulo);
      // Fim de parágrafo ou de linha de poesia: separa do texto seguinte.
      if (no.name === "para" && ultimo) ultimo.x += " ";
    }
  }
  andar(content, null);
  return blocos
    .map((b) => (b.t ? b : { n: b.n, x: b.x.replace(/\s+/g, " ").trim() }))
    .filter((b) => b.t || b.x);
}

export async function capitulo({ sigla, code, cap }, fetchImpl = fetch, freio = podeGastar) {
  const versao = (await versoesDaConta(fetchImpl, freio)).find((v) => v.sigla === sigla);
  if (!versao) return null;
  const busca = "content-type=json&include-notes=false&include-titles=true&include-chapter-numbers=false&include-verse-numbers=true&include-verse-spans=false";
  const { data, meta } = await chamar(`/bibles/${encodeURIComponent(versao.id)}/chapters/${codigoApi(code)}.${cap}?${busca}`, fetchImpl, freio);
  const blocos = blocosDoCapitulo(data?.content);
  if (!blocos.some((b) => b.n)) throw new Error("capítulo veio sem versículos");
  const copyright = semTags(data?.copyright) || versao.copyright;
  return {
    sigla,
    nome: versao.nome,
    copyright,
    site: siteDaEditora(copyright),
    blocos,
    fums: typeof meta?.fumsToken === "string" ? meta.fumsToken : "",
  };
}
