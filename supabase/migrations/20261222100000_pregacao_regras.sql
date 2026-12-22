-- ============================================================
-- Pregação: regras mais firmes para partes, trechos, emendas e o áudio
-- (2ª auditoria: N-12, N-13, N-14 e N-54)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (pregacao_trechos_ok).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261222150000_pregacao_trechos_24h.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261221150000_pregacao_trechos_painel.sql. Pode rodar de novo: na
-- segunda vez não muda nada. Nada muda para a equipe nem para o programa
-- do PC quando os dados estão certos; só os errados passam a ser recusados.
--
-- 1. partes e emendas (N-13): item vazio, nulo ou com vírgula passava nas
--    regras da tabela (a conferência juntava a lista com vírgulas). Agora cada
--    item é conferido. Um nulo em partes também desligava a conferência de
--    que os trechos estão dentro das partes; agora não desliga.
-- 2. trechos (N-14): dois trechos da mesma live que se sobrepõem, mesmo fora
--    de sequência, são recusados; e, quando a pregação tem partes, cada trecho
--    precisa ser de uma delas (regra nova da tabela, igual à do programa e à
--    do painel).
-- 3. pregacao_publicar (N-12): o endereço do áudio precisa ser do Storage
--    DESTE projeto (antes, qualquer projeto do Supabase passava).
-- 4. pregacao_salvar (N-54): confere a chave antes de ler os horários.
--
-- As funções novas de conferência rodam nas regras da tabela, com a
-- permissão de quem grava: por isso o painel (authenticated) precisa poder
-- executá-las (lição do N-01). O visitante (anon) continua sem acesso.
-- As regras novas da tabela valem para toda gravação a partir de agora
-- (NOT VALID: não travam a migration por causa de linha antiga). O Conferir
-- mostra se alguma linha antiga está fora da regra (esperado: 0).
-- ============================================================

-- ---------- Conferências ----------
-- Lista de ids do YouTube: até 9, sem nulo, sem vazio, cada item com 11 caracteres.
create or replace function private.pregacao_ids_ok(a text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select a is not null and cardinality(a) <= 9 and array_position(a, null) is null
         and not exists (select 1 from unnest(a) x where x !~ '^[A-Za-z0-9_-]{11}$');
$$;

-- Emendas: até 8, sem nulo, entre 0 e 86400 segundos.
create or replace function private.pregacao_emendas_ok(a int[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select a is not null and cardinality(a) <= 8 and array_position(a, null) is null
         and not exists (select 1 from unnest(a) x where x < 0 or x > 86400);
$$;

-- Trechos: formato, ordem dentro da mesma live e nenhuma sobreposição entre
-- dois trechos da mesma live (N-14), em qualquer posição da lista.
create or replace function private.pregacao_trechos_ok(t jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
  ant jsonb := null;
  i int;
begin
  if t is null then return true; end if;
  if jsonb_typeof(t) <> 'array' or jsonb_array_length(t) not between 1 and 9 then return false; end if;
  for i in 0 .. jsonb_array_length(t) - 1 loop
    e := t->i;
    if jsonb_typeof(e) <> 'object' then return false; end if;
    if exists (select 1 from jsonb_object_keys(e) k where k not in ('video', 'inicio', 'fim')) then return false; end if;
    if coalesce(e->>'video', '') !~ '^[A-Za-z0-9_-]{11}$' then return false; end if;
    if jsonb_typeof(e->'inicio') is distinct from 'number' or coalesce(e->>'inicio', '') !~ '^\d{1,5}$' then return false; end if;
    if e ? 'fim' and e->'fim' <> 'null'::jsonb
       and (jsonb_typeof(e->'fim') <> 'number' or e->>'fim' !~ '^\d{1,5}$' or (e->>'fim')::int <= (e->>'inicio')::int) then
      return false;
    end if;
    -- dois trechos seguidos da mesma live: o segundo começa depois do fim do primeiro
    if ant is not null and ant->>'video' = e->>'video'
       and (coalesce(ant->>'fim', '') !~ '^\d+$' or (e->>'inicio')::int < (ant->>'fim')::int) then
      return false;
    end if;
    ant := e;
  end loop;
  -- quaisquer dois trechos da mesma live não se sobrepõem ("fim" vazio = até o fim da live)
  if exists (select 1
               from jsonb_array_elements(t) with ordinality a(x, i)
               join jsonb_array_elements(t) with ordinality b(y, j) on a.i < b.j and a.x->>'video' = b.y->>'video'
              where (a.x->>'inicio')::int < coalesce((b.y->>'fim')::int, 2147483647)
                and (b.y->>'inicio')::int < coalesce((a.x->>'fim')::int, 2147483647)) then
    return false;
  end if;
  return true;
end;
$$;

-- Com partes, cada trecho precisa ser de uma delas (sem partes: pregação de uma
-- live só, nada a conferir aqui).
create or replace function private.pregacao_trechos_nas_partes(t jsonb, p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select t is null or jsonb_typeof(t) <> 'array' or coalesce(cardinality(p), 0) = 0
         or not exists (select 1 from jsonb_array_elements(t) e
                         where not coalesce(e->>'video' = any(p), false));
$$;

revoke all on function private.pregacao_ids_ok(text[]) from public, anon, authenticated, service_role;
revoke all on function private.pregacao_emendas_ok(int[]) from public, anon, authenticated, service_role;
revoke all on function private.pregacao_trechos_ok(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.pregacao_trechos_nas_partes(jsonb, text[]) from public, anon, authenticated, service_role;
grant execute on function private.pregacao_ids_ok(text[]) to authenticated, service_role;
grant execute on function private.pregacao_emendas_ok(int[]) to authenticated, service_role;
grant execute on function private.pregacao_trechos_ok(jsonb) to authenticated, service_role;
grant execute on function private.pregacao_trechos_nas_partes(jsonb, text[]) to authenticated, service_role;

-- ---------- Regras da tabela ----------
do $$
begin
  alter table public.pregacoes drop constraint if exists pregacoes_partes_check;
  alter table public.pregacoes add constraint pregacoes_partes_check check (private.pregacao_ids_ok(partes)) not valid;
  alter table public.pregacoes drop constraint if exists pregacoes_emendas_check;
  alter table public.pregacoes add constraint pregacoes_emendas_check check (private.pregacao_emendas_ok(emendas)) not valid;
  alter table public.pregacoes drop constraint if exists pregacoes_trechos_partes_check;
  alter table public.pregacoes add constraint pregacoes_trechos_partes_check
    check (private.pregacao_trechos_nas_partes(trechos, partes)) not valid;
end $$;

-- ---------- Resultado do Gemini ----------
-- Igual à de 21/12 (20261221130000_pregacao_trechos.sql), mais: chave antes dos
-- horários (N-54) e as conferências novas de partes e trechos (N-13, N-14).
create or replace function public.pregacao_salvar(p_key text, p_video text, p_dados jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ini int;
  v_fim int;
  v_conf text := coalesce(p_dados->>'confianca', '');
  v_trechos jsonb := case when jsonb_typeof(p_dados->'trechos') = 'array' and jsonb_array_length(p_dados->'trechos') > 0
                          then p_dados->'trechos' end;
  v_partes text[] := '{}';
  v_status text;
begin
  perform private.pregacao_exigir(p_key);
  -- Só depois da chave (N-54): sem a chave, a resposta é sempre "chave errada".
  v_ini := nullif(p_dados->>'inicio', '')::int;
  v_fim := nullif(p_dados->>'fim', '')::int;
  if jsonb_typeof(p_dados->'partes') = 'array' then
    v_partes := array(select jsonb_array_elements_text(p_dados->'partes'));
    if not private.pregacao_ids_ok(v_partes)
       or (cardinality(v_partes) > 0 and v_partes[1] is distinct from p_video) then
      raise exception 'PREGACAO_PARTES'; -- a pregação fica na linha da Parte 1
    end if;
  end if;
  if v_trechos is not null then
    if not private.pregacao_trechos_ok(v_trechos) or not private.pregacao_trechos_nas_partes(v_trechos, v_partes) then
      raise exception 'PREGACAO_TRECHOS';
    end if;
    v_ini := (v_trechos->0->>'inicio')::int;
    v_fim := case when jsonb_array_length(v_trechos) = 1 then nullif(v_trechos->0->>'fim', '')::int end;
  end if;
  if v_fim is not null and (v_ini is null or v_fim <= v_ini) then v_fim := null; end if;
  v_status := case when v_ini is not null and v_conf in ('alta', 'media') then 'fila' else 'conferir' end;
  insert into public.pregacoes (video_id, titulo, culto_em, inicio, fim, pregador, tema, texto, confianca, como, status, trechos, partes)
  values (p_video,
          left(coalesce(p_dados->>'titulo', ''), 200),
          nullif(p_dados->>'culto_em', '')::timestamptz,
          v_ini, v_fim,
          left(coalesce(p_dados->>'pregador', ''), 80),
          left(coalesce(p_dados->>'tema', ''), 160),
          left(coalesce(p_dados->>'texto_biblico', ''), 120),
          v_conf,
          left(coalesce(p_dados->>'como_identificou', ''), 240),
          v_status, v_trechos, v_partes)
  on conflict (video_id) do nothing;
  return (select status from public.pregacoes where video_id = p_video);
end;
$$;

-- ---------- Publicar o episódio ----------
-- Igual à de 21/12, mais: só o Storage deste projeto (N-12) e emendas sem nulo (N-13).
create or replace function public.pregacao_publicar(p_key text, p_video text, p_arquivo text, p_audio_url text, p_emendas int[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.pregacoes;
  c jsonb;
  v_ep uuid;
  v_yt text;
  v_emendas int[] := coalesce(p_emendas, '{}');
begin
  perform private.pregacao_exigir(p_key);
  if not exists (select 1 from private.pregacao_envio e where e.nome = p_arquivo and e.video_id = p_video) then
    raise exception 'PREGACAO_ARQUIVO';
  end if;
  -- Só o Storage público DESTE projeto (bucket images), com o nome do vale (N-12).
  if p_audio_url !~ '^https://rtludbkopxbhiwlwycid\.supabase\.co/storage/v1/object/public/images/'
     or right(p_audio_url, char_length(p_arquivo) + 1) <> '/' || p_arquivo then
    raise exception 'PREGACAO_URL';
  end if;
  if not private.pregacao_emendas_ok(v_emendas) then
    raise exception 'PREGACAO_EMENDAS';
  end if;
  select * into p from public.pregacoes where video_id = p_video and status in ('fila', 'erro') for update;
  if not found then raise exception 'PREGACAO_FORA_DA_FILA'; end if;
  c := private.pregacao_campos(p);
  v_yt := 'https://www.youtube.com/watch?v=' || coalesce(p.trechos->0->>'video', p.video_id)
          || '&t=' || coalesce((p.trechos->0->>'inicio')::int, p.inicio, 0) || 's';

  -- Episódio que já existe: troca o áudio e o texto, sem mudar a situação.
  update public.podcasts
     set title = c->>'title', description = c->>'description', audio_url = p_audio_url,
         youtube_url = v_yt, updated_at = now()
   where id = p.episodio
  returning id into v_ep;
  -- Episódio novo: em rascunho, até a equipe conferir.
  if v_ep is null then
    insert into public.podcasts (title, description, episode_number, cover_url, audio_url, youtube_url, published_at, status)
    values (c->>'title', c->>'description', 0,
            'https://i.ytimg.com/vi/' || p.video_id || '/hqdefault.jpg',
            p_audio_url, v_yt,
            coalesce(p.culto_em, now()), 'Rascunho')
    returning id into v_ep;
  end if;

  update public.pregacoes
     set status = 'pronta', episodio = v_ep, detalhe = '', tentativas = 0, atualizado_em = now(),
         lixo = case when arquivo <> '' and arquivo <> p_arquivo then array_append(lixo, arquivo) else lixo end,
         arquivo = p_arquivo,
         no_podcast_desde = now(),
         emendas = v_emendas
   where video_id = p_video;
  return v_ep;
end;
$$;

revoke all on function public.pregacao_salvar(text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.pregacao_publicar(text, text, text, text, int[]) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_salvar(text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.pregacao_publicar(text, text, text, text, int[]) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: painel confere = true · visitante confere = false · regras novas = 3
--           · áudio só deste projeto = true · linhas antigas fora da regra = 0
select 'painel confere' as item,
       (has_function_privilege('authenticated', 'private.pregacao_ids_ok(text[])', 'execute')
        and has_function_privilege('authenticated', 'private.pregacao_emendas_ok(integer[])', 'execute')
        and has_function_privilege('authenticated', 'private.pregacao_trechos_ok(jsonb)', 'execute')
        and has_function_privilege('authenticated', 'private.pregacao_trechos_nas_partes(jsonb,text[])', 'execute'))::text as valor
union all
select 'visitante confere',
       (has_function_privilege('anon', 'private.pregacao_ids_ok(text[])', 'execute')
        or has_function_privilege('anon', 'private.pregacao_trechos_nas_partes(jsonb,text[])', 'execute'))::text
union all
select 'regras novas', (select count(*) from pg_constraint where conrelid = 'public.pregacoes'::regclass
                         and conname in ('pregacoes_partes_check', 'pregacoes_emendas_check', 'pregacoes_trechos_partes_check'))::text
union all
select 'áudio só deste projeto',
       ((select prosrc from pg_proc where oid = to_regprocedure('public.pregacao_publicar(text,text,text,text,integer[])')) like '%rtludbkopxbhiwlwycid%')::text
union all
select 'linhas antigas fora da regra',
       (select count(*) from public.pregacoes p
         where not private.pregacao_ids_ok(p.partes) or not private.pregacao_emendas_ok(p.emendas)
            or not private.pregacao_trechos_ok(p.trechos) or not private.pregacao_trechos_nas_partes(p.trechos, p.partes))::text;
