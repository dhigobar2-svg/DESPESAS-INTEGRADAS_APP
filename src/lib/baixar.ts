/** Baixa um arquivo dos leitores contando o progresso; abre o .gz se preciso. */
export async function baixar(caminho: string, passo: (n: number) => void): Promise<ArrayBuffer> {
  const r = await fetch(caminho);
  if (!r.ok || !r.body) throw new Error(`leitor: ${caminho} ${r.status}`);
  const conta = new TransformStream<Uint8Array, Uint8Array>({
    transform(c, ctl) { passo(c.byteLength); ctl.enqueue(c); },
  });
  const b = await new Response(r.body.pipeThrough(conta)).arrayBuffer();
  // Pelo conteúdo, não pelo nome: há servidor que já entrega o .gz aberto.
  const [m, n] = new Uint8Array(b, 0, 2);
  return m === 0x1f && n === 0x8b
    ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : b;
}
