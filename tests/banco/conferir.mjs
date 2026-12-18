// Mostra o resultado do bloco "Conferir" de uma migration, no banco local.
// Uso: node tests/banco/conferir.mjs 20261218100000_planilha_biblioteca_remover.sql
import { montarBanco, rodarArquivo } from "./montar.mjs";

const arquivo = process.argv[2];
if (!arquivo) throw new Error("diga o arquivo da migration");
const db = await montarBanco();
const res = await rodarArquivo(db, arquivo); // roda de novo: o último resultado é o "Conferir"
console.table(res.at(-1)?.rows || []);
await db.close();
