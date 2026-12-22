-- ============================================================
-- Programa da pregação: horário das lives sempre válido (2ª auditoria: N-15)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261221170000_pregacao_lives_nunca_separa.sql. Pode rodar de novo: na
-- segunda vez não muda nada.
--
-- pregacao_lives (o programa do PC chama de hora em hora) aceitava como
-- horário de início "infinity", o ano 200000 ou nada (e aí apagava o horário
-- que a live já tinha). Agora o horário é obrigatório, no formato que o
-- programa manda, entre 01/01/2020 e amanhã; senão a chamada inteira é
-- recusada (PREGACAO_LIVES), sem gravar nada. O resto da função é igual ao
-- de 21/12. O programa sempre manda o horário certo: nada muda para ele.
-- ============================================================

create or replace function public.pregacao_lives(p_key text, p_lives jsonb, p_grupos jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inicio timestamptz;
  l jsonb;
  g jsonb;
  v_ids text[];
  v_n int;
  v_culto uuid;
  v_antigos uuid[];
  v_todas uuid[];
  v_gravadas int := 0;
  v_agrupados int := 0;
  v_conta int;
begin
  perform private.pregacao_exigir(p_key);
  if jsonb_typeof(coalesce(p_lives, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lives, '[]'::jsonb)) > 200
     or jsonb_typeof(coalesce(p_grupos, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_grupos, '[]'::jsonb)) > 50 then
    raise exception 'PREGACAO_LIVES';
  end if;

  -- 1) horário de cada live (só grava o que mudou)
  for l in select value from jsonb_array_elements(coalesce(p_lives, '[]'::jsonb)) loop
    if coalesce(l->>'video', '') !~ '^[A-Za-z0-9_-]{11}$'
       or coalesce(l->>'duracao', '') !~ '^\d{1,5}$' or (l->>'duracao')::int > 86400
       -- horário obrigatório, no formato do programa (2026-12-20T21:02:00.000Z), N-15
       or coalesce(l->>'inicio_em', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$' then
      raise exception 'PREGACAO_LIVES';
    end if;
    begin
      v_inicio := (l->>'inicio_em')::timestamptz;
    exception when others then
      raise exception 'PREGACAO_LIVES';
    end;
    if v_inicio < timestamptz '2020-01-01 00:00:00+00' or v_inicio > now() + interval '1 day' then
      raise exception 'PREGACAO_LIVES';
    end if;
    update public.videos
       set inicio_em = v_inicio, duracao = (l->>'duracao')::int
     where youtube_id = l->>'video'
       and (inicio_em is distinct from v_inicio or duracao is distinct from (l->>'duracao')::int);
    get diagnostics v_conta = row_count;
    v_gravadas := v_gravadas + v_conta;
  end loop;

  -- 2) grupos da regra automática: só acrescentam
  for g in select value from jsonb_array_elements(coalesce(p_grupos, '[]'::jsonb)) loop
    if jsonb_typeof(g) <> 'array' then raise exception 'PREGACAO_GRUPO'; end if;
    v_ids := array(select jsonb_array_elements_text(g));
    v_n := cardinality(v_ids);
    if v_n < 2 or v_n > 9 or v_n <> (select count(distinct x) from unnest(v_ids) x)
       or exists (select 1 from unnest(v_ids) x where x !~ '^[A-Za-z0-9_-]{11}$') then
      raise exception 'PREGACAO_GRUPO';
    end if;
    -- live ainda não importada (o YouTube demora alguns minutos): depois; oculta no site: nunca
    if (select count(*) from public.videos where youtube_id = any(v_ids)) <> v_n then continue; end if;
    if exists (select 1 from public.videos where youtube_id = any(v_ids) and hidden is true) then continue; end if;
    -- as lives do grupo e as que já estão nos cultos delas
    v_antigos := array(select distinct culto from public.videos where youtube_id = any(v_ids) and culto is not null);
    v_todas := array(select id from public.videos where youtube_id = any(v_ids) or culto = any(v_antigos));
    -- mexida pela equipe no painel, ou passaria de 9 partes: não mexe
    if exists (select 1 from public.videos where id = any(v_todas) and culto_manual) then continue; end if;
    if cardinality(v_todas) > 9 then continue; end if;
    -- o culto que já existia (o da parte mais antiga) ou um novo
    v_culto := coalesce((select culto from public.videos
                          where id = any(v_todas) and culto is not null
                          order by coalesce(inicio_em, created_at), id limit 1),
                        gen_random_uuid());
    -- ordem: por horário; as ocultas que já estavam no culto, no fim
    -- já está assim: nada a fazer
    if not exists (select 1 from (select culto, parte, row_number() over (order by hidden is true, coalesce(inicio_em, created_at), id) as n
                                    from public.videos where id = any(v_todas)) o
                    where o.culto is distinct from v_culto or o.parte is distinct from o.n::smallint) then
      continue;
    end if;
    update public.videos v
       set culto = v_culto, parte = o.n
      from (select id, row_number() over (order by hidden is true, coalesce(inicio_em, created_at), id) as n
              from public.videos where id = any(v_todas)) o
     where v.id = o.id;
    v_agrupados := v_agrupados + 1;
  end loop;

  return jsonb_build_object('gravadas', v_gravadas, 'agrupados', v_agrupados);
end;
$$;
revoke all on function public.pregacao_lives(text, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_lives(text, jsonb, jsonb) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: confere o horário = true · lives com horário estranho = 0
select 'confere o horário' as item,
       ((select prosrc from pg_proc where oid = to_regprocedure('public.pregacao_lives(text,jsonb,jsonb)')) like '%2020-01-01%')::text as valor
union all
select 'lives com horário estranho',
       (select count(*) from public.videos
         where inicio_em is not null and (inicio_em < timestamptz '2020-01-01 00:00:00+00' or inicio_em > now() + interval '1 day'))::text;
