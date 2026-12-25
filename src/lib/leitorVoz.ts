// Transcrição da fala dentro do próprio aparelho, num Web Worker. O áudio nunca
// é enviado nem guardado.
let worker: Worker | undefined, ultimo = 0, carregado = false, casaAtual: string[] | undefined;
let folga: ReturnType<typeof setTimeout> | undefined;
/** Palavras do que foi ouvido por último que ficaram em dúvida. */
export const duvidasDaVoz = new Set<string>();
const espera = new Map<number, { ok: (t: string) => void; erro: (e: Error) => void }>();
let aoBaixar: ((p: number) => void) | undefined;

function derrubar(motivo: string) {
  worker?.terminate(); worker = undefined; carregado = false;
  const todos = [...espera.values()];
  espera.clear();
  todos.forEach(e => e.erro(new Error(motivo)));
}

function pedir(m: { pcm?: Float32Array; taxa?: number }): Promise<string> {
  const nasceu = !worker;
  if (!worker) {
    worker = new Worker(new URL("./voz.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.baixando !== undefined) { aoBaixar?.(data.baixando); return; }
      const e = espera.get(data.id);
      espera.delete(data.id);
      if (data.erro) e?.erro(new Error(data.erro)); else {
        carregado = true;
        // A fala é relida enquanto cresce: a leitura mais nova decide.
        for (const w of String(data.texto).split(" ")) if (data.duvidas.includes(w)) duvidasDaVoz.add(w); else duvidasDaVoz.delete(w);
        e?.ok(data.texto);
      }
    };
    worker.onerror = ev => derrubar(ev.message || "leitor de voz não abriu");
  }
  const id = ++ultimo;
  // Devolve a memória do aparelho depois de um tempo sem ditar.
  clearTimeout(folga);
  folga = setTimeout(() => { if (!espera.size) derrubar("ocioso"); }, 180_000);
  return new Promise((ok, erro) => {
    // Depois de carregado, 20 s sem resposta é worker morto (o iPhone faz isso ao
    // suspender o app): derruba, e o próximo pedido nasce num novo.
    const prazo = carregado ? setTimeout(() => derrubar("leitor de voz parou"), 20_000) : undefined;
    espera.set(id, { ok: t => { clearTimeout(prazo); ok(t); }, erro: e => { clearTimeout(prazo); erro(e); } });
    worker!.postMessage({ id, ...m, casa: nasceu ? casaAtual ?? [] : undefined }, m.pcm ? [m.pcm.buffer] : []);
  });
}

/** Carrega o modelo (24 MB só na primeira vez). `casa`: nomes já usados neste app. */
export function prepararVoz(casa: string[], passo: (p: number) => void): Promise<unknown> {
  casaAtual = casa; aoBaixar = passo;
  return pedir({});
}
export const transcrever = (pcm: Float32Array, taxa: number) => pedir({ pcm, taxa });
