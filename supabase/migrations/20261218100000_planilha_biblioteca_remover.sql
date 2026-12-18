-- ============================================================
-- Biblioteca: apaga o que sobrou da planilha do Google (AUD-52)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (tudo é "if exists").
--
-- A sincronização com a planilha foi desligada em 07/12/2026, mas duas
-- funções continuavam liberadas para qualquer visitante (anon) que tivesse
-- a chave antiga (LIB_SYNC_TOKEN): library_sync_apply inseria livros
-- visíveis no site e library_set_cover trocava capas. Saem as funções, a
-- tabela com o hash da chave e a do estado da sincronização.
--
-- Fica a coluna library_books.sheet_key (de qual linha da planilha cada
-- livro veio): não é mais usada, mas apagar só perderia dados sem ganho.
-- ============================================================

drop function if exists public.library_sync_apply(text, jsonb);
drop function if exists public.library_set_cover(text, uuid, text, text, text);
drop function if exists private.library_key_ok(text);
drop function if exists private.lib_key(text, text, text);
drop table if exists private.library_sync_key;
drop table if exists private.library_sync_state;

-- ---------- Conferir ----------
-- Esperado: as duas linhas com "0" (nada da planilha sobrou)
select 'funções da planilha' as item,
       (select count(*) from pg_proc where proname in ('library_sync_apply', 'library_set_cover', 'library_key_ok', 'lib_key'))::text as valor
union all
select 'tabelas da planilha',
       (select count(*) from pg_tables where schemaname = 'private' and tablename in ('library_sync_key', 'library_sync_state'))::text;
