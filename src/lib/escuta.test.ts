import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { escutar, TEMPOS, type Microfone } from "./escuta";
import { decodificar, montarLexico } from "./decodificar";
import type { MotivoFim } from "./ditado";

const BLOCO = 4800, TAXA = 48000; // 100 ms
/** Aparelho simulado: `falas` diz o que o modelo "entende" pela quantidade de voz recebida. */
function rodar({ mudos = 0, negar = "", carga = 0, falas = ["mercado", "mercado 52 reais"], inicial = "" } = {}) {
  const r = { texto: "", fim: undefined as [string, MotivoFim] | undefined, vezes: 0, abertos: 0, vivos: 0, volume: 0, pedidos: 0 };
  let som: ((x: Float32Array) => void) | undefined;
  const abrir = async (f: (x: Float32Array) => void): Promise<Microfone> => {
    if (negar) throw Object.assign(new Error(), { name: negar });
    r.abertos++; r.vivos++;
    const mudo = r.abertos <= mudos;
    som = x => f(mudo ? new Float32Array(x.length) : x);
    return { taxa: TAXA, fechar: () => { r.vivos--; } };
  };
  const d = escutar({
    inicial, basta: t => /\d/.test(t), abrir,
    pronto: new Promise(ok => setTimeout(ok, carga)),
    aoOuvir: t => { r.texto = t; }, aoTerminar: (t, m) => { r.fim = [t, m]; r.vezes++; },
    transcrever: async pcm => {
      r.pedidos++;
      const blocos = pcm.reduce((n, v) => n + +(Math.abs(v) > 0.05), 0) / BLOCO;
      return falas[Math.min(falas.length - 1, Math.floor(blocos / 10))];
    },
  });
  const andar = async (seg: number, v = 0.001) => {
    for (let i = 0; i < seg * 10; i++) {
      som?.(new Float32Array(BLOCO).fill(v));
      mock.timers.tick(100);
      for (let k = 0; k < 12; k++) await Promise.resolve();
    }
  };
  return { r, d, andar };
}
const caso = (nome: string, f: () => Promise<void>) => test(`escuta: ${nome}`, async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e6 });
  try { await f(); } finally { mock.timers.reset(); }
});

caso("ouve, mostra e conclui quando a pessoa cala; repete quantas vezes for", async () => {
  for (let i = 0; i < 4; i++) {
    const { r, andar } = rodar();
    await andar(0.5); await andar(0.9, 0.1);
    assert.equal(r.texto, "mercado");
    await andar(1, 0.1); await andar(TEMPOS.quieto + 0.8);
    assert.deepEqual([r.fim, r.vezes, r.vivos], [["mercado 52 reais", "completo"], 1, 0]);
  }
});
caso("microfone que abre mudo (iOS 27) é reaberto e segue ouvindo", async () => {
  const { r, andar } = rodar({ mudos: 1 });
  await andar(3); assert.equal(r.abertos, 2);
  await andar(1.5, 0.1); await andar(TEMPOS.quieto + 0.8);
  assert.deepEqual([r.fim, r.vivos], [["mercado 52 reais", "completo"], 0]);
});
caso("mudo para sempre avisa em vez de fingir que ouve", async () => {
  const { r, andar } = rodar({ mudos: 99 });
  await andar(10);
  assert.deepEqual([r.fim, r.vivos], [["", "travou"], 0]);
});
caso("o que se diz enquanto o modelo baixa não se perde", async () => {
  const { r, andar } = rodar({ carga: 6000 });
  await andar(1.5, 0.1); await andar(4); assert.equal(r.fim, undefined);
  await andar(2);
  assert.deepEqual(r.fim, ["mercado 52 reais", "completo"]);
});
caso("com barulho constante, vale o texto parado", async () => {
  const { r, andar } = rodar();
  await andar(1.5, 0.1); await andar(TEMPOS.igual + 1, 0.04);
  assert.deepEqual(r.fim, ["mercado 52 reais", "completo"]);
});
caso("Pronto encerra na hora, cancelar não avisa, silêncio e bloqueio têm motivo", async () => {
  const a = rodar({ inicial: "feira 40" }); await a.andar(1.5, 0.1); a.d.parar(); a.d.parar(); await a.andar(0.8);
  assert.deepEqual([a.r.fim, a.r.vezes, a.r.vivos], [["feira 40 mercado 52 reais", "completo"], 1, 0]);
  const b = rodar(); await b.andar(1, 0.1); b.d.cancelar(); await b.andar(5);
  assert.deepEqual([b.r.fim, b.r.vivos], [undefined, 0]);
  const c = rodar(); await c.andar(TEMPOS.nada + 1);
  assert.deepEqual(c.r.fim, ["", "nada-ouvido"]);
  const d = rodar({ negar: "NotAllowedError" }); await d.andar(0.5);
  assert.deepEqual(d.r.fim, ["", "bloqueado"]);
});
caso("fala longa não é relida do começo", async () => {
  const { r, andar } = rodar({ falas: ["compras"] });
  for (let i = 0; i < 10; i++) { await andar(2, 0.1); await andar(0.4); }
  assert.match(r.texto, /^compras compras/);
  assert.equal(r.fim, undefined);
});

test("decodificador prefere o que se diz numa despesa", () => {
  const simbolos = ["▁", ..."abcdefghijklmnopqrstuvwxyzáãç", "<blk>"], V = simbolos.length;
  /** Cada letra pode vir com alternativas: "[so]" = s um pouco mais provável que o. */
  const ouvir = (s: string) => {
    const passos = s.match(/\[..\]|./g)!, p = new Float32Array(passos.length * 2 * V).fill(-12);
    passos.forEach((x, i) => {
      const [a, b] = x.length > 1 ? [x[1], x[2]] : [x, ""];
      p[2 * i * V + simbolos.indexOf(a === " " ? "▁" : a)] = b ? -0.6 : -0.1;
      if (b) p[2 * i * V + simbolos.indexOf(b)] = -0.9;
      p[(2 * i + 1) * V + V - 1] = -0.01;
    });
    return p;
  };
  const lex = montarLexico(["casa", "tinta"], ["Zuleica"]);
  const diz = (s: string) => decodificar(ouvir(s), simbolos, lex).texto;
  assert.equal(diz(" noventa e nove e novent[oa]"), "noventa e nove e noventa");
  assert.equal(diz(" farm[ea]cia trinta reais"), "farmácia trinta reais");
  assert.equal(diz(" ber dezoito reais"), "uber dezoito reais");
  assert.equal(diz(" [sz]uleica cem reais"), "zuleica cem reais");
  assert.equal(diz(" xyz dez reais"), "xyz dez reais"); // desconhecida continua possível
  const duvida = (s: string) => decodificar(ouvir(s), simbolos, lex).duvidas;
  assert.deepEqual(duvida(" mercado dez reais"), []);
  assert.deepEqual(duvida(" xyz dez reais"), ["xyz"]);
  assert.deepEqual(duvida(" mercado [od][no]ze reais"), ["onze"]); // onze ou doze?
});
