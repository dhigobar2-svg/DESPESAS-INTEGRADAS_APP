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

const MAX_LINHAS = 6;

const quando = (hoje: string, due: string): string => {
  const d = diasEntre(hoje, due);
  if (d < -1)  return `venceu há ${-d} dias`;
  if (d === -1) return "venceu ontem";
  if (d === 0) return "vence HOJE";
  if (d === 1) return "vence amanhã";
  return `vence ${due.slice(8, 10)}/${due.slice(5, 7)}`;
};

const soma = (l: Conta[]) => formatCurrency(l.reduce((s, e) => s + e.value, 0));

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

  const partes: string[] = [];
  if (aVencer.length)  partes.push(`${aVencer.length} a vencer: R$ ${soma(aVencer)}`);
  if (vencidas.length) partes.push(`${vencidas.length} vencida${vencidas.length > 1 ? "s" : ""}: R$ ${soma(vencidas)}`);

  // O que vence primeiro no topo: hoje e próximos dias, depois as atrasadas
  // (da mais recente para a mais antiga).
  const ordem  = [...aVencer, ...[...vencidas].reverse()];
  const linhas = ordem.slice(0, MAX_LINHAS).map(c => {
    const parcela = c.installment_total && c.installment_total > 1
      ? ` (${c.installment_no}/${c.installment_total})` : "";
    return `• ${c.description || "Sem descrição"}${parcela} — R$ ${formatCurrency(c.value)}, ${quando(hoje, c.due_date)}`;
  });
  if (ordem.length > MAX_LINHAS) linhas.push(`… e mais ${ordem.length - MAX_LINHAS}`);

  return { titulo: partes.join(" · "), corpo: linhas.join("\n") };
}
