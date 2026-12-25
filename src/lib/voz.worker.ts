import * as ort from "onnxruntime-web/wasm";
import { baixar } from "./baixar";
import { decodificar, montarLexico, type Lexico } from "./decodificar";
import { espectro, para16k } from "./som";

type Pedido = { id: number; pcm?: Float32Array; taxa?: number; casa?: string[] };
const manda = (m: object) => (self as unknown as Worker).postMessage(m);
const TOTAL = 28e6;

let pronto: Promise<{ s: ort.InferenceSession; simbolos: string[]; lingua: string[] }> | undefined;
function carregar() {
  let lido = 0;
  const passo = (n: number) => { lido += n; manda({ baixando: Math.min(1, lido / TOTAL) }); };
  const texto = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`voz: ${u} ${r.status}`); return r.text(); };
  return pronto ??= (async () => {
    const [wasm, modelo, simbolos, lingua] = await Promise.all([
      baixar("/ocr/motor-1.wasm.gz", passo), baixar("/voz/voz-1.onnx.gz", passo),
      texto("/voz/simbolos-1.json"), texto("/voz/lingua-1.txt"),
    ]);
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = "error";
    const s = await ort.InferenceSession.create(modelo, { executionProviders: ["wasm"], logSeverityLevel: 3 });
    return { s, simbolos: JSON.parse(simbolos) as string[], lingua: lingua.trim().split(/\s+/) };
  })().catch(e => { pronto = undefined; throw e; });
}

let lexico: Lexico | undefined, fila = Promise.resolve();
self.onmessage = (e: MessageEvent<Pedido>) => {
  const { id, pcm, taxa = 16000, casa } = e.data;
  fila = fila.then(async () => {
    try {
      const m = await carregar();
      if (casa || !lexico) lexico = montarLexico(m.lingua, casa);
      let fala = { texto: "", duvidas: [] as string[] };
      if (pcm?.length) {
        const { dados, quadros } = espectro(para16k(pcm, taxa));
        const r = await m.s.run({
          audio_signal: new ort.Tensor("float32", dados, [1, 80, quadros]),
          length: new ort.Tensor("int64", BigInt64Array.of(BigInt(quadros)), [1]),
        });
        fala = decodificar(r[m.s.outputNames[0]].data as Float32Array, m.simbolos, lexico);
      }
      manda({ id, ...fala });
    } catch (err) { manda({ id, erro: String(err) }); }
  });
};
