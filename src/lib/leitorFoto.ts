// Leitura de texto de foto/print, dentro do próprio aparelho (Tesseract servido
// por /ocr). A imagem nunca é enviada nem guardada.

/** Reduz, passa para cinza e inverte prints em modo escuro — o OCR agradece. */
async function preparar(arquivo: Blob): Promise<HTMLCanvasElement> {
  const img = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
  const lado = Math.max(img.width, img.height);
  const escala = lado > 2200 ? 2200 / lado : img.width < 900 ? Math.min(2, 2200 / lado) : 1;
  const c = document.createElement("canvas");
  c.width  = Math.round(img.width * escala);
  c.height = Math.round(img.height * escala);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const d = g.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  let soma = 0;
  for (let i = 0; i < p.length; i += 4) {
    const y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    p[i] = p[i + 1] = p[i + 2] = y; soma += y;
  }
  if (soma / (p.length / 4) < 110) for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - p[i];
  g.putImageData(d, 0, 0);
  return c;
}

export async function lerFotos(arquivos: Blob[], progresso: (p: number) => void): Promise<string[]> {
  const { createWorker, PSM } = await import("tesseract.js");
  let feitas = 0;
  const worker = await createWorker("por", 1, {
    workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", workerBlobURL: false,
    logger: m => { if (m.status === "recognizing text") progresso((feitas + m.progress) / arquivos.length); },
  });
  try {
    // Bloco único: mantém "Valor ....... R$ 52,90" na mesma linha.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const textos: string[] = [];
    for (const a of arquivos) {
      textos.push((await worker.recognize(await preparar(a))).data.text);
      feitas++;
    }
    return textos;
  } finally { await worker.terminate(); }
}
