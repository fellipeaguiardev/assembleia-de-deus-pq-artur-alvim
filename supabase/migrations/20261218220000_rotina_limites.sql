-- ============================================================
-- Freios para quem já tem acesso: botões do painel, Gemini e e-mails
-- das rotinas; envio do áudio da pregação só em MP3 (AUD-08 e AUD-120)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- 1. rotina_uso_ok: a função das rotinas (api/rotina/[tarefa].mjs) pergunta
--    antes de gastar e-mail ou Gemini. Os limites ficam no código:
--      - "Enviar resumo agora" e "Testar alerta": 1 por minuto (20 por dia);
--      - "Achar a pregação" (painel): 1 por minuto (15 por dia);
--      - programa da pregação: até 10 análises e 20 avisos por dia;
--      - resumo da semana pelo cron: 1 por dia (cron entregue duas vezes
--        não manda o e-mail duas vezes).
--    Uma sessão de admin roubada (ou a chave preg_ copiada) não esgota mais
--    a cota do Resend, que é a mesma do e-mail de liberação do painel.
--    Guarda só o nome da ação e a hora; apaga sozinho depois de 2 dias.
-- 2. O programa da pregação só consegue enviar arquivo .mp3 (o nome já vem
--    do banco com .mp3; agora a regra do Storage também confere).
--
-- Antes de colar, publique o site novo. Sem esta migration, o site novo
-- continua funcionando (sem os freios), e o antigo também funciona com ela.
-- ============================================================

create schema if not exists private;

-- ---------- 1) Freio das rotinas ----------
create table if not exists private.rotina_uso (
  id   bigint generated always as identity primary key,
  acao text not null,
  em   timestamptz not null default now()
);
create index if not exists rotina_uso_acao_em on private.rotina_uso (acao, em);
revoke all on table private.rotina_uso from public, anon, authenticated, service_role;

-- true = pode (e já conta); false = cedo demais ou acabou a cota do dia.
create or replace function public.rotina_uso_ok(p_key text, p_acao text, p_intervalo_s int, p_por_dia int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  if p_acao is null or p_acao !~ '^[a-z-]{2,30}$' then
    raise exception 'ROTINA_ACAO';
  end if;
  delete from private.rotina_uso where em < now() - interval '2 days';
  if exists (select 1 from private.rotina_uso
              where acao = p_acao
                and em > now() - make_interval(secs => greatest(coalesce(p_intervalo_s, 0), 0))) then
    return false;
  end if;
  if (select count(*) from private.rotina_uso where acao = p_acao and em > now() - interval '1 day')
     >= least(greatest(coalesce(p_por_dia, 1), 1), 500) then
    return false;
  end if;
  insert into private.rotina_uso (acao) values (p_acao);
  return true;
end;
$$;
revoke all on function public.rotina_uso_ok(text, text, int, int) from public, anon, authenticated, service_role;
grant execute on function public.rotina_uso_ok(text, text, int, int) to anon, authenticated, service_role;

-- ---------- 2) Áudio da pregação: só .mp3 ----------
drop policy if exists "Programa da pregação envia o áudio" on storage.objects;
create policy "Programa da pregação envia o áudio" on storage.objects for insert to anon
  with check (bucket_id = 'images' and public.pregacao_envio_ok(name) and storage.extension(name) = 'mp3');

-- ---------- Conferir ----------
-- Esperado: freio das rotinas = true · tabela fechada = true · áudio só mp3 = true
select 'freio das rotinas' as item,
       (to_regprocedure('public.rotina_uso_ok(text,text,integer,integer)') is not null)::text as valor
union all
select 'tabela fechada',
       (not has_table_privilege('anon', 'private.rotina_uso', 'select')
        and not has_table_privilege('authenticated', 'private.rotina_uso', 'select'))::text
union all
select 'áudio só mp3',
       (select count(*) = 1 from pg_policies
         where schemaname = 'storage' and policyname = 'Programa da pregação envia o áudio'
           and with_check like '%mp3%')::text;
