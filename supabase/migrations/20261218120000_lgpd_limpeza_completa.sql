-- ============================================================
-- LGPD: a limpeza diária apaga tudo o que tem prazo e avisa se parar (AUD-15)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (private.lgpd_limpeza).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261218230000_lgpd_biblioteca_prazos.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (a função e o agendamento ficam iguais).
--
-- Antes, o agendamento lgpd-limpeza-diaria (04:30 de Brasília) só apagava
-- os pedidos da biblioteca concluídos (6 meses) e as entradas no painel
-- (30 dias). O resto dos prazos prometidos só acontecia "de carona": o
-- código do IP do contato e da biblioteca ("apagado em 1 dia") só sumia
-- quando chegava outro envio, e a auditoria ("guarda 1 ano") tinha 1% de
-- chance de ser limpa a cada alteração.
--
-- Agora a limpeza é a função private.lgpd_limpeza(), chamada pelo mesmo
-- agendamento, e cobre todos os prazos. Ela anota cada rodada em
-- private.rotina_status (tarefa 'lgpd'): o e-mail de alerta diário
-- (api/_lib/rotina.mjs) avisa se a limpeza ficar mais de 2 dias sem rodar.
-- ============================================================

create or replace function private.lgpd_limpeza()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_pedidos int; n_painel int; n_contato int; n_biblioteca int; n_envios int; n_auditoria int;
  v_resumo text;
begin
  -- Biblioteca: pedidos concluídos ou cancelados há mais de 6 meses
  delete from public.library_requests
   where status in ('atendido', 'cancelado') and updated_at < now() - interval '6 months';
  get diagnostics n_pedidos = row_count;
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

  v_resumo := format('apagados: %s pedidos da biblioteca, %s entradas no painel, %s IPs do contato, %s IPs da biblioteca, %s vales da pregação, %s registros da auditoria',
                     n_pedidos, n_painel, n_contato, n_biblioteca, n_envios, n_auditoria);
  insert into private.rotina_status as s (tarefa, ok, detalhe, em, falhas)
  values ('lgpd', true, v_resumo, now(), 0)
  on conflict (tarefa) do update set ok = true, detalhe = excluded.detalhe, em = excluded.em, falhas = 0;
  return v_resumo;
end;
$$;
revoke all on function private.lgpd_limpeza() from public, anon, authenticated, service_role;

-- O mesmo agendamento de antes (mesmo nome e horário), agora chamando a função.
-- cron.schedule com um nome que já existe só atualiza o comando.
select cron.schedule('lgpd-limpeza-diaria', '30 7 * * *', 'select private.lgpd_limpeza();');

-- ---------- Conferir ----------
-- Esperado: agendamento ativo = 1 · chama a função = true · visitante não executa = false
select 'agendamento ativo' as item, (select count(*) from cron.job where jobname = 'lgpd-limpeza-diaria' and active)::text as valor
union all
select 'chama a função', (select command like '%private.lgpd_limpeza()%' from cron.job where jobname = 'lgpd-limpeza-diaria')::text
union all
select 'visitante não executa', has_function_privilege('anon', 'private.lgpd_limpeza()', 'execute')::text;
