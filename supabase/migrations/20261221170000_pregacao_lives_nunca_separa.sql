-- ============================================================
-- Culto em partes: o programa da pregação nunca embaralha nem separa partes
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (pregacao_lives).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261222110000_pregacao_lives_horario.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- pregacao_lives recebia o grupo da regra automática e o tratava como "o culto
-- inteiro". Com um grupo menor que o culto que já existe (a equipe baixou a
-- janela no painel, de 60 para 30 min), as partes que não vieram iam para o
-- fim: o culto [A,B,C] com o grupo [B,C] virava [B,C,A]. E o grupo [Z,A], com
-- A já no culto [A,B], deixava B solta.
-- Agora o grupo só ACRESCENTA: as lives do grupo e as que já estavam nos
-- cultos delas ficam num culto só, em ordem de horário (inicio_em; sem
-- horário, a data em que entrou no site). Ninguém sai. Se já está assim,
-- nada muda e não conta como "juntado".
-- Continua igual: live que a equipe mexeu no painel (culto_manual) ou que
-- ainda não foi importada do YouTube fica para depois; no máximo 9 partes.
-- Live oculta no site não entra em grupo; a que já estava no culto fica no
-- fim, como nas setas do painel (N-23).
-- Achados N-05 / R5-03 e N-23 / R5-07 da 2ª auditoria (Fase 3).
-- Pode rodar de novo: na segunda vez não muda nada.
-- ============================================================

-- p_lives:  [{ "video": "<id do YouTube>", "inicio_em": "2026-12-20T21:02:00Z", "duracao": 4210 }, …]
-- p_grupos: [["<parte 1>", "<parte 2>", …], …] (a regra fica em scripts/pregacao/cultos.mjs)
create or replace function public.pregacao_lives(p_key text, p_lives jsonb, p_grupos jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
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
       or coalesce(l->>'duracao', '') !~ '^\d{1,5}$' or (l->>'duracao')::int > 86400 then
      raise exception 'PREGACAO_LIVES';
    end if;
    update public.videos
       set inicio_em = (l->>'inicio_em')::timestamptz, duracao = (l->>'duracao')::int
     where youtube_id = l->>'video'
       and (inicio_em is distinct from (l->>'inicio_em')::timestamptz or duracao is distinct from (l->>'duracao')::int);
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
-- Esperado: grupo só acrescenta = true · programa chama = true · cultos com partes fora de ordem = 0
select 'grupo só acrescenta' as item,
       (position('v_todas' in prosrc) > 0)::text as valor
  from pg_proc where oid = 'public.pregacao_lives(text, jsonb, jsonb)'::regprocedure
union all
select 'programa chama', has_function_privilege('anon', 'public.pregacao_lives(text, jsonb, jsonb)', 'execute')::text
union all
select 'cultos com partes fora de ordem',
       (select count(distinct culto) from (
          select culto, parte, row_number() over (partition by culto order by parte) as n
            from public.videos where culto is not null) o
         where o.parte <> o.n)::text;
