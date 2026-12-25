// Nomes e vínculos usados na exclusão, na lixeira e na transferência de lançamentos.
import type { Lista, Linha } from "./backup.ts";

interface Uso { tabela: string; col: string; lista: Lista; um: string; varios: string }
/** Quem aponta para cada cadastro. Cadastro em uso só sai com transferência. */
export const USOS: Record<string, { oQue: string; refs: Uso[] }> = {
  categories: { oQue: "categoria", refs: [
    { tabela: "expenses", col: "category_id", lista: "expenses", um: "despesa", varios: "despesas" },
    { tabela: "recurring_expenses", col: "category_id", lista: "recurring", um: "despesa que se repete", varios: "despesas que se repetem" },
    { tabela: "budgets", col: "category_id", lista: "budgets", um: "orçamento", varios: "orçamentos" }] },
  responsibles: { oQue: "responsável", refs: [
    { tabela: "expenses", col: "responsible_id", lista: "expenses", um: "despesa", varios: "despesas" },
    { tabela: "recurring_expenses", col: "responsible_id", lista: "recurring", um: "despesa que se repete", varios: "despesas que se repetem" },
    { tabela: "incomes", col: "responsible_id", lista: "incomes", um: "entrada", varios: "entradas" },
    { tabela: "recurring_incomes", col: "responsible_id", lista: "recurringIncomes", um: "entrada que se repete", varios: "entradas que se repetem" }] },
  income_types: { oQue: "tipo de entrada", refs: [
    { tabela: "incomes", col: "type", lista: "incomes", um: "entrada", varios: "entradas" },
    { tabela: "recurring_incomes", col: "type", lista: "recurringIncomes", um: "entrada que se repete", varios: "entradas que se repetem" }] },
};

/** ["12 despesas", "1 orçamento"]: vazio quando ninguém usa o cadastro. */
export function usosDe(tabela: string, id: string, dados: Partial<Record<Lista, unknown[]>>): string[] {
  return (USOS[tabela]?.refs ?? []).flatMap(r => {
    const n = ((dados[r.lista] ?? []) as Linha[]).filter(l => l[r.col] === id).length;
    return n ? [`${n} ${n === 1 ? r.um : r.varios}`] : [];
  });
}

export const TIPOS: Record<string, string> = {
  expenses: "Despesa", incomes: "Entrada", notes: "Nota", categories: "Categoria", responsibles: "Responsável",
  budgets: "Orçamento", income_types: "Tipo de entrada", recurring_expenses: "Despesa que se repete", recurring_incomes: "Entrada que se repete",
};
export const nomeItem = (tabela: string, l: Linha) =>
  String(l.description || l.name || l.title || (tabela === "budgets" ? `Orçamento de ${String(l.month ?? "").split("-").reverse().join("/")}` : `${TIPOS[tabela] ?? "Item"} sem nome`));

export interface ItemLixeira {
  tabela: string; id: string; dados: Linha;
  excluido_em: string; excluido_por: string | null; restaurado_em: string | null; restaurado_por: string | null;
}
export const NA_LIXEIRA = "Fica na Lixeira por 30 dias e pode voltar, em Configurações.";
