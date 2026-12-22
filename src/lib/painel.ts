// Configuração da Visão Geral: indicadores escolhidos, ordem e período. Fica
// neste aparelho — cada pessoa da família monta o seu painel.
import { format, getQuarter } from "date-fns";
import { ptBR } from "date-fns/locale";
import { diasEntre, somarDias } from "./vencimentos";

export const CARTOES = {
  entradas:       "Entradas",
  saidas:         "Saídas",
  saldo:          "Saldo atual",
  areceber:       "A receber",
  comprometida:   "Renda comprometida",
  vencidas:       "Contas vencidas",
  proximos7:      "Vence em 7 dias",
  abertas:        "Em aberto no período",
  pago:           "Já pago no período",
  mediaDia:       "Média por dia",
  maior:          "Maior despesa",
  fixas:          "Gastos fixos",
  parcelado:      "Dívida em parcelas",
} as const;
export const SECOES = {
  diagnostico:    "O que merece atenção",
  fluxo:          "Fluxo do período",
  tendencia:      "Entradas × saídas",
  categorias:     "Gastos por categoria",
  variacao:       "O que mais mudou",
  orcamentos:     "Orçamentos do mês",
  projecao:       "Próximos 6 meses",
  parcelamentos:  "Compras parceladas",
  maiores:        "Maiores despesas",
  responsaveis:   "Gastos por responsável",
} as const;
export type CartaoId = keyof typeof CARTOES;
export type SecaoId  = keyof typeof SECOES;
export type Modo = "month" | "quarter" | "year" | "all" | "custom";
export interface Item<T> { id: T; on: boolean }
export interface Painel {
  cartoes: Item<CartaoId>[]; secoes: Item<SecaoId>[];
  modo: Modo; de: string; ate: string;
}

const LIGADOS: string[] = ["entradas", "saidas", "saldo", "areceber", "comprometida", "vencidas", "proximos7",
  "diagnostico", "fluxo", "tendencia", "categorias", "variacao", "orcamentos", "projecao", "parcelamentos"];
const itens = <T extends string>(o: Record<T, string>): Item<T>[] =>
  (Object.keys(o) as T[]).map(id => ({ id, on: LIGADOS.includes(id) }));

export const painelPadrao = (hoje: string): Painel => ({
  cartoes: itens(CARTOES), secoes: itens(SECOES), modo: "month", de: somarDias(hoje, -29), ate: hoje,
});

/** Lê o painel salvo, tolerando indicadores que surgiram ou sumiram numa versão nova. */
export function normalizarPainel(salvo: unknown, hoje: string): Painel {
  const p = painelPadrao(hoje);
  if (!salvo || typeof salvo !== "object") return p;
  const s = salvo as Partial<Painel>;
  const juntar = <T extends string>(a: Item<T>[] | undefined, base: Item<T>[]) => {
    if (!Array.isArray(a)) return base;
    const validos = a.filter((x, i) => base.some(b => b.id === x?.id) && a.findIndex(y => y?.id === x.id) === i);
    return [...validos.map(x => ({ id: x.id, on: !!x.on })), ...base.filter(b => !validos.some(v => v.id === b.id))];
  };
  const data = (v: unknown, d: string) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : d;
  return {
    cartoes: juntar(s.cartoes, p.cartoes), secoes: juntar(s.secoes, p.secoes),
    modo: ["month", "quarter", "year", "all", "custom"].includes(s.modo as string) ? s.modo! : "month",
    de: data(s.de, p.de), ate: data(s.ate, p.ate),
  };
}

// ─── Períodos ─────────────────────────────────────────────────────────────────

export interface Periodo { de: string; ate: string; rotulo: string }

const iso = (d: Date) => format(d, "yyyy-MM-dd");
const br  = (s: string) => s.split("-").reverse().join("/");

export function periodo(modo: Modo, ancora: Date, de: string, ate: string): Periodo {
  const a = ancora.getFullYear(), m = ancora.getMonth();
  switch (modo) {
    case "month":   return { de: iso(new Date(a, m, 1)), ate: iso(new Date(a, m + 1, 0)), rotulo: format(ancora, "MMMM yyyy", { locale: ptBR }) };
    case "quarter": {
      const q = getQuarter(ancora);
      return { de: iso(new Date(a, q * 3 - 3, 1)), ate: iso(new Date(a, q * 3, 0)), rotulo: `${q}º trim. ${a}` };
    }
    case "year":    return { de: `${a}-01-01`, ate: `${a}-12-31`, rotulo: String(a) };
    case "all":     return { de: "2000-01-01", ate: iso(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)), rotulo: "Tudo até este mês" };
    case "custom": {
      const [x, y] = de <= ate ? [de, ate] : [ate, de];
      return { de: x, ate: y, rotulo: `${br(x)} a ${br(y)}` };
    }
  }
}

/** Período imediatamente anterior, do mesmo tamanho (para comparar). */
export function periodoAnterior(modo: Modo, ancora: Date, p: Periodo): Periodo | null {
  if (modo === "all") return null;
  if (modo === "custom") {
    const n = diasEntre(p.de, p.ate) + 1;
    return { de: somarDias(p.de, -n), ate: somarDias(p.de, -1), rotulo: "" };
  }
  const passo = modo === "month" ? 1 : modo === "quarter" ? 3 : 12;
  return periodo(modo, new Date(ancora.getFullYear(), ancora.getMonth() - passo, 1), "", "");
}

/** Faixas do gráfico de tendência: dias, semanas, meses ou anos conforme o tamanho. */
export function faixas(modo: Modo, ancora: Date, p: Periodo, primeira: string): Periodo[] {
  const a = ancora.getFullYear(), m = ancora.getMonth();
  const mes = (y: number, k: number): Periodo => {
    const d = new Date(y, k, 1);
    return { de: iso(d), ate: iso(new Date(y, k + 1, 0)), rotulo: format(d, "MMM/yy", { locale: ptBR }) };
  };
  if (modo === "month")   return Array.from({ length: 6 }, (_, i) => mes(a, m - 5 + i));
  if (modo === "quarter") return Array.from({ length: 4 }, (_, i) => {
    const d = new Date(a, m - 9 + i * 3, 1), x = periodo("quarter", d, "", "");
    return { ...x, rotulo: `T${getQuarter(d)}/${format(d, "yy")}` };
  });
  if (modo === "year")    return Array.from({ length: 12 }, (_, i) => mes(a, i));

  const de = p.de < primeira ? primeira : p.de;
  const dias = Math.max(0, diasEntre(de, p.ate)) + 1;
  const [y, k] = de.split("-").map(Number);
  if (dias <= 14) return Array.from({ length: dias }, (_, i) => {
    const d = somarDias(de, i); return { de: d, ate: d, rotulo: `${d.slice(8)}/${d.slice(5, 7)}` };
  });
  if (dias <= 92 && modo === "custom") return Array.from({ length: Math.ceil(dias / 7) }, (_, i) => {
    const d = somarDias(de, i * 7), f = somarDias(d, 6);
    return { de: d, ate: f > p.ate ? p.ate : f, rotulo: `${d.slice(8)}/${d.slice(5, 7)}` };
  });
  const [yf, kf] = p.ate.split("-").map(Number);
  const meses = (yf - y) * 12 + kf - k + 1;
  const cortar = (f: Periodo): Periodo => ({ ...f, de: f.de < p.de ? p.de : f.de, ate: f.ate > p.ate ? p.ate : f.ate });
  if (meses <= 18) return Array.from({ length: meses }, (_, i) => cortar(mes(y, k - 1 + i)));
  return Array.from({ length: yf - y + 1 }, (_, i) =>
    cortar({ de: `${y + i}-01-01`, ate: `${y + i}-12-31`, rotulo: String(y + i) }));
}
