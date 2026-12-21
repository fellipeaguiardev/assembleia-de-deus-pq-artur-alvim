-- ============================================================
-- Culto em partes: live oculta no site não entra em culto nem vai ao Gemini
-- ------------------------------------------------------------
-- pregacao_estado não mandava as lives ocultas ao programa da pregação. Ele
-- não sabia que existiam: relia o horário delas no YouTube a cada rodada,
-- juntava a oculta ao culto e a mandava ao Gemini como "culto de uma parte".
-- Agora:
--   - pregacao_estado manda também as ocultas, marcadas com "oculta": true
--     (o programa não relê, não junta e não analisa);
--   - videos_juntar (painel) recusa live oculta (VIDEOS_OCULTO).
-- pregacao_lives já pula grupo com live oculta
-- (20261221170000_pregacao_lives_nunca_separa.sql).
-- Achado N-23 / R5-07 da 2ª auditoria (Fase 3).
-- Pode rodar de novo: na segunda vez não muda nada.
-- ============================================================

-- ---------- Programa: o que já foi feito, a fila e as lives ----------
-- Igual à de 21/12 (20261221130000_pregacao_trechos.sql), mais as ocultas.
create or replace function public.pregacao_estado(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.pregacao_exigir(p_key);
  return jsonb_build_object(
    'conhecidos', coalesce((
      select jsonb_agg(distinct x) from (
        select p.video_id as x from public.pregacoes p
        union all select unnest(p.partes) from public.pregacoes p
        union all select e->>'video' from public.pregacoes p, jsonb_array_elements(coalesce(p.trechos, '[]'::jsonb)) e
      ) s), '[]'::jsonb),
    'trabalho', coalesce((
      select jsonb_agg(to_jsonb(p) - 'lixo' order by p.culto_em)
        from public.pregacoes p
       where p.status = 'fila' or (p.status = 'erro' and p.tentativas < 3)), '[]'::jsonb),
    -- lives dos últimos 40 dias: horário e culto (juntadas pela regra ou pela equipe);
    -- as ocultas no site vêm marcadas, para o programa deixar de lado
    'lives', coalesce((
      select jsonb_agg(jsonb_build_object('video', v.youtube_id, 'inicio_em', v.inicio_em, 'duracao', v.duracao,
                                          'culto', v.culto, 'parte', v.parte, 'manual', v.culto_manual,
                                          'oculta', coalesce(v.hidden, false))
                       order by v.inicio_em nulls last, v.created_at)
        from public.videos v
       where v.youtube_id is not null
         and coalesce(v.inicio_em, v.date::timestamptz, v.created_at) > now() - interval '40 days'), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.pregacao_estado(text) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_estado(text) to anon, authenticated, service_role;

-- ---------- Painel: juntar com a live anterior ----------
-- Igual à de 21/12 (20261221120000_culto_em_partes.sql), mais: live oculta não entra.
create or replace function public.videos_juntar(p_video uuid, p_com uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_destino uuid;
  v_antigo uuid;
begin
  if not public.is_site_admin() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if p_video is null or p_com is null or p_video = p_com then
    raise exception 'VIDEOS_JUNTAR';
  end if;
  if exists (select 1 from public.videos where id in (p_video, p_com) and hidden is true) then
    raise exception 'VIDEOS_OCULTO'; -- oculta no site: mostre de novo antes de juntar
  end if;
  select culto into v_destino from public.videos where id = p_com for update;
  if not found then raise exception 'VIDEOS_JUNTAR'; end if;
  select culto into v_antigo from public.videos where id = p_video for update;
  if not found then raise exception 'VIDEOS_JUNTAR'; end if;
  if v_destino is not null and v_destino = v_antigo then return v_destino; end if;

  if v_destino is not null and (select count(*) from public.videos where culto = v_destino) >= 9 then
    raise exception 'VIDEOS_PARTES'; -- no máximo 9 partes
  end if;
  if v_destino is null then
    v_destino := gen_random_uuid();
    update public.videos set culto = v_destino, parte = 1 where id = p_com;
  end if;
  update public.videos
     set culto = v_destino,
         parte = (select coalesce(max(parte), 0) + 1 from public.videos where culto = v_destino)
   where id = p_video;
  update public.videos set culto_manual = true where culto = v_destino and not culto_manual;
  perform private.videos_arrumar(v_antigo);
  perform private.videos_arrumar(v_destino);
  return v_destino;
end;
$$;
revoke all on function public.videos_juntar(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.videos_juntar(uuid, uuid) to authenticated;

-- ---------- Conferir ----------
-- Esperado: programa vê as ocultas = true · painel não junta oculta = true · painel junta = true · visitante junta = false
select 'programa vê as ocultas' as item,
       (position('''oculta''' in prosrc) > 0)::text as valor
  from pg_proc where oid = 'public.pregacao_estado(text)'::regprocedure
union all
select 'painel não junta oculta',
       (position('VIDEOS_OCULTO' in prosrc) > 0)::text
  from pg_proc where oid = 'public.videos_juntar(uuid, uuid)'::regprocedure
union all
select 'painel junta', has_function_privilege('authenticated', 'public.videos_juntar(uuid, uuid)', 'execute')::text
union all
select 'visitante junta', has_function_privilege('anon', 'public.videos_juntar(uuid, uuid)', 'execute')::text;
