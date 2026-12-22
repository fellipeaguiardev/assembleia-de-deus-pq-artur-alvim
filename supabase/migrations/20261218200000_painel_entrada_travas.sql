-- ============================================================
-- Entrada no painel: "Não fui eu" trava a conta, freio por rede e "Sair" de verdade
-- (AUD-05 e AUD-58)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (admin_access_request).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261222120000_painel_nao_fui_eu.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- 1. Depois de um "Não fui eu", a conta fica 6 horas sem poder pedir outro
--    e-mail de liberação. Antes, quem tinha a senha pedia de novo na hora,
--    esperando um "Liberar" por engano ou por cansaço.
--    Para destravar antes (foi engano, ou a senha já foi trocada), rode o
--    SQL do README ("Destravar uma conta").
-- 2. O freio de 6 e-mails por hora passa a contar por conta E por rede
--    (IP, guardado só como código embaralhado): quem tem a senha numa rede
--    não tranca mais o dono que entra de outra. Por conta, o teto é 20/hora.
-- 3. "Sair" encerra a liberação da sessão na hora (admin_encerrar). Antes,
--    um token copiado continuava gravando por até 1 hora depois do "Sair".
--
-- Antes de colar, publique o site novo (ele já sabe lidar com tudo isto);
-- o site antigo também continua funcionando com esta migration.
-- ============================================================

-- ---------- 1) Novo estado: 'encerrado' (saiu pelo botão "Sair") ----------
alter table private.admin_access drop constraint if exists admin_access_status_check;
alter table private.admin_access add constraint admin_access_status_check
  check (status in ('pendente', 'permitido', 'negado', 'expirado', 'encerrado'));

-- ---------- 2) Pedido de liberação ----------
create or replace function public.admin_access_request(p_key text, p_user uuid, p_session uuid, p_token_hash text, p_info jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email  text;
  v_papel  text;
  v_rede   text := nullif(coalesce(p_info ->> 'rede', ''), '');
begin
  if not private.admin_key_ok(p_key) then
    raise exception 'ACESSO_CHAVE';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'ACESSO_TOKEN';
  end if;
  select a.papel into v_papel from public.admins a where a.user_id = p_user;
  if v_papel is null then
    return jsonb_build_object('ok', false, 'motivo', 'nao_admin');
  end if;
  select u.email into v_email from auth.users u where u.id = p_user;

  -- Limpeza: registros com mais de 30 dias.
  delete from private.admin_access where created_at < now() - interval '30 days';

  -- Esta sessão já está liberada?
  if exists (select 1 from private.admin_access s
              where s.session_id = p_session and s.user_id = p_user
                and s.status = 'permitido' and s.approved_until > now()) then
    return jsonb_build_object('ok', true, 'status', 'permitido', 'email', v_email, 'papel', v_papel);
  end if;

  -- "Não fui eu" nas últimas 6 horas: a conta fica travada (AUD-05).
  if exists (select 1 from private.admin_access s
              where s.user_id = p_user and s.status = 'negado'
                and s.decided_at > now() - interval '6 hours') then
    return jsonb_build_object('ok', false, 'motivo', 'bloqueado');
  end if;

  -- Freio: 6 e-mails por hora por conta e rede; 20 por hora por conta.
  -- (Sem a rede, do site antigo: 6 por hora por conta, como antes.)
  if (select count(*) from private.admin_access s
       where s.user_id = p_user and s.created_at > now() - interval '1 hour'
         and (v_rede is null or s.info ->> 'rede' = v_rede)) >= 6
     or (select count(*) from private.admin_access s
          where s.user_id = p_user and s.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'motivo', 'limite');
  end if;

  update private.admin_access set status = 'expirado'
   where session_id = p_session and status = 'pendente';
  insert into private.admin_access (user_id, session_id, token_hash, info, expires_at)
  values (p_user, p_session, p_token_hash, coalesce(p_info, '{}'::jsonb), now() + interval '20 minutes');
  return jsonb_build_object('ok', true, 'status', 'pendente', 'email', v_email, 'papel', v_papel);
end;
$$;

-- ---------- 3) "Sair": encerra a liberação desta sessão ----------
create or replace function public.admin_encerrar()
returns void
language sql
security definer
set search_path = ''
as $$
  update private.admin_access
     set status = 'encerrado', approved_until = null
   where user_id = auth.uid()
     and session_id::text = coalesce(auth.jwt() ->> 'session_id', '')
     and status in ('pendente', 'permitido');
$$;
revoke all on function public.admin_encerrar() from public, anon, authenticated, service_role;
grant execute on function public.admin_encerrar() to authenticated;

-- ---------- Conferir ----------
-- Esperado: estado encerrado aceito = true · trava do "Não fui eu" = true · admin_encerrar só para logado = true
select 'estado encerrado aceito' as item,
       (pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_access_status_check')) like '%encerrado%')::text as valor
union all
select 'trava do "Não fui eu"',
       ((select prosrc from pg_proc where oid = 'public.admin_access_request(text, uuid, uuid, text, jsonb)'::regprocedure) like '%bloqueado%')::text
union all
select 'admin_encerrar só para logado',
       (has_function_privilege('authenticated', 'public.admin_encerrar()', 'execute')
        and not has_function_privilege('anon', 'public.admin_encerrar()', 'execute'))::text;
