-- ============================================================
-- Biblioteca: "Quero este livro" sem pistas sobre o pedido de outra pessoa
-- (2ª auditoria: N-17)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261218110000_biblioteca_pedido_limites.sql. Pode rodar de novo: na
-- segunda vez não muda nada.
--
-- public.library_request ainda deixava duas pistas para quem tinha o
-- telefone de alguém:
-- 1. "empréstimo" ou "fila" não contava o pedido da própria pessoa: se o
--    livro tinha 1 pedido na fila e, com o telefone da pessoa, a resposta
--    virava "empréstimo", o pedido era dela. Agora conta todos os pedidos
--    em aberto (o número já aparece no site, então não revela nada).
-- 2. Com 4 pedidos em aberto, "já pediu este livro" respondia "ok" e livro
--    novo respondia "muitos pedidos": dava para descobrir quais livros a
--    pessoa pediu. Agora o limite de 4 vem antes.
-- Para quem pede: quem pede de novo um livro que já pediu agora vê "na fila
-- de espera" (o pedido dele já está lá). O resto é igual ao de 18/12.
-- ============================================================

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

  -- Empréstimo ou fila, contando TODOS os pedidos em aberto do livro (inclusive o
  -- da própria pessoa). A contagem de pedidos já é pública (library_status), então a
  -- resposta não conta nada novo (N-17). Antes, o pedido da própria pessoa ficava de
  -- fora: com o telefone de alguém, dava para saber se ele era o pedido da fila.
  v_kind := case
    when exists (select 1 from public.library_loans l where l.book_id = p_book and l.returned_on is null)
      or exists (select 1 from public.library_requests r
                  where r.book_id = p_book and r.status in ('novo', 'fila', 'avisado'))
    then 'fila' else 'emprestimo' end;

  -- 4 pedidos em aberto no telefone: vem antes do "já pediu" (N-17). Antes, a
  -- diferença entre "ok" e "muitos" contava quais livros aquele telefone tinha pedido.
  if (select count(*) from public.library_requests r
       where r.status in ('novo', 'fila', 'avisado')
         and regexp_replace(r.phone, '\D', '', 'g') = v_digits) >= 4 then
    raise exception 'LIB_MUITOS';
  end if;

  -- Já pediu este livro e o pedido está em aberto: não duplica (e responde igual).
  if exists (select 1 from public.library_requests r
              where r.book_id = p_book and r.status in ('novo', 'fila', 'avisado')
                and regexp_replace(r.phone, '\D', '', 'g') = v_digits) then
    return jsonb_build_object('ok', true, 'kind', v_kind);
  end if;

  insert into public.library_requests (book_id, kind, name, phone, message, status, source)
  values (p_book, v_kind, v_name, v_phone, v_msg, 'novo', 'site');

  return jsonb_build_object('ok', true, 'kind', v_kind);
end;
$function$;
revoke all on function public.library_request(uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.library_request(uuid, text, text, text, text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: fila conta todos = true · limite antes do "já pediu" = true
select 'fila conta todos' as item,
       ((select prosrc from pg_proc where oid = 'public.library_request(uuid, text, text, text, text)'::regprocedure)
          not like '%<> v_digits%')::text as valor
union all
select 'limite antes do "já pediu"',
       ((select position('LIB_MUITOS' in prosrc) < position('Já pediu este livro' in prosrc)
           from pg_proc where oid = 'public.library_request(uuid, text, text, text, text)'::regprocedure))::text;
