-- ============================================================
-- Biblioteca: "Quero este livro" sem revelar pedidos de outros e com
-- limites mais justos (AUD-04, AUD-56, AUD-57)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (library_request).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261222130000_biblioteca_sem_pista.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (o sal só é criado se ainda não existir).
--
-- O que muda em public.library_request:
--  1. Não entrega mais quem pediu o quê. Antes, quem tinha o telefone de
--     alguém descobria se a pessoa já tinha pedido certo livro (a resposta
--     vinha com "repeated" e a posição na fila, antes de qualquer limite).
--     Agora o limite por endereço vem primeiro, conta também o pedido
--     repetido, e a resposta é sempre a mesma: { ok, kind }.
--  2. O endereço (IP) vira um código com sal secreto (HMAC), que não dá
--     para reverter. O sal é gerado aqui dentro, no banco (não fica no
--     repositório). Os códigos antigos, sem sal, somem sozinhos em 1 dia.
--  3. O IP vem só do cf-connecting-ip, que o Cloudflare (na frente do
--     Supabase) preenche e o visitante não consegue forjar. IPv6 conta pela
--     rede (/64), não pelo aparelho.
--  4. No lugar do teto geral (40 por hora no site inteiro, que um robô
--     esgotava e travava o formulário de todos), um limite por livro:
--     10 pedidos por hora. Continuam: 5 por endereço por hora e 4 pedidos
--     em aberto por telefone.
--  5. Uma trava (advisory lock) evita que dois pedidos ao mesmo tempo
--     passem juntos pelos limites.
-- ============================================================

-- ---------- Sal secreto do código do IP ----------
create table if not exists private.biblioteca_sal (
  id  int primary key default 1 check (id = 1),
  sal bytea not null default extensions.gen_random_bytes(32)
);
revoke all on table private.biblioteca_sal from public, anon, authenticated, service_role;
insert into private.biblioteca_sal (id) values (1) on conflict (id) do nothing;

-- ---------- Pedido ----------
create or replace function public.library_request(p_book uuid, p_name text, p_phone text, p_message text default ''::text, p_trap text default ''::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name   text := left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 120);
  v_phone  text := left(btrim(coalesce(p_phone, '')), 40);
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_msg    text := left(btrim(coalesce(p_message, '')), 500);
  v_kind   text;
  v_hdr    json;
  v_ip     text;
  v_iph    text;
begin
  -- Campo invisível preenchido = robô: responde "ok" sem gravar nada.
  if coalesce(p_trap, '') <> '' then
    return jsonb_build_object('ok', true, 'kind', 'emprestimo');
  end if;
  if char_length(v_name) < 2 then
    raise exception 'LIB_NOME';
  end if;
  if char_length(v_digits) not between 10 and 13 then
    raise exception 'LIB_TELEFONE';
  end if;
  if not exists (select 1 from public.library_books b where b.id = p_book and b.visible) then
    raise exception 'LIB_LIVRO';
  end if;

  -- Um pedido de cada vez: os limites abaixo valem mesmo com envios simultâneos.
  perform pg_advisory_xact_lock(hashtext('library_request'));

  -- Endereço: só o cf-connecting-ip (o visitante não forja); IPv6 pela rede /64.
  begin
    v_hdr := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  exception when others then
    v_hdr := '{}'::json;
  end;
  v_ip := lower(btrim(coalesce(v_hdr->>'cf-connecting-ip', '')));
  if position(':' in v_ip) > 0 then
    v_ip := array_to_string((string_to_array(v_ip, ':'))[1:4], ':') || '::/64';
  end if;
  if v_ip <> '' then
    v_iph := encode(extensions.hmac(convert_to(v_ip, 'UTF8'), (select s.sal from private.biblioteca_sal s where s.id = 1), 'sha256'), 'hex');
  end if;

  -- Limite por endereço (5 por hora). Vem antes de tudo e conta qualquer tentativa,
  -- inclusive pedido repetido: quem testa telefones de outros esgota o limite.
  delete from private.biblioteca_pedido_ip where em < now() - interval '1 day';
  if v_iph is not null then
    if (select count(*) from private.biblioteca_pedido_ip i
         where i.ip_hash = v_iph and i.em > now() - interval '1 hour') >= 5 then
      raise exception 'LIB_LIMITE';
    end if;
    insert into private.biblioteca_pedido_ip (ip_hash) values (v_iph);
  end if;

  -- Limite por livro (10 pedidos do site por hora), no lugar do teto geral do site.
  if (select count(*) from public.library_requests r
       where r.book_id = p_book and r.source = 'site' and r.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'LIB_LIMITE';
  end if;

  -- Empréstimo ou fila, sem contar o pedido da própria pessoa: assim a resposta é
  -- a mesma para quem já tinha pedido e para quem está pedindo agora.
  v_kind := case
    when exists (select 1 from public.library_loans l where l.book_id = p_book and l.returned_on is null)
      or exists (select 1 from public.library_requests r
                  where r.book_id = p_book and r.status in ('novo', 'fila', 'avisado')
                    and regexp_replace(r.phone, '\D', '', 'g') <> v_digits)
    then 'fila' else 'emprestimo' end;

  -- Já pediu este livro e o pedido está em aberto: não duplica (e responde igual).
  if exists (select 1 from public.library_requests r
              where r.book_id = p_book and r.status in ('novo', 'fila', 'avisado')
                and regexp_replace(r.phone, '\D', '', 'g') = v_digits) then
    return jsonb_build_object('ok', true, 'kind', v_kind);
  end if;

  if (select count(*) from public.library_requests r
       where r.status in ('novo', 'fila', 'avisado')
         and regexp_replace(r.phone, '\D', '', 'g') = v_digits) >= 4 then
    raise exception 'LIB_MUITOS';
  end if;

  insert into public.library_requests (book_id, kind, name, phone, message, status, source)
  values (p_book, v_kind, v_name, v_phone, v_msg, 'novo', 'site');

  return jsonb_build_object('ok', true, 'kind', v_kind);
end;
$function$;
revoke all on function public.library_request(uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.library_request(uuid, text, text, text, text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: sal = 1 · código com sal = true · resposta sem posição = true · visitante pode pedir = true
select 'sal do código do IP' as item, (select count(*) from private.biblioteca_sal)::text as valor
union all
select 'código com sal (hmac)', (select prosrc like '%extensions.hmac%' from pg_proc where proname = 'library_request')::text
union all
select 'resposta sem posição', (select prosrc not like '%''position''%' and prosrc not like '%''repeated''%' from pg_proc where proname = 'library_request')::text
union all
select 'visitante pode pedir', has_function_privilege('anon', 'public.library_request(uuid, text, text, text, text)', 'execute')::text;
