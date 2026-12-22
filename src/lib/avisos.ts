// Texto das notificações de vencimento. Módulo puro, usado pelo app aberto e
// pelo envio diário do servidor — os dois dizem exatamente a mesma coisa.
import type { Expense, RecurringExpense, RecurringSkip, Responsible } from "../types";
import { buildSkipSet, formatCurrency } from "./utils";
import { contasEmAberto, diasEntre, somarDias, type Conta } from "./vencimentos";

export interface PreferenciasAviso {
  /** Avisar com quantos dias de antecedência. */
  dias: number;
  /** "todas" ou só as contas do responsável que usa o aparelho. */
  escopo: "todas" | "minhas";
  /** Nome de quem usa o aparelho (o mesmo de Configurações). */
  usuario?: string;
}

export interface Aviso { titulo: string; corpo: string }

// A tela bloqueada mostra poucas linhas, e cada uma tem ~36 caracteres no
// iPhone (medido num aviso real); o nome encurta para o valor e o prazo caberem. Por isso: uma conta por linha, a cor diz a situação e o prazo é curto.
const MAX_LINHAS = 4;
const MAX_LINHA  = 36;

const curto = (s: string, max: number) => s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
const nome  = (c: Conta) => c.description?.trim() || "Sem descrição";
const reais = (v: number) => `R$ ${formatCurrency(v)}`;
const soma  = (l: Conta[]) => reais(l.reduce((s, e) => s + e.value, 0));

const prazo = (hoje: string, due: string): string => {
  const d = diasEntre(hoje, due);
  return d === 0 ? "hoje" : d === 1 ? "amanhã" : d === -1 ? "ontem" : `${due.slice(8, 10)}/${due.slice(5, 7)}`;
};

/** Monta o aviso com nome e valor de cada conta; `null` = nada a avisar. */
export function montarAviso(
  dados: {
    expenses: Expense[]; recurring: RecurringExpense[];
    recurringSkips: RecurringSkip[]; responsibles: Responsible[];
  },
  hoje: string, pref: PreferenciasAviso,
): Aviso | null {
  let contas = contasEmAberto(
    dados.expenses, dados.recurring, buildSkipSet(dados.recurringSkips), hoje, somarDias(hoje, pref.dias));

  if (pref.escopo === "minhas" && pref.usuario) {
    const ids = new Set(dados.responsibles.filter(r => r.name === pref.usuario).map(r => r.id));
    contas = contas.filter(c => ids.has(c.responsible_id));
  }
  if (!contas.length) return null;

  const vencidas = contas.filter(c => c.due_date < hoje);
  const aVencer  = contas.filter(c => c.due_date >= hoje);

  // Uma conta só: o título já diz tudo.
  if (contas.length === 1) {
    const c = contas[0], d = diasEntre(hoje, c.due_date);
    return {
      titulo: `${nome(c)}: ${reais(c.value)}`,
      corpo: d < 0 ? `🔴 Venceu ${d === -1 ? "ontem" : `há ${-d} dias`}`
        : `🟡 Vence ${d <= 1 ? prazo(hoje, c.due_date) : `em ${d} dias (${prazo(hoje, c.due_date)})`}`,
    };
  }

  // O que vence primeiro no topo: hoje e próximos dias, depois as atrasadas
  // (da mais recente para a mais antiga).
  const ordem  = [...aVencer, ...[...vencidas].reverse()];
  const linha  = (c: Conta) => {
    const n = c.installment_total && c.installment_total > 1 ? ` ${c.installment_no}/${c.installment_total}` : "";
    const fim = `${n} ${reais(c.value)} · ${prazo(hoje, c.due_date)}`;
    return `${c.due_date < hoje ? "🔴" : "🟡"} ${curto(nome(c), Math.max(8, MAX_LINHA - 3 - fim.length))}${fim}`;
  };
  const cabem  = ordem.length > MAX_LINHAS ? MAX_LINHAS - 1 : ordem.length;
  const linhas = ordem.slice(0, cabem).map(linha);
  const resto  = ordem.slice(cabem);
  if (resto.length) linhas.push(`+ ${resto.length} contas · ${soma(resto)}`);

  const situacao = !vencidas.length ? "a vencer" : !aVencer.length ? "vencidas" : "em aberto";
  return { titulo: `${contas.length} contas ${situacao}: ${soma(contas)}`, corpo: linhas.join("\n") };
}
