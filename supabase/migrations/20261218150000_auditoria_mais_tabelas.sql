-- ============================================================
-- Auditoria: também biblioteca (acervo e empréstimos), pregações, vídeos e EBD (AUD-74)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (o gatilho é trocado por um igual).
--
-- A política de privacidade diz que as alterações feitas no painel ficam
-- registradas (o que mudou, quando e por qual login) por até 1 ano, mas
-- private.auditoria só cobria 11 tabelas de conteúdo. Agora cobre também:
--   library_books (acervo), library_loans (empréstimos: guardam só o
--   código do leitor), pregacoes, videos, ebd_quarters e ebd_lessons.
--
-- Ficam de fora, de propósito, library_readers e library_requests: têm
-- nome e WhatsApp, e uma cópia na auditoria ficaria 1 ano mesmo depois de
-- "Excluir leitor" (a política diz isso).
-- ============================================================

do $$
declare t text;
begin
  foreach t in array array['library_books', 'library_loans', 'pregacoes', 'videos', 'ebd_quarters', 'ebd_lessons']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists auditoria on public.%I', t);
      execute format('create trigger auditoria after insert or update or delete on public.%I for each row execute function private.auditar()', t);
    end if;
  end loop;
end $$;

-- ---------- Conferir ----------
-- Esperado: tabelas com auditoria = 17 · leitores e pedidos fora = 0
select 'tabelas com auditoria' as item,
       (select count(distinct c.relname) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         where g.tgname = 'auditoria' and not g.tgisinternal)::text as valor
union all
select 'leitores e pedidos fora',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         where g.tgname = 'auditoria' and c.relname in ('library_readers', 'library_requests'))::text;
