// ============================================================
// GET /api/capa-livro/<id do livro>-<versão>.jpg
// ------------------------------------------------------------
// Capa de livro que veio da antiga planilha da biblioteca (guardada no
// banco, tabela library_covers; a sincronização foi desligada em 07/12/2026). Só de livro visível.
// A versão no nome muda quando a capa muda, então pode ficar em cache.
// O site mostra pelo redutor de imagens da Vercel (vercel.json → images).
// ============================================================
import { rpc } from "../_lib/fonte.mjs";

const notFound = () => new Response("Capa não encontrada", { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
// Endereço que o site não gera: recusa guardada na CDN, sem consultar o banco.
const recusa = () => new Response("Capa não encontrada", { status: 404, headers: { "Cache-Control": "public, max-age=300, s-maxage=86400" } });

// Só o endereço que o banco grava em cover_url (library_set_cover): o id do livro,
// "-" e a data com 14 dígitos (AAAAMMDDHHMMSS), sem nada depois do "?". Antes,
// qualquer sufixo ou "?x=" virava um endereço novo na CDN e cada um buscava até
// 600 KB no banco (N-09).
const CAPA = /^\/api\/capa-livro\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-\d{14}\.jpg$/;

export async function GET(request) {
  const url = new URL(request.url);
  const m = url.search ? null : CAPA.exec(url.pathname);
  if (!m) return recusa();
  let rows;
  try {
    rows = await rpc("library_cover", { p_book: m[1] });
  } catch (e) {
    console.error("capa-livro:", e.message);
    return new Response("Indisponível", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const c = Array.isArray(rows) ? rows[0] : null;
  if (!c?.data) return notFound();
  return new Response(Buffer.from(c.data, "base64"), {
    headers: { "Content-Type": c.mime, "Cache-Control": "public, max-age=604800, s-maxage=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  });
}
