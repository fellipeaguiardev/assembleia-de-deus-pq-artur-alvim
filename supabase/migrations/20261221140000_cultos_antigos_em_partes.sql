-- ============================================================
-- Cultos antigos que foram divididos (a live caiu): juntar em partes (Fase 2)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261221120000_culto_em_partes.sql. Pode rodar de novo: na segunda vez
-- não muda nada.
--
-- Horário e duração lidos no YouTube (yt-dlp, 21/12/2026) e a mesma regra do
-- programa da pregação: a live que começou até 60 min depois do fim da
-- anterior, no mesmo dia, é a próxima parte do culto. 6 cultos, 14 lives.
-- Ficam como juntados automaticamente (culto_manual = false): a equipe pode
-- separar ou mudar a ordem no painel (aba Vídeos).
-- Não mexe em culto que alguém já juntou ou separou no painel, nem em vídeo
-- que não existe neste banco (num banco novo, não faz nada).
-- ============================================================

do $$
declare
  t text;
  g text[];
  v_culto uuid;
begin
  -- 1) horário e duração de cada live (só grava o que mudou)
  update public.videos v
     set inicio_em = h.inicio_em::timestamptz, duracao = h.duracao
    from (values
    ('5z8WUh4pgHI', '2026-09-13T20:34:13Z', 4333),
    ('94q-d2GKV6s', '2026-09-13T21:53:01Z', 5980),
    ('mHKDPJpjGBk', '2026-09-20T11:51:30Z', 10243),
    ('gwUIw9BZJGI', '2026-09-20T20:39:38Z', 13192),
    ('PZ6eBjUh9LI', '2026-09-24T22:48:12Z', 638),
    ('RgoArAjQcb8', '2026-09-24T23:01:26Z', 4077),
    ('6b0NVHT8PvI', '2026-10-06T22:51:08Z', 2412),
    ('LSWLnkD5-4A', '2026-10-06T23:33:44Z', 2224),
    ('II597-rqLoA', '2026-10-18T11:40:35Z', 9098),
    ('YIn4NegeOXg', '2026-10-18T20:38:22Z', 9583),
    ('HYymAK-f9-c', '2026-11-01T20:40:29Z', 2016),
    ('xSArM4ue5Mk', '2026-11-01T21:18:28Z', 2080),
    ('CVr-zuvT1_4', '2026-11-01T22:12:19Z', 6155),
    ('QtMcDmhVtmM', '2026-11-15T11:53:56Z', 9041),
    ('j9X2DwaxnwE', '2026-11-15T20:45:54Z', 9121),
    ('Mj3xEtBfgHw', '2026-11-22T20:43:43Z', 5150),
    ('HRHSC_9eY1E', '2026-11-22T22:12:55Z', 4084),
    ('PCCzBn90RMk', '2026-12-13T20:44:19Z', 5669),
    ('j6URM09GBEY', '2026-12-13T22:24:09Z', 656),
    ('w2W1-bAcTuE', '2026-12-13T22:41:01Z', 350),
    ('bw9YJgE7hVI', '2026-12-20T11:56:54Z', 10289)
    ) as h(video, inicio_em, duracao)
   where v.youtube_id = h.video
     and (v.inicio_em is distinct from h.inicio_em::timestamptz or v.duracao is distinct from h.duracao);

  -- 2) os cultos em partes, em ordem
  foreach t in array array[
    -- 13/09/2026: 17:34–18:46 · 18:53–20:32
    '5z8WUh4pgHI,94q-d2GKV6s',
    -- 24/09/2026: 19:48–19:58 · 20:01–21:09
    'PZ6eBjUh9LI,RgoArAjQcb8',
    -- 06/10/2026: 19:51–20:31 · 20:33–21:10
    '6b0NVHT8PvI,LSWLnkD5-4A',
    -- 01/11/2026: 17:40–18:14 · 18:18–18:53 · 19:12–20:54
    'HYymAK-f9-c,xSArM4ue5Mk,CVr-zuvT1_4',
    -- 22/11/2026: 17:43–19:09 · 19:12–20:20
    'Mj3xEtBfgHw,HRHSC_9eY1E',
    -- 13/12/2026: 17:44–19:18 · 19:24–19:35 · 19:41–19:46
    'PCCzBn90RMk,j6URM09GBEY,w2W1-bAcTuE'
  ] loop
    g := string_to_array(t, ',');
    -- todas as lives existem e nenhuma foi juntada/separada antes
    if (select count(*) from public.videos where youtube_id = any(g)) = cardinality(g)
       and not exists (select 1 from public.videos where youtube_id = any(g) and (culto is not null or culto_manual)) then
      v_culto := gen_random_uuid();
      update public.videos v set culto = v_culto, parte = u.n
        from unnest(g) with ordinality u(x, n)
       where v.youtube_id = u.x;
    end if;
  end loop;
end $$;

-- ---------- Conferir ----------
-- Esperado: cultos em partes = 6 (ou mais, se alguém já juntou outros no painel) · lives em partes = 14 (idem)
--           · lives com horário = 21 (ou mais)
select 'cultos em partes' as item, (select count(distinct culto) from public.videos where culto is not null)::text as valor
union all
select 'lives em partes', (select count(*) from public.videos where culto is not null)::text
union all
select 'lives com horário', (select count(*) from public.videos where inicio_em is not null)::text;
