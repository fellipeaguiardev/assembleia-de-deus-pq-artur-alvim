-- ============================================================
-- Pregação em trechos: a pregação inteira num episódio só, mesmo
-- dividida em duas (ou mais) lives (Fase 2)
-- ------------------------------------------------------------
-- ⚠️ NÃO cole de novo sozinha: migrations mais novas trocaram funções daqui
--    (pregacao_trechos_ok, pregacao_estado, pregacao_salvar e pregacao_publicar).
--    Colar só esta voltaria as versões antigas. Se colar por engano, cole
--    em seguida, nesta ordem:
--      20261221180000_partes_ocultas.sql
--      20261222100000_pregacao_regras.sql
--      20261222150000_pregacao_trechos_24h.sql
--    (N-07 da 2ª auditoria; tests/unidade/banco.test.mjs confere esta lista.)
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261221120000_culto_em_partes.sql e de 20261218130000_pregacao_arquivar.sql
-- (pregacao_publicar grava a coluna no_podcast_desde, criada nela; N-37).
-- Pode rodar de novo: na segunda vez não muda nada. As pregações que já existem não mudam (trechos vazio =
-- tudo funciona exatamente como antes).
--
-- public.pregacoes ganha:
--   trechos  [{ "video": "<id>", "inicio": 120, "fim": 1800 }, …] em ordem; "fim"
--            vazio = até o fim daquela live. Vazio (null) = pregação de uma live
--            só, com inicio/fim como sempre. Com trechos, inicio/fim repetem os
--            do 1º trecho (para as telas antigas) e video_id continua sendo o da
--            Parte 1 do culto.
--   partes   todas as lives do culto, em ordem (inclusive as curtas, de teste de
--            conexão, que não viram trecho). O programa não analisa de novo uma
--            live que já está aqui.
--   emendas  em que segundo do MP3 final fica cada emenda (já contando as pausas
--            cortadas), para o e-mail dizer "ouça a emenda em 23:40".
--
-- Funções atualizadas (iguais às de antes no resto):
--   pregacao_estado   "conhecidos" inclui as partes e os vídeos dos trechos; devolve
--                     também as lives recentes com horário e culto (para o programa
--                     esperar o culto "fechar" antes de analisar)
--   pregacao_salvar   aceita trechos e partes
--   pregacao_publicar ganha p_emendas (opcional: o programa antigo continua
--                     funcionando) e o link do YouTube vai para o 1º trecho
--   descrição do episódio (private.pregacao_campos): avisa quando a pregação foi
--                     juntada de várias partes e traz o link de cada parte
-- ============================================================

-- ---------- Regras dos campos novos ----------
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
  return true;
end;
$$;
revoke all on function private.pregacao_trechos_ok(jsonb) from public, anon, authenticated, service_role;
-- O painel (authenticated) grava em pregacoes e a regra da tabela chama esta função
-- com a permissão dele (N-01, corrigido em 20261221150000_pregacao_trechos_painel.sql).
grant execute on function private.pregacao_trechos_ok(jsonb) to authenticated, service_role;

alter table public.pregacoes add column if not exists trechos jsonb;
alter table public.pregacoes add column if not exists partes text[] not null default '{}';
alter table public.pregacoes add column if not exists emendas int[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pregacoes_trechos_check' and conrelid = 'public.pregacoes'::regclass) then
    alter table public.pregacoes add constraint pregacoes_trechos_check check (private.pregacao_trechos_ok(trechos));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pregacoes_partes_check' and conrelid = 'public.pregacoes'::regclass) then
    alter table public.pregacoes add constraint pregacoes_partes_check
      check (cardinality(partes) <= 9 and array_to_string(partes, ',') ~ '^([A-Za-z0-9_-]{11}(,|$))*$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pregacoes_emendas_check' and conrelid = 'public.pregacoes'::regclass) then
    alter table public.pregacoes add constraint pregacoes_emendas_check
      check (cardinality(emendas) <= 8 and 0 <= all(emendas) and 86400 >= all(emendas));
  end if;
end $$;

-- ---------- Título e descrição do episódio ----------
create or replace function private.pregacao_campos(p public.pregacoes)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_dia text := to_char(p.culto_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY');
  v_partes text[];
  v_do_trecho text[];
  v_links text;
begin
  -- vídeos dos trechos, na ordem em que aparecem
  v_do_trecho := array(select x from (select e->>'video' as x, min(i) as o
                                        from jsonb_array_elements(coalesce(p.trechos, '[]'::jsonb)) with ordinality a(e, i)
                                       group by 1) s order by o);
  v_partes := case when cardinality(p.partes) > 1 then p.partes
                   when cardinality(v_do_trecho) > 1 then v_do_trecho
                   else array[coalesce(p.partes[1], p.video_id)] end;
  if cardinality(v_partes) > 1 then
    v_links := 'Culto completo no YouTube, em ' || cardinality(v_partes) || ' partes:' || E'\n'
               || (select string_agg('Parte ' || n || ': https://www.youtube.com/watch?v=' || x, E'\n' order by n)
                     from unnest(v_partes) with ordinality u(x, n));
  else
    v_links := 'Culto completo no YouTube: https://www.youtube.com/watch?v=' || v_partes[1];
  end if;
  return jsonb_build_object(
    'title', left(
      coalesce(nullif(p.tema, ''), 'Pregação' || coalesce(' de ' || v_dia, ''))
      || case when p.pregador <> '' then ' – ' || p.pregador else '' end, 200),
    'description', concat_ws(E'\n',
      'Pregação do culto “' || nullif(p.titulo, '') || '”' || coalesce(', em ' || v_dia, '') || '.',
      'Pregador: ' || nullif(p.pregador, '') || '.',
      'Texto bíblico: ' || nullif(p.texto, '') || '.',
      case when cardinality(v_do_trecho) > 1
           then 'A transmissão caiu durante a pregação: este áudio junta as ' || cardinality(v_do_trecho) || ' partes.' end,
      v_links)
  );
end;
$$;
revoke all on function private.pregacao_campos(public.pregacoes) from public, anon, authenticated, service_role;

-- ---------- O que o programa já conhece e o que tem para fazer ----------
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
    -- lives dos últimos 40 dias: horário e culto (juntadas pela regra ou pela equipe)
    'lives', coalesce((
      select jsonb_agg(jsonb_build_object('video', v.youtube_id, 'inicio_em', v.inicio_em, 'duracao', v.duracao,
                                          'culto', v.culto, 'parte', v.parte, 'manual', v.culto_manual)
                       order by v.inicio_em nulls last, v.created_at)
        from public.videos v
       where v.youtube_id is not null and not v.hidden
         and coalesce(v.inicio_em, v.date::timestamptz, v.created_at) > now() - interval '40 days'), '[]'::jsonb)
  );
end;
$$;

-- ---------- Resultado do Gemini ----------
-- Não mexe numa pregação que já existe (a equipe pode ter corrigido no painel).
-- Confiança baixa ou sem início: fica para conferir; senão entra na fila do áudio.
create or replace function public.pregacao_salvar(p_key text, p_video text, p_dados jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ini int := nullif(p_dados->>'inicio', '')::int;
  v_fim int := nullif(p_dados->>'fim', '')::int;
  v_conf text := coalesce(p_dados->>'confianca', '');
  v_trechos jsonb := case when jsonb_typeof(p_dados->'trechos') = 'array' and jsonb_array_length(p_dados->'trechos') > 0
                          then p_dados->'trechos' end;
  v_partes text[] := '{}';
  v_status text;
begin
  perform private.pregacao_exigir(p_key);
  if jsonb_typeof(p_dados->'partes') = 'array' then
    v_partes := array(select jsonb_array_elements_text(p_dados->'partes'));
    if cardinality(v_partes) > 9 or array_to_string(v_partes, ',') !~ '^([A-Za-z0-9_-]{11}(,|$))*$'
       or (cardinality(v_partes) > 0 and v_partes[1] <> p_video) then
      raise exception 'PREGACAO_PARTES'; -- a pregação fica na linha da Parte 1
    end if;
  end if;
  if v_trechos is not null then
    if not private.pregacao_trechos_ok(v_trechos)
       or (cardinality(v_partes) > 0 and exists (select 1 from jsonb_array_elements(v_trechos) e
                                                  where not (e->>'video' = any(v_partes)))) then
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
-- Igual à de 18/12 (20261218130000_pregacao_arquivar.sql), mais: p_emendas e o
-- link do YouTube no começo do 1º trecho. A versão de 4 argumentos sai (com o
-- p_emendas opcional, o programa antigo chama esta mesma).
drop function if exists public.pregacao_publicar(text, text, text, text);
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
  -- Só o Storage público do próprio projeto (bucket images), com o nome do vale.
  if p_audio_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/images/'
     or right(p_audio_url, char_length(p_arquivo) + 1) <> '/' || p_arquivo then
    raise exception 'PREGACAO_URL';
  end if;
  if cardinality(v_emendas) > 8 or not (0 <= all(v_emendas)) or not (86400 >= all(v_emendas)) then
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

-- Mesmas permissões das outras funções do programa (chave pública + a chave dele).
revoke all on function public.pregacao_estado(text) from public, anon, authenticated, service_role;
revoke all on function public.pregacao_salvar(text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.pregacao_publicar(text, text, text, text, int[]) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_estado(text) to anon, authenticated, service_role;
grant execute on function public.pregacao_salvar(text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.pregacao_publicar(text, text, text, text, int[]) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: colunas novas = 3 · regras = 3 · publicar com 4 argumentos = false · publicar com emendas = true
--           · pregações com trechos = 0 (até a primeira live em partes)
select 'colunas novas' as item,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'pregacoes'
           and column_name in ('trechos', 'partes', 'emendas'))::text as valor
union all
select 'regras', (select count(*) from pg_constraint where conrelid = 'public.pregacoes'::regclass
                    and conname in ('pregacoes_trechos_check', 'pregacoes_partes_check', 'pregacoes_emendas_check'))::text
union all
select 'publicar com 4 argumentos', (to_regprocedure('public.pregacao_publicar(text,text,text,text)') is not null)::text
union all
select 'publicar com emendas', (to_regprocedure('public.pregacao_publicar(text,text,text,text,integer[])') is not null)::text
union all
select 'pregações com trechos', (select count(*) from public.pregacoes where trechos is not null)::text;
