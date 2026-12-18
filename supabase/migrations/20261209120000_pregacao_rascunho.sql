-- ============================================================
-- Pregação automática entra no podcast como RASCUNHO
-- ------------------------------------------------------------
-- Cola no SQL Editor do Supabase e roda uma vez.
-- ⚠️ JÁ APLICADA NA PRODUÇÃO e registrada no histórico (migration repair, 18/12/2026).
--    NÃO rode de novo: arquivos mais novos mudaram funções que este recria, e rodar
--    de novo desfaria essas mudanças (ex.: a pregação voltaria a sair publicada direto).
--    Para recriar o banco do zero, siga o README ("Recriar o banco do zero").
--
-- Antes: quando o programa do computador terminava o áudio, o episódio
-- já saía publicado no podcast do site. O Gemini às vezes erra o início
-- ou o fim, ou não acha o nome do pregador, e alguém podia ouvir errado.
--
-- Agora:
--   - episódio novo fica em 'Rascunho' (ninguém ouve no site) até a
--     equipe conferir e tocar em "Publicar no podcast" (painel → Vídeos)
--     ou mudar para Publicado em Podcast;
--   - áudio gerado de novo para um episódio que já existe (a equipe
--     corrigiu o tempo) não muda a situação dele: se já estava
--     publicado, continua; se estava em rascunho, continua;
--   - pregacao_ler devolve também a situação e o áudio do episódio,
--     para o e-mail dizer "está em rascunho, confira" com o link do áudio.
-- Igual a supabase/migrations/20261123120000_pregacao_audio.sql no resto.
-- ============================================================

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
  if p_audio_url !~ '^https://' or right(p_audio_url, char_length(p_arquivo) + 1) <> '/' || p_arquivo then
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
         arquivo = p_arquivo
   where video_id = p_video;
  return v_ep;
end;
$$;

-- Uma pregação (para o e-mail de aviso), com a situação e o áudio do episódio.
create or replace function public.pregacao_ler(p_key text, p_video text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.pregacao_exigir(p_key);
  return (select to_jsonb(p) - 'lixo' || jsonb_build_object('episodio_titulo', e.title, 'episodio_status', e.status, 'episodio_audio', e.audio_url)
            from public.pregacoes p left join public.podcasts e on e.id = p.episodio
           where p.video_id = p_video);
end;
$$;

-- As permissões continuam as de antes (create or replace não muda), mas
-- repetimos para o caso de alguém ter recriado as funções à mão.
revoke all on function public.pregacao_publicar(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.pregacao_ler(text, text) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_publicar(text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.pregacao_ler(text, text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: episódio novo em rascunho = true · ler devolve a situação = true
select 'episódio novo em rascunho' as item, (select prosrc like '%''Rascunho'')%' and prosrc not like '%status = ''Publicado''%' from pg_proc where proname = 'pregacao_publicar')::text as valor
union all
select 'ler devolve a situação', (select prosrc like '%episodio_status%' from pg_proc where proname = 'pregacao_ler')::text;
