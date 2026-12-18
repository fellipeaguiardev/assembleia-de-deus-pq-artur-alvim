-- ============================================================
-- Biblioteca: prazo máximo de guarda dos dados (AUD-16 e AUD-72)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- A limpeza diária da LGPD (private.lgpd_limpeza, pg_cron às 04:30 de
-- Brasília) passa a apagar também:
-- 1. Pedidos de livro ABERTOS (novo, na fila, avisado) sem nenhuma mudança
--    há mais de 6 meses. Antes, um pedido esquecido em "novo" ficava para
--    sempre com nome, WhatsApp e recado.
-- 2. Leitores sem movimento há mais de 24 meses: sem livro na mão, sem
--    retirada nem devolução nos últimos 24 meses e sem alteração no
--    cadastro nesse tempo. Sai o leitor e o histórico de empréstimos dele.
--    Antes, leitores e empréstimos ficavam "enquanto for útil".
-- O resto continua igual (pedidos concluídos/cancelados: 6 meses; entradas
-- no painel: 30 dias; códigos de IP: 1 dia; auditoria: 1 ano).
--
-- A política de privacidade do site já fala destes prazos (lote 6).
-- ============================================================

create or replace function private.lgpd_limpeza()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_pedidos int; n_abertos int; n_painel int; n_contato int; n_biblioteca int; n_envios int; n_auditoria int;
  n_emprestimos int; n_leitores int;
  v_corte date := (now() - interval '24 months')::date;
  v_resumo text;
begin
  -- Biblioteca: pedidos concluídos ou cancelados há mais de 6 meses
  delete from public.library_requests
   where status in ('atendido', 'cancelado') and updated_at < now() - interval '6 months';
  get diagnostics n_pedidos = row_count;
  -- Biblioteca: pedidos abertos sem nenhuma mudança há mais de 6 meses (AUD-16)
  delete from public.library_requests
   where status in ('novo', 'fila', 'avisado') and updated_at < now() - interval '6 months';
  get diagnostics n_abertos = row_count;
  -- Biblioteca: leitores sem movimento há mais de 24 meses e o histórico deles (AUD-72)
  -- (inativo: cadastro sem mudança há 24 meses e nenhum empréstimo aberto ou com
  -- retirada/devolução nos últimos 24 meses; primeiro sai o histórico, depois o leitor)
  delete from public.library_loans l
   using public.library_readers r
   where l.reader_id = r.id
     and r.created_at < now() - interval '24 months'
     and r.updated_at < now() - interval '24 months'
     and not exists (select 1 from public.library_loans x
                      where x.reader_id = r.id
                        and (x.returned_on is null or x.returned_on >= v_corte or x.loaned_on >= v_corte));
  get diagnostics n_emprestimos = row_count;
  delete from public.library_readers r
   where r.created_at < now() - interval '24 months'
     and r.updated_at < now() - interval '24 months'
     and not exists (select 1 from public.library_loans x where x.reader_id = r.id);
  get diagnostics n_leitores = row_count;
  -- Entradas no painel (aparelho, cidade, IP): 30 dias
  delete from private.admin_access where created_at < now() - interval '30 days';
  get diagnostics n_painel = row_count;
  -- Códigos de IP do formulário de contato e dos pedidos de livro: 1 dia
  delete from private.contato_envios where em < now() - interval '1 day';
  get diagnostics n_contato = row_count;
  delete from private.biblioteca_pedido_ip where em < now() - interval '1 day';
  get diagnostics n_biblioteca = row_count;
  -- Vales de envio do áudio da pregação que já venceram
  delete from private.pregacao_envio where expira < now() - interval '2 days';
  get diagnostics n_envios = row_count;
  -- Auditoria das alterações do painel: 1 ano
  delete from private.auditoria where em < now() - interval '1 year';
  get diagnostics n_auditoria = row_count;

  v_resumo := format('apagados: %s pedidos da biblioteca concluídos e %s abertos e parados, %s leitores inativos (%s empréstimos), %s entradas no painel, %s IPs do contato, %s IPs da biblioteca, %s vales da pregação, %s registros da auditoria',
                     n_pedidos, n_abertos, n_leitores, n_emprestimos, n_painel, n_contato, n_biblioteca, n_envios, n_auditoria);
  insert into private.rotina_status as s (tarefa, ok, detalhe, em, falhas)
  values ('lgpd', true, v_resumo, now(), 0)
  on conflict (tarefa) do update set ok = true, detalhe = excluded.detalhe, em = excluded.em, falhas = 0;
  return v_resumo;
end;
$$;
revoke all on function private.lgpd_limpeza() from public, anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: apaga pedidos abertos parados = true · apaga leitores inativos = true · agendamento ativo = 1
select 'apaga pedidos abertos parados' as item,
       ((select prosrc from pg_proc where oid = 'private.lgpd_limpeza()'::regprocedure) like '%''novo'', ''fila'', ''avisado''%')::text as valor
union all
select 'apaga leitores inativos',
       ((select prosrc from pg_proc where oid = 'private.lgpd_limpeza()'::regprocedure) like '%library_readers r%')::text
union all
select 'agendamento ativo',
       (select count(*) from cron.job where jobname = 'lgpd-limpeza-diaria' and active)::text;
