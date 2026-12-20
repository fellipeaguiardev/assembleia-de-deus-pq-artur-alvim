// ============================================================
// Fotos do painel: reduzidas a 1600 px no lado maior antes do envio (AUD-45).
// Só testa a redução no navegador; nada é enviado.
// ============================================================
import { test, expect } from "@playwright/test";

test("reduzirParaEnvio: foto grande encolhe, pequena e GIF ficam como estão", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("intro-vista", "1"));
  await page.goto("/cultos");
  await page.waitForFunction(() => typeof reduzirParaEnvio === "function");
  const r = await page.evaluate(async () => {
    // Foto "de celular": ruído para o arquivo não comprimir a quase nada.
    const arquivo = async (w, h, tipo, nome) => {
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d");
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < img.data.length; i++) img.data[i] = (Math.random() * 256) | 0;
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise((ok) => cv.toBlob(ok, tipo, 0.95));
      return new File([blob], nome, { type: tipo });
    };
    const medir = async (f) => {
      const b = await createImageBitmap(f);
      return { w: b.width, h: b.height, tipo: f.type, nome: f.name };
    };
    const jpg = await arquivo(3000, 2000, "image/jpeg", "culto.JPEG");
    const png = await arquivo(1200, 2400, "image/png", "logo.png");
    const peq = await arquivo(800, 600, "image/jpeg", "pequena.jpg");
    const gif = new File([jpg], "anim.gif", { type: "image/gif" });
    const rj = await reduzirParaEnvio(jpg);
    const rp = await reduzirParaEnvio(png);
    return {
      jpg: { ...(await medir(rj)), menor: rj.size < jpg.size },
      png: { ...(await medir(rp)), menor: rp.size < png.size },
      pequenaIgual: (await reduzirParaEnvio(peq)) === peq,
      gifIgual: (await reduzirParaEnvio(gif)) === gif,
    };
  });
  expect(r.jpg).toEqual({ w: 1600, h: 1067, tipo: "image/jpeg", nome: "culto.jpg", menor: true });
  expect(r.png).toEqual({ w: 800, h: 1600, tipo: "image/png", nome: "logo.png", menor: true });
  expect(r.pequenaIgual).toBe(true);
  expect(r.gifIgual).toBe(true);
});
