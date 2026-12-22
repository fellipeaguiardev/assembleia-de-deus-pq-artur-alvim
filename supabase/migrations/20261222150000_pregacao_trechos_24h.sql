-- ============================================================
-- Pregação: o tempo de cada trecho vai até 24 horas (2ª auditoria: N-55)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode, DEPOIS de
-- 20261222100000_pregacao_regras.sql. Pode rodar de novo: na segunda vez não
-- muda nada. Nada muda para a equipe.
--
-- O início e o fim de um trecho aceitavam até 99999 segundos (27 h), mas uma
-- live no banco tem no máximo 86400 (24 h, regra de videos.duracao). Agora os
-- dois limites são iguais, no banco, no painel e no programa do PC.
-- A função é a mesma de 20261222100000, só com esse limite.
-- ============================================================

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
    if jsonb_typeof(e->'inicio') is distinct from 'number' or coalesce(e->>'inicio', '') !~ '^\d{1,5}$'
       or (e->>'inicio')::int > 86400 then
      return false;
    end if;
    if e ? 'fim' and e->'fim' <> 'null'::jsonb
       and (jsonb_typeof(e->'fim') <> 'number' or e->>'fim' !~ '^\d{1,5}$' or (e->>'fim')::int <= (e->>'inicio')::int
            or (e->>'fim')::int > 86400) then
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

revoke all on function private.pregacao_trechos_ok(jsonb) from public, anon, authenticated, service_role;
-- o painel grava como authenticated e a regra da tabela chama a função (lição do N-01)
grant execute on function private.pregacao_trechos_ok(jsonb) to authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: aceita 24 h = true · recusa mais de 24 h = true · painel confere = true
--           · linhas antigas fora da regra = 0
select 'aceita 24 h' as item,
       private.pregacao_trechos_ok('[{"video":"AAAAAAAAAAA","inicio":0,"fim":86400}]'::jsonb)::text as valor
union all
select 'recusa mais de 24 h',
       (not private.pregacao_trechos_ok('[{"video":"AAAAAAAAAAA","inicio":0,"fim":86401}]'::jsonb)
        and not private.pregacao_trechos_ok('[{"video":"AAAAAAAAAAA","inicio":86401}]'::jsonb))::text
union all
select 'painel confere', has_function_privilege('authenticated', 'private.pregacao_trechos_ok(jsonb)', 'execute')::text
union all
select 'linhas antigas fora da regra', (select count(*) from public.pregacoes p where not private.pregacao_trechos_ok(p.trechos))::text;
