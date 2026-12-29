/* ============================================================
   PRIVACIDADE (LGPD) — consentimento de cookies, bloqueio de
   conteúdo de terceiros e página de Política de Privacidade
   ------------------------------------------------------------
   O site em si não usa cookies de rastreamento nem de publicidade.
   As estatísticas de visitas (Vercel Web Analytics, quando
   APP_CONFIG.ANALYTICS_SCRIPT está preenchido) não usam cookies; a
   política abaixo muda o texto sozinha conforme estejam ligadas.
   Quem pode usar cookies são os conteúdos incorporados de
   terceiros (YouTube, Spotify e Google Maps). Por isso eles só
   carregam depois que a pessoa permite.
   ============================================================ */
const CONSENT_KEY = "cookie-consent-v1";
const { PRIVACY_UPDATED } = SITE_SHARED; // js/compartilhado.js (também vai no e-mail do formulário)

let consent = readConsent();

function readConsent() {
  try {
    const c = JSON.parse(localStorage.getItem(CONSENT_KEY) || "null");
    return c && typeof c.embeds === "boolean" ? c : null;
  } catch {
    return null;
  }
}

const hasEmbedConsent = () => consent?.embeds === true;

function saveConsent(embeds) {
  consent = { v: 1, embeds: !!embeds, date: new Date().toISOString() };
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(consent));
  } catch {}
  hideCookieBanner();
  if (consent.embeds) document.querySelectorAll(".embed-gate").forEach(loadEmbedGate);
  else unloadThirdPartyIframes();
  showToast(embeds ? "Preferências salvas: conteúdos externos liberados." : "Preferências salvas: só o essencial.", "success");
}

/* ---------- Conteúdo de terceiros com bloqueio ---------- */
const EMBED_PROVIDERS = {
  youtube: { name: "YouTube", origins: ["https://www.youtube-nocookie.com/", "https://www.youtube.com/"] },
  spotify: { name: "Spotify", origins: ["https://open.spotify.com/"] },
  maps: { name: "Google Maps", origins: ["https://maps.google.com/", "https://www.google.com/maps"] },
};

function iframeHTML(src, title, allow = "") {
  return `<iframe src="${esc(src)}" title="${esc(title)}" ${allow ? `allow="${esc(allow)}"` : ""} allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

// Retorna o iframe se já houver consentimento; senão, um aviso com botão para carregar.
function embedGate(kind, src, title, { allow = "", openUrl = "", compact = false } = {}) {
  const p = EMBED_PROVIDERS[kind];
  if (!p || !p.origins.some((o) => String(src).startsWith(o))) return "";
  if (hasEmbedConsent()) return iframeHTML(src, title, allow);
  return `
    <div class="embed-gate ${compact ? "compact" : ""}" data-kind="${kind}" data-src="${esc(src)}" data-title="${esc(title)}" data-allow="${esc(allow)}">
      <div class="embed-gate-inner">
        <span class="embed-gate-icon">${icon(kind === "maps" ? "pin" : kind, 22)}</span>
        <p>Este conteúdo é do <strong>${p.name}</strong>, que pode usar cookies próprios.</p>
        <div class="embed-gate-actions">
          <button type="button" class="btn btn-primary btn-sm" data-onclick="loadEmbedGate(this.closest('.embed-gate'))">Carregar ${p.name}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-onclick="saveConsent(true)">Sempre permitir</button>
        </div>
        ${openUrl ? `<a class="link-btn" href="${href(openUrl)}" target="_blank" rel="noopener">Abrir no ${p.name} ${icon("external", 13)}</a>` : ""}
      </div>
    </div>`;
}

// Ao revogar a permissão, troca os iframes já abertos pelo aviso de bloqueio.
function unloadThirdPartyIframes() {
  document.querySelectorAll("iframe").forEach((f) => {
    const kind = Object.keys(EMBED_PROVIDERS).find((k) => EMBED_PROVIDERS[k].origins.some((o) => f.src.startsWith(o)));
    if (kind) f.outerHTML = embedGate(kind, f.src, f.title, { allow: f.getAttribute("allow") || "" });
  });
}

function loadEmbedGate(el) {
  if (!el) return;
  const p = EMBED_PROVIDERS[el.dataset.kind];
  const src = el.dataset.src || "";
  if (!p || !p.origins.some((o) => src.startsWith(o))) return;
  el.outerHTML = iframeHTML(src, el.dataset.title, el.dataset.allow);
}

/* ---------- Aviso de cookies ---------- */
function renderCookieBanner() {
  if (consent || document.getElementById("cookieBanner")) return;
  const el = document.createElement("div");
  el.id = "cookieBanner";
  el.className = "cookie-banner";
  el.setAttribute("role", "region");
  el.setAttribute("aria-label", "Aviso de cookies");
  el.innerHTML = `
    <div class="cookie-text">
      <strong>Sua privacidade importa</strong>
      <p>O site guarda no seu aparelho só o essencial para funcionar${
        window.APP_CONFIG?.ANALYTICS_SCRIPT ? " e conta as visitas sem cookies e sem identificar você" : ""
      }. Vídeos do YouTube, o player do Spotify e o mapa do Google podem usar cookies próprios, e só carregam com a sua
      permissão. <a href="/privacidade">Saiba mais</a>.</p>
    </div>
    <div class="cookie-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-onclick="openCookiePreferences()">Personalizar</button>
      <!-- As duas escolhas com o mesmo destaque, como pede o guia de cookies da ANPD (AUD-123) -->
      <button type="button" class="btn btn-primary btn-sm" data-onclick="saveConsent(false)">Só essenciais</button>
      <button type="button" class="btn btn-primary btn-sm" data-onclick="saveConsent(true)">Aceitar todos</button>
    </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("show")));
}

function hideCookieBanner() {
  const el = document.getElementById("cookieBanner");
  if (!el) return;
  el.classList.remove("show");
  setTimeout(() => el.remove(), 260);
}

function openCookiePreferences() {
  openModal(
    `
    <div class="modal-pad cookie-prefs">
      <span class="eyebrow">Privacidade</span>
      <h3>Preferências de cookies</h3>
      <p>Escolha o que pode ser carregado neste navegador. Você pode mudar quando quiser pelo link no rodapé.</p>
      <div class="pref-row">
        <div><strong>Essenciais</strong><span>Lembram suas escolhas, as cores do site e onde você parou no podcast. Ficam só no seu aparelho.</span></div>
        <label class="pref-switch is-locked"><input type="checkbox" checked disabled><span></span><em class="sr-only">Sempre ativo</em></label>
      </div>
      <div class="pref-row">
        <div><strong>Conteúdo de terceiros</strong><span>Vídeos do YouTube, player do Spotify e mapa do Google Maps. Esses serviços podem usar cookies próprios.</span></div>
        <label class="pref-switch"><input type="checkbox" id="prefEmbeds" ${hasEmbedConsent() ? "checked" : ""}><span></span><em class="sr-only">Permitir conteúdo de terceiros</em></label>
      </div>
      <div class="modal-actions">
        <a class="btn btn-ghost btn-sm" href="/privacidade">Política de privacidade</a>
        <button type="button" class="btn btn-primary btn-sm" data-onclick="saveConsent(document.getElementById('prefEmbeds').checked); closeModal()">Salvar preferências</button>
      </div>
    </div>`,
    { label: "Preferências de cookies" },
  );
}

/* ---------- Página: Política de Privacidade ---------- */
function privacyContactHTML() {
  const c = data.church;
  const parts = [];
  if (c.privacyEmail) parts.push(`e-mail <a href="mailto:${esc(c.privacyEmail)}">${esc(c.privacyEmail)}</a>`);
  if (c.whatsapp) parts.push(`<a href="${href(c.whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>`);
  if (c.phone) parts.push(`telefone ${esc(c.phone)}`);
  return parts.length ? parts.join(", ") : "os canais de contato informados no rodapé do site";
}

function privacyPageHTML() {
  const c = data.church;
  const stats = !!window.APP_CONFIG.ANALYTICS_SCRIPT; // estatísticas de visitas ligadas?
  const updated = fmtDateLong(PRIVACY_UPDATED);
  return (
    pageHeroHTML("Transparência", "Política de Privacidade", "Como tratamos seus dados, em linguagem simples e de acordo com a LGPD (Lei 13.709/2018).") +
    `
  <section class="block">
    <div class="container legal" data-reveal>
      <p class="legal-updated">Atualizada em ${updated}</p>

      <h2>1. Quem somos</h2>
      <p>Este site pertence à <strong>${esc(c.name)}</strong>, com endereço em ${esc(c.address)}, que é a controladora dos dados
      tratados aqui. Para qualquer assunto sobre privacidade, fale conosco por ${privacyContactHTML()}. Esse é também o canal do
      <strong>encarregado</strong> pelo tratamento de dados pessoais (art. 41 da LGPD).</p>

      <h2>2. Quais dados coletamos</h2>
      <ul>
        <li><strong>Navegação:</strong> o site não usa cookies de rastreamento, publicidade ou estatísticas. A empresa de hospedagem
        (Vercel) registra dados técnicos de acesso, como endereço IP e navegador, por segurança e para manter o site no ar.
        <em>Base legal: legítimo interesse (art. 7º, IX).</em></li>${
          stats
            ? `
        <li><strong>Estatísticas de visitas:</strong> para saber quantas pessoas visitam cada página, usamos o
        <strong>Vercel Web Analytics</strong>, sem cookies e sem guardar nada no seu aparelho. Ele conta a página visitada (sem o que
        vem depois de “?” no endereço), o site de onde você veio, o país e o tipo de aparelho, sistema e navegador. Não identifica
        quem você é: o endereço IP serve só para a Vercel formar um código provisório, trocado todo dia, e não é guardado. Vemos
        apenas totais. O painel administrativo não é contado, e nada é enviado se o seu navegador pede para não rastrear
        (“Do Not Track” ou “Global Privacy Control”). <em>Base legal: legítimo interesse em melhorar o site (art. 7º, IX).</em></li>`
            : ""
        }
        <li><strong>Formulário de pedido de oração e contato:</strong> nome, forma de contato e mensagem, apenas se você escolher enviar.
        Um pedido de oração pode revelar informações sobre a sua fé, que a LGPD considera <em>dado sensível</em>. Por isso só tratamos
        esses dados com o seu consentimento específico, marcado no próprio formulário. O e-mail que a equipe recebe registra que a caixa
        foi marcada, com a data e a versão desta política. <em>Base legal: consentimento (art. 7º, I, e art. 11, I).</em></li>
        <li><strong>Biblioteca dos Jovens:</strong> nome e WhatsApp, apenas se você pedir um livro pelo site, para a equipe combinar o
        empréstimo. Quem pega livros fica registrado (nome, WhatsApp, datas de retirada e devolução) para controlar devoluções,
        renovações e a fila de espera. Esses dados ficam visíveis só para a equipe (os administradores do site e o responsável pela
        biblioteca); no site aparece apenas se o livro está disponível. Toda segunda, o responsável recebe por e-mail um resumo só com o
        primeiro nome e o livro de quem tem empréstimo vencendo ou atrasado. Neste aparelho, o nome e o WhatsApp só ficam guardados se
        você marcar “Lembrar meu nome e WhatsApp”, por 30 dias, e você pode apagá-los em “Esquecer meus dados”.
        <em>Base legal: procedimentos para o empréstimo que você pediu (art. 7º, V) e legítimo interesse em cuidar do acervo (art. 7º, IX).</em></li>
        <li><strong>Painel administrativo:</strong> e-mail e sessão de login de quem administra o site e, a cada entrada no painel, um
        registro de segurança (data, navegador, cidade aproximada, o começo do endereço IP e um código criado a partir dele, não o endereço inteiro) usado no e-mail de confirmação de acesso. As
        alterações feitas no painel (o que mudou, quando e por qual login) ficam registradas por até 1 ano, para a equipe saber
        quem mudou o quê. Os cadastros de leitores e os pedidos da biblioteca (que têm nome e WhatsApp) não entram nesse
        registro: quando são excluídos, não sobra cópia. <em>Base legal: legítimo interesse em proteger o site (art. 7º, IX).</em></li>
        <li><strong>Proteção contra envios em massa:</strong> quando você envia o formulário de contato ou pede um livro, guardamos
        por até 1 dia um código criado a partir do seu endereço IP (não o endereço em si), só para limitar quantos envios saem do
        mesmo lugar e barrar robôs. Depois de 1 dia ele é apagado. <em>Base legal: legítimo interesse em proteger o site (art. 7º, IX).</em></li>
        <li><strong>Podcast:</strong> o site não registra o que você ouve. O áudio das pregações fica nos arquivos do próprio site
        (Supabase). Os episódios publicados pelo Spotify for Creators (anchor.fm), e algumas capas dos episódios, vêm dos servidores
        desse serviço, que recebem o seu endereço IP e o navegador, como em qualquer player de podcast, sem cookies. Onde você parou e
        a velocidade escolhida ficam só no seu aparelho.</li>
        <li><strong>Transmissões dos cultos:</strong> os cultos são transmitidos ao vivo no canal público da igreja no YouTube e
        podem mostrar quem está no templo. Depois da transmissão, para montar o episódio de áudio da pregação, a gravação pública
        é analisada pelo Google Gemini (veja a seção 5), que indica onde a pregação começa e termina e escreve um resumo dela, conferido pela equipe antes de ir para o site. Se você não quer aparecer nas
        transmissões, fale com a equipe.</li>
      </ul>

      <h2>3. Para que usamos</h2>
      <ul>
        <li>Responder ao seu contato e orar pelo seu pedido;</li>
        <li>Controlar os empréstimos da Biblioteca dos Jovens (devoluções, renovações e fila de espera);</li>
        <li>Manter o site seguro e funcionando${stats ? " e saber, em números totais, quais páginas são mais usadas" : ""};</li>
        <li>Divulgar cultos, eventos, vídeos, notícias e o podcast da igreja.</li>
      </ul>
      <p>Não vendemos, não alugamos e não usamos seus dados para publicidade.</p>

      <h2>4. Cookies e armazenamento no seu aparelho</h2>
      <div class="legal-table" role="table" aria-label="Itens armazenados">
        <div role="row" class="lt-head"><span role="columnheader">Item</span><span role="columnheader">Para que serve</span><span role="columnheader">Tipo</span></div>
        <div role="row"><span role="cell">cookie-consent-v1</span><span role="cell">Guarda as suas escolhas sobre cookies</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">site-theme</span><span role="cell">Mostra as cores da igreja já na abertura do site</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">site-data-cache</span><span role="cell">Cópia das informações públicas (cultos, eventos) para o site abrir sem internet</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">podcast-pos-*, podcast-velocidade</span><span role="cell">Lembra onde você parou em cada episódio e a velocidade escolhida</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">harpa-favoritos</span><span role="cell">Os hinos da Harpa que você marcou como favoritos</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">bible-prefs, bible-last</span><span role="cell">Tamanho da letra, tema escuro, a versão escolhida e o último capítulo lido na Bíblia</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">fums-d, fums-s</span><span role="cell">Só se você escolher uma versão da Bíblia que vem da API.Bible (NVT, NAA, ARC…): números sorteados, sem ligação com você, para a contagem anônima de leituras que a licença exige</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">listen-prefs, listen-pos</span><span role="cell">Velocidade, voz e onde você parou no modo ouvir (o texto é lido pela voz do próprio aparelho, nada é enviado)</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">ebd-cache-v1, ebd-daily</span><span role="cell">Cópia das lições da EBD já abertas, para ler sem internet, e as leituras diárias que você marcou</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">plano-leitura</span><span role="cell">O plano de leitura da Bíblia que você começou e os capítulos que marcou, com a data</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">biblioteca-pedidos</span><span role="cell">Lembra quais livros você pediu neste aparelho</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">biblioteca-contato</span><span role="cell">O nome e o WhatsApp do pedido de livro, só se você marcar “Lembrar”; some depois de 30 dias ou em “Esquecer meus dados”</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">acessibilidade</span><span role="cell">Suas escolhas do painel Acessibilidade (tamanho da letra, contraste, animações, Libras e legendas)</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">notificacoes</span><span role="cell">Só se você ligar os avisos no celular: o que escolheu receber e o endereço de entrega criado pelo navegador</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">intro-vista</span><span role="cell">Lembra que a vinheta de abertura já foi mostrada, para não repetir a cada visita</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">intro-curta</span><span role="cell">Quando o site recarrega sozinho para atualizar, mostra a abertura curta em vez da vinheta (apagado logo em seguida)</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">ebd-off</span><span role="cell">Evita perguntar de novo pelas lições da EBD quando elas estão fora do ar (até fechar a aba)</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">prayer-last-sent</span><span role="cell">Evita envios repetidos do formulário (guarda só o horário do último envio, até fechar a aba)</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">Cópia do app (service worker)</span><span role="cell">Guarda as páginas, imagens e textos públicos já abertos para o site funcionar sem internet e abrir mais rápido</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">sb-*-auth-token, admin-email, ebd-sync-last</span><span role="cell">Sessão do painel e o último e-mail usado para entrar, só para administradores</span><span role="cell">Essencial</span></div>
        <div role="row"><span role="cell">YouTube, Spotify, Google Maps</span><span role="cell">Exibir vídeos, o player do Spotify e o mapa dentro do site. Só carregam com a sua permissão</span><span role="cell">Terceiros</span></div>
        <div role="row"><span role="cell">VLibras (@vlibras-widget)</span><span role="cell">Tradutor de Libras do Governo Federal. Só carrega se você ligar “Tradutor de Libras” no painel Acessibilidade</span><span role="cell">Terceiros</span></div>
      </div>
      <p>Os itens essenciais ficam apenas no seu navegador e não identificam você. Você pode mudar sua escolha sobre conteúdos de
      terceiros a qualquer momento: <button type="button" class="link-btn" data-onclick="openCookiePreferences()">abrir preferências de cookies</button>.</p>

      <h2>5. Com quem compartilhamos</h2>
      <p>Usamos serviços de terceiros para o site funcionar: <strong>Supabase</strong> (banco de dados e arquivos, inclusive o áudio das pregações, servidores em São Paulo),
      <strong>Vercel</strong> (hospedagem do site, envio do formulário, redução das imagens das capas${stats ? " e estatísticas de visitas" : ""}), <strong>Resend</strong>
      (entrega, nos Estados Unidos, do e-mail do formulário à equipe, dos e-mails internos da equipe e do resumo semanal da
      biblioteca, que traz só o primeiro nome e o livro de quem tem empréstimo vencendo ou atrasado), <strong>Spotify for Creators</strong>
      (áudio de episódios do podcast, quando você aperta play, e algumas capas dos episódios), <strong>Open Library</strong> (Internet
      Archive, capas de livros que a equipe escolhe para a biblioteca; podem vir direto de lá, que recebe o endereço IP e o navegador,
      sem cookies), <strong>Google Gemini</strong> (lê os cartazes de eventos e os banners de notícias que a equipe envia no painel, para
      preencher os dados, e analisa a gravação pública das transmissões dos cultos no YouTube para achar o trecho da pregação e resumir a mensagem; nada do
      que você digita no site passa por ele; no plano gratuito, o Google pode usar o material recebido para melhorar os próprios
      produtos, e pessoas podem revisá-lo) e, quando você permite, <strong>YouTube/Google</strong> e <strong>Spotify</strong>. Se você ligar o tradutor de Libras no painel
      Acessibilidade, o <strong>VLibras</strong> (Governo Federal, vlibras.gov.br) recebe o texto em que você tocar, para fazer a tradução.
      Se você escolher na Bíblia uma versão que vem da <strong>API.Bible</strong> (Sociedade Bíblica Americana, nos Estados Unidos), o seu navegador avisa
      a eles qual capítulo foi aberto, com dois números sorteados (aparelho e sessão), sem cookies: é a contagem de leituras que a licença dessas versões exige.
      Eles recebem o endereço IP e o navegador. Na Bíblia Livre, nada disso acontece.
      Se você ligar os <strong>avisos no celular</strong>, guardamos o endereço de entrega que o seu navegador cria, as chaves para cifrar a mensagem e o que
      você escolheu receber, sem nome nem telefone. Quem entrega é o serviço do próprio navegador (Google, Apple, Mozilla ou Microsoft), que não consegue ler o texto.
      As miniaturas (imagens) dos vídeos vêm dos servidores do YouTube, que recebem o endereço IP e o navegador de quem abre a página, sem cookies.
      As fontes de texto ficam no próprio site.
      Alguns desses serviços podem processar dados fora do Brasil, com as garantias previstas no art. 33 da LGPD.</p>

      <h2>6. Por quanto tempo guardamos</h2>
      <p>Mensagens do formulário não ficam guardadas no site: são enviadas na hora por e-mail para a equipe da igreja, que as
      guarda só pelo tempo necessário para o atendimento (no máximo 12 meses).
      Pedidos de livros concluídos ou cancelados, e pedidos em aberto sem nenhuma mudança, são apagados depois de 6 meses. Quem fica 24
      meses sem pegar, renovar ou devolver livro tem o cadastro de leitor e o histórico de empréstimos apagados. A seu pedido, apagamos
      antes: ao excluir um leitor, os pedidos dele saem junto. A cópia nos e-mails internos da equipe segue o mesmo cuidado das mensagens
      do formulário.
      O endereço dos avisos no celular é apagado quando você toca em “Desligar os avisos” ou quando o navegador informa que ele não existe mais.
      Os registros de entrada no painel são apagados depois de 30 dias. Dados de acesso técnicos seguem os prazos da hospedagem.</p>

      <h2>7. Seus direitos</h2>
      <p>Pela LGPD (art. 18), você pode pedir: confirmação de que tratamos seus dados, acesso, correção, anonimização ou exclusão,
      portabilidade, informações sobre compartilhamento e a revogação do consentimento. Basta falar conosco por ${privacyContactHTML()}.
      Respondemos na hora quando for uma confirmação simples ou em até 15 dias com a resposta completa (art. 19).
      Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

      <h2>8. Segurança</h2>
      <p>O site usa conexão criptografada (HTTPS), regras de acesso no banco de dados que só permitem alterações pela equipe
      autorizada e políticas de segurança que bloqueiam scripts e conexões não autorizadas.</p>

      <h2>9. Crianças e adolescentes</h2>
      <p>O formulário e o pedido de livros da biblioteca não devem ser usados por menores de 12 anos sem o acompanhamento de um
      responsável. Dados de crianças e adolescentes são tratados sempre no melhor interesse deles (art. 14).</p>

      <h2>10. Mudanças nesta política</h2>
      <p>Podemos atualizar esta política. A data da última atualização fica sempre no topo desta página.</p>
    </div>
  </section>`
  );
}
