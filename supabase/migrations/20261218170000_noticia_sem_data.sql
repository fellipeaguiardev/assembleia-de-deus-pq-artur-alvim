-- ============================================================
-- Notícias: publicada sem data não some do site (AUD-77)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (a regra é trocada por uma igual).
--
-- A regra de leitura pública calcula a validade a partir de published_at
-- (7 dias depois, quando não há "Fica no site até"). Se a data fosse
-- apagada no painel, a conta dava nulo e a notícia publicada sumia do site
-- sem aviso. Agora, sem data, conta da data de criação, igual ao que o
-- site já faz (noticiaUltimoDia em js/core.js: published_at || created_at).
-- ============================================================

drop policy if exists "Public can read published news" on public.news;
create policy "Public can read published news" on public.news
  for select to public
  using (
    published = true
    and coalesce(expires_at, (coalesce(published_at, created_at) at time zone 'UTC')::date + 7)
        >= (now() at time zone 'America/Sao_Paulo')::date
  );

-- ---------- Conferir ----------
-- Esperado: regra usa a data de criação = true
select 'regra usa a data de criação' as item,
       (select qual like '%created_at%' from pg_policies
         where schemaname = 'public' and tablename = 'news' and policyname = 'Public can read published news')::text as valor;
