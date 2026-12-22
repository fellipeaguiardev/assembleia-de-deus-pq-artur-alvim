// ============================================================
// Banco local para testes: Postgres em Node (PGlite), sem Docker e sem
// rede. Roda as "cascas" do Supabase (tests/banco/supabase-cascas.sql:
// papéis anon/authenticated, auth.uid, storage, pg_cron e pg_net) e
// depois o baseline + as migrations de supabase/migrations, na ordem.
// Nunca encosta na produção.
// ============================================================
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS = path.resolve(AQUI, "../../supabase/migrations");
export const listarMigrations = () => fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();

// O PGlite não tem pg_cron nem pg_net (as cascas fazem o papel deles).
export const preparar = (sql) =>
  sql
    .replace(/create extension if not exists pg_cron[^;]*;/gi, "-- pg_cron: casca de teste")
    .replace(/create extension if not exists pg_net[^;]*;/gi, "-- pg_net: casca de teste")
    .replace(/create extension if not exists pgcrypto[^;]*;/gi, "-- pgcrypto: já instalado em extensions");

export async function rodarArquivo(db, arquivo) {
  try {
    return await db.exec(preparar(fs.readFileSync(path.join(MIGRATIONS, arquivo), "utf8")));
  } catch (e) {
    throw new Error(`${arquivo}: ${e.message}`);
  }
}

// Banco novo com tudo até (e inclusive) `ate`; sem `ate`, todas as migrations.
export async function montarBanco({ ate = null } = {}) {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(AQUI, "supabase-cascas.sql"), "utf8"));
  // Igual ao Supabase: pgcrypto no schema "extensions" (as funções chamam extensions.hmac etc.)
  await db.exec("create extension if not exists pgcrypto with schema extensions;");
  for (const f of listarMigrations()) {
    if (ate && f > ate) break;
    await rodarArquivo(db, f);
  }
  return db;
}

// "Foto" do que importa no banco: funções, regras (RLS), permissões, agendamentos,
// colunas e os dados das tabelas pequenas de configuração. Duas fotos iguais =
// rodar a migration de novo não mudou nada.
export async function foto(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return JSON.stringify({
    funcoes: await q(`select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) args, md5(p.prosrc) src, p.proacl::text acl, p.prosecdef def, p.proconfig::text cfg
                        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname in ('public','private') order by 1,2,3`),
    regras: await q(`select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies order by 1,2,3`),
    permissoes: await q(`select table_schema, table_name, grantee, privilege_type from information_schema.role_table_grants
                          where table_schema in ('public','private','storage') order by 1,2,3,4`),
    rls: await q(`select n.nspname, c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where c.relkind = 'r' and n.nspname in ('public','private') order by 1,2`),
    colunas: await q(`select table_schema, table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
                       where table_schema in ('public','private') order by 1,2,3`),
    gatilhos: await q(`select event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation from information_schema.triggers order by 1,2,3,5`),
    agendamentos: await q(`select jobname, schedule, md5(command) cmd from cron.job order by 1`),
    indices: await q(`select schemaname, tablename, indexname, indexdef from pg_indexes where schemaname in ('public','private') order by 1,2,3`),
  });
}

// Entra no painel como a equipe entra de verdade (N-36): conta em auth.users e em
// admins, pedido liberado pelo "É você?" do e-mail, sessão no JWT e o papel
// authenticated, com o portão de verdade (is_site_admin). Assim um teste pega
// o que o dono do banco não pega, como a falta de permissão do N-01.
// Devolve sair(), que volta ao dono do banco.
export async function entrarNoPainel(db, { papel = "total" } = {}) {
  const hex = (t) => createHash("sha256").update(t).digest("hex");
  const [uid, sessao, token, chave] = [randomUUID(), randomUUID(), randomUUID(), randomBytes(32).toString("hex")];
  await db.query("insert into private.admin_access_key (id, key_hash) values (1, $1) on conflict (id) do update set key_hash = excluded.key_hash", [hex(chave)]);
  await db.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())", [uid, `painel-${uid.slice(0, 8)}@exemplo.invalid`]);
  await db.query("insert into public.admins (user_id, papel) values ($1, $2)", [uid, papel]);
  await db.query("select public.admin_access_request($1, $2, $3, $4, '{}'::jsonb)", [chave, uid, sessao, hex(token)]);
  const d = (await db.query("select public.admin_access_decide($1, $2, true) r", [chave, hex(token)])).rows[0].r;
  if (d?.status !== "permitido") throw new Error("entrarNoPainel: a liberação não passou");
  await db.query("select set_config('teste.uid', $1, false), set_config('teste.jwt', $2, false)", [uid, JSON.stringify({ session_id: sessao })]);
  await db.exec("set role authenticated;");
  return async function sair() {
    await db.exec("reset role;");
    await db.query("select set_config('teste.uid', '', false), set_config('teste.jwt', '', false)");
  };
}
