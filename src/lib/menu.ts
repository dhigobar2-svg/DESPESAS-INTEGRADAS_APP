// Telas do app. Lista única e fixa: o menu do início, os títulos do cabeçalho e
// os atalhos do ícone saem daqui, então um item não aparece num lugar e some no
// outro. Não depende de aparelho, conexão nem pessoa.
export const TELAS = [
  { id: "overview", titulo: "Visão Geral",         resumo: "Seus indicadores, no período que quiser" },
  { id: "expenses", titulo: "Minhas Despesas",     resumo: "Lançamentos e vencimentos" },
  { id: "incomes",  titulo: "Entradas / Receitas", resumo: "Salário e rendas" },
  { id: "notes",    titulo: "Bloco de Notas",      resumo: "Anotações e lembretes" },
  { id: "settings", titulo: "Configurações",       resumo: "Ajustes e perfil" },
] as const;

export type TelaId = typeof TELAS[number]["id"];
export type Tab = "menu" | TelaId;

export const ehTela = (v: unknown): v is TelaId => TELAS.some(t => t.id === v);
export const tituloTela = (t: Tab) => TELAS.find(x => x.id === t)?.titulo ?? "Despesas Integradas";
