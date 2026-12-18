-- ============================================================
-- Responsável pela biblioteca: admin que só cuida dos livros
-- ------------------------------------------------------------
-- Cola no SQL Editor do Supabase e roda uma vez.
-- ⚠️ JÁ APLICADA NA PRODUÇÃO e registrada no histórico (migration repair, 18/12/2026).
--    NÃO rode de novo: arquivos mais novos mudaram funções que este recria, e rodar
--    de novo desfaria essas mudanças (ex.: a pregação voltaria a sair publicada direto).
--    Para recriar o banco do zero, siga o README ("Recriar o banco do zero").
--
-- Cada admin passa a ter um papel:
--   'total'      : tudo no painel (o padrão; os admins de hoje continuam assim)
--   'biblioteca' : só a aba Biblioteca (livros, empréstimos, fila, leitores,
--                  fotos de capa). O banco recusa qualquer outra gravação.
--
-- Quem tem o papel 'biblioteca':
--   - recebe no PRÓPRIO e-mail o "Liberar acesso" quando entra no painel
--     (api/admin-acesso.mjs);
--   - recebe toda segunda o e-mail "Biblioteca da semana" (atrasos,
--     vencimentos, pedidos), e essa parte sai do resumo geral
--     (api/rotina/[tarefa].mjs).
--
-- Depois de rodar, para cadastrar o responsável (troque o e-mail):
--   1) Authentication → Users → Invite user (ou Add user → Create new user,
--      com "Auto Confirm User") com o e-mail dele.
--   2) insert into public.admins (user_id, papel)
--      select id, 'biblioteca' from auth.users
--       where lower(email) = lower('responsavel@exemplo.com') and email_confirmed_at is not null
--      on conflict (user_id) do nothing;
-- ============================================================

-- ---------- 1) Papel de cada admin ----------
alter table public.admins add column if not exists papel text not null default 'total';
alter table public.admins drop constraint if exists admins_papel_check;
alter table public.admins add constraint admins_papel_check check (papel in ('total', 'biblioteca'));

-- ---------- 2) Sessão liberada pelo e-mail (vale para qualquer papel) ----------
create or replace function private.admin_sessao_liberada()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.admin_access s
     where s.user_id = auth.uid()
       and s.session_id::text = coalesce(auth.jwt() ->> 'session_id', '')
       and s.status = 'permitido'
       and s.approved_until > now()
  )
$$;
revoke all on function private.admin_sessao_liberada() from public, anon, authenticated, service_role;

-- Admin completo (todas as regras do site usam is_site_admin() → is_admin()).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid() and a.papel = 'total')
     and private.admin_sessao_liberada()
$$;

-- Pode cuidar da biblioteca: admin completo ou responsável pela biblioteca.
create or replace function public.is_library_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid() and a.papel in ('total', 'biblioteca'))
     and private.admin_sessao_liberada()
$$;
revoke all on function public.is_library_admin() from public, anon, authenticated, service_role;
grant execute on function public.is_library_admin() to anon, authenticated, service_role;

-- Papel de quem está logado ('total', 'biblioteca' ou null): o painel usa para
-- mostrar só as abas certas. Não libera nada sozinho; quem protege é o banco.
create or replace function public.admin_papel()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select a.papel from public.admins a where a.user_id = auth.uid()
$$;
revoke all on function public.admin_papel() from public, anon, authenticated, service_role;
grant execute on function public.admin_papel() to authenticated, service_role;

-- ---------- 3) Pedido de liberação devolve o papel ----------
-- (igual ao anterior; só acrescenta 'papel' na resposta, para o e-mail ir
-- para a própria pessoa quando ela for responsável pela biblioteca)
create or replace function public.admin_access_request(p_key text, p_user uuid, p_session uuid, p_token_hash text, p_info jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent int;
  v_email  text;
  v_papel  text;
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

  -- Freio: no máximo 6 e-mails por hora por conta.
  select count(*) into v_recent from private.admin_access s
   where s.user_id = p_user and s.created_at > now() - interval '1 hour';
  if v_recent >= 6 then
    return jsonb_build_object('ok', false, 'motivo', 'limite');
  end if;

  update private.admin_access set status = 'expirado'
   where session_id = p_session and status = 'pendente';
  insert into private.admin_access (user_id, session_id, token_hash, info, expires_at)
  values (p_user, p_session, p_token_hash, coalesce(p_info, '{}'::jsonb), now() + interval '20 minutes');
  return jsonb_build_object('ok', true, 'status', 'pendente', 'email', v_email, 'papel', v_papel);
end;
$$;

-- ---------- 4) Tabelas da biblioteca: admin completo ou responsável ----------
drop policy if exists "Biblioteca: acervo visível é público" on public.library_books;
create policy "Biblioteca: acervo visível é público" on public.library_books
  for select to anon, authenticated using (visible or public.is_library_admin());
drop policy if exists "Biblioteca: admin gerencia o acervo" on public.library_books;
create policy "Biblioteca: admin gerencia o acervo" on public.library_books
  for all to authenticated using (public.is_library_admin()) with check (public.is_library_admin());
drop policy if exists "Biblioteca: só admin vê empréstimos" on public.library_loans;
create policy "Biblioteca: só admin vê empréstimos" on public.library_loans
  for all to authenticated using (public.is_library_admin()) with check (public.is_library_admin());
drop policy if exists "Biblioteca: só admin vê leitores" on public.library_readers;
create policy "Biblioteca: só admin vê leitores" on public.library_readers
  for all to authenticated using (public.is_library_admin()) with check (public.is_library_admin());
drop policy if exists "Biblioteca: só admin vê pedidos" on public.library_requests;
create policy "Biblioteca: só admin vê pedidos" on public.library_requests
  for all to authenticated using (public.is_library_admin()) with check (public.is_library_admin());

-- Fotos de capa (pasta images/biblioteca/ do Storage). O admin completo já
-- passa pelas regras "Site admin ..." de sempre.
drop policy if exists "Biblioteca envia capas" on storage.objects;
create policy "Biblioteca envia capas" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = 'biblioteca' and public.is_library_admin());
drop policy if exists "Biblioteca lista capas" on storage.objects;
create policy "Biblioteca lista capas" on storage.objects for select to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = 'biblioteca' and public.is_library_admin());

-- ---------- 5) Para quem vai o e-mail "Biblioteca da semana" ----------
-- Só com a chave das rotinas (ROTINA_TOKEN, a mesma do resumo).
create or replace function public.rotina_biblioteca_para(p_key text)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'não autorizado' using errcode = '42501';
  end if;
  return coalesce((
    select array_agg(u.email order by u.email)
      from public.admins a join auth.users u on u.id = a.user_id
     where a.papel = 'biblioteca' and u.email_confirmed_at is not null
  ), '{}');
end;
$$;
revoke all on function public.rotina_biblioteca_para(text) from public, anon, authenticated, service_role;
grant execute on function public.rotina_biblioteca_para(text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: papel dos admins = total (todos os de hoje) · is_library_admin = true · 7 regras
select 'papel dos admins' as item, coalesce(string_agg(distinct papel, ', '), '(nenhum)') as valor from public.admins
union all
select 'is_library_admin', (to_regprocedure('public.is_library_admin()') is not null)::text
union all
select 'regras da biblioteca', (
  (select count(*) from pg_policies where schemaname = 'public' and tablename like 'library_%' and qual like '%is_library_admin%')
  + (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'Biblioteca % capas')
)::text;
