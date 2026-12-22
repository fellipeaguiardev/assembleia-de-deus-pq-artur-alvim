-- ============================================================
-- Logado (authenticated) sem TRUNCATE, TRIGGER e REFERENCES (2ª auditoria: N-18)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- O papel authenticated (quem entra no painel) ainda tinha, em umas 18
-- tabelas do schema public, três permissões que o site nunca usa:
--   TRUNCATE   apaga a tabela inteira de uma vez, SEM passar pelo RLS;
--   TRIGGER    criar gatilhos;
--   REFERENCES criar chaves estrangeiras apontando para a tabela.
-- Hoje ninguém consegue usá-las pelo site (a API do Supabase não oferece
-- TRUNCATE), mas o certo é não ter. O visitante (anon) já ficou sem elas em
-- 20261218140000_visitante_so_le.sql; aqui vale para os dois, em todas as
-- tabelas do public, e também para as tabelas que forem criadas depois
-- (default privileges de quem roda o SQL Editor). Ler, inserir, alterar e
-- apagar continuam como estão (filtrados pelo RLS): nada muda no painel.
-- ============================================================

do $$
declare
  t record;
begin
  for t in
    select distinct table_name from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('anon', 'authenticated')
       and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')
  loop
    execute format('revoke truncate, trigger, references on table public.%I from anon, authenticated', t.table_name);
  end loop;
end $$;

-- Tabelas novas (criadas por quem roda o SQL Editor) já nascem sem as três.
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;

-- ---------- Conferir ----------
-- Esperado: tabelas com TRUNCATE/TRIGGER/REFERENCES para anon ou logado = 0 · painel continua gravando = true
select 'tabelas com TRUNCATE/TRIGGER/REFERENCES' as item,
       (select count(distinct table_name) from information_schema.role_table_grants
         where table_schema = 'public' and grantee in ('anon', 'authenticated')
           and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES'))::text as valor
union all
select 'painel continua gravando',
       (has_table_privilege('authenticated', 'public.videos', 'insert, update, delete')
        and has_table_privilege('authenticated', 'public.pregacoes', 'insert, update, delete'))::text;
