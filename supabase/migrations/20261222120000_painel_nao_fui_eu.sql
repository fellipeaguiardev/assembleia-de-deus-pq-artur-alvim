-- ============================================================
-- Entrada no painel: "Não fui eu" encerra todas as entradas da conta
-- (2ª auditoria: N-16)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261218200000_painel_entrada_travas.sql. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- Antes, o "Não fui eu" travava a conta por 6 horas e bloqueava só aquela
-- entrada. Se outra entrada da mesma conta já tinha sido liberada (por
-- engano, por exemplo), ela continuava gravando por até 12 horas.
-- Agora:
-- 1. admin_access_decide: o "Não fui eu" encerra também as outras entradas
--    abertas da conta (liberadas ou esperando). Inclusive a do dono, se ele
--    estiver no painel: depois de trocar a senha, ele entra de novo (passadas
--    as 6 horas, ou destravando pelo SQL do README).
-- 2. Durante as 6 horas, "Liberar" em outro e-mail da mesma conta também é
--    recusado.
-- 3. admin_access_request: a trava vem antes do "esta sessão já está
--    liberada".
-- A página do e-mail (api/admin-aprovar.mjs) já sabe mostrar tudo isso.
-- ============================================================

-- ---------- 1 e 2) Liberar ou "Não fui eu" ----------
create or replace function public.admin_access_decide(p_key text, p_token_hash text, p_allow boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r private.admin_access%rowtype;
  v_encerradas int := 0;
begin
  if not private.admin_key_ok(p_key) then
    raise exception 'ACESSO_CHAVE';
  end if;
  select * into r from private.admin_access where token_hash = p_token_hash for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'nao_encontrado');
  end if;
  if r.status <> 'pendente' then
    return jsonb_build_object('ok', false, 'motivo', 'ja_decidido', 'status', r.status);
  end if;
  if r.expires_at <= now() then
    update private.admin_access set status = 'expirado' where id = r.id;
    return jsonb_build_object('ok', false, 'motivo', 'expirado');
  end if;
  -- Conta travada por um "Não fui eu" recente: não libera outra entrada.
  if p_allow and exists (select 1 from private.admin_access s
                          where s.user_id = r.user_id and s.status = 'negado'
                            and s.decided_at > now() - interval '6 hours') then
    update private.admin_access set status = 'expirado' where id = r.id;
    return jsonb_build_object('ok', false, 'motivo', 'bloqueado');
  end if;
  update private.admin_access
     set status = case when p_allow then 'permitido' else 'negado' end,
         decided_at = now(),
         approved_until = case when p_allow then now() + interval '12 hours' else null end
   where id = r.id;
  if not p_allow then
    -- "Não fui eu": as outras entradas abertas desta conta também caem.
    update private.admin_access
       set status = 'encerrado', approved_until = null
     where user_id = r.user_id and id <> r.id
       and (status = 'pendente' or (status = 'permitido' and approved_until > now()));
    get diagnostics v_encerradas = row_count;
  end if;
  return jsonb_build_object('ok', true, 'status', case when p_allow then 'permitido' else 'negado' end,
                            'email', (select u.email from auth.users u where u.id = r.user_id),
                            'encerradas', v_encerradas);
end;
$$;
revoke all on function public.admin_access_decide(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.admin_access_decide(text, text, boolean) to anon, authenticated, service_role;

-- ---------- 3) Pedido de liberação ----------
-- Igual ao de 18/12, com a trava antes do "já liberada".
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

  -- "Não fui eu" nas últimas 6 horas: a conta fica travada (AUD-05). Vem antes
  -- de "já liberada": nenhuma sessão da conta passa durante a trava (N-16).
  if exists (select 1 from private.admin_access s
              where s.user_id = p_user and s.status = 'negado'
                and s.decided_at > now() - interval '6 hours') then
    return jsonb_build_object('ok', false, 'motivo', 'bloqueado');
  end if;

  -- Esta sessão já está liberada?
  if exists (select 1 from private.admin_access s
              where s.session_id = p_session and s.user_id = p_user
                and s.status = 'permitido' and s.approved_until > now()) then
    return jsonb_build_object('ok', true, 'status', 'permitido', 'email', v_email, 'papel', v_papel);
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
revoke all on function public.admin_access_request(text, uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_access_request(text, uuid, uuid, text, jsonb) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: "Não fui eu" encerra as outras = true · trava antes de "já liberada" = true
select '"Não fui eu" encerra as outras' as item,
       ((select prosrc from pg_proc where oid = 'public.admin_access_decide(text, text, boolean)'::regprocedure) like '%v_encerradas%')::text as valor
union all
select 'trava antes de "já liberada"',
       ((select position('bloqueado' in prosrc) < position('já está liberada' in prosrc)
           from pg_proc where oid = 'public.admin_access_request(text, uuid, uuid, text, jsonb)'::regprocedure))::text;
