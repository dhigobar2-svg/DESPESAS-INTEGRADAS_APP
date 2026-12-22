// Leitura de texto de foto/print, dentro do próprio aparelho. A imagem nunca é
// enviada nem guardada: o leitor (servido por /ocr) roda num Web Worker.
import type { Linha } from "./ocr";

let worker: Worker | undefined, ultimo = 0;
const espera = new Map<number, { ok: (l: Linha[]) => void; erro: (e: Error) => void; passo: (p: number) => void }>();
let aoBaixar: ((p: number) => void) | undefined;

function pedir(img: object | undefined, passo: (p: number) => void, transferir: Transferable[] = []): Promise<Linha[]> {
  if (!worker) {
    worker = new Worker(new URL("./ocr.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.baixando !== undefined) { aoBaixar?.(data.baixando); return; }
      const e = espera.get(data.id);
      if (data.progresso !== undefined) { e?.passo(data.progresso); return; }
      espera.delete(data.id);
      if (data.erro) e?.erro(new Error(data.erro)); else e?.ok(data.linhas);
    };
    worker.onerror = ev => {
      espera.forEach(e => e.erro(new Error(ev.message || "leitor não abriu")));
      espera.clear(); worker?.terminate(); worker = undefined;
    };
  }
  const id = ++ultimo;
  return new Promise((ok, erro) => {
    espera.set(id, { ok, erro, passo });
    worker!.postMessage({ id, img }, transferir);
  });
}

/** Adianta o leitor enquanto a pessoa ainda está enquadrando a foto. */
export const aquecer = () => { pedir(undefined, () => {}).catch(() => {}); };

/** Abre a foto já na orientação certa (EXIF) e no tamanho que o leitor aproveita. */
async function abrir(arquivo: Blob) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const esc = Math.min(1, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * esc));
    c.height = Math.max(1, Math.round(img.naturalHeight * esc));
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const { data } = g.getImageData(0, 0, c.width, c.height);
    const r = { data, w: c.width, h: c.height };
    c.width = c.height = 0; // o Safari demora a devolver a memória do canvas
    return r;
  } finally { URL.revokeObjectURL(url); }
}

export async function lerFotos(arquivos: Blob[], progresso: (p: number, baixando?: boolean) => void): Promise<Linha[][]> {
  aoBaixar = p => progresso(p, true);
  try {
    const todas: Linha[][] = [];
    for (const [i, a] of arquivos.entries()) {
      const img = await abrir(a);
      todas.push(await pedir(img, p => progresso((i + p) / arquivos.length), [img.data.buffer]));
    }
    return todas;
  } finally { aoBaixar = undefined; }
}
