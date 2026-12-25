// Regras de um lançamento válido. Puro: a tela usa para apontar o campo, e os
// dois servidores usam de novo antes de gravar.
import type { Linha } from "./backup.ts";

/** Frequências oferecidas na tela: cada uma vira um par (frequency, interval_n). */
export const FREQUENCIAS = [
  { valor: "weekly-1",  rotulo: "Toda semana" },
  { valor: "weekly-2",  rotulo: "A cada 15 dias" },
  { valor: "monthly-1", rotulo: "Todo mês" },
  { valor: "monthly-2", rotulo: "A cada 2 meses" },
  { valor: "monthly-3", rotulo: "A cada 3 meses" },
  { valor: "monthly-6", rotulo: "A cada 6 meses" },
  { valor: "yearly-1",  rotulo: "Todo ano" },
] as const;
export const partesFrequencia = (v: string) => {
  const [freq, n] = v.split("-");
  return { frequency: freq as "weekly" | "monthly" | "yearly", interval_n: Number(n) };
};

export const MAX_PARCELAS = 60;
const VALOR_MAXIMO = 100_000_000;

export function dataValida(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split("-").map(Number), x = new Date(Date.UTC(a, m - 1, d));
  return a >= 2000 && a <= 2100 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}
const inteiro = (v: unknown, de: number, ate: number) => typeof v === "number" && Number.isInteger(v) && v >= de && v <= ate;
const vazio = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/** Só se exige categoria ou responsável quando existe algum para escolher. */
export interface Regras { temCategorias: boolean; temResponsaveis: boolean }

/** Problemas de uma linha do banco, por coluna. Vazio = pode gravar. */
export function errosDaLinha(tabela: string, l: Linha, r: Regras): Record<string, string> {
  const e: Record<string, string> = {};
  const recorrente = tabela.startsWith("recurring_"), entrada = tabela.endsWith("incomes");
  if (!["expenses", "incomes", "recurring_expenses", "recurring_incomes"].includes(tabela)) return e;

  if (vazio(l.description)) e.description = "Escreva o que foi.";
  if (typeof l.value !== "number" || !Number.isFinite(l.value) || Math.round(l.value * 100) <= 0) e.value = "Informe um valor maior que zero.";
  else if (l.value >= VALOR_MAXIMO) e.value = "Esse valor é alto demais. Confira os números.";
  if (entrada) {
    if (vazio(l.type)) e.type = "Escolha o tipo da entrada.";
  } else {
    if (r.temCategorias && vazio(l.category_id)) e.category_id = "Escolha a categoria.";
    if (r.temResponsaveis && vazio(l.responsible_id)) e.responsible_id = "Escolha de quem é este lançamento.";
  }
  if (recorrente) {
    if (!inteiro(l.day_of_month, 1, 31)) e.day_of_month = "O dia da repetição precisa ser de 1 a 31.";
    if ((!vazio(l.frequency) && !["weekly", "monthly", "yearly"].includes(String(l.frequency)))
      || (!vazio(l.interval_n) && !inteiro(l.interval_n, 1, 60))) e.frequency = "Escolha de quanto em quanto tempo repete.";
    if (!vazio(l.start_date) && !dataValida(l.start_date)) e.start_date = "A data de início da repetição não existe.";
  } else {
    if (!dataValida(l.date)) e.date = entrada ? "Informe uma data que exista." : "Informe a data da compra.";
    if (!entrada && !dataValida(l.due_date)) e.due_date = "Informe a data de vencimento.";
    if (!vazio(l.installment_total) && !(inteiro(l.installment_total, 2, MAX_PARCELAS) && inteiro(l.installment_no, 1, l.installment_total as number))) {
      e.installment_total = `Escolha de 2 a ${MAX_PARCELAS} parcelas.`;
    }
  }
  return e;
}

// ─── Formulário ───────────────────────────────────────────────────────────────

/** Na ordem em que aparecem na tela: o resumo de erros segue esta ordem. */
export const CAMPOS = {
  descricao: "Descrição", valor: "Valor", categoria: "Categoria", responsavel: "Responsável",
  data: "Data da compra", vencimento: "Vencimento", parcelas: "Parcelas", repetir: "Repetição",
} as const;
export type Campo = keyof typeof CAMPOS;
export type Erros = Partial<Record<Campo, string>>;

export interface Formulario {
  description: string; value?: number; date: string; due_date: string;
  category_id: string; responsible_id: string;
  parcelas: number; valorEhTotal: boolean; repetir: string;
}

export function errosDoFormulario(f: Formulario, r: Regras, entrada = false): Erros {
  const l = errosDaLinha(entrada ? "incomes" : "expenses", { ...f, type: f.category_id }, r), e: Erros = {};
  if (l.description) e.descricao = l.description;
  if (l.value) e.valor = l.value;
  if (l.category_id ?? l.type) e.categoria = l.category_id ?? l.type;
  if (l.responsible_id) e.responsavel = l.responsible_id;
  if (l.date) e.data = l.date;
  if (l.due_date) e.vencimento = l.due_date;
  if (f.parcelas !== 1) {
    if (!inteiro(f.parcelas, 2, MAX_PARCELAS)) e.parcelas = `Escolha de 2 a ${MAX_PARCELAS} parcelas.`;
    else if (f.repetir) e.parcelas = "Escolha parcelar ou repetir, não os dois.";
    else if (!e.valor && f.valorEhTotal && Math.round(f.value! * 100) < f.parcelas) e.parcelas = `O valor é pequeno demais para ${f.parcelas} parcelas.`;
  }
  if (f.repetir && !FREQUENCIAS.some(x => x.valor === f.repetir)) e.repetir = "Escolha de quanto em quanto tempo repete.";
  return e;
}

export const dataBR = (iso: string) => iso.split("-").reverse().join("/");
const igual = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

interface Existente { id: string; description: string; value: number; date: string; due_date?: string; recurring_id?: string; recurring_income_id?: string }
/** Mesma descrição, mesmo valor e mesma data (vencimento ou compra). */
export function provavelDuplicada<T extends Existente>(l: Existente, existentes: T[]): T | undefined {
  const nome = igual(l.description), cent = Math.round(l.value * 100);
  // A data em que uma recorrente foi gerada não diz nada sobre a compra.
  const solta = (x: Existente) => !x.recurring_id && !x.recurring_income_id;
  return existentes.find(x => x.id !== l.id && Math.round(x.value * 100) === cent && igual(x.description) === nome
    && ((x.due_date || x.date) === (l.due_date || l.date) || (x.date === l.date && solta(x) && solta(l))));
}

/** Não impedem de salvar, mas pedem um "sim" consciente. */
export function avisosDoFormulario(f: Formulario, hoje: string, comecaRepeticao: boolean): string[] {
  const a: string[] = [];
  if (dataValida(f.date) && dataValida(f.due_date) && f.due_date < f.date) {
    a.push(`O vencimento (${dataBR(f.due_date)}) é antes da data da compra (${dataBR(f.date)}).`);
  }
  if (comecaRepeticao && f.repetir && dataValida(f.due_date) && f.due_date.slice(0, 7) < hoje.slice(0, 7)) {
    a.push(`A repetição começa em ${dataBR(f.due_date)}. O que venceu desde essa data vai aparecer como vencido.`);
  }
  return a;
}
