-- ============================================================
-- Culto em várias partes: as lives do mesmo culto ficam juntas (Fase 2)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (pregacao_lives, videos_juntar e videos_ordem).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261221160000_videos_ordem_parte_oculta.sql
--      20261221180000_partes_ocultas.sql
--      20261222110000_pregacao_lives_horario.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada. Não mexe nos vídeos que já existem (os campos novos
-- começam vazios: tudo continua separado até alguém juntar).
--
-- Quando a energia cai no culto, a live cai e a mídia abre outra. Para o
-- site mostrar um card só ("2 partes"), a tabela videos ganha:
--   culto         identifica o culto: igual em todas as partes (vazio = vídeo sozinho)
--   parte         1, 2, 3… (vazio junto com culto)
--   inicio_em     quando a live começou (o programa da pregação lê pelo yt-dlp)
--   duracao       quanto a live durou, em segundos
--   culto_manual  a equipe juntou, separou ou mudou a ordem no painel: a regra
--                 automática não mexe mais nessas lives
--
-- Quem junta:
--   - o programa do computador (scripts/pregacao/rodar.mjs) grava o horário de
--     cada live e os grupos da regra automática (live que começou até N min
--     depois do fim da anterior, no mesmo dia), por pregacao_lives, que confere
--     a chave da pregação como as outras funções do programa. Nunca separa.
--   - o painel (aba Vídeos): videos_juntar, videos_separar e videos_ordem, só
--     para admin.
-- ============================================================

alter table public.videos add column if not exists culto uuid;
alter table public.videos add column if not exists parte smallint;
alter table public.videos add column if not exists inicio_em timestamptz;
alter table public.videos add column if not exists duracao int;
alter table public.videos add column if not exists culto_manual boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'videos_parte_check' and conrelid = 'public.videos'::regclass) then
    alter table public.videos add constraint videos_parte_check
      check (parte is null or parte between 1 and 9);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'videos_culto_parte_juntos' and conrelid = 'public.videos'::regclass) then
    alter table public.videos add constraint videos_culto_parte_juntos
      check ((culto is null) = (parte is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'videos_duracao_check' and conrelid = 'public.videos'::regclass) then
    alter table public.videos add constraint videos_duracao_check
      check (duracao is null or duracao between 0 and 86400);
  end if;
  -- Uma parte de cada número por culto. Conferida só no fim da transação, para
  -- trocar a ordem (Parte 1 ↔ Parte 2) num update só.
  if not exists (select 1 from pg_constraint where conname = 'videos_culto_parte_key' and conrelid = 'public.videos'::regclass) then
    alter table public.videos add constraint videos_culto_parte_key
      unique (culto, parte) deferrable initially deferred;
  end if;
end $$;

-- ---------- Renumera as partes de um culto (1, 2, 3…) ----------
-- Culto que ficou com uma live só deixa de ser culto em partes.
create or replace function private.videos_arrumar(p_culto uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_culto is null then return; end if;
  if (select count(*) from public.videos where culto = p_culto) < 2 then
    update public.videos set culto = null, parte = null where culto = p_culto;
    return;
  end if;
  update public.videos v
     set parte = o.n
    from (select id, row_number() over (order by parte, coalesce(inicio_em, created_at), id) as n
            from public.videos where culto = p_culto) o
   where v.id = o.id and v.parte is distinct from o.n::smallint;
end;
$$;
revoke all on function private.videos_arrumar(uuid) from public, anon, authenticated, service_role;

-- ---------- Painel: juntar com a live anterior ----------
-- p_video passa a ser a última parte do culto de p_com (se p_com estava
-- sozinho, vira a Parte 1). Devolve o culto.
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

-- ---------- Painel: separar uma live do culto ----------
create or replace function public.videos_separar(p_video uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_culto uuid;
begin
  if not public.is_site_admin() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  select culto into v_culto from public.videos where id = p_video for update;
  if v_culto is null then return; end if;
  -- As outras partes também ficam "da equipe": a regra automática não junta de novo.
  update public.videos set culto_manual = true where culto = v_culto and not culto_manual;
  update public.videos set culto = null, parte = null where id = p_video;
  perform private.videos_arrumar(v_culto);
end;
$$;

-- ---------- Painel: mudar a ordem das partes ----------
-- p_ids: todas as lives do culto, na ordem nova.
create or replace function public.videos_ordem(p_culto uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_site_admin() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if p_culto is null or p_ids is null
     or cardinality(p_ids) <> (select count(distinct x) from unnest(p_ids) x)
     or cardinality(p_ids) <> (select count(*) from public.videos where culto = p_culto)
     or cardinality(p_ids) <> (select count(*) from public.videos where culto = p_culto and id = any(p_ids)) then
    raise exception 'VIDEOS_ORDEM';
  end if;
  update public.videos v
     set parte = u.n, culto_manual = true
    from unnest(p_ids) with ordinality u(id, n)
   where v.id = u.id and v.culto = p_culto;
end;
$$;

-- ---------- Programa do computador: horário das lives e grupos automáticos ----------
-- p_lives:  [{ "video": "<id do YouTube>", "inicio_em": "2026-12-20T21:02:00Z", "duracao": 4210 }, …]
-- p_grupos: [["<parte 1>", "<parte 2>", …], …] — já em ordem (a regra fica em
--           scripts/pregacao/cultos.mjs, com testes). Grupo com alguma live que
--           a equipe mexeu no painel, ou com live que ainda não foi importada do
--           YouTube, fica para depois. Nunca separa nada.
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
  v_a uuid;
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

  -- 2) grupos da regra automática
  for g in select value from jsonb_array_elements(coalesce(p_grupos, '[]'::jsonb)) loop
    if jsonb_typeof(g) <> 'array' then raise exception 'PREGACAO_GRUPO'; end if;
    v_ids := array(select jsonb_array_elements_text(g));
    v_n := cardinality(v_ids);
    if v_n < 2 or v_n > 9 or v_n <> (select count(distinct x) from unnest(v_ids) x)
       or exists (select 1 from unnest(v_ids) x where x !~ '^[A-Za-z0-9_-]{11}$') then
      raise exception 'PREGACAO_GRUPO';
    end if;
    -- live ainda não importada (o YouTube demora alguns minutos) ou mexida pela equipe: depois
    if (select count(*) from public.videos where youtube_id = any(v_ids)) <> v_n then continue; end if;
    if exists (select 1 from public.videos where youtube_id = any(v_ids) and culto_manual) then continue; end if;
    -- já está assim: nada a fazer
    select culto into v_culto from public.videos where youtube_id = v_ids[1];
    if v_culto is not null
       and (select count(*) from public.videos where culto = v_culto) = v_n
       and not exists (select 1 from unnest(v_ids) with ordinality u(x, n)
                         join public.videos v on v.youtube_id = u.x
                        where v.culto is distinct from v_culto or v.parte <> u.n) then
      continue;
    end if;
    -- alguma live que já estava no culto e não veio no grupo fica depois das do grupo (máximo 9)
    if v_culto is not null and v_n + (select count(*) from public.videos
                                       where culto = v_culto and not (youtube_id = any(v_ids))) > 9 then
      continue;
    end if;
    v_antigos := array(select distinct culto from public.videos where youtube_id = any(v_ids) and culto is not null);
    v_culto := coalesce(v_culto, gen_random_uuid());
    update public.videos v
       set culto = v_culto, parte = u.n
      from unnest(v_ids) with ordinality u(x, n)
     where v.youtube_id = u.x;
    update public.videos v
       set parte = v_n + o.n
      from (select id, row_number() over (order by parte, coalesce(inicio_em, created_at), id) as n
              from public.videos where culto = v_culto and not (youtube_id = any(v_ids))) o
     where v.id = o.id;
    foreach v_a in array v_antigos || v_culto loop
      perform private.videos_arrumar(v_a);
    end loop;
    v_agrupados := v_agrupados + 1;
  end loop;

  return jsonb_build_object('gravadas', v_gravadas, 'agrupados', v_agrupados);
end;
$$;

-- Painel: só quem está logado (as funções conferem se é admin). Programa: chave pública + a chave dele.
revoke all on function public.videos_juntar(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.videos_separar(uuid) from public, anon, authenticated, service_role;
revoke all on function public.videos_ordem(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.pregacao_lives(text, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.videos_juntar(uuid, uuid) to authenticated;
grant execute on function public.videos_separar(uuid) to authenticated;
grant execute on function public.videos_ordem(uuid, uuid[]) to authenticated;
grant execute on function public.pregacao_lives(text, jsonb, jsonb) to anon, authenticated, service_role;

create index if not exists videos_culto_idx on public.videos (culto) where culto is not null;

-- ---------- Conferir ----------
-- Esperado: colunas novas = 5 · regras = 4 · funções = 5 · visitante junta vídeos = false · cultos em partes = 0 (até alguém juntar)
select 'colunas novas' as item,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'videos'
           and column_name in ('culto', 'parte', 'inicio_em', 'duracao', 'culto_manual'))::text as valor
union all
select 'regras', (select count(*) from pg_constraint where conrelid = 'public.videos'::regclass
                    and conname in ('videos_parte_check', 'videos_culto_parte_juntos', 'videos_duracao_check', 'videos_culto_parte_key'))::text
union all
select 'funções', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where (n.nspname, p.proname) in (('private', 'videos_arrumar'), ('public', 'videos_juntar'), ('public', 'videos_separar'),
                                                     ('public', 'videos_ordem'), ('public', 'pregacao_lives')))::text
union all
select 'visitante junta vídeos', has_function_privilege('anon', 'public.videos_juntar(uuid, uuid)', 'execute')::text
union all
select 'cultos em partes', (select count(distinct culto) from public.videos where culto is not null)::text;
