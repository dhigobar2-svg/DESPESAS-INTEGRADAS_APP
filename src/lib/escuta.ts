// Ditado próprio: grava o microfone e transcreve no aparelho (leitorVoz.ts).
//
// Existe por causa do iPhone. O reconhecimento de fala do iOS 27 só funciona na
// primeira vez: nas seguintes ele abre e recebe silêncio, sem avisar (WebKit
// 326069). Aqui o som é nosso: dá para ver se ele está chegando de verdade,
// mostrar o nível na tela e reabrir o microfone quando vier mudo.
import type { Ditado, MotivoFim } from "./ditado";

export interface Microfone { taxa: number; fechar(): void }
export interface OpcoesEscuta {
  inicial?: string;
  basta: (texto: string) => boolean;
  aoOuvir: (texto: string) => void;
  /** Volume de 0 a 1, para a pessoa ver que está sendo ouvida. */
  aoNivel?: (n: number) => void;
  aoTerminar: (texto: string, motivo: MotivoFim) => void;
  /** Resolve quando o modelo carregou; o que for dito antes fica gravado. */
  pronto: Promise<unknown>;
  abrir?: (aoSom: (x: Float32Array) => void) => Promise<Microfone>;
  transcrever: (pcm: Float32Array, taxa: number) => Promise<string>;
}

/** Tempos em segundos de áudio; `*Ms` em relógio. */
export const TEMPOS = {
  quieto: 1.6,        // frase completa e a pessoa calou → terminou
  igual: 2.2,         // idem com barulho em volta: vale o texto parado
  incompleto: 8,      // ouviu algo, faltou valor, calou → devolve para completar
  nada: 12,           // ninguém falou
  trecho: 14,         // acima disso, o começo é fechado e não se transcreve de novo
  total: 90,
  mudoMs: 2500,       // microfone aberto sem som nenhum chegando → reabre
  passoMs: 350,
};
/** Abaixo disto não é voz nem num quarto silencioso (o ruído do microfone já passa). */
const PISO = 0.003;

/** Abre o microfone. Chamar dentro do toque: o iPhone exige. */
async function abrirMicrofone(aoSom: (x: Float32Array) => void): Promise<Microfone> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  void ctx.resume().catch(() => {});
  let fluxo: MediaStream | undefined;
  const fechar = () => {
    fluxo?.getTracks().forEach(t => t.stop());
    if (ctx.state !== "closed") void ctx.close().catch(() => {});
  };
  try {
    fluxo = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
    const fonte = ctx.createMediaStreamSource(fluxo);
    // Antigo, mas é o que existe em todo iPhone sem baixar módulo à parte.
    const no = ctx.createScriptProcessor(4096, 1, 1);
    no.onaudioprocess = e => aoSom(new Float32Array(e.inputBuffer.getChannelData(0)));
    fonte.connect(no);
    no.connect(ctx.destination);
    // O navegador recolhe nós sem referência, e o som pararia no meio.
    return { taxa: ctx.sampleRate, fechar: () => { no.onaudioprocess = null; fonte.disconnect(); no.disconnect(); fechar(); } };
  } catch (e) { fechar(); throw e; }
}

const volume = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / (x.length || 1)); };

export function escutar(o: OpcoesEscuta): Ditado {
  const abrir = o.abrir ?? abrirMicrofone;
  let mic: Microfone | undefined, taxa = 48000;
  let blocos: { x: Float32Array; v: number }[] = [];
  let firme = (o.inicial ?? "").trim(), trecho = "";
  let fim = false, encerrando = false, modelo = false, ocupado = false, reaberto = 0;
  let total = 0, lidoAte = 0, mudouEm = 0, ultimoSom = Date.now(), falhas = 0;
  let relogio: ReturnType<typeof setInterval> | undefined;

  const texto = () => [firme, trecho].filter(Boolean).join(" ").trim();
  const seg = (bs = blocos) => bs.reduce((s, b) => s + b.x.length, 0) / taxa;

  function terminar(motivo: MotivoFim) {
    if (fim) return;
    fim = true;
    clearInterval(relogio);
    mic?.fechar(); mic = undefined;
    o.aoNivel?.(0);
    o.aoTerminar(texto(), motivo);
  }

  /** Blocos com voz: os que chegam perto do volume mais alto da pessoa. */
  function voz() {
    // O 4º mais alto, não o maior: um estalo ou o toque na tela não vira referência.
    const alto = [...blocos].sort((a, b) => b.v - a.v)[Math.min(3, blocos.length - 1)]?.v ?? 0;
    const eh = blocos.map(b => b.v > Math.max(PISO, alto * 0.16));
    return { de: eh.indexOf(true), ate: eh.lastIndexOf(true) };
  }

  /** Transcreve só da primeira à última voz, com uma folga em cada ponta. */
  async function ler(bs: typeof blocos): Promise<string> {
    const n = bs.reduce((s, b) => s + b.x.length, 0), pcm = new Float32Array(n);
    let p = 0;
    for (const b of bs) { pcm.set(b.x, p); p += b.x.length; }
    return (await o.transcrever(pcm, taxa)).trim();
  }

  async function ciclo() {
    if (fim || ocupado) return;
    if (mic && !encerrando && Date.now() - ultimoSom > TEMPOS.mudoMs) {
      // O microfone "abriu" mas está mudo: é o defeito do iPhone. Reabre do zero.
      mic.fechar(); mic = undefined;
      if (++reaberto > 2) return terminar("travou");
      return ligar();
    }
    if (!modelo) return;
    const { de, ate } = voz();
    if (de < 0) {
      if (encerrando) return terminar(o.basta(texto()) ? "completo" : texto() ? "parado" : "nada-ouvido");
      if (seg() > TEMPOS.nada) return terminar(texto() ? "parado" : "nada-ouvido");
      return;
    }
    const calado = seg(blocos.slice(ate + 1));
    if (total > lidoAte && (calado < 1 || lidoAte < total - calado * taxa || encerrando)) {
      const marca = total, folga = Math.ceil(0.3 * taxa / (blocos[0].x.length || 1));
      ocupado = true;
      try {
        // Fala longa: fecha o começo no ponto mais baixo, para não reler tudo.
        if (seg() > TEMPOS.trecho) {
          const porSeg = taxa / blocos[0].x.length, a = Math.floor(blocos.length - 5 * porSeg), b = Math.floor(blocos.length - porSeg);
          let corte = a;
          for (let i = a; i < b; i++) if (blocos[i].v < blocos[corte].v) corte = i;
          const lido = await ler(blocos.slice(Math.max(0, de - folga), corte + 1));
          if (fim) return;
          firme = [firme, lido].filter(Boolean).join(" "); trecho = "";
          blocos = blocos.slice(corte + 1);
        } else {
          const lido = await ler(blocos.slice(Math.max(0, de - folga), ate + 1 + folga));
          if (fim) return;
          if (lido !== trecho) { trecho = lido; mudouEm = marca; o.aoOuvir(texto()); }
          lidoAte = marca; falhas = 0;
        }
      } catch {
        if (!fim && ++falhas > 1) return terminar(texto() ? "parado" : "travou");
      } finally { ocupado = false; }
    }
    if (fim) return;
    if (encerrando) return lidoAte >= total ? terminar(o.basta(texto()) ? "completo" : texto() ? "parado" : "nada-ouvido") : void ciclo();
    const parado = (total - mudouEm) / taxa;
    if (texto() && o.basta(texto()) && lidoAte >= total - calado * taxa) {
      if (calado >= TEMPOS.quieto || parado >= TEMPOS.igual) return terminar("completo");
    } else if (calado >= TEMPOS.incompleto) return terminar(texto() ? "parado" : "nada-ouvido");
    if (total / taxa > TEMPOS.total) terminar(o.basta(texto()) ? "completo" : "parado");
  }

  async function ligar() {
    ultimoSom = Infinity; // enquanto o pedido de permissão está na tela, não há prazo
    try {
      const m = await abrir(x => {
        if (fim || encerrando) return;
        const v = volume(x);
        if (v > 0) ultimoSom = Date.now();
        blocos.push({ x, v }); total += x.length;
        o.aoNivel?.(Math.min(1, Math.sqrt(v) * 2.2));
      });
      if (fim || encerrando) { m.fechar(); return; }
      if (m.taxa !== taxa) { taxa = m.taxa; blocos = []; total = lidoAte = mudouEm = 0; }
      mic = m; ultimoSom = Date.now();
    } catch (e) {
      const nome = (e as Error)?.name;
      terminar(nome === "NotAllowedError" || nome === "SecurityError" ? "bloqueado"
        : nome === "NotFoundError" || nome === "NotReadableError" || nome === "AbortError" ? "sem-microfone" : "travou");
    }
  }

  relogio = setInterval(() => void ciclo(), TEMPOS.passoMs);
  void ligar();
  o.pronto.then(() => { modelo = true; },
    () => terminar(navigator.onLine === false ? "sem-internet" : "travou"));

  return {
    parar() {
      if (fim || encerrando) return;
      encerrando = true;
      mic?.fechar(); mic = undefined;
      void ciclo();
    },
    cancelar() {
      if (fim) return;
      fim = true;
      clearInterval(relogio);
      mic?.fechar(); mic = undefined;
    },
  };
}
