import * as ort from "onnxruntime-web/wasm";
import { baixar } from "./baixar";
import { lerImagem, type Imagem, type Modelo } from "./ocr";

// Um worker por sessão do app: o modelo carrega uma vez e as próximas fotos
// saem em segundos.
type Pedido = { id: number; img?: Imagem };
const manda = (m: object) => (self as unknown as Worker).postMessage(m);

let pronto: Promise<{ det: Modelo; rec: Modelo; letras: string[] }> | undefined;
const TOTAL = 17e6;
function carregar() {
  let lido = 0;
  const passo = (n: number) => { lido += n; manda({ baixando: Math.min(1, lido / TOTAL) }); };
  return pronto ??= (async () => {
    const [wasm, d, r, letras] = await Promise.all([
      baixar("/ocr/motor-1.wasm.gz", passo), baixar("/ocr/detector-1.onnx", passo), baixar("/ocr/letras-1.onnx", passo),
      fetch("/ocr/letras-1.json").then(x => x.json() as Promise<string[]>),
    ]);
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = "error";
    const modelo = async (b: ArrayBuffer): Promise<Modelo> => {
      const s = await ort.InferenceSession.create(b, { executionProviders: ["wasm"], logSeverityLevel: 3 });
      return async (dados, dims) => {
        const t = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", dados, dims) }))[s.outputNames[0]];
        return { data: t.data as Float32Array, dims: t.dims };
      };
    };
    const det = await modelo(d), rec = await modelo(r);
    return { det, rec, letras };
  })().catch(e => { pronto = undefined; throw e; });
}

let fila = Promise.resolve();
self.onmessage = (e: MessageEvent<Pedido>) => {
  const { id, img } = e.data;
  fila = fila.then(async () => {
    try {
      const m = await carregar();
      const linhas = img ? await lerImagem(img, m.det, m.rec, m.letras, p => manda({ id, progresso: p })) : [];
      manda({ id, linhas });
    } catch (err) { manda({ id, erro: String(err) }); }
  });
};
