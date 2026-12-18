-- ============================================================
-- Arrumação do banco: índices, travas simples e regras repetidas (AUD-121)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada. Não apaga tabela, coluna nem conteúdo do site.
--
-- 1. Índices que faltavam (o volume é pequeno; é só higiene):
--    eventos por data, vídeos da página pública, pedidos por leitor,
--    empréstimos por livro e pregação por episódio. Sai um índice repetido
--    das lições da EBD (a regra "uma lição por número" já tem o dela).
-- 2. Travas que o painel já respeita, agora também no banco:
--    aviso que termina antes de começar, número de episódio negativo,
--    pregação com tentativas negativas ou fim no segundo zero, e
--    "configurações" com uma linha só (id 'main').
--    Se algum dado antigo já quebra a trava, ela vale só para o que for
--    gravado daqui para a frente, e o "Conferir" mostra qual (valida = false).
-- 3. Evento sem "ativo" preenchido vira ativo (o visitante já o via assim)
--    e o campo passa a ser obrigatório: o site e o cartaz deixam de discordar.
-- 4. Regras de leitura em dobro (avisos, departamentos, fotos dos
--    departamentos, cultos e site_settings): fica uma só por tabela, com o
--    mesmo efeito (visitante e logado leem).
-- 5. Some a linha 'biblioteca' do quadro das rotinas (a rotina da planilha
--    acabou em 07/12; o alerta já a ignorava).
--
-- Ficam de propósito, para não apagar dado: a tabela site_settings e a
-- coluna donation_types.qr_image (sem uso no código). O site também deixa
-- de guardar a cópia dos tipos de doação nas configurações (js/core.js).
-- ============================================================

-- ---------- 1) Índices ----------
create index if not exists events_date_idx on public.events (date);
create index if not exists videos_publico_idx on public.videos (hidden, date desc, created_at desc);
create index if not exists library_requests_reader_idx on public.library_requests (reader_id);
create index if not exists library_loans_book_idx on public.library_loans (book_id);
create index if not exists pregacoes_episodio_idx on public.pregacoes (episodio);
drop index if exists public.ebd_lessons_quarter_idx; -- repete ebd_lessons_quarter_id_number_key

-- ---------- 2) Travas ----------
do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('public.announcements', 'announcements_datas_ok', 'check (start_date is null or end_date is null or start_date <= end_date)'),
      ('public.podcasts',      'podcasts_numero_ok',     'check (episode_number >= 0)'),
      ('public.pregacoes',     'pregacoes_tentativas_ok','check (tentativas >= 0)'),
      ('public.pregacoes',     'pregacoes_fim_ok',       'check (fim is null or fim > 0)'),
      ('public.settings',      'settings_linha_unica',   'check (id = ''main'')')
    ) v(tabela, nome, regra)
  loop
    if not exists (select 1 from pg_constraint where conrelid = c.tabela::regclass and conname = c.nome) then
      execute format('alter table %s add constraint %I %s not valid', c.tabela, c.nome, c.regra);
    end if;
    begin
      execute format('alter table %s validate constraint %I', c.tabela, c.nome);
    exception when check_violation then
      raise notice 'Trava % vale só para o que for gravado daqui para a frente: há dado antigo fora da regra.', c.nome;
    end;
  end loop;
end $$;

-- ---------- 3) Evento: "ativo" obrigatório ----------
update public.events set active = true where active is null;
alter table public.events alter column active set not null;

-- ---------- 4) Leituras em dobro ----------
drop policy if exists "Leitura pública announcements" on public.announcements;   -- fica "Public can read announcements"
drop policy if exists "Leitura pública ministries" on public.ministries;         -- fica "Public can read ministries"
drop policy if exists "Leitura pública services" on public.services;             -- fica "Public can read services"
drop policy if exists "Leitura pública site_settings" on public.site_settings;   -- fica "Public can read site settings"
drop policy if exists "Public can read ministry images" on public.ministry_images; -- fica "public can read ministry images"

-- ---------- 5) Rotina que não existe mais ----------
delete from private.rotina_status where tarefa = 'biblioteca';

-- ---------- Conferir ----------
-- Esperado: índices novos = 5 · índice repetido = 0 · travas = 5 (valida = true em todas,
-- ou false só onde houver dado antigo fora da regra) · eventos sem ativo = 0 ·
-- leituras públicas por tabela = 1 em cada · linha biblioteca = 0
select 'índices novos' as item,
       (select count(*) from pg_indexes where schemaname = 'public' and indexname in
          ('events_date_idx', 'videos_publico_idx', 'library_requests_reader_idx', 'library_loans_book_idx', 'pregacoes_episodio_idx'))::text as valor
union all
select 'índice repetido da EBD', (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'ebd_lessons_quarter_idx')::text
union all
select 'trava ' || conname || ' (valida)', convalidated::text
  from pg_constraint where conname in ('announcements_datas_ok', 'podcasts_numero_ok', 'pregacoes_tentativas_ok', 'pregacoes_fim_ok', 'settings_linha_unica')
union all
select 'eventos sem ativo', (select count(*) from public.events where active is null)::text
union all
select 'leituras públicas em ' || tablename, count(*)::text
  from pg_policies where schemaname = 'public' and cmd = 'SELECT'
   and tablename in ('announcements', 'ministries', 'ministry_images', 'services', 'site_settings')
   and qual = 'true'
 group by tablename
union all
select 'linha biblioteca nas rotinas', (select count(*) from private.rotina_status where tarefa = 'biblioteca')::text;
