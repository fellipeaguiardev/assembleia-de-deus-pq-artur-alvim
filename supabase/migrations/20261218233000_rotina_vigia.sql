-- ============================================================
-- Quem vigia as rotinas (AUD-24, AUD-25, AUD-26, AUD-84)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada.
--
-- 1. public.rotina_saude(chave): só "deu certo?" e "há quantas horas" de cada
--    rotina, sem detalhe nenhum. O site mostra isso em /api/dados?o=saude e o
--    GitHub confere 1 vez por dia (.github/workflows/vigia.yml): se o aviso
--    diário parar (Resend fora, chave vencida), o GitHub abre um aviso por
--    e-mail, por um caminho que não depende do Resend (AUD-25).
-- 2. public.youtube_registrar(ok, detalhe): a busca dos vídeos do YouTube
--    (edge function sync-youtube) anota se o feed respondeu. Só a própria
--    edge function (service_role) pode chamar (AUD-84).
-- 3. public.rotina_painel ganha:
--    - pregacoes_esperando: pregações para conferir, com erro ou em rascunho,
--      para o resumo da semana lembrar a equipe (AUD-26);
--    - ebd_sem_trimestre: revistas marcadas na importação automática que não
--      têm trimestre cobrindo o próximo domingo (virada de trimestre que não
--      importou, AUD-24).
--    O resto da função continua igual.
-- ============================================================

-- ---------- 1) Saúde das rotinas (sem detalhes) ----------
create or replace function public.rotina_saude(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(s.tarefa, jsonb_build_object('ok', s.ok, 'horas', floor(extract(epoch from now() - s.em) / 3600)::int))
      from private.rotina_status s
     where s.tarefa in ('alertas', 'resumo', 'ebd', 'noticias', 'lgpd', 'pregacao', 'youtube', 'aovivo')), '{}'::jsonb);
end;
$$;
revoke all on function public.rotina_saude(text) from public, anon, authenticated, service_role;
grant execute on function public.rotina_saude(text) to anon, authenticated, service_role;

-- ---------- 2) Busca dos vídeos do YouTube anota como foi ----------
create or replace function public.youtube_registrar(p_ok boolean, p_detalhe text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.rotina_status as s (tarefa, ok, detalhe, em, falhas)
  values ('youtube', coalesce(p_ok, false), left(coalesce(p_detalhe, ''), 500), now(),
          case when coalesce(p_ok, false) then 0 else 1 end)
  on conflict (tarefa) do update
    set ok = excluded.ok,
        detalhe = excluded.detalhe,
        em = excluded.em,
        falhas = case when excluded.ok then 0 else s.falhas + 1 end;
end;
$$;
revoke all on function public.youtube_registrar(boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.youtube_registrar(boolean, text) to service_role;

-- ---------- 3) Tudo o que o resumo e os alertas precisam ----------
create or replace function public.rotina_painel(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  hoje    date := (now() at time zone 'America/Sao_Paulo')::date;
  domingo date := hoje + ((7 - extract(dow from hoje)::int) % 7); -- hoje, se for domingo
begin
  if not private.rotina_key_ok(p_key) then
    raise exception 'ROTINA_CHAVE' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'hoje', hoje,
    'domingo', domingo,

    -- Eventos ativos dos próximos 7 dias
    'eventos', coalesce((
      select jsonb_agg(jsonb_build_object('nome', e.name, 'data', e.date, 'hora', coalesce(e.time, ''), 'local', coalesce(e.location, ''))
                       order by e.date, e.time)
        from public.events e
       where e.active is not false and e.date between hoje and hoje + 7), '[]'::jsonb),

    -- Eventos futuros DESATIVADOS (ex.: criados pelo cartaz, esperando conferência)
    'eventos_rascunho', coalesce((
      select jsonb_agg(jsonb_build_object('nome', e.name, 'data', e.date) order by e.date)
        from public.events e
       where e.active is false and e.date >= hoje), '[]'::jsonb),

    -- Avisos que valem em algum dia desta semana
    'avisos', coalesce((
      select jsonb_agg(jsonb_build_object('texto', left(a.text, 200), 'ate', a.end_date) order by a.start_date nulls first)
        from public.announcements a
       where (a.start_date is null or a.start_date <= hoje + 7)
         and (a.end_date is null or a.end_date >= hoje)), '[]'::jsonb),

    -- Biblioteca: atrasados, vencendo nos próximos 7 dias e pedidos novos
    'livros_atrasados', coalesce((
      select jsonb_agg(jsonb_build_object('livro', b.title, 'leitor', r.name, 'telefone', r.phone, 'vence', l.due_on) order by l.due_on)
        from public.library_loans l
        join public.library_books b on b.id = l.book_id
        join public.library_readers r on r.id = l.reader_id
       where l.returned_on is null and l.due_on < hoje), '[]'::jsonb),
    'livros_vencendo', coalesce((
      select jsonb_agg(jsonb_build_object('livro', b.title, 'leitor', r.name, 'telefone', r.phone, 'vence', l.due_on) order by l.due_on)
        from public.library_loans l
        join public.library_books b on b.id = l.book_id
        join public.library_readers r on r.id = l.reader_id
       where l.returned_on is null and l.due_on between hoje and hoje + 7), '[]'::jsonb),
    'pedidos_biblioteca', coalesce((
      select jsonb_agg(jsonb_build_object('livro', b.title, 'nome', q.name, 'tipo', q.kind, 'em', q.created_at) order by q.created_at)
        from public.library_requests q
        join public.library_books b on b.id = q.book_id
       where q.status = 'novo'), '[]'::jsonb),

    -- Notícias da sede esperando a equipe decidir
    'sugestoes_sede', coalesce((
      select jsonb_agg(jsonb_build_object('titulo', n.title, 'data', n.published_at::date) order by n.published_at desc)
        from public.news n
       where n.source_id is not null and not n.published and not n.dismissed), '[]'::jsonb),

    -- Lições da EBD do próximo domingo (revistas visíveis)
    'ebd', coalesce((
      select jsonb_agg(jsonb_build_object(
               'revista', q.magazine, 'numero', l.number, 'titulo', l.title, 'data', l.lesson_date,
               'publicada', l.status = 'publicado' and (l.publish_at is null or l.publish_at <= (l.lesson_date + 1)::timestamptz),
               'conteudo', l.golden_ref <> '' or l.summary <> '' or l.key_idea <> '')
             order by q.magazine)
        from public.ebd_lessons l
        join public.ebd_quarters q on q.id = l.quarter_id
       where q.visible and l.lesson_date = domingo), '[]'::jsonb),
    -- revistas visíveis cujo trimestre cobre o domingo (para notar lição que nem existe)
    'ebd_revistas', coalesce((
      select jsonb_agg(distinct q.magazine)
        from public.ebd_quarters q
       where q.visible and domingo between q.start_date and q.start_date + (q.lesson_count * 7)), '[]'::jsonb),
    -- revistas da importação automática (painel → EBD) sem trimestre que cubra o domingo:
    -- a virada do trimestre não importou (AUD-24). Trimestre feito à mão, sem revista
    -- marcada, também conta como coberto.
    'ebd_sem_trimestre', coalesce((
      select jsonb_agg(m.slug order by m.slug)
        from public.settings st
        cross join lateral jsonb_array_elements_text(
               case when jsonb_typeof(st.data->'ebdSync'->'magazines') = 'array'
                         and jsonb_array_length(st.data->'ebdSync'->'magazines') > 0
                    then st.data->'ebdSync'->'magazines' else '["adultos"]'::jsonb end) as m(slug)
       where st.id = 'main'
         and coalesce(st.data->'ebdSync'->>'enabled', 'true') <> 'false'
         and not exists (select 1 from public.ebd_quarters q
                          where (q.magazine_slug = m.slug or q.magazine_slug is null)
                            and domingo between q.start_date and q.start_date + (q.lesson_count * 7))), '[]'::jsonb),

    -- Pregações esperando a equipe: conferir, com erro ou em rascunho no podcast (AUD-26)
    'pregacoes_esperando', coalesce((
      select jsonb_agg(jsonb_build_object('titulo', x.titulo, 'culto_em', x.culto_em, 'situacao', x.situacao) order by x.culto_em nulls last)
        from (select p.titulo, p.culto_em,
                     case when p.status = 'conferir' then 'conferir' when p.status = 'erro' then 'erro' else 'rascunho' end as situacao
                from public.pregacoes p
                left join public.podcasts e on e.id = p.episodio
               where p.status in ('conferir', 'erro') or (p.status = 'pronta' and e.status = 'Rascunho')
               order by p.culto_em desc nulls last
               limit 10) x), '[]'::jsonb),

    -- Último vídeo que chegou sozinho do YouTube
    'ultimo_video', (select max(v.created_at) from public.videos v where v.source = 'auto'),

    -- Como as rotinas automáticas foram
    'rotinas', coalesce((
      select jsonb_object_agg(s.tarefa, jsonb_build_object('ok', s.ok, 'detalhe', s.detalhe, 'em', s.em, 'falhas', s.falhas))
        from private.rotina_status s), '{}'::jsonb)
  );
end;
$$;
revoke all on function public.rotina_painel(text) from public, anon, authenticated, service_role;
grant execute on function public.rotina_painel(text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: saúde das rotinas = true · registro do YouTube = true · painel com pregações e EBD = true
select 'saúde das rotinas' as item, (to_regprocedure('public.rotina_saude(text)') is not null)::text as valor
union all
select 'registro do YouTube', (to_regprocedure('public.youtube_registrar(boolean,text)') is not null)::text
union all
select 'painel com pregações e EBD',
       ((select prosrc from pg_proc where oid = 'public.rotina_painel(text)'::regprocedure) like '%pregacoes_esperando%ebd_sem_trimestre%'
        or (select prosrc from pg_proc where oid = 'public.rotina_painel(text)'::regprocedure) like '%ebd_sem_trimestre%pregacoes_esperando%')::text;
