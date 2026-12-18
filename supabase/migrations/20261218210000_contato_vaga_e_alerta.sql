-- ============================================================
-- Formulário de contato: vaga devolvida, alerta de falha e chave própria (AUD-12)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- 1. contato_liberar: quando o e-mail NÃO sai (Resend fora do ar), o site
--    devolve a vaga do limite. Antes, depois de 3 tentativas a pessoa via
--    "Muitas mensagens seguidas" sem que nada tivesse sido enviado.
-- 2. contato_registrar: cada envio anota "deu certo / falhou" (sem nome,
--    sem mensagem, sem contato). Duas falhas seguidas entram no alerta
--    diário por e-mail, como as rotinas da EBD e das notícias.
-- 3. Chave própria do formulário (CONTATO_TOKEN na Vercel). Enquanto ela
--    não existir, o formulário continua usando o ROTINA_TOKEN, como hoje.
--    Para ligar (opcional), veja PARA-O-FELLIPE: gere uma chave, ponha em
--    CONTATO_TOKEN na Vercel e guarde só o hash dela no banco:
--      insert into private.contato_key (key_hash)
--      values (encode(sha256(convert_to('<A CHAVE>', 'UTF8')), 'hex'))
--      on conflict do nothing;
--
-- Antes de colar, publique o site novo; o site antigo também continua
-- funcionando com esta migration (contato_pode_enviar não muda por fora).
-- ============================================================

create schema if not exists private;

-- ---------- 1) Chave do formulário (só o hash) ----------
create table if not exists private.contato_key (
  key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$')
);
revoke all on table private.contato_key from public, anon, authenticated, service_role;

-- Aceita a chave do formulário ou, enquanto ela não for criada, a das rotinas.
create or replace function private.contato_key_ok(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(char_length(p_key) >= 32, false)
     and (exists (select 1 from private.contato_key k
                   where k.key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex'))
          or private.rotina_key_ok(p_key));
$$;
revoke all on function private.contato_key_ok(text) from public, anon, authenticated, service_role;

-- ---------- 2) Limite (mesmas regras: 3 por endereço em 10 min, 30 por hora) ----------
create or replace function public.contato_pode_enviar(p_key text, p_ip_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.contato_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  if coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'CONTATO_IP';
  end if;
  delete from private.contato_envios where em < now() - interval '1 day';
  if (select count(*) from private.contato_envios
       where ip_hash = p_ip_hash and em > now() - interval '10 minutes') >= 3 then
    return 'ip';
  end if;
  if (select count(*) from private.contato_envios where em > now() - interval '1 hour') >= 30 then
    return 'geral';
  end if;
  insert into private.contato_envios (ip_hash) values (p_ip_hash);
  return 'ok';
end;
$$;
revoke all on function public.contato_pode_enviar(text, text) from public, anon, authenticated, service_role;
grant execute on function public.contato_pode_enviar(text, text) to anon, authenticated, service_role;

-- ---------- 3) Devolver a vaga quando o e-mail não saiu ----------
create or replace function public.contato_liberar(p_key text, p_ip_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.contato_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  delete from private.contato_envios
   where id = (select id from private.contato_envios
                where ip_hash = p_ip_hash and em > now() - interval '10 minutes'
                order by em desc, id desc limit 1);
end;
$$;
revoke all on function public.contato_liberar(text, text) from public, anon, authenticated, service_role;
grant execute on function public.contato_liberar(text, text) to anon, authenticated, service_role;

-- ---------- 4) Anotar se o envio deu certo (entra no alerta diário) ----------
create or replace function public.contato_registrar(p_key text, p_ok boolean, p_detalhe text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.contato_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  insert into private.rotina_status as s (tarefa, ok, detalhe, em, falhas)
  values ('contato', coalesce(p_ok, false), left(coalesce(p_detalhe, ''), 200), now(),
          case when coalesce(p_ok, false) then 0 else 1 end)
  on conflict (tarefa) do update
    set ok = excluded.ok,
        detalhe = excluded.detalhe,
        em = excluded.em,
        falhas = case when excluded.ok then 0 else s.falhas + 1 end;
end;
$$;
revoke all on function public.contato_registrar(text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.contato_registrar(text, boolean, text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: devolver a vaga = true · anotar envio = true · chave do formulário = true · tabela fechada = true
select 'devolver a vaga' as item,
       (to_regprocedure('public.contato_liberar(text,text)') is not null)::text as valor
union all
select 'anotar envio',
       (to_regprocedure('public.contato_registrar(text,boolean,text)') is not null)::text
union all
select 'chave do formulário',
       ((select prosrc from pg_proc where oid = 'public.contato_pode_enviar(text, text)'::regprocedure) like '%contato_key_ok%')::text
union all
select 'tabela fechada',
       (not has_table_privilege('anon', 'private.contato_key', 'select')
        and not has_table_privilege('authenticated', 'private.contato_key', 'select'))::text;
