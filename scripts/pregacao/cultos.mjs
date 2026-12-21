// ============================================================
// CULTO EM VÁRIAS PARTES — regras do programa da pregação (rodar.mjs)
// ------------------------------------------------------------
// Quando a energia cai no culto, a live cai e a mídia abre outra. Estas funções
// (puras, com testes em tests/unidade/cultos-programa.test.mjs) decidem:
//   agruparLives   quais lives são partes do mesmo culto: a live B começou até
//                  "janela" min depois do fim da live A, no mesmo dia (fuso de
//                  São Paulo). Lives com intervalo maior (EBD de manhã e culto à
//                  noite) ficam separadas. Partes em ordem de início.
//   cultosDoBanco  as unidades de trabalho a partir do que o banco diz (o culto
//                  de cada live, juntado pela regra ou pela equipe no painel)
//   cultoFechou    se já dá para mandar o culto ao Gemini: 2 h depois do fim da
//                  última parte e nenhuma live no ar ou em processamento no canal
//                  (a próxima parte pode estar começando)
// ============================================================

export const ESPERA_FECHAR_MS = 2 * 3600e3; // decisão de 21/12/2026: 2 h para todas as lives
export const JANELA_PADRAO_MIN = 60;
const FOLGA_SOBREPOSTA_MS = 2 * 60e3; // relógios do YouTube: a live B pode "começar" até 2 min antes do fim da A

const diaSP = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ms));

// Minutos da janela, como o painel grava (Igreja & redes): 10 a 240, padrão 60.
export function janelaMin(valor) {
  const n = Math.round(Number(valor));
  return Number.isFinite(n) && n >= 10 && n <= 240 ? n : JANELA_PADRAO_MIN;
}

// lives: [{ video, inicioMs, fimMs }] (sem horário: fica de fora) → [[parte 1, parte 2, …], …]
// Só devolve os grupos de 2 ou mais (no máximo 9 partes, como o banco).
export function agruparLives(lives, janela = JANELA_PADRAO_MIN) {
  const ok = (lives || [])
    .filter((l) => /^[\w-]{11}$/.test(l?.video || "") && Number.isFinite(l.inicioMs) && Number.isFinite(l.fimMs) && l.inicioMs > 0 && l.fimMs >= l.inicioMs)
    .sort((a, b) => a.inicioMs - b.inicioMs);
  const grupos = [];
  let atual = [];
  for (const l of ok) {
    const ant = atual[atual.length - 1];
    const intervalo = ant ? l.inicioMs - ant.fimMs : Infinity;
    const continua = ant && diaSP(l.inicioMs) === diaSP(ant.inicioMs) && intervalo <= janela * 60e3 && intervalo >= -FOLGA_SOBREPOSTA_MS && atual.length < 9;
    if (continua) atual.push(l);
    else {
      if (atual.length > 1) grupos.push(atual.map((x) => x.video));
      atual = [l];
    }
  }
  if (atual.length > 1) grupos.push(atual.map((x) => x.video));
  return grupos;
}

// lives do banco (pregacao_estado.lives): [{ video, inicio_em, duracao, culto, parte }]
// → [{ partes: [ids em ordem], inicioMs, fimMs }] (live sem culto = culto de uma parte).
export function cultosDoBanco(lives) {
  const porCulto = new Map();
  const out = [];
  for (const l of lives || []) {
    if (!/^[\w-]{11}$/.test(l?.video || "")) continue;
    const inicioMs = l.inicio_em ? Date.parse(l.inicio_em) : NaN;
    const fimMs = Number.isFinite(inicioMs) && Number.isFinite(l.duracao) ? inicioMs + l.duracao * 1000 : NaN;
    const item = { video: l.video, parte: l.parte || 0, inicioMs, fimMs };
    if (!l.culto) {
      out.push({ partes: [item] });
      continue;
    }
    let g = porCulto.get(l.culto);
    if (!g) {
      g = { partes: [] };
      porCulto.set(l.culto, g);
      out.push(g);
    }
    g.partes.push(item);
  }
  return out.map((g) => {
    const partes = g.partes.sort((a, b) => a.parte - b.parte || a.inicioMs - b.inicioMs);
    const fins = partes.map((p) => p.fimMs).filter(Number.isFinite);
    return { partes: partes.map((p) => p.video), inicioMs: partes[0].inicioMs, fimMs: fins.length ? Math.max(...fins) : NaN };
  });
}

// culto: { fimMs }; noAr: há live do canal no ar ou em processamento (is_live/post_live).
export function cultoFechou(culto, agoraMs, noAr = false) {
  if (noAr || !Number.isFinite(culto?.fimMs)) return false;
  return agoraMs >= culto.fimMs + ESPERA_FECHAR_MS;
}
