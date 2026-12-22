// Cria a chave das notificações no celular e guarda direto na Vercel
// (PUSH_CHAVE_PRIVADA, produção). A chave não aparece na tela nem vai para arquivo.
//   node scripts/push-chave.mjs
// Rode UMA vez só: outra chave desliga todos os aparelhos já inscritos (por isso, se
// ela já existir, a Vercel recusa e nada muda). Depois, publique o site.
import { createECDH } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A Vercel CLI precisa saber o projeto: o mesmo arquivo que scripts/publicar.sh usa.
const projeto = fileURLToPath(new URL("./vercel-projeto.json", import.meta.url));
if (!existsSync(projeto)) {
  console.error("Falta scripts/vercel-projeto.json: rode antes  bash scripts/publicar.sh teste");
  process.exit(1);
}
const pasta = mkdtempSync(path.join(tmpdir(), "push-chave-"));
mkdirSync(path.join(pasta, ".vercel"));
copyFileSync(projeto, path.join(pasta, ".vercel", "project.json"));

const e = createECDH("prime256v1");
e.generateKeys();
// getPrivateKey() pode vir com menos de 32 bytes quando começa com zero
const d = Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32).toString("base64url");
const r = spawnSync("npx -y vercel@latest env add PUSH_CHAVE_PRIVADA production --sensitive", { cwd: pasta, input: d, shell: true, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
rmSync(pasta, { recursive: true, force: true });
const saida = `${r.stdout || ""}${r.stderr || ""}`.replaceAll(d, "***");
if (r.status === 0) console.log("Pronto! A chave das notificações está na Vercel. Agora publique o site.");
else if (/already exists|has already been added/i.test(saida)) console.log("A chave já existe na Vercel. Nada mudou: não precisa rodar de novo.");
else {
  console.error("Não deu para guardar a chave na Vercel:\n" + saida.trim().slice(-600));
  process.exit(1);
}
