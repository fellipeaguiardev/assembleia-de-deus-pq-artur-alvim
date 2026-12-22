-- ============================================================
-- Pregação: resumo no episódio do podcast e lembrete de pregação parada
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261222100000_pregacao_regras.sql. Pode rodar de novo: na segunda vez não
-- muda nada. As pregações e os episódios que já existem continuam iguais
-- (resumo vazio).
--
-- 1. Resumo: o Gemini, na mesma leitura em que acha a pregação, devolve um
--    resumo curto, os versículos citados e perguntas para conversar em família.
--    Fica em pregacoes.resumo ({ texto, versiculos: [], perguntas: [] }), a
--    equipe confere e corrige no painel, e um gatilho copia para o episódio
--    (podcasts.resumo). Como o episódio novo nasce em rascunho, nada aparece no
--    site antes de a equipe publicar.
-- 2. Lembrete: rotina_pregacoes_paradas devolve as pregações esperando a equipe
--    (conferir, erro ou rascunho) com o link de cada uma, para o e-mail do
--    aviso diário (api/rotina/[tarefa].mjs). Só com a chave das rotinas.
-- ============================================================

-- ---------- 1) Resumo ----------
create or replace function private.pregacao_resumo_ok(r jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if r is null then return true; end if;
  if jsonb_typeof(r) <> 'object'
     or (r - 'texto' - 'versiculos' - 'perguntas') <> '{}'::jsonb
     or jsonb_typeof(r->'texto') is distinct from 'string'
     or char_length(r->>'texto') not between 1 and 1500
     or jsonb_typeof(r->'versiculos') is distinct from 'array'
     or jsonb_typeof(r->'perguntas') is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(r->'versiculos') > 8 or jsonb_array_length(r->'perguntas') > 5 then
    return false;
  end if;
  return not exists (select 1 from jsonb_array_elements(r->'versiculos') v
                      where jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') not between 1 and 60)
     and not exists (select 1 from jsonb_array_elements(r->'perguntas') q
                      where jsonb_typeof(q) <> 'string' or char_length(q #>> '{}') not between 1 and 240);
end;
$$;
revoke all on function private.pregacao_resumo_ok(jsonb) from public, anon, authenticated, service_role;
-- o painel grava como authenticated e a regra da tabela chama a função (lição do N-01)
grant execute on function private.pregacao_resumo_ok(jsonb) to authenticated, service_role;

alter table public.pregacoes add column if not exists resumo jsonb;
alter table public.podcasts add column if not exists resumo jsonb;
alter table public.pregacoes drop constraint if exists pregacoes_resumo_check;
alter table public.pregacoes add constraint pregacoes_resumo_check check (private.pregacao_resumo_ok(resumo));
alter table public.podcasts drop constraint if exists podcasts_resumo_check;
alter table public.podcasts add constraint podcasts_resumo_check check (private.pregacao_resumo_ok(resumo));

-- O resumo da pregação vai junto para o episódio (quando ele nasce e quando a equipe corrige).
create or replace function private.pregacao_resumo_no_episodio()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.episodio is not null then
    update public.podcasts set resumo = new.resumo
     where id = new.episodio and resumo is distinct from new.resumo;
  end if;
  return null;
end;
$$;
revoke all on function private.pregacao_resumo_no_episodio() from public, anon, authenticated, service_role;
drop trigger if exists pregacao_resumo_no_episodio on public.pregacoes;
create trigger pregacao_resumo_no_episodio
  after insert or update of resumo, episodio on public.pregacoes
  for each row execute function private.pregacao_resumo_no_episodio();

-- O programa grava o resumo logo depois de pregacao_salvar. Não troca um que já existe
-- (a equipe pode ter corrigido).
create or replace function public.pregacao_resumo_gravar(p_key text, p_video text, p_resumo jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.pregacao_exigir(p_key);
  if p_resumo is null or not private.pregacao_resumo_ok(p_resumo) then
    raise exception 'PREGACAO_RESUMO';
  end if;
  update public.pregacoes set resumo = p_resumo where video_id = p_video and resumo is null;
  return found;
end;
$$;
revoke all on function public.pregacao_resumo_gravar(text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.pregacao_resumo_gravar(text, text, jsonb) to anon, authenticated, service_role;

-- ---------- 2) Lembrete ----------
create or replace function public.rotina_pregacoes_paradas(p_key text)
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
    select jsonb_agg(jsonb_build_object('video_id', x.video_id, 'titulo', x.titulo, 'culto_em', x.culto_em,
                                        'situacao', x.situacao, 'desde', x.atualizado_em, 'episodio', x.episodio) order by x.atualizado_em)
      from (select p.video_id, p.titulo, p.culto_em, p.atualizado_em, coalesce(e.title, '') as episodio,
                   case when p.status = 'pronta' then 'rascunho' else p.status end as situacao
              from public.pregacoes p
              left join public.podcasts e on e.id = p.episodio
             where p.status in ('conferir', 'erro') or (p.status = 'pronta' and e.status = 'Rascunho')
             order by p.atualizado_em desc
             limit 20) x), '[]'::jsonb);
end;
$$;
revoke all on function public.rotina_pregacoes_paradas(text) from public, anon, authenticated, service_role;
grant execute on function public.rotina_pregacoes_paradas(text) to anon, authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: colunas do resumo = 2 · painel confere = true · gatilho = 1 · funções = 2
select 'colunas do resumo' as item,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('pregacoes', 'podcasts') and column_name = 'resumo')::text as valor
union all
select 'painel confere', has_function_privilege('authenticated', 'private.pregacao_resumo_ok(jsonb)', 'execute')::text
union all
select 'gatilho', (select count(*) from pg_trigger where tgname = 'pregacao_resumo_no_episodio' and not tgisinternal)::text
union all
select 'funções', (select count(*) from pg_proc where proname in ('pregacao_resumo_gravar', 'rotina_pregacoes_paradas'))::text;
