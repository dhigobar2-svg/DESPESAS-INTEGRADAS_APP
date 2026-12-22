// Som do microfone → espectrograma mel que o modelo de voz espera (o mesmo
// preparo com que ele foi treinado: NeMo, 80 faixas, janela de 25 ms a cada 10).
const TAXA = 16000, N = 512, JANELA = 400, PASSO = 160, FAIXAS = 80;

/** Converte para 16 kHz com filtro, para os agudos não virarem chiado. */
export function para16k(x: Float32Array, taxa: number): Float32Array {
  if (taxa === TAXA) return x;
  const r = taxa / TAXA, corte = Math.min(1, 1 / r), meia = Math.ceil(12 / corte);
  const out = new Float32Array(Math.floor(x.length / r));
  for (let i = 0; i < out.length; i++) {
    const p = i * r, ini = Math.max(0, Math.ceil(p - meia)), fim = Math.min(x.length - 1, Math.floor(p + meia));
    let s = 0, w = 0;
    for (let j = ini; j <= fim; j++) {
      const d = j - p, a = Math.PI * d * corte;
      const k = (a ? Math.sin(a) / a : 1) * (0.5 + 0.5 * Math.cos(Math.PI * d / (meia + 1)));
      s += x[j] * k; w += k;
    }
    out[i] = s / w;
  }
  return out;
}

const janela = Float64Array.from({ length: N }, (_, i) => {
  const k = i - (N - JANELA) / 2;
  return k < 0 || k >= JANELA ? 0 : 0.5 - 0.5 * Math.cos(2 * Math.PI * k / (JANELA - 1));
});
const hz  = (m: number) => m < 15 ? m * 200 / 3 : 1000 * Math.exp((m - 15) * Math.log(6.4) / 27);
const mel = (h: number) => h < 1000 ? h * 3 / 200 : 15 + 27 * Math.log(h / 1000) / Math.log(6.4);
const filtros = (() => {
  const p = Array.from({ length: FAIXAS + 2 }, (_, i) => hz(mel(TAXA / 2) * i / (FAIXAS + 1)));
  return Array.from({ length: FAIXAS }, (_, i) => Float64Array.from({ length: N / 2 + 1 }, (_v, k) => {
    const f = k * TAXA / N;
    return Math.max(0, Math.min((f - p[i]) / (p[i + 1] - p[i]), (p[i + 2] - f) / (p[i + 2] - p[i + 1]))) * 2 / (p[i + 2] - p[i]);
  }));
})();

/** FFT radix-2 no lugar. */
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let t = 2; t <= N; t <<= 1) {
    for (let k = 0; k < t / 2; k++) {
      const a = -2 * Math.PI * k / t, c = Math.cos(a), s = Math.sin(a);
      for (let i = k; i < N; i += t) {
        const j = i + t / 2, xr = re[j] * c - im[j] * s, xi = re[j] * s + im[j] * c;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}

/** Resultado em [faixa × quadro], cada faixa com média 0 e desvio 1. */
export function espectro(x: Float32Array): { dados: Float32Array; quadros: number } {
  const quadros = 1 + Math.floor(x.length / PASSO), dados = new Float32Array(FAIXAS * quadros);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < quadros; t++) {
    for (let i = 0; i < N; i++) {
      const j = t * PASSO + i - N / 2;
      re[i] = j < 0 || j >= x.length ? 0 : (x[j] - (j ? 0.97 * x[j - 1] : 0)) * janela[i];
    }
    im.fill(0);
    fft(re, im);
    for (let f = 0; f < FAIXAS; f++) {
      let s = 0;
      for (let k = 0; k <= N / 2; k++) if (filtros[f][k]) s += filtros[f][k] * (re[k] * re[k] + im[k] * im[k]);
      dados[f * quadros + t] = Math.log(s + 2 ** -24);
    }
  }
  for (let f = 0; f < FAIXAS; f++) {
    const l = dados.subarray(f * quadros, (f + 1) * quadros);
    const m = l.reduce((a, b) => a + b, 0) / quadros;
    const d = Math.sqrt(l.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, quadros - 1)) + 1e-5;
    for (let t = 0; t < quadros; t++) l[t] = (l[t] - m) / d;
  }
  return { dados, quadros };
}
