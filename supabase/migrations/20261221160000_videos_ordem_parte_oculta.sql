-- ============================================================
-- Painel → Vídeos: "↑ Antes / ↓ Depois" com uma parte oculta
-- ------------------------------------------------------------
-- O painel só carrega os vídeos visíveis, mas videos_ordem exigia a lista
-- de TODAS as lives do culto. Com uma parte oculta (ex.: uma live curta de
-- teste), as setas sempre davam "A lista de partes mudou".
-- Agora a lista precisa ter todas as partes visíveis (pode ter as ocultas
-- também, como antes). As ocultas que não vieram na lista vão para o fim,
-- na ordem em que estavam.
-- Achado N-03 / R5-02 da 2ª auditoria (Fase 3).
-- Pode rodar de novo: na segunda vez não muda nada.
-- ============================================================

-- p_ids: as partes do culto na ordem nova (no mínimo todas as visíveis).
create or replace function public.videos_ordem(p_culto uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int := coalesce(cardinality(p_ids), 0);
begin
  if not public.is_site_admin() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if p_culto is null or v_n = 0
     -- sem repetida
     or v_n <> (select count(distinct x) from unnest(p_ids) x)
     -- todas são deste culto
     or v_n <> (select count(*) from public.videos where culto = p_culto and id = any(p_ids))
     -- nenhuma parte visível ficou de fora
     or exists (select 1 from public.videos
                 where culto = p_culto and hidden is not true and not (id = any(p_ids))) then
    raise exception 'VIDEOS_ORDEM';
  end if;
  update public.videos v
     set parte = u.n, culto_manual = true
    from unnest(p_ids) with ordinality u(id, n)
   where v.id = u.id and v.culto = p_culto;
  -- ocultas que não vieram na lista: depois das outras, na ordem em que estavam
  update public.videos v
     set parte = v_n + o.k, culto_manual = true
    from (select id, row_number() over (order by parte, coalesce(inicio_em, created_at), id) as k
            from public.videos
           where culto = p_culto and not (id = any(p_ids))) o
   where v.id = o.id;
end;
$$;
revoke all on function public.videos_ordem(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.videos_ordem(uuid, uuid[]) to authenticated;

-- ---------- Conferir ----------
-- Esperado: setas aceitam parte oculta = true · painel usa as setas = true · visitante usa as setas = false
select 'setas aceitam parte oculta' as item,
       (position('hidden is not true' in prosrc) > 0)::text as valor
  from pg_proc where oid = 'public.videos_ordem(uuid, uuid[])'::regprocedure
union all
select 'painel usa as setas', has_function_privilege('authenticated', 'public.videos_ordem(uuid, uuid[])', 'execute')::text
union all
select 'visitante usa as setas', has_function_privilege('anon', 'public.videos_ordem(uuid, uuid[])', 'execute')::text;
