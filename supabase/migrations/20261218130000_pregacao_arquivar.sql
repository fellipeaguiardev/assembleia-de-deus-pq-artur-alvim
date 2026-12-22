-- ============================================================
-- Pregação: arquivamento que não desfaz o trabalho da equipe (AUD-14)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada. Precisa ter rodado antes 20261209120000_pregacao_rascunho.sql.
-- Colada de novo depois de 20261221130000_pregacao_trechos.sql, não recria a
-- versão antiga (4 argumentos) de pregacao_publicar (N-07 da 2ª auditoria).
--
-- Corrige pregacao_arquivar_antigas (o programa do PC chama uma vez por dia):
--  1. Episódio que a equipe numerou (episode_number diferente de 0) para
--     manter no podcast: antes ele ficava no ar, mas o MP3 ia para o lixo e
--     era apagado (episódio sem áudio). Agora o arquivamento pula esse caso.
--  2. "Gerar o áudio" numa pregação antiga trazia o episódio de volta, e no
--     dia seguinte ele era arquivado de novo (o prazo contava da data do
--     culto). Agora conta de quando o áudio entrou no podcast: coluna nova
--     pregacoes.no_podcast_desde, gravada por pregacao_publicar. As linhas
--     antigas (sem a data) continuam contando pelo culto, como antes.
--
-- E pregacao_publicar (igual à de 09/12, com duas mudanças): grava
-- no_podcast_desde e só aceita o endereço do áudio no Storage do próprio
-- projeto (antes aceitava qualquer https terminado no nome do arquivo;
-- parte do AUD-08).
--
-- Fica como estava, de propósito: as regras que deixam o programa (com a
-- chave pública) ver e apagar SÓ os MP3 que estão no lixo de alguma
-- pregação. O lixo só tem arquivo que já vai ser apagado, e apagar pelo
-- SQL não tira o arquivo do Storage; a alternativa seria pôr a chave
-- mestra do Supabase no computador da igreja, o que é pior.
-- ============================================================

alter table public.pregacoes add column if not exists no_podcast_desde timestamptz;

-- A versão de 4 argumentos só é criada se a de 5 (20261221130000_pregacao_trechos.sql)
-- ainda não existe: colar esta de novo depois daquela não deixa duas versões, o que
-- deixaria a chamada do programa ambígua e o podcast sem publicar (N-07).
do $do$
begin
  if to_regprocedure('public.pregacao_publicar(text,text,text,text,integer[])') is not null then
    return;
  end if;
  execute $sql$
create or replace function public.pregacao_publicar(p_key text, p_video text, p_arquivo text, p_audio_url text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.pregacoes;
  c jsonb;
  v_ep uuid;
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
  select * into p from public.pregacoes where video_id = p_video and status in ('fila', 'erro') for update;
  if not found then raise exception 'PREGACAO_FORA_DA_FILA'; end if;
  c := private.pregacao_campos(p);

  -- Episódio que já existe: troca o áudio e o texto, sem mudar a situação.
  update public.podcasts
     set title = c->>'title', description = c->>'description', audio_url = p_audio_url,
         youtube_url = 'https://www.youtube.com/watch?v=' || p.video_id || '&t=' || coalesce(p.inicio, 0) || 's',
         updated_at = now()
   where id = p.episodio
  returning id into v_ep;
  -- Episódio novo: em rascunho, até a equipe conferir.
  if v_ep is null then
    insert into public.podcasts (title, description, episode_number, cover_url, audio_url, youtube_url, published_at, status)
    values (c->>'title', c->>'description', 0,
            'https://i.ytimg.com/vi/' || p.video_id || '/hqdefault.jpg',
            p_audio_url,
            'https://www.youtube.com/watch?v=' || p.video_id || '&t=' || coalesce(p.inicio, 0) || 's',
            coalesce(p.culto_em, now()), 'Rascunho')
    returning id into v_ep;
  end if;

  update public.pregacoes
     set status = 'pronta', episodio = v_ep, detalhe = '', tentativas = 0, atualizado_em = now(),
         lixo = case when arquivo <> '' and arquivo <> p_arquivo then array_append(lixo, arquivo) else lixo end,
         arquivo = p_arquivo,
         no_podcast_desde = now()
   where video_id = p_video;
  return v_ep;
end;
$$;
  $sql$;
  execute 'revoke all on function public.pregacao_publicar(text, text, text, text) from public, anon, authenticated, service_role';
  execute 'grant execute on function public.pregacao_publicar(text, text, text, text) to anon, authenticated, service_role';
end $do$;

create or replace function public.pregacao_arquivar_antigas(p_key text, p_dias int default 90)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antigas int := 0;
  v_mantidas int := 0;
  v_soltas int := 0;
  r record;
begin
  perform private.pregacao_exigir(p_key);
  if p_dias is null or p_dias < 30 then
    raise exception 'PREGACAO_DIAS'; -- proteção: nunca menos de 30 dias
  end if;

  -- 1) no podcast há mais de p_dias dias (contando de quando o áudio entrou;
  --    sem essa data, do culto): tira o episódio e manda o MP3 para o lixo
  for r in
    select p.video_id, p.episodio, p.arquivo from public.pregacoes p
     where p.status in ('pronta', 'ignorar')
       and coalesce(p.no_podcast_desde, p.culto_em) < now() - make_interval(days => p_dias)
       and (p.arquivo <> '' or p.episodio is not null)
     for update
  loop
    if r.episodio is not null then
      delete from public.podcasts where id = r.episodio and episode_number = 0;
      -- A equipe numerou o episódio para mantê-lo: não mexe nele nem no MP3.
      if not found and exists (select 1 from public.podcasts where id = r.episodio) then
        v_mantidas := v_mantidas + 1;
        continue;
      end if;
    end if;
    update public.pregacoes
       set status = 'arquivada', episodio = null, arquivo = '', atualizado_em = now(),
           lixo = case when r.arquivo <> '' then array_append(lixo, r.arquivo) else lixo end
     where video_id = r.video_id;
    v_antigas := v_antigas + 1;
  end loop;

  -- 2) episódio excluído à mão no painel: o MP3 ficou sem dono
  update public.pregacoes
     set status = 'ignorar', lixo = array_append(lixo, arquivo), arquivo = '', atualizado_em = now()
   where status = 'pronta' and episodio is null and arquivo <> '';
  get diagnostics v_soltas = row_count;

  return jsonb_build_object('antigas', v_antigas, 'mantidas', v_mantidas, 'soltas', v_soltas);
end;
$$;

-- Mesmas permissões de antes (o programa usa a chave pública + a chave dele).
revoke all on function public.pregacao_arquivar_antigas(text, int) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_arquivar_antigas(text, int) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: coluna = true · publicar grava a data = true · endereço só do Storage = true · pula episódio numerado = true
select 'coluna no_podcast_desde' as item,
       exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'pregacoes' and column_name = 'no_podcast_desde')::text as valor
union all
select 'publicar grava a data', (select bool_or(prosrc like '%no_podcast_desde = now()%') from pg_proc where proname = 'pregacao_publicar')::text
union all
select 'endereço só do Storage', (select bool_or(prosrc like '%supabase\\.co/storage/v1/object/public/images/%') from pg_proc where proname = 'pregacao_publicar')::text
union all
select 'pula episódio numerado', (select prosrc like '%v_mantidas%' from pg_proc where proname = 'pregacao_arquivar_antigas')::text;
