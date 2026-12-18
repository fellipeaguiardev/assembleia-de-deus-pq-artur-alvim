-- ============================================================
-- Biblioteca: livro emprestado não pode ser excluído (AUD-76)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (a função e o gatilho são trocados por iguais).
--
-- Excluir um livro apaga em cascata os empréstimos e a fila dele
-- (library_loans e library_requests: on delete cascade). Só o painel
-- impedia excluir livro com empréstimo em aberto; pelo banco (SQL Editor,
-- API, outro painel) o empréstimo em andamento sumia junto. Agora o
-- próprio banco recusa: primeiro registre a devolução. O histórico e a
-- fila de um livro sem empréstimo em aberto continuam saindo junto com
-- ele, como o painel já avisa.
-- ============================================================

create or replace function private.livro_sem_emprestimo_aberto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.library_loans l where l.book_id = old.id and l.returned_on is null) then
    raise exception 'LIB_EMPRESTADO' using hint = 'Este livro está emprestado. Registre a devolução antes de excluir.';
  end if;
  return old;
end;
$$;
revoke all on function private.livro_sem_emprestimo_aberto() from public, anon, authenticated, service_role;

drop trigger if exists livro_emprestado_nao_sai on public.library_books;
create trigger livro_emprestado_nao_sai before delete on public.library_books
  for each row execute function private.livro_sem_emprestimo_aberto();

-- ---------- Conferir ----------
-- Esperado: trava ligada = 1
select 'trava ligada' as item,
       (select count(*) from pg_trigger where tgname = 'livro_emprestado_nao_sai' and not tgisinternal)::text as valor;
