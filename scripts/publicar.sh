#!/usr/bin/env bash
# ============================================================
# Publica o site na Vercel (projeto assembleia-de-deus-pq-artur-alvim).
#
#   bash scripts/publicar.sh          → produção
#   bash scripts/publicar.sh teste    → endereço de teste (não mexe no site no ar)
#   bash scripts/publicar.sh montar   → só monta a pasta e mostra onde (não publica)
#
# Domínio: sem a variável SITE_URL, fica o endereço da Vercel. Para o domínio
# próprio:  SITE_URL=https://xxx.org.br bash scripts/publicar.sh
# O endereço é trocado em index.html, sitemap.xml (gerado), robots.txt e js/config.js
# da pasta montada (os arquivos do repositório não mudam) e o mesmo valor vai
# para as funções de api/ (process.env.SITE_URL).
#
# Monta uma pasta só com o que é público (páginas, css, js, imagens, dados)
# e as funções do servidor (api/). Carimba a versão (data e hora) em
# js/config.js, sw.js e version.json: é assim que o app instalado percebe
# que há versão nova e mostra "Atualizar".
# Precisa da Vercel CLI logada (npx vercel login) na conta da igreja.
# ============================================================
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DIST="${DIST:-$(mktemp -d)}"
BUILD="$(date -u +%Y%m%d-%H%M)" # horário UTC

PADRAO="https://www.adbelemparquealvim.org.br"
SITE_URL="${SITE_URL:-}"
SITE_URL="${SITE_URL%/}"
if [ -n "$SITE_URL" ] && ! [[ "$SITE_URL" =~ ^https://[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  echo "SITE_URL inválida: \"$SITE_URL\". Use https://dominio (sem caminho nem barra no fim)."
  exit 1
fi

mkdir -p "$DIST"
cd "$SRC"
cp index.html manifest.webmanifest sw.js robots.txt favicon.ico vercel.json "$DIST/"
cp -r css js vendor assets data api "$DIST/"
# Dependências das funções de api/ (imagem dos versículos): o package.json vai junto
# com o package-lock.json, e a Vercel instala com "npm ci --omit=dev" (no vercel.json, dentro
# de "functions" → "api/imagem.mjs": o "installCommand" de fora não vale para funções).
# Assim o servidor recebe exatamente as versões conferidas pelo npm audit, inclusive
# as indiretas, e o Playwright e o serve (só testes) ficam fora (AUD-28).
cp package.json package-lock.json "$DIST/"
# A configuração local (outro projeto do Supabase, só para o computador) nunca vai para o ar.
rm -f "$DIST/js/config.local.json" "$DIST/js/config.local.example.json"
sed -i "s|VERSION: \"dev\"|VERSION: \"$BUILD\"|" "$DIST/js/config.js"
sed -i "s|const CACHE_VERSION = \"[^\"]*\";|const CACHE_VERSION = \"adbelem-$BUILD\";|" "$DIST/sw.js"
printf '{"v":"%s"}\n' "$BUILD" > "$DIST/version.json"
# Sitemap gerado agora: páginas, capítulos da Bíblia, hinos e o que está publicado no
# banco (notícias, lições, livros, episódios), com a data real de cada um (AUD-48).
node scripts/gerar-sitemap.mjs "$DIST/sitemap.xml"
grep -q "<loc>$PADRAO/biblia/joao/3</loc>" "$DIST/sitemap.xml" || { echo "O sitemap saiu incompleto"; exit 1; }
grep -q "VERSION: \"$BUILD\"" "$DIST/js/config.js" || { echo "Não consegui carimbar a versão em js/config.js"; exit 1; }
# Versão no endereço dos JS/CSS (?v=BUILD) no index.html, na lista SHELL do sw.js e nos
# arquivos do painel (ADMIN_ASSETS em js/core.js). Com o endereço mudando a cada versão, o
# navegador guarda cada arquivo por 1 ano (vercel.json: "immutable" quando tem ?v=), a volta
# do visitante não pergunta nada ao servidor, e HTML e JS de versões diferentes nunca se
# misturam numa rede fraca (AUD-87).
sed -i -E "s#(src|href)=\"/(js|css|vendor)/([^\"?]+\.(js|css))\"#\1=\"/\2/\3?v=$BUILD\"#g" "$DIST/index.html"
sed -i -E "/const SHELL/,/\];/ s#\"/(js|css|vendor)/([^\"?]+\.(js|css))\"#\"/\1/\2?v=$BUILD\"#g" "$DIST/sw.js"
sed -i -E "/const ADMIN_ASSETS/,/\};/ s#\"/(js|css)/([^\"?]+\.(js|css))\"#\"/\1/\2?v=$BUILD\"#g" "$DIST/js/core.js"
for arq in index.html sw.js; do
  grep -qF "/js/main.js?v=$BUILD" "$DIST/$arq" || { echo "Não consegui pôr a versão nos endereços de $arq"; exit 1; }
done
grep -qF "/js/admin.js?v=$BUILD" "$DIST/js/core.js" || { echo "Não consegui pôr a versão nos endereços de js/core.js"; exit 1; }
if grep -qE '(src|href)="/(js|css|vendor)/[^"?]+\.(js|css)"' "$DIST/index.html"; then echo "Sobrou JS/CSS sem versão no index.html"; exit 1; fi

# Domínio próprio: troca o endereço da Vercel nos arquivos estáticos montados.
if [ -n "$SITE_URL" ] && [ "$SITE_URL" != "$PADRAO" ]; then
  ESTATICOS=("$DIST/index.html" "$DIST/sitemap.xml" "$DIST/robots.txt" "$DIST/js/config.js")
  sed -i "s|$PADRAO|$SITE_URL|g" "${ESTATICOS[@]}"
  if grep -l "$PADRAO" "${ESTATICOS[@]}"; then echo "Ainda sobrou o endereço antigo nos arquivos acima."; exit 1; fi
  echo "Domínio: $SITE_URL"
else
  echo "Domínio: $PADRAO (SITE_URL não definida)"
fi

# Os <script> inline do index.html montado (já com o domínio) precisam ter o hash no
# Content-Security-Policy sem 'unsafe-inline' (AUD-10).
node scripts/csp.mjs "$DIST"

if [ "${1:-}" = "montar" ]; then
  echo "Pasta montada (nada foi publicado): $DIST"
  exit 0
fi

cd "$DIST"
# Liga a pasta ao projeto da Vercel. O arquivo com os ids fica só nesta
# máquina (não vai para o GitHub); sem ele, a Vercel CLI liga pelo nome.
if [ -f "$SRC/scripts/vercel-projeto.json" ]; then
  mkdir -p .vercel && cp "$SRC/scripts/vercel-projeto.json" .vercel/project.json
else
  npx -y vercel@latest link --yes --project assembleia-de-deus-pq-artur-alvim
  cp .vercel/project.json "$SRC/scripts/vercel-projeto.json"
fi
ARGS=(deploy --yes)
[ "${1:-}" = "teste" ] || ARGS+=(--prod)
# As funções de api/ leem o mesmo endereço (sem a variável, valem as da Vercel).
if [ -n "$SITE_URL" ]; then ARGS+=(--env "SITE_URL=$SITE_URL"); fi
# Às vezes a Vercel falha por um instante: tenta de novo uma vez antes de desistir.
if ! npx -y vercel@latest "${ARGS[@]}"; then
  echo "A publicação falhou; tentando de novo em 10 s…"
  sleep 10
  npx -y vercel@latest "${ARGS[@]}"
fi
echo "Versão publicada: $BUILD"

# Teste de carga pequeno depois de cada publicação em produção: 20 pessoas por
# 30 s no site recém-publicado (tests/carga/visitante.js). Não bloqueia nada:
# se achar lentidão ou erro, avisa em destaque. Pule com SEM_TESTE_CARGA=1.
# O teste grande (até 1000 pessoas) é à mão: GitHub → Actions → "Teste de carga".
if [ "${1:-}" != "teste" ] && [ -z "${SEM_TESTE_CARGA:-}" ]; then
  K6="$(command -v k6 || true)"
  if [ -z "$K6" ] && [ -n "${LOCALAPPDATA:-}" ] && [ -x "$LOCALAPPDATA/k6/k6.exe" ]; then K6="$LOCALAPPDATA/k6/k6.exe"; fi
  if [ -n "$K6" ]; then
    echo ""
    echo "Teste de carga: 20 pessoas por 30 s no site publicado…"
    mkdir -p "$SRC/tests/carga/resultados"
    if ! (cd "$SRC" && "$K6" run --quiet -e PERFIL=fumaca ${SITE_URL:+-e BASE="$SITE_URL"} tests/carga/visitante.js); then
      echo ""
      echo "⚠️  ATENÇÃO: o teste de carga achou lentidão ou erro no site que acabou de ser publicado."
      echo "    Veja o resumo acima. Para voltar à versão anterior: npx vercel rollback"
    fi
  else
    echo "(Teste de carga pulado: k6 não instalado — https://grafana.com/docs/k6/latest/set-up/install-k6/)"
  fi
fi
