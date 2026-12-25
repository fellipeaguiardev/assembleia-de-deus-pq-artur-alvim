// ============================================================
// GET /api/dados — os dados públicos que TODO visitante pede igual
// ------------------------------------------------------------
// Ao abrir o site, cada navegador fazia 9 consultas ao Supabase
// (configurações, eventos, vídeos, cultos, avisos, departamentos, notícias,
// tipos de oferta e podcasts), mais a Lição da semana da página inicial,
// todas com o mesmo resultado para todo mundo.
// Esta função faz essas 9 consultas uma vez e o pacote fica 1 minuto no
// cache da Vercel (e até 2 min servindo a cópia anterior enquanto renova):
// mil pessoas abrindo o site viram ~1 consulta por minuto ao Supabase.
// O site (loadData em js/core.js) usa este pacote e, se ele falhar, faz as
// consultas diretas de sempre. O painel continua lendo tudo fresco.
// Mudança feita no painel aparece para os visitantes em até ~1 min (com o
// site parado, o primeiro visitante depois de 1 a 3 min ainda pega a cópia
// anterior, e a Vercel já renova para o próximo).
// Mantenha as consultas iguais às de loadData/LIST_QUERIES em js/core.js.
// O pacote também traz a Palavra Diária pronta ({ iso, texto }): a home não precisa
// baixar o livro inteiro da Bíblia para mostrar um versículo (AUD-42).
// Cache: 1 min "fresco" e, depois, até 1 dia servindo a cópia anterior enquanto renova
// (AUD-43): ninguém espera as consultas, e a mudança do painel aparece em ~1 min para
// quem chega depois da visita que renovou. Quem recebeu a cópia antiga a troca pela nova
// em poucos segundos (geradoEm; atualizarPacoteVelho em js/core.js).
// Só leitura, com a chave publicável: o RLS mostra só o que é público.
//
// GET /api/dados?o=ao-vivo — a igreja está transmitindo agora? (o botão "Ao
// vivo" vermelho, conferirAoVivo em js/site.js; leitura em _lib/aovivo.mjs).
// Fica aqui dentro, e não numa função própria, porque o plano grátis da
// Vercel aceita no máximo 12 funções por publicação (scripts/verificar.mjs
// confere). Resposta: { aoVivo: true, videoId, titulo } ou { aoVivo: false };
// 30 s no cache (e mais 15 s servindo a cópia anterior): o YouTube é consultado
// no máximo ~2 vezes por minuto, e o botão apaga até ~3 min depois do fim
// (antes, até ~4 min; AUD-83).
// Quando a página do YouTube vem sem os dados do vídeo (tela de robô, página
// mudada) ou não responde, anota "aovivo" em rotina_status para o alerta diário.
//
// GET /api/dados?o=saude — só "deu certo?" e "há quantas horas" de cada rotina
// automática (rotina_saude, migration 20261218233000), sem detalhe nenhum. O
// GitHub confere 1 vez por dia (.github/workflows/vigia.yml): se o aviso diário
// parar, abre um aviso por um caminho que não depende do Resend (AUD-25).
//
// GET /api/dados?o=biblia-versoes — versões da API.Bible liberadas para a conta
// da igreja ({ versoes: [{ sigla, nome }] }; vazio sem API_BIBLE_KEY).
// GET /api/dados?o=biblia&v=NVT&c=JOH.3 — um capítulo numa dessas versões
// (_lib/biblia-api.mjs). Fica 21 dias no cache da Vercel: os termos pedem cópia
// com no máximo 30 dias. Sem cota do dia, a resposta é 503 e o site mostra a
// Bíblia Livre.
// ============================================================
import { SUPABASE_URL, SUPABASE_KEY, rpc } from "./_lib/fonte.mjs";
import { statusDoCanal } from "./_lib/aovivo.mjs";
import { versiculoDaPalavra } from "./_lib/paginas.mjs";
import { chaves, notificar, pedidoDoAparelho } from "./_lib/push.mjs";
import { origemDeFora } from "./_lib/site.mjs";
import { pedidoValido, versoesDaConta, capitulo, SemCota } from "./_lib/biblia-api.mjs";

const VIDEOS = "id,title,youtube_url,youtube_id,category,date,description,source,created_at,culto,parte";
const NEWS = "id,title,slug,summary,content,cover_image,published_at,author,featured,published,created_at,source_id,source_url,source_name,dismissed,expires_at";
const PODCASTS = "id,title,description,episode_number,cover_url,audio_url,spotify_url,youtube_url,published_at,status,created_at";
// Lição da semana da página inicial (ebdLoadCurrent em js/ebd.js)
const EBD = "id,quarter_id,number,lesson_date,title,golden_ref,reading_ref,source_url,key_idea,summary,daily_refs,questions,status,publish_at,quarter:ebd_quarters!inner(id,year,quarter,magazine,magazine_slug,theme,start_date,lesson_count,visible)";

const diaEmSP = (desloc = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + desloc * 864e5));

function consultas() {
  const hoje = diaEmSP();
  const ontem = diaEmSP(-1);
  return {
    settings: ["settings?select=data&id=eq.main", true],
    events: [`events?select=*&date=gte.${ontem}&order=date.asc`],
    videos: [`videos?select=${VIDEOS}&hidden=eq.false&order=date.desc,created_at.desc&limit=12`],
    services: ["services?select=*"],
    announcements: [`announcements?select=*&or=(end_date.is.null,end_date.gte.${hoje})`],
    ministries: ["ministries?select=*"],
    news: [`news?select=${NEWS}&published=eq.true&order=published_at.desc&limit=20`],
    donationTypes: ["donation_types?select=*&order=sort_order.asc"],
    podcasts: [`podcasts?select=${PODCASTS}&status=eq.Publicado&order=published_at.desc&limit=8`],
    ebdAtual: [`ebd_lessons?select=${EBD}&lesson_date=gte.${diaEmSP(-21)}&lesson_date=lte.${diaEmSP(13)}&order=lesson_date.asc`],
  };
}

// { data, error } — o mesmo formato que o supabase-js devolve no navegador
async function ler(caminho, umaLinha, ms = 6000) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Accept: "application/json" },
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) return { data: null, error: `HTTP ${res.status}` };
    const linhas = await res.json();
    return { data: umaLinha ? (linhas[0] ?? null) : linhas, error: null };
  } catch (e) {
    return { data: null, error: e.name === "TimeoutError" ? "demorou demais" : "sem resposta" };
  }
}

const umMinuto = (corpo, segundos = 60, renova = segundos) =>
  Response.json(corpo, { headers: { "Cache-Control": `public, max-age=0, s-maxage=${segundos}, stale-while-revalidate=${renova}` } });

// "Ao vivo" anota como foi a leitura do YouTube (AUD-83) sem gravar a cada visita: só
// quando muda (deu certo ↔ falhou) ou a cada 6 h nesta instância. Duas falhas → alerta.
// Só se sobrar tempo nos 10 s da função; sem a chave, não anota.
let anotado = { ok: null, em: 0 };
async function anotarAoVivo(ok, detalhe, inicio) {
  const chave = process.env.ROTINA_TOKEN;
  if (!chave || Date.now() - inicio > 7000) return;
  if (anotado.ok === ok && Date.now() - anotado.em < 6 * 3600e3) return;
  anotado = { ok, em: Date.now() };
  try {
    await rpc("rotina_registrar", { p_key: chave, p_tarefa: "aovivo", p_ok: ok, p_detalhe: detalhe }, SUPABASE_KEY, 2000);
  } catch (e) {
    console.warn("ao-vivo: não deu para anotar:", e.message);
  }
}

const SEM_DADOS = "A página do YouTube veio sem os dados do vídeo (tela de robô ou página mudada): o botão “Ao vivo” não acende.";

// Começou a live: notificação "Estamos ao vivo" para quem pediu (api/_lib/push.mjs). O
// banco garante uma por culto (push_reservar); aqui só evita perguntar a cada 30 s. Quem
// chama este endereço a cada 5 min, mesmo sem visita, é o agendamento push-ao-vivo.
// Transmissão de teste (com "teste" no título) não avisa ninguém.
let jaAvisado = "";
async function avisarAoVivo({ aoVivo: noAr, videoId, titulo }) {
  if (!noAr || !videoId || videoId === jaAvisado || /\bteste?\b/i.test(titulo || "") || !chaves()) return;
  jaAvisado = videoId;
  try {
    await notificar({ tema: "aovivo", chave: videoId, titulo: "Estamos ao vivo! 🔴", texto: String(titulo || "O culto começou. Venha participar.").slice(0, 120), url: "/videos" });
  } catch (e) {
    jaAvisado = ""; // o banco não respondeu: a próxima leitura tenta de novo
    console.error("ao-vivo: notificação:", e.message);
  }
}

async function aoVivo() {
  const inicio = Date.now();
  let canal;
  try {
    // 4 s no banco + 5 s no YouTube: cabe nos 10 s da função (AUD-65)
    const { data, error } = await ler("settings?id=eq.main&select=canal:data->church->>liveChannelId", true, 4000);
    if (error) throw new Error(`settings: ${error}`); // não confundir com "sem canal cadastrado"
    canal = String(data?.canal || "").trim();
    const { semDados, ...status } = await statusDoCanal(canal);
    if (!status.semCanal) await anotarAoVivo(!semDados, semDados ? SEM_DADOS : "", inicio);
    await avisarAoVivo(status);
    return umMinuto({ ...status, conferidoEm: new Date().toISOString() }, 30, 15);
  } catch (e) {
    console.error("ao-vivo:", e.message);
    // falha do YouTube (não do banco): anota
    if (canal) await anotarAoVivo(false, e.name === "TimeoutError" ? "O YouTube demorou mais de 5 s para responder." : "O YouTube não respondeu à leitura do “Ao vivo”.", inicio);
    return umMinuto({ aoVivo: false, erro: true }, 30, 15); // na dúvida, não acende
  }
}

async function saude() {
  const chave = process.env.ROTINA_TOKEN;
  try {
    if (!chave) throw new Error("falta ROTINA_TOKEN");
    const rotinas = await rpc("rotina_saude", { p_key: chave }, SUPABASE_KEY, 5000);
    return Response.json({ rotinas, conferidoEm: new Date().toISOString() }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=1800" } });
  } catch (e) {
    console.error("saude:", e.message);
    return Response.json({ error: "indisponível" }, { status: 503, headers: { "Cache-Control": "public, max-age=0, s-maxage=60" } });
  }
}

const cache = (corpo, status, valor) => Response.json(corpo, { status, headers: { "Cache-Control": valor } });

async function bibliaVersoes() {
  try {
    const versoes = (await versoesDaConta()).map(({ sigla, nome }) => ({ sigla, nome }));
    return cache({ versoes }, 200, versoes.length ? "public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400" : "public, max-age=600, s-maxage=3600");
  } catch (e) {
    console.error("biblia-versoes:", e.message);
    return cache({ versoes: [] }, 200, "public, max-age=60, s-maxage=300");
  }
}

async function bibliaCapitulo(pedido) {
  try {
    const cap = await capitulo(pedido);
    if (!cap) return cache({ error: "Versão indisponível." }, 404, "public, max-age=600, s-maxage=3600");
    // 1 h no navegador + até 20 dias na Vercel (+1 dia renovando): nunca passa de 30 dias.
    return cache(cap, 200, "public, max-age=3600, s-maxage=1728000, stale-while-revalidate=86400");
  } catch (e) {
    if (e instanceof SemCota) return cache({ error: "Limite do dia." }, 503, "public, max-age=300, s-maxage=600");
    console.error("biblia:", e.message);
    return cache({ error: "Indisponível agora." }, e.status === 404 ? 404 : 502, "public, max-age=0, s-maxage=60");
  }
}

export async function GET(request) {
  // Só "/api/dados" puro, "?o=ao-vivo", "?o=saude" ou a Bíblia (formato exato): com qualquer outro parâmetro a CDN não acharia
  // a cópia guardada e o servidor refaria as consultas (ou iria ao YouTube) a cada
  // endereço novo (AUD-11). A recusa fica guardada por 1 hora.
  const busca = new URL(request.url).search;
  if (busca === "?o=ao-vivo") return aoVivo();
  if (busca === "?o=saude") return saude();
  if (busca === "?o=push") {
    const chave = (process.env.ROTINA_TOKEN && chaves()?.publica) || "";
    const seg = chave ? 3600 : 60; // desligado: guarda pouco, para o botão aparecer logo depois de ligar
    return cache({ chave }, 200, `public, max-age=${seg}, s-maxage=${seg}`);
  }
  if (busca === "?o=biblia-versoes") return bibliaVersoes();
  if (busca.startsWith("?o=biblia&")) {
    const pedido = await pedidoValido(busca);
    if (pedido) return bibliaCapitulo(pedido);
  }
  if (busca && busca !== "?") return Response.json({ error: "Parâmetro não aceito." }, { status: 400, headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600" } });
  const lista = Object.entries(consultas());
  const palavraP = versiculoDaPalavra()
    .then((r) => (r?.texto ? { iso: r.iso, texto: r.texto } : null))
    .catch((e) => (console.error("dados: palavra:", e.message), null));
  const resultados = await Promise.all(lista.map(([, [caminho, umaLinha]]) => ler(caminho, umaLinha)));
  const pacote = Object.fromEntries(lista.map(([chave], i) => [chave, resultados[i]]));
  const falhas = resultados.filter((r) => r.error).length;
  if (falhas === resultados.length) return Response.json({ error: "Supabase sem resposta." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return Response.json(
    { ...pacote, palavra: await palavraP, geradoEm: new Date().toISOString() },
    {
      headers: {
        // Com alguma consulta falhando, guarda por pouco tempo (o site refaz só a que falhou).
        "Cache-Control": falhas ? "public, max-age=0, s-maxage=10" : "public, max-age=0, s-maxage=60, stale-while-revalidate=86400",
      },
    },
  );
}

// POST /api/dados?o=push — liga, troca ou desliga as notificações de um aparelho
// ({ acao: "ligar" | "desligar", inscricao, temas }); js/notificacoes.js.
export async function POST(request) {
  const semCache = (status, corpo) => Response.json(corpo, { status, headers: { "Cache-Control": "no-store" } });
  if (new URL(request.url).search !== "?o=push") return semCache(404, { error: "Não existe." });
  if (!request.headers.get("origin") || origemDeFora(request)) return semCache(403, { error: "Origem não permitida." });
  const bruto = await request.text().catch(() => "");
  if (bruto.length > 4000) return semCache(413, { error: "Pedido grande demais." });
  let corpo = null;
  try {
    corpo = JSON.parse(bruto);
  } catch {}
  try {
    const r = await pedidoDoAparelho(corpo);
    return semCache(r.status, r.body);
  } catch (e) {
    console.error("push:", e.message);
    return semCache(503, { error: "Não deu agora. Tente de novo daqui a pouco." });
  }
}
