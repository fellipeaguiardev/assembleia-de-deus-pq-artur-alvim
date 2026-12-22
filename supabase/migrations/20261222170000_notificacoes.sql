-- ============================================================
-- Notificações no celular (Web Push): "Estamos ao vivo" e avisos da equipe
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda vez
-- não muda nada. Sem a chave PUSH_CHAVE_PRIVADA na Vercel nada é enviado e o
-- botão nem aparece no site.
--
-- private.push_inscricoes: um registro por aparelho que aceitou receber. Só o
--   endereço de entrega que o navegador cria (não identifica a pessoa), as duas
--   chaves para cifrar a mensagem e o que ela quer receber. Sem nome, sem
--   telefone, sem IP. Sai quando a pessoa desliga ou quando o navegador
--   avisa que o endereço não existe mais.
-- private.push_envios: o que já foi enviado, para "ao vivo" sair uma vez só por
--   culto (mesmo se a live cair e voltar).
-- Funções só com a chave das rotinas (o servidor do site); push_quantos, só admin.
-- Agendamento push-ao-vivo: das 8h à meia-noite, a cada 5 min, abre o endereço
--   público /api/dados?o=ao-vivo. É ele que percebe a live e manda a notificação,
--   mesmo sem ninguém no site.
-- ============================================================

create table if not exists private.push_inscricoes (
  endpoint  text primary key check (char_length(endpoint) between 20 and 1000 and endpoint like 'https://%'),
  p256dh    text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth      text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  temas     text[] not null check (cardinality(temas) between 1 and 2 and temas <@ array['aovivo', 'avisos']),
  criado_em timestamptz not null default now()
);
create table if not exists private.push_envios (
  id     bigint generated always as identity primary key,
  tema   text not null check (tema in ('aovivo', 'avisos')),
  chave  text not null,
  em     timestamptz not null default now(),
  unique (tema, chave)
);
alter table private.push_inscricoes enable row level security;
alter table private.push_envios enable row level security;
revoke all on table private.push_inscricoes, private.push_envios from public, anon, authenticated, service_role;

-- Liga ou troca as preferências de um aparelho. false = lista cheia (3000).
create or replace function public.push_inscrever(p_key text, p_endpoint text, p_p256dh text, p_auth text, p_temas text[])
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  if not exists (select 1 from private.push_inscricoes where endpoint = p_endpoint)
     and (select count(*) from private.push_inscricoes) >= 3000 then
    return false;
  end if;
  insert into private.push_inscricoes (endpoint, p256dh, auth, temas)
  values (p_endpoint, p_p256dh, p_auth, p_temas)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, temas = excluded.temas;
  return true;
end;
$$;

-- Desliga (a pessoa pediu) ou limpa os endereços que não existem mais.
create or replace function public.push_remover(p_key text, p_endpoints text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  delete from private.push_inscricoes where endpoint = any(p_endpoints);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Reserva o envio e devolve para quem mandar. null = já foi enviado. "Ao vivo" sai no
-- máximo uma vez a cada 4 horas: live que caiu e voltou não avisa de novo.
create or replace function public.push_reservar(p_key text, p_tema text, p_chave text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('push_reservar'));
  if p_tema = 'aovivo' and exists (select 1 from private.push_envios where tema = 'aovivo' and em > now() - interval '4 hours') then
    return null;
  end if;
  insert into private.push_envios (tema, chave) values (p_tema, left(p_chave, 100)) on conflict (tema, chave) do nothing;
  if not found then return null; end if;
  delete from private.push_envios where em < now() - interval '90 days';
  return coalesce((select jsonb_agg(jsonb_build_object('endpoint', i.endpoint, 'p256dh', i.p256dh, 'auth', i.auth))
                     from private.push_inscricoes i where p_tema = any(i.temas)), '[]'::jsonb);
end;
$$;

-- Painel: quantos aparelhos recebem cada tipo (só números).
create or replace function public.push_quantos()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_site_admin() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  return (select jsonb_build_object('avisos', count(*) filter (where 'avisos' = any(temas)), 'aovivo', count(*) filter (where 'aovivo' = any(temas)))
            from private.push_inscricoes);
end;
$$;

revoke all on function public.push_inscrever(text, text, text, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.push_remover(text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.push_reservar(text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.push_quantos() from public, anon, authenticated, service_role;
grant execute on function public.push_inscrever(text, text, text, text, text[]) to anon, authenticated, service_role;
grant execute on function public.push_remover(text, text[]) to anon, authenticated, service_role;
grant execute on function public.push_reservar(text, text, text) to anon, authenticated, service_role;
grant execute on function public.push_quantos() to authenticated;

-- Das 8h às 23h55 de Brasília (11h às 2h55 em UTC). Endereço público, sem senha.
select cron.schedule('push-ao-vivo', '*/5 11-23,0-2 * * *',
  $cmd$select net.http_get(url := 'https://www.adbelemparquealvim.org.br/api/dados?o=ao-vivo', timeout_milliseconds := 25000);$cmd$);

-- ---------- Conferir ----------
-- Esperado: tabelas fechadas = true · funções = 4 · visitante não vê quantos = true · agendamento = 1
select 'tabelas fechadas' as item,
       (not has_table_privilege('anon', 'private.push_inscricoes', 'select')
        and not has_table_privilege('authenticated', 'private.push_inscricoes', 'select'))::text as valor
union all
select 'funções', (select count(*) from pg_proc where proname in ('push_inscrever', 'push_remover', 'push_reservar', 'push_quantos'))::text
union all
select 'visitante não vê quantos', (not has_function_privilege('anon', 'public.push_quantos()', 'execute'))::text
union all
select 'agendamento', (select count(*) from cron.job where jobname = 'push-ao-vivo')::text;
