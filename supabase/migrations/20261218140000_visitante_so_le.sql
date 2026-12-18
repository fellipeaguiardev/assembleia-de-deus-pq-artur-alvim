-- ============================================================
-- Visitante (anon) só lê as tabelas de conteúdo (AUD-54)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- O baseline dava "ALL" (inserir, alterar, apagar, TRUNCATE, TRIGGER,
-- REFERENCES) ao papel anon em 11 tabelas de conteúdo. Hoje nada disso
-- passa, porque o RLS só deixa gravar quem é admin com a entrada liberada.
-- Mas bastava UMA regra nova criada pelo painel do Supabase com "Target
-- roles: public" para abrir a gravação a qualquer visitante (foi o que
-- aconteceu com events em 02/10/2026), e TRUNCATE nem passa pelo RLS.
-- Agora o visitante fica só com a leitura (filtrada pelo RLS). Ninguém do
-- site grava como visitante: o painel grava logado (authenticated), a
-- busca do YouTube usa a chave de serviço e os pedidos de livro passam pela
-- função library_request.
-- ============================================================

revoke insert, update, delete, truncate, trigger, references on table
  public.announcements, public.donation_types, public.events, public.ministries, public.ministry_images,
  public.news, public.podcasts, public.services, public.settings, public.site_settings, public.videos
  from anon;

-- ---------- Conferir ----------
-- Esperado: visitante grava em 0 tabelas · visitante lê as 11 = 11
select 'visitante grava em' as item,
       (select count(distinct table_name) from information_schema.role_table_grants
         where table_schema = 'public' and grantee = 'anon'
           and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'))::text as valor
union all
select 'visitante lê as 11',
       (select count(distinct table_name) from information_schema.role_table_grants
         where table_schema = 'public' and grantee = 'anon' and privilege_type = 'SELECT'
           and table_name in ('announcements', 'donation_types', 'events', 'ministries', 'ministry_images',
                              'news', 'podcasts', 'services', 'settings', 'site_settings', 'videos'))::text;
