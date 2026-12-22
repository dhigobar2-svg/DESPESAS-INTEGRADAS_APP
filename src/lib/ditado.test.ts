import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { ditar, PRAZOS, type MotivoFim, type Reconhecedor } from "./ditado";

type Falso = Reconhecedor & { ouvir(...t: string[]): void; fechar(erro?: string): void; aberto: boolean };
/** `mudo`: nunca avisa que terminou, como o iPhone às vezes faz. */
function aparelho({ mudo = false } = {}) {
  const criados: Falso[] = [];
  class R {
    lang = ""; interimResults = false; continuous = false; maxAlternatives = 1; aberto = false;
    onstart: Reconhecedor["onstart"] = null; onresult: Reconhecedor["onresult"] = null;
    onerror: Reconhecedor["onerror"] = null; onend: Reconhecedor["onend"] = null;
    constructor() { criados.push(this as unknown as Falso); }
    start() {
      assert.ok(mudo || criados.every(c => !c.aberto), "dois reconhecedores ao mesmo tempo");
      this.aberto = true; this.onstart?.();
    }
    stop() { if (!mudo) this.fechar(); }
    abort() { if (!mudo) this.fechar("aborted"); }
    ouvir(...t: string[]) { this.onresult?.({ results: [t.map(transcript => ({ transcript }))] }); }
    fechar(erro?: string) { if (!this.aberto) return; this.aberto = false; if (erro) this.onerror?.({ error: erro }); this.onend?.(); }
  }
  return { Classe: R as unknown as new () => Reconhecedor, criados, ultimo: () => criados[criados.length - 1] };
}
const andar = async (ms: number) => { for (let i = 0; i < ms; i += 100) { mock.timers.tick(100); await Promise.resolve(); await Promise.resolve(); } };
function rodar(ap: ReturnType<typeof aparelho>, inicial = "") {
  const r: { texto: string; fim?: [string, MotivoFim]; vezes: number } = { texto: "", vezes: 0 };
  const d = ditar({ Classe: ap.Classe, inicial, basta: t => /\d/.test(t),
    aoOuvir: t => { r.texto = t; }, aoTerminar: (t, m) => { r.fim = [t, m]; r.vezes++; } });
  return { r, d };
}
const caso = (nome: string, f: () => Promise<void>) => test(`ditado: ${nome}`, async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try { await f(); await andar(3000); } finally { mock.timers.reset(); }
});

caso("com barulho o aparelho nunca encerra, e mesmo assim conclui", async () => {
  const ap = aparelho({ mudo: true }), { r } = rodar(ap);
  ap.ultimo().ouvir("mercado"); await andar(1000);
  ap.ultimo().ouvir("mercado 52 reais"); await andar(PRAZOS.pausa + 100);
  assert.deepEqual(r.fim, ["mercado 52 reais", "completo"]);
});
caso("funciona várias vezes seguidas, mesmo sem aviso de fim", async () => {
  const ap = aparelho({ mudo: true });
  for (let i = 1; i <= 5; i++) {
    const { r } = rodar(ap); await andar(PRAZOS.soltar + 100);
    assert.equal(ap.criados.length, i);
    ap.ultimo().ouvir(`padaria ${i}`); await andar(PRAZOS.pausa + 100);
    assert.deepEqual(r.fim, [`padaria ${i}`, "completo"]);
  }
});
caso("fechar e abrir de novo na hora não deixa dois microfones", async () => {
  const ap = aparelho(); const a = rodar(ap); a.d.cancelar();
  const b = rodar(ap); await andar(200);
  ap.ultimo().ouvir("uber 18"); await andar(PRAZOS.pausa + 100);
  assert.equal(a.r.fim, undefined);
  assert.deepEqual(b.r.fim, ["uber 18", "completo"]);
});
caso("reconhecedor travado é trocado sozinho", async () => {
  const ap = aparelho({ mudo: true }), { r } = rodar(ap);
  await andar(PRAZOS.semSinal + PRAZOS.soltar + 200);
  assert.equal(ap.criados.length, 2);
  ap.ultimo().ouvir("luz 180"); await andar(PRAZOS.pausa + 100);
  assert.deepEqual(r.fim, ["luz 180", "completo"]);
});
caso("pausa no meio da frase continua ouvindo e emenda", async () => {
  const ap = aparelho(), { r } = rodar(ap);
  ap.ultimo().ouvir("mercado"); ap.ultimo().fechar(); await andar(200);
  assert.equal(ap.criados.length, 2);
  ap.ultimo().ouvir("52 reais"); ap.ultimo().fechar(); await andar(100);
  assert.deepEqual(r.fim, ["mercado 52 reais", "completo"]);
});
caso("erro depois de ouvir não joga a frase fora", async () => {
  const ap = aparelho(), { r } = rodar(ap);
  ap.ultimo().ouvir("farmácia 30"); ap.ultimo().fechar("no-speech"); await andar(100);
  assert.deepEqual(r.fim, ["farmácia 30", "completo"]);
});
caso("usa outra hipótese quando a primeira perdeu o valor", async () => {
  const ap = aparelho(), { r } = rodar(ap);
  ap.ultimo().ouvir("mercado cem tá", "mercado 60"); await andar(PRAZOS.pausa + 100);
  assert.equal(r.fim?.[0], "mercado 60");
});
caso("microfone bloqueado avisa; tocar em parar termina uma vez só", async () => {
  const ap = aparelho(), a = rodar(ap);
  ap.ultimo().fechar("not-allowed"); await andar(100);
  assert.deepEqual(a.r.fim, ["", "bloqueado"]);
  const mudo = aparelho({ mudo: true }), b = rodar(mudo, "feira 40");
  await andar(PRAZOS.soltar); mudo.ultimo().ouvir("e pão 5"); b.d.parar(); b.d.parar(); await andar(PRAZOS.final + 100);
  assert.deepEqual([b.r.fim, b.r.vezes], [["feira 40 e pão 5", "completo"], 1]);
});
