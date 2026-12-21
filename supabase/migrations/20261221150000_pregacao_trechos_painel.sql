-- ============================================================
-- Painel volta a gravar em public.pregacoes
-- ------------------------------------------------------------
-- A regra pregacoes_trechos_check (20261221130000_pregacao_trechos.sql)
-- chama private.pregacao_trechos_ok em TODA gravação na tabela, com a
-- permissão de quem grava. Aquela migration tirou o EXECUTE de
-- authenticated, e o painel (admin logado) parou de gravar: "Gerar o
-- áudio", "Salvar", "Não publicar" e a limpeza dos MP3 trocados davam
-- "permission denied for function pregacao_trechos_ok". O programa do PC
-- não foi afetado (grava por funções security definer).
-- A função só confere o formato dos trechos (immutable, sem efeito
-- colateral); o visitante (anon) continua sem acesso.
-- Achado R8-01 / R2-01 da 2ª auditoria (Fase 3).
-- Pode rodar de novo: na segunda vez não muda nada.
-- ============================================================

grant execute on function private.pregacao_trechos_ok(jsonb) to authenticated, service_role;

-- ---------- Conferir ----------
-- Esperado: painel confere os trechos = true · visitante confere os trechos = false
select 'painel confere os trechos' as item, has_function_privilege('authenticated', 'private.pregacao_trechos_ok(jsonb)', 'execute')::text as valor
union all
select 'visitante confere os trechos', has_function_privilege('anon', 'private.pregacao_trechos_ok(jsonb)', 'execute')::text;
