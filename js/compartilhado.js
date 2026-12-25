/* ============================================================
   COMPARTILHADO — o que o navegador e o servidor precisam saber igual
   ------------------------------------------------------------
   Carregado no site (index.html, antes de site.js e bible.js) e pelas
   funções de api/ (import "../js/compartilhado.js"). Fica em
   globalThis.SITE_SHARED:
     SITE_NAME, HOME_TITLE  nome do site e título da página inicial
     ROUTE_META             título e descrição padrão de cada página
     ROUTE_BASES            páginas que existem (o resto é "não encontrada")
     PALAVRA_REFS           lista da Palavra Diária (um versículo por dia)
     PLANOS                 planos de leitura da Bíblia (/plano)
     spToday()              data de hoje em Brasília (AAAA-MM-DD)
     isoValido(iso)         AAAA-MM-DD que existe (2026-02-31 não passa)
     palavraDia(param)      dia pedido em /palavra/AAAA-MM-DD, ou hoje se
                            a data for inválida, antiga ou do futuro
     palavraRefFor(iso)     versículo da Palavra Diária daquele dia
     livroPorNome(books, s) livro da Bíblia pelo slug, nome, abreviação ou
                            apelido ("jo", "sl", "1cor"); chaveLivro e
                            LIVRO_APELIDOS são as peças
     SPEC_OK                versículos no formato do site ("16", "16-18,20")
     IMAGEM_VERSAO          versão do desenho das imagens de versículo
                            (api/imagem.mjs): suba quando o desenho mudar
     esc(s)                 escapa texto para HTML e atributos (& < > " ')
     semAcento(s)           tira os acentos (não muda maiúsculas)
     soDigitos(s)           só os números ("(11) 9…" → "119…")
     pixPayload(chave, nome, cidade)  PIX "copia e cola" (BR Code) com o CRC
     crc16(txt)             CRC16-CCITT do PIX (4 letras/números)
     agruparPartes(videos)  lives do mesmo culto juntas: [{ rep, partes }] na
                            ordem da lista (rep = a Parte 1; vídeo sozinho =
                            uma parte só)
   Sem dependências e sem DOM: roda igual no navegador e no Node.
   ============================================================ */
(function (g) {
  const SITE_NAME = "AD Belém - Parque Artur Alvim";
  const HOME_TITLE = "Assembleia de Deus Belém - Parque Artur Alvim | São Paulo";

  const ROUTE_META = {
    home: ["", "Assembleia de Deus Belém - Parque Artur Alvim, São Paulo: horários dos cultos, Bíblia online, eventos, vídeos, departamentos e localização."],
    cultos: ["Horários dos cultos", "Dias e horários dos cultos e da Escola Bíblica Dominical da AD Belém - Parque Artur Alvim."],
    biblia: ["Bíblia", "Leia a Bíblia Sagrada completa no site, gratuitamente, na tradução Bíblia Livre, e abra a mesma passagem na ARC, ARA, NVI, NTLH ou BKJ."],
    biblioteca: ["Biblioteca dos Jovens", "Livros de teologia, história, filosofia e literatura para emprestar: veja o acervo, a situação de cada livro e peça o seu. Aberta a todos."],
    plano: ["Plano de leitura", "Leia a Bíblia um pouco por dia: os Evangelhos em 30 dias, o Novo Testamento em 90, Salmos e Provérbios em 60 ou a Bíblia toda em 1 ano."],
    harpa: ["Harpa Cristã", "Os 640 hinos da Harpa Cristã, o hinário das Assembleias de Deus: procure pelo número ou pelo nome e ouça."],
    ebd: ["Escola Bíblica Dominical", "Lição da semana da EBD, referências bíblicas e perguntas para aprofundar o estudo."],
    palavra: ["Palavra Diária", "Um versículo da Bíblia para meditar a cada dia."],
    videos: ["Vídeos e transmissões", "Cultos, estudos e mensagens transmitidos pela AD Belém - Parque Artur Alvim."],
    eventos: ["Eventos", "Congressos, encontros e programações especiais da AD Belém - Parque Artur Alvim."],
    noticias: ["Notícias", "Novidades, acontecimentos e informações da AD Belém - Parque Artur Alvim."],
    sobre: ["Quem somos", "História, missão, valores e liderança da Assembleia de Deus Belém - Parque Artur Alvim."],
    "primeira-visita": ["Sua primeira visita", "Horários, endereço e como chegar para visitar a AD Belém - Parque Artur Alvim pela primeira vez."],
    departamentos: ["Departamentos", "Conheça os departamentos da AD Belém - Parque Artur Alvim."],
    podcast: ["Podcast", "Mensagens e conversas para fortalecer a sua fé, do podcast da AD Belém - Parque Artur Alvim."],
    doacoes: ["Ofertas e doações", "Contribua com ofertas, dízimos e projetos da AD Belém - Parque Artur Alvim via PIX."],
    oracao: ["Pedido de oração", "Envie seu pedido de oração ou fale com a equipe pastoral da AD Belém - Parque Artur Alvim."],
    privacidade: ["Política de privacidade", "Como a AD Belém - Parque Artur Alvim trata seus dados, de acordo com a LGPD."],
  };

  // Primeira parte do endereço de cada página que o roteador (js/site.js) conhece.
  // "home" é a página inicial ("/"); "admin" é o painel.
  const ROUTE_BASES = [...Object.keys(ROUTE_META), "admin"];

  // Planos de leitura (/plano/<id>). Os capítulos de cada dia: js/plano-dados.js, gerado
  // por scripts/gerar-planos.mjs (rode de novo se mudar os dias).
  const PLANOS = Object.freeze([
    { id: "evangelhos", nome: "Evangelhos em 30 dias", dias: 30, descricao: "A vida de Jesus contada por Mateus, Marcos, Lucas e João. Bom para começar." },
    { id: "salmos-proverbios", nome: "Salmos e Provérbios em 60 dias", dias: 60, descricao: "Oração, louvor e sabedoria para o dia a dia." },
    { id: "novo-testamento", nome: "Novo Testamento em 90 dias", dias: 90, descricao: "De Mateus ao Apocalipse em três meses." },
    { id: "biblia-em-1-ano", nome: "Bíblia em 1 ano", dias: 365, descricao: "A Bíblia inteira. Todo dia, um trecho do Antigo Testamento e outro do Novo, dos Salmos ou de Provérbios." },
  ]);

  const PALAVRA_REFS = [
    "Salmos 23:1", "João 3:16", "Romanos 8:28", "Filipenses 4:13", "Jeremias 29:11", "Isaías 41:10", "Provérbios 3:5-6",
    "Josué 1:9", "Mateus 11:28", "Salmos 46:1", "2 Timóteo 1:7", "Hebreus 11:1", "1 Coríntios 13:4-7", "Gálatas 5:22-23",
    "Efésios 2:8-9", "Romanos 12:2", "Salmos 119:105", "Mateus 6:33", "Isaías 40:31", "Lamentações 3:22-23", "Salmos 37:5",
    "Filipenses 4:6-7", "1 Pedro 5:7", "João 14:6", "João 14:27", "Romanos 5:8", "Romanos 10:9", "2 Coríntios 5:17",
    "Salmos 91:1-2", "Salmos 121:1-2", "Mateus 5:16", "Miqueias 6:8", "Deuteronômio 31:6", "Salmos 27:1", "Salmos 34:8",
    "Provérbios 18:10", "Isaías 26:3", "Isaías 53:5", "João 1:1", "João 8:32", "João 10:10", "João 11:25", "João 15:5",
    "João 16:33", "Atos 1:8", "Romanos 6:23", "Romanos 8:1", "Romanos 8:38-39", "Romanos 15:13", "1 Coríntios 10:13",
    "1 Coríntios 15:58", "2 Coríntios 12:9", "Gálatas 2:20", "Efésios 3:20", "Efésios 6:10", "Filipenses 1:6",
    "Filipenses 4:19", "Colossenses 3:23", "1 Tessalonicenses 5:16-18", "2 Timóteo 3:16", "Hebreus 4:12", "Hebreus 12:1-2",
    "Hebreus 13:8", "Tiago 1:5", "Tiago 4:8", "1 Pedro 2:9", "1 João 1:9", "1 João 4:8", "1 João 4:19", "Apocalipse 3:20",
    "Apocalipse 21:4", "Gênesis 1:1", "Êxodo 14:14", "Números 6:24-26", "Salmos 1:1-2", "Salmos 16:11", "Salmos 19:14",
    "Salmos 30:5", "Salmos 32:8", "Salmos 51:10", "Salmos 55:22", "Salmos 62:1-2", "Salmos 103:1-2", "Salmos 118:24",
    "Salmos 139:14", "Salmos 145:18", "Provérbios 4:23", "Provérbios 16:3", "Eclesiastes 3:1", "Isaías 9:6", "Isaías 43:2",
    "Isaías 55:8-9", "Jeremias 33:3", "Sofonias 3:17", "Mateus 5:14", "Mateus 7:7", "Mateus 28:19-20", "Marcos 10:27",
    "Lucas 1:37", "João 13:34-35", "Atos 2:42", "Romanos 1:16", "Romanos 12:12", "Efésios 4:32", "Colossenses 3:2",
    "Hebreus 10:23", "1 Pedro 3:15", "2 Crônicas 7:14", "Habacuque 3:17-18", "Joel 2:28", "Salmos 40:1", "Salmos 73:26",
    "Salmos 84:11", "Salmos 100:4-5", "Salmos 127:1", "Provérbios 15:1", "Provérbios 22:6", "Isaías 12:2", "Isaías 54:10",
    "Mateus 22:37-39", "Lucas 6:31", "João 6:35", "João 20:29", "Romanos 3:23-24", "1 Coríntios 16:14", "2 Coríntios 4:16-18",
    "Efésios 5:1-2", "Filipenses 2:3-4", "Colossenses 3:12-13", "1 Timóteo 4:12", "Tiago 1:22", "1 João 3:1",
  ];

  // Data de hoje em Brasília (AAAA-MM-DD), para todo mundo ver o mesmo versículo.
  const spToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  // Data AAAA-MM-DD que existe de verdade. Confere na ida e volta, porque o Date
  // "rola" a data: 2026-02-31 vira 03/03, e 0000-00-00 nem é data.
  const PALAVRA_INICIO = "2020-01-01";
  function isoValido(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? ""))) return false;
    const t = Date.parse(iso + "T12:00:00Z");
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso;
  }

  // Dia da Palavra Diária pedido no endereço (/palavra/AAAA-MM-DD). Data inválida,
  // de antes de 2020 ou do futuro: vale o dia de hoje.
  function palavraDia(param, hoje = spToday()) {
    return isoValido(param) && param >= PALAVRA_INICIO && param <= hoje ? param : hoje;
  }

  function palavraRefFor(iso) {
    if (!isoValido(iso)) iso = spToday(); // nunca devolve undefined
    const day = Math.floor(Date.parse(iso + "T12:00:00Z") / 864e5);
    return PALAVRA_REFS[((day % PALAVRA_REFS.length) + PALAVRA_REFS.length) % PALAVRA_REFS.length];
  }

  // ---------- Livros da Bíblia pelo nome ----------
  // O endereço e a busca aceitam slug, nome, abreviação, código e estes apelidos:
  // o site (js/bible.js) e o servidor (api/_lib/paginas.mjs) entendem igual.
  // "Jo" é João; Jó só com acento ("jó") ou "job".
  const chaveLivro = (s) =>
    String(s ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\s.]/g, "");
  const LIVRO_APELIDOS = Object.freeze({
    salmo: "PSA", sal: "PSA", cantares: "SOL", canticosdoscanticos: "SOL", cantico: "SOL", job: "JOB", atosdosapostolos: "ACT",
    apoc: "REV", fil: "PHI", filip: "PHI", fl: "PHI", jud: "JUD", rom: "ROM", mr: "MAR", "1pd": "1PE", "2pd": "2PE", ex: "EXO",
    "1cor": "1CO", "2cor": "2CO", "1tim": "1TI", "2tim": "2TI", jo: "JOH",
  });
  // books: a lista de data/bible/blivre/index.json. Devolve o livro ou null.
  function livroPorNome(books, nome) {
    if (String(nome ?? "").trim().toLowerCase().replace(/[\s.]/g, "") === "jó") return books.find((b) => b.code === "JOB") || null;
    const k = chaveLivro(nome);
    if (!k) return null;
    const code = LIVRO_APELIDOS[k];
    return books.find((b) => (code ? b.code === code : [b.slug, b.name, b.abbr, b.code].some((x) => chaveLivro(x) === k))) || null;
  }
  // Versículos só no formato que o site gera: "16", "16-18", "16,18-20".
  const SPEC_OK = /^\d{1,3}(-\d{1,3})?(,\d{1,3}(-\d{1,3})?){0,19}$/;

  const IMAGEM_VERSAO = "1";

  // ---------- Texto (uma cópia só para o site e as funções, AUD-112) ----------
  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const soDigitos = (s) => String(s ?? "").replace(/\D/g, "");

  // ---------- PIX "copia e cola" (BR Code do Banco Central) ----------
  // Campos ID + tamanho (2 dígitos) + valor; no fim, "6304" + CRC16-CCITT (0x1021, início 0xFFFF).
  function crc16(txt) {
    let crc = 0xffff;
    for (let i = 0; i < txt.length; i++) {
      crc ^= txt.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, "0");
  }
  function pixPayload(key, name, city) {
    const cleanKey = (key || "").replace(/[^0-9A-Za-z@.+\-]/g, "");
    const clean = (v, max, fallback) =>
      semAcento(v || fallback)
        .replace(/[^A-Za-z0-9 ]/g, "")
        .slice(0, max)
        .toUpperCase();
    const field = (id, v) => id + String(v.length).padStart(2, "0") + v;
    const merchant = field("00", "BR.GOV.BCB.PIX") + field("01", cleanKey);
    const body =
      field("00", "01") +
      field("26", merchant) +
      field("52", "0000") +
      field("53", "986") +
      field("58", "BR") +
      field("59", clean(name, 25, "IGREJA")) +
      field("60", clean(city, 15, "SAO PAULO")) +
      field("62", field("05", "***"));
    const raw = body + "6304";
    return raw + crc16(raw);
  }

  // Culto em várias partes (a live caiu e a mídia abriu outra): as lives com o mesmo
  // "culto" viram um item só, no lugar da primeira que aparece na lista (a mais nova),
  // com as partes em ordem. As partes ocultas não vêm na lista: as que sobram são
  // renumeradas na tela. Vídeo sem culto = item de uma parte só.
  function agruparPartes(videos) {
    const itens = [];
    const porCulto = new Map();
    for (const v of videos || []) {
      if (!v) continue;
      if (!v.culto) {
        itens.push({ rep: v, partes: [v] });
        continue;
      }
      let g = porCulto.get(v.culto);
      if (!g) {
        g = { rep: v, partes: [] };
        porCulto.set(v.culto, g);
        itens.push(g);
      }
      g.partes.push(v);
    }
    for (const g of porCulto.values()) {
      g.partes.sort((a, b) => (Number(a.parte) || 99) - (Number(b.parte) || 99));
      g.rep = g.partes[0];
    }
    return itens;
  }

  // Data da política de privacidade (/privacidade): aparece no topo da página e no e-mail
  // de cada pedido de oração, como registro do consentimento (AUD-123).
  const PRIVACY_UPDATED = "2026-12-24";

  g.SITE_SHARED = Object.freeze({
    SITE_NAME, HOME_TITLE, ROUTE_META, ROUTE_BASES, PLANOS, PALAVRA_REFS, spToday, isoValido, palavraDia, palavraRefFor,
    chaveLivro, LIVRO_APELIDOS, livroPorNome, SPEC_OK, IMAGEM_VERSAO, PRIVACY_UPDATED, PALAVRA_INICIO,
    esc, semAcento, soDigitos, crc16, pixPayload, agruparPartes,
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
