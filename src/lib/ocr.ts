// Leitor de texto em FOTO (PP-OCRv5 em ONNX): acha onde há texto, aproxima o
// cupom, endireita cada linha e só então lê. Sem DOM: roda num Web Worker.

export interface Imagem { data: Uint8ClampedArray; w: number; h: number }
/** Roda um modelo de uma entrada e uma saída. */
export type Modelo = (dados: Float32Array, dims: number[]) => Promise<{ data: Float32Array; dims: readonly number[] }>;
/** Retângulo inclinado: centro, comprimento, altura e ângulo do texto (radianos). */
export interface Caixa { cx: number; cy: number; w: number; h: number; a: number }
export interface Linha { texto: string; altura: number; confianca: number }

const LADO_1 = 960, ALTURA = 48;
/** Altura em que o detector separa bem uma linha da outra, teto por pedaço e no total (px). */
const LETRA = 34, PEDACO = 960, AREA = 1.9e6;

/** Amostra um retângulo inclinado da imagem num quadro dw×dh, em planos BGR. */
function recortar(img: Imagem, c: Caixa, dw: number, dh: number, larguraFinal: number,
                  norma: (v: number, canal: number) => number): Float32Array {
  const out = new Float32Array(3 * dh * larguraFinal), plano = dh * larguraFinal;
  const ux = Math.cos(c.a) * c.w / dw, uy = Math.sin(c.a) * c.w / dw;
  const vx = -Math.sin(c.a) * c.h / dh, vy = Math.cos(c.a) * c.h / dh;
  // Reduzindo muito, uma amostra só perderia traços finos: tira a média.
  const nu = Math.min(4, Math.max(1, Math.round(c.w / dw))), nv = Math.min(4, Math.max(1, Math.round(c.h / dh)));
  const { data, w, h } = img;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const p = x + (i + 0.5) / nu - dw / 2, q = y + (j + 0.5) / nv - dh / 2;
      const sx = Math.min(w - 1.001, Math.max(0, c.cx + p * ux + q * vx - 0.5));
      const sy = Math.min(h - 1.001, Math.max(0, c.cy + p * uy + q * vy - 0.5));
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const k = (y0 * w + x0) * 4, l = k + w * 4;
      const A = (1 - fx) * (1 - fy), B = fx * (1 - fy), C = (1 - fx) * fy, D = fx * fy;
      r += data[k] * A + data[k + 4] * B + data[l] * C + data[l + 4] * D;
      g += data[k + 1] * A + data[k + 5] * B + data[l + 1] * C + data[l + 5] * D;
      b += data[k + 2] * A + data[k + 6] * B + data[l + 2] * C + data[l + 6] * D;
    }
    const n = nu * nv, o = y * larguraFinal + x;
    out[o] = norma(b / n, 0); out[o + plano] = norma(g / n, 1); out[o + 2 * plano] = norma(r / n, 2);
  }
  return out;
}

/** Menor retângulo inclinado que contém os pontos (ao longo de cada lado do contorno). */
function menorRetangulo(pts: [number, number][]): Caixa {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const meia = (ps: [number, number][]) => {
    const s: [number, number][] = [];
    for (const p of ps) {
      while (s.length > 1) {
        const [a, b] = [s[s.length - 2], s[s.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        s.pop();
      }
      s.push(p);
    }
    s.pop();
    return s;
  };
  const casco = [...meia(pts), ...meia([...pts].reverse())];
  let melhor: Caixa = { cx: pts[0][0], cy: pts[0][1], w: 1, h: 1, a: 0 }, area = Infinity;
  casco.forEach((p, i) => {
    const q = casco[(i + 1) % casco.length], a = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const co = Math.cos(a), si = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of casco) {
      const u = x * co + y * si, v = -x * si + y * co;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0 + 1, h = v1 - v0 + 1;
    if (w * h >= area) return;
    area = w * h;
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
    melhor = { cx: u * co - v * si, cy: u * si + v * co, w, h, a };
  });
  // O texto corre pelo lado maior; ângulo entre -90° e 90°.
  if (melhor.h > melhor.w) melhor = { ...melhor, w: melhor.h, h: melhor.w, a: melhor.a + Math.PI / 2 };
  while (melhor.a > Math.PI / 2) melhor.a -= Math.PI;
  while (melhor.a <= -Math.PI / 2) melhor.a += Math.PI;
  return melhor;
}

const MEDIA = [0.485, 0.456, 0.406], DESVIO = [0.229, 0.224, 0.225];

/** Acha as linhas de texto dentro da região dada. */
async function detectar(img: Imagem, det: Modelo, regiao: Caixa, esc: number): Promise<Caixa[]> {
  const mult = (v: number) => Math.max(32, Math.round(v * esc / 32) * 32);
  const dw = mult(regiao.w), dh = mult(regiao.h);
  const { data: p } = await det(
    recortar(img, regiao, dw, dh, dw, (v, c) => (v / 255 - MEDIA[c]) / DESVIO[c]), [1, 3, dh, dw]);
  const visto = new Uint8Array(dw * dh), pilha: number[] = [], caixas: Caixa[] = [];
  for (let i = 0; i < p.length; i++) {
    if (visto[i] || p[i] <= 0.3) continue;
    pilha.push(i); visto[i] = 1;
    let soma = 0, n = 0;
    const pontas = new Map<number, [number, number]>();
    while (pilha.length) {
      const k = pilha.pop()!, x = k % dw, y = (k / dw) | 0;
      soma += p[k]; n++;
      const e = pontas.get(y);
      if (!e) pontas.set(y, [x, x]); else { if (x < e[0]) e[0] = x; if (x > e[1]) e[1] = x; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, q = Y * dw + X;
        if (X >= 0 && X < dw && Y >= 0 && Y < dh && !visto[q] && p[q] > 0.3) { visto[q] = 1; pilha.push(q); }
      }
    }
    if (n < 12 || soma / n < 0.5) continue;
    const c = menorRetangulo([...pontas].flatMap(([y, [a, b]]): [number, number][] => [[a, y], [b, y]]));
    if (c.h < 2) continue;
    // O detector devolve o miolo do texto; abre a margem que o treino encolheu.
    const d = c.w * c.h * 1.6 / (2 * (c.w + c.h));
    const X = (c.cx + 0.5 - dw / 2) * regiao.w / dw, Y = (c.cy + 0.5 - dh / 2) * regiao.h / dh;
    caixas.push({
      cx: regiao.cx + X * Math.cos(regiao.a) - Y * Math.sin(regiao.a),
      cy: regiao.cy + X * Math.sin(regiao.a) + Y * Math.cos(regiao.a),
      w: (c.w + 2 * d) * regiao.w / dw, h: (c.h + 2 * d) * regiao.h / dh, a: c.a + regiao.a,
    });
  }
  return caixas;
}

/**
 * Procura de novo, de perto. Nota de mercado é comprida: reduzida inteira, as
 * linhas encostam e a coluna de valores vira um bloco só. Aqui a ampliação segue
 * o tamanho da letra, em pedaços com sobra; cada caixa vale no pedaço do seu centro.
 */
async function detectarDePerto(img: Imagem, det: Modelo, regiao: Caixa, letra: number): Promise<Caixa[]> {
  // De muito longe a 1ª passada superestima a letra: cupom pequeno amplia sempre.
  const esc = Math.min(2, Math.max(LETRA / letra, 1280 / Math.max(regiao.w, regiao.h)), Math.sqrt(AREA / (regiao.w * regiao.h)));
  const n = Math.max(1, Math.ceil(regiao.h * esc / PEDACO)), passo = regiao.h / n, sobra = n > 1 ? letra * 3 : 0;
  const co = Math.cos(regiao.a), si = Math.sin(regiao.a), out: Caixa[] = [];
  for (let k = 0; k < n; k++) {
    const v = (k + 0.5) * passo - regiao.h / 2;
    const parte = { ...regiao, cx: regiao.cx - si * v, cy: regiao.cy + co * v, h: passo + 2 * sobra };
    for (const c of await detectar(img, det, parte, esc)) {
      const y = -(c.cx - parte.cx) * si + (c.cy - parte.cy) * co;
      if ((k === 0 || y >= -passo / 2) && (k === n - 1 || y < passo / 2)) out.push(c);
    }
  }
  return out;
}

/** Retângulo, no ângulo `a`, que envolve todas as caixas com uma folga. */
function envolver(caixas: Caixa[], a: number, img: Imagem): Caixa {
  const co = Math.cos(a), si = Math.sin(a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, alt = 0;
  for (const c of caixas) {
    const u = c.cx * co + c.cy * si, v = -c.cx * si + c.cy * co;
    u0 = Math.min(u0, u - c.w / 2); u1 = Math.max(u1, u + c.w / 2);
    v0 = Math.min(v0, v - c.h / 2); v1 = Math.max(v1, v + c.h / 2);
    alt = Math.max(alt, c.h);
  }
  const f = alt * 1.5, u = (u0 + u1) / 2, v = (v0 + v1) / 2, max = Math.hypot(img.w, img.h);
  return { cx: u * co - v * si, cy: u * si + v * co, w: Math.min(max, u1 - u0 + 2 * f), h: Math.min(max, v1 - v0 + 2 * f), a };
}

const mediana = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** Ângulo dominante do texto, dando mais peso às linhas compridas. */
const inclinacao = (cs: Caixa[]) => {
  const longas = [...cs].sort((a, b) => b.w - a.w).slice(0, Math.max(3, cs.length >> 1));
  // Perto da vertical, +89° e -89° são a mesma direção.
  const deitado = longas.filter(c => Math.abs(c.a) > Math.PI / 4).length > longas.length / 2;
  return mediana(longas.map(c => deitado && c.a < 0 ? c.a + Math.PI : c.a));
};

async function ler(img: Imagem, rec: Modelo, letras: string[], c: Caixa): Promise<{ texto: string; confianca: number }> {
  const w = Math.min(1600, Math.max(16, Math.round(c.w * ALTURA / c.h)));
  const total = Math.max(160, Math.ceil(w / 32) * 32);
  const { data, dims } = await rec(recortar(img, c, w, ALTURA, total, v => v / 127.5 - 1), [1, 3, ALTURA, total]);
  const [, T, N] = dims;
  let texto = "", soma = 0, n = 0, antes = 0;
  for (let t = 0; t < T; t++) {
    let k = 0, m = -1;
    for (let j = 0; j < N; j++) { const v = data[t * N + j]; if (v > m) { m = v; k = j; } }
    if (k && k !== antes) { texto += letras[k - 1] ?? " "; soma += m; n++; }
    antes = k;
  }
  return { texto: texto.trim(), confianca: n ? soma / n : 0 };
}

/**
 * Inclinação das linhas em cada altura do papel. Cupom na mão entorta: as linhas
 * do pé sobem mais que as do topo. Só as caixas longas medem isso bem, então a
 * inclinação sai de uma média delas, valendo mais as que estão na mesma altura.
 */
function rampas(caixas: Caixa[]): (y: number) => number {
  const longas = caixas.filter(c => c.w > 4 * c.h && Math.abs(c.a) < 0.35);
  if (!longas.length) return () => 0;
  const alcance = 5 * mediana(longas.map(c => c.h));
  return y => {
    let s = 0, p = 0;
    for (const c of longas) {
      const d = (c.cy - y) / alcance, k = c.w ** 3 * (Math.exp(-d * d / 2) + 1e-4);
      s += Math.tan(c.a) * k; p += k;
    }
    return s / p;
  };
}

/** Junta na mesma linha o que está na mesma altura ("TOTAL R$ ······ 162,43"). */
export function agrupar<T extends Caixa>(caixas: T[]): T[][] {
  const rampa = rampas(caixas);
  const linhas: T[][] = [];
  for (const c of [...caixas].sort((a, b) => a.cx - b.cx)) {
    let melhor: T[] | undefined, dist = 0.5;
    for (const l of linhas) {
      const u = l[l.length - 1];
      const d = Math.abs(u.cy + rampa((u.cy + c.cy) / 2) * (c.cx - u.cx) - c.cy) / Math.min(u.h, c.h);
      if (d < dist && c.cx - c.w / 2 > u.cx + u.w / 2 - u.h) { dist = d; melhor = l; }
    }
    if (melhor) melhor.push(c); else linhas.push([c]);
  }
  // Ordena pela altura de cada linha no meio do cupom.
  const meio = caixas.reduce((s, c) => s + c.cx, 0) / (caixas.length || 1);
  const y = (l: T[]) => l[0].cy + rampa(l[0].cy) * (meio - l[0].cx);
  return linhas.sort((a, b) => y(a) - y(b));
}

/** Linhas de tabela a partir das quais a nota conta como comprida. */
const TABELA = 8;

/**
 * Nota de mercado tem dezenas de linhas com código, quantidade, unidade… Ler
 * tudo dobraria a espera: nas linhas da tabela bastam o nome e o valor final.
 */
function soOUtil<T extends Caixa>(linhas: T[][]): T[][] {
  if (linhas.filter(l => l.length >= 4).length < TABELA) return linhas;
  return linhas.map(l => {
    if (l.length < 4) return l;
    const largas = [...l].sort((a, b) => b.w - a.w).slice(0, 2);
    return l.filter((c, i) => i === l.length - 1 || largas.includes(c));
  });
}

export async function lerImagem(img: Imagem, det: Modelo, rec: Modelo, letras: string[],
                                progresso: (p: number) => void = () => {}): Promise<Linha[]> {
  let regiao: Caixa = { cx: img.w / 2, cy: img.h / 2, w: img.w, h: img.h, a: 0 };
  let caixas = await detectar(img, det, regiao, Math.min(2, LADO_1 / Math.max(img.w, img.h)));
  progresso(0.1);
  if (!caixas.length) return [];
  let a = inclinacao(caixas);
  // Cupom longe, torto ou deitado: recorta só ele, já reto, e procura de novo.
  // É o que permite ler letra miúda de foto tirada de longe.
  const perto = envolver(caixas, a, img);
  const deitadas = caixas.filter(c => c.w > 2 * c.h).map(c => c.h).sort((x, y) => x - y);
  // Um quarto do caminho: linhas grudadas na 1ª passada inflam a mediana.
  const letra = deitadas[deitadas.length >> 2] ?? mediana(caixas.map(c => c.h));
  const novas = await detectarDePerto(img, det, perto, letra);
  if (novas.length) { caixas = novas; regiao = perto; }
  progresso(0.25);

  // De cabeça para baixo? Confere nas linhas mais compridas, nos dois sentidos.
  const amostra = [...caixas].sort((x, y) => y.w / y.h - x.w / x.h).slice(0, 7);
  const jaLidas = new Map<Caixa, { texto: string; confianca: number }>();
  const nota = async (giro: number) => {
    const n: number[] = [];
    for (const c of amostra) {
      const r = await ler(img, rec, letras, { ...c, a: c.a + giro });
      if (!giro) jaLidas.set(c, r);
      n.push(r.confianca);
    }
    // Só as mais nítidas: borrado parece igual nos dois sentidos.
    const boas = n.sort((x, y) => y - x).slice(0, 3);
    return boas.reduce((s, v) => s + v, 0) / boas.length;
  };
  a = regiao.a;
  const direto = await nota(0);
  if (direto < 0.85 && await nota(Math.PI) > direto + 0.05) a += Math.PI;

  // Tudo no referencial do cupom em pé: daí em diante "direita" é direita.
  const co = Math.cos(a), si = Math.sin(a), virado = a !== regiao.a;
  // Pinta, dobra e furinho do papel não são texto, e cortariam a linha ao meio.
  const tipica = mediana(caixas.map(c => c.h));
  const noCupom = caixas.filter(c => Math.max(c.w, c.h) > tipica * 0.6).map(c => ({
    ...c, original: c, cx: c.cx * co + c.cy * si, cy: -c.cx * si + c.cy * co,
    a: Math.atan(Math.tan(c.a - regiao.a)), // 179° e -1° são a mesma inclinação
  }));
  const todas = agrupar(noCupom), linhas = soOUtil(todas);
  const comprida = todas.filter(l => l.length >= 4).length >= TABELA;
  const total = linhas.reduce((s, l) => s + l.length, 0);
  const out: Linha[] = [];
  let feitas = 0, codigos = 0, depoisDoTotal = 0, temData = false;
  for (const l of linhas) {
    let texto = "", fim = 0, altura = 0, confianca = 1;
    for (const [i, c] of l.entries()) {
      // A primeira coluna já se mostrou só código de barras: não precisa ler.
      if (comprida && codigos >= 3 && i === 0 && l.length >= 3) { feitas++; continue; }
      const o = c.original;
      const r = (!virado && jaLidas.get(o)) || await ler(img, rec, letras, virado ? { ...o, a: o.a + Math.PI } : o);
      progresso(0.3 + 0.7 * ++feitas / total);
      if (!/[\p{L}\d]/u.test(r.texto) || r.confianca < 0.5) continue;
      if (comprida && i === 0 && l.length >= 3) codigos = /^\d{6,}$/.test(r.texto) ? codigos + 1 : 0;
      // Vão grande separa colunas (dois espaços); vão pequeno é só outra palavra.
      texto += (!texto ? "" : c.cx - c.w / 2 - fim > 1.5 * c.h ? "  " : " ") + r.texto;
      fim = c.cx + c.w / 2; altura = Math.max(altura, c.h); confianca = Math.min(confianca, r.confianca);
    }
    if (!texto) continue;
    out.push({ texto, altura, confianca });
    // Já tem total, pagamento e data: o rodapé (tributos, sorteio) não interessa.
    temData ||= /\d{2}\/\d{2}\/\d{2}/.test(texto);
    if (depoisDoTotal || /\bp[ae]g[ae]r\b.*\d[,.]\d{2}/i.test(texto)) depoisDoTotal++;
    if (comprida && temData && depoisDoTotal > 5) break;
  }
  return out;
}
