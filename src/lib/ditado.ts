// Ditado contínuo sobre o reconhecimento de fala do navegador.
//
// O do iPhone tem dois vícios que este módulo contorna:
//  1. Às vezes ele trava calado: não manda resultado, erro nem fim. Por isso
//     nada aqui espera por um evento sem prazo, e cada sessão usa um
//     reconhecedor novo, com o anterior encerrado de fato.
//  2. Ele só "termina" quando há silêncio, o que não acontece com TV, rua ou
//     gente conversando. Aqui quem decide o fim é o TEXTO: parou de mudar e já
//     dá para lançar, terminou, com ou sem barulho em volta.

interface Resultado extends ArrayLike<{ transcript: string; confidence?: number }> { isFinal?: boolean }
export interface Reconhecedor {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onstart:  (() => void) | null;
  onresult: ((e: { results: ArrayLike<Resultado> }) => void) | null;
  onerror:  ((e: { error: string }) => void) | null;
  onend:    (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
export type ClasseReconhecedor = new () => Reconhecedor;

export const reconhecimentoDoNavegador = (): ClasseReconhecedor | undefined => {
  const w = window as unknown as Record<string, ClasseReconhecedor>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export type MotivoFim = "completo" | "parado" | "bloqueado" | "indisponivel" | "sem-microfone" | "sem-internet" | "nada-ouvido" | "travou";

export interface OpcoesDitado {
  Classe: ClasseReconhecedor;
  /** O que já estava escrito antes de começar a falar. */
  inicial?: string;
  /** O texto já basta para lançar? (tem descrição e valor) */
  basta: (texto: string) => boolean;
  /** Pode aparecer o pedido de permissão: dá tempo de a pessoa responder. */
  primeiraVez?: boolean;
  aoOuvir: (texto: string) => void;
  /** Chamado uma única vez. O microfone já foi solto. */
  /** `certeza` (0 a 1): a menor nota dada pelo reconhecedor; 1 quando ele não informa. */
  aoTerminar: (texto: string, motivo: MotivoFim, certeza?: number) => void;
}

/** Tempos em ms. */
export const PRAZOS = {
  pausa: 1800,        // texto completo e parado → terminou
  incompleto: 9000,   // texto sem valor, parado → devolve para a pessoa completar
  semSinal: 7000,     // nada chegou → troca o reconhecedor
  permissao: 30000,   // idem, enquanto a pessoa responde ao pedido do microfone
  soltar: 700,        // espera máxima pelo fim da sessão anterior
  final: 900,         // espera máxima pela última correção ao tocar em parar
  total: 90000,
};

// Só pode existir um reconhecedor vivo no aparelho inteiro.
let vivo: { r: Reconhecedor; solto: Promise<void> } | undefined;

function soltar(): Promise<void> {
  const v = vivo;
  if (!v) return Promise.resolve();
  try { v.r.abort(); } catch { /* já tinha terminado */ }
  return Promise.race([v.solto, new Promise<void>(ok => setTimeout(ok, PRAZOS.soltar))])
    .then(() => { if (vivo === v) vivo = undefined; });
}

export interface Ditado { parar(): void; cancelar(): void }

export function ditar({ Classe, inicial = "", basta, primeiraVez, aoOuvir, aoTerminar }: OpcoesDitado): Ditado {
  let firme = inicial.trim();      // o que as sessões anteriores já confirmaram
  let sessao = "";                 // o que a sessão atual ouviu até agora
  let atual: Reconhecedor | undefined;
  let certeza = 1;
  let fim = false, encerrando = false, falhas = 0, houveFala = false;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const limite = setTimeout(() => terminar("parado"), PRAZOS.total);

  const texto = () => [firme, sessao].filter(Boolean).join(" ").trim();
  const daqui = (ms: number, f: () => void) => { clearTimeout(relogio); relogio = setTimeout(f, ms); };

  function terminar(motivo: MotivoFim) {
    if (fim) return;
    fim = true;
    clearTimeout(relogio); clearTimeout(limite);
    atual = undefined;
    void soltar();
    aoTerminar(texto(), motivo, certeza);
  }

  /** Guarda o que foi ouvido e continua com um reconhecedor novo. */
  function renovar() {
    if (fim) return;
    firme = texto(); sessao = "";
    atual = undefined;
    void soltar().then(comecar);
  }

  function vigiar(abriu = true) {
    if (fim || encerrando) return;
    const t = texto();
    if (!houveFala) daqui(primeiraVez && !abriu ? PRAZOS.permissao : PRAZOS.semSinal, () => ++falhas > 2 ? terminar(t ? "parado" : "nada-ouvido") : renovar());
    else if (basta(t)) daqui(PRAZOS.pausa, () => terminar("completo"));
    else daqui(PRAZOS.incompleto, () => terminar("parado"));
  }

  function comecar() {
    if (fim) return;
    const r = new Classe();
    atual = r;
    let livre = () => {};
    vivo = { r, solto: new Promise<void>(ok => { livre = ok; }) };
    let erro = "";
    r.lang = "pt-BR"; r.interimResults = true; r.maxAlternatives = 5;
    // `continuous` repete trechos no Android e trava no iPhone: a continuidade
    // é feita aqui, emendando sessões.
    r.continuous = false;
    r.onstart = () => { if (atual === r && !houveFala) vigiar(); };
    r.onresult = e => {
      if (atual !== r || fim) return;
      // Resultado provisório traz nota baixa ou zero: só o final conta.
      for (const x of Array.from(e.results)) if (x.isFinal && x[0]?.confidence) certeza = Math.min(certeza, x[0].confidence);
      const partes = Array.from(e.results).map(x => Array.from(x).map(a => a.transcript.trim()));
      let novo = partes.map(p => p[0] ?? "").join(" ").replace(/\s+/g, " ").trim();
      // Com barulho, a 1ª hipótese pode perder o valor que outra manteve.
      const ultima = partes[partes.length - 1] ?? [];
      const antes = [firme, ...partes.slice(0, -1).map(p => p[0] ?? "")].filter(Boolean).join(" ");
      if (!basta([firme, novo].filter(Boolean).join(" "))) {
        const outra = ultima.slice(1).find(a => a && basta(`${antes} ${a}`));
        if (outra) novo = [...partes.slice(0, -1).map(p => p[0] ?? ""), outra].join(" ").trim();
      }
      // Alguns aparelhos mandam um resultado vazio no fim: não apaga o que se ouviu.
      if (!novo || novo === sessao) return;
      sessao = novo; houveFala = true; falhas = 0;
      aoOuvir(texto());
      vigiar();
    };
    r.onerror = e => { erro = e.error; };
    r.onend = () => {
      livre();
      if (vivo?.r === r) vivo = undefined;
      if (atual !== r || fim) return;
      if (encerrando) return terminar(basta(texto()) ? "completo" : "parado");
      const t = texto();
      if (basta(t)) return terminar("completo");
      if (erro === "not-allowed" || erro === "service-not-allowed") {
        // Depois de já ter ouvido, é só o iPhone exigindo um novo toque.
        return terminar(houveFala || falhas ? "parado" : erro === "not-allowed" ? "bloqueado" : "indisponivel");
      }
      if (erro === "audio-capture") return terminar("sem-microfone");
      if (erro === "language-not-supported") return terminar("indisponivel");
      if (erro === "network" && ++falhas > 1) return terminar("sem-internet");
      if ((erro === "aborted" || erro === "no-speech") && ++falhas > 3) return terminar(t ? "parado" : "nada-ouvido");
      // Pausa no meio da frase ("mercado… 52 reais"): segue ouvindo.
      renovar();
      if (houveFala) vigiar();
    };
    try { r.start(); }
    catch {
      livre();
      if (++falhas > 2) return terminar("travou");
      daqui(300, renovar);
      return;
    }
    vigiar(false);
  }

  void (vivo ? soltar().then(comecar) : comecar());

  return {
    parar() {
      if (fim || encerrando) return;
      encerrando = true;
      try { atual?.stop(); } catch { /* sem sessão aberta */ }
      daqui(PRAZOS.final, () => terminar(basta(texto()) ? "completo" : "parado"));
    },
    cancelar() {
      if (fim) return;
      fim = true;
      clearTimeout(relogio); clearTimeout(limite);
      atual = undefined;
      void soltar();
    },
  };
}
