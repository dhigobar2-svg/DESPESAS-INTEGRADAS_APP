// O que sai do app: período, nome do arquivo, CSV e texto do WhatsApp. Puro, para
// a prévia mostrar exatamente o mesmo conteúdo que será enviado.
import type { Category, Responsible } from "../types";
import { centavos, formatarReais, formatCurrency } from "./utils";
import type { Conta } from "./vencimentos";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const br = (d: string) => d.split("-").reverse().join("/");

export interface Recorte { mes?: string; de?: string; ate?: string; mesAtual: string }

/** Texto do período que vai no topo da prévia e do relatório. */
export function rotuloPeriodo({ mes, de, ate, mesAtual }: Recorte): string {
  if (de && ate) return `${br(de)} a ${br(ate)}`;
  if (de)  return `A partir de ${br(de)}`;
  if (ate) return `Até ${br(ate)}`;
  if (mes) return `${MESES[Number(mes.slice(5)) - 1]} de ${mes.slice(0, 4)}${mes === mesAtual ? ", com atrasadas de meses anteriores" : ""}`;
  return "Todas as datas";
}

/** Só o período: nada de nome de pessoa, busca ou valor no nome do arquivo. */
export function nomeArquivo(tipo: "relatorio" | "despesas", { mes, de, ate }: Recorte, ext: "pdf" | "csv"): string {
  const dia = (d: string) => d.split("-").reverse().join("-");
  const periodo = de && ate ? `${dia(de)}-a-${dia(ate)}` : de ? `a-partir-de-${dia(de)}` : ate ? `ate-${dia(ate)}`
    : mes ? `${MESES[Number(mes.slice(5)) - 1].normalize("NFD").replace(/[\u0300-\u036f]/g, "")}-${mes.slice(0, 4)}` : "todas-as-datas";
  return `${tipo}-${periodo}.${ext}`;
}

export const situacao = (e: Conta) => e.paid ? "Pago" : e.isVirtual ? "Prevista" : "Pendente";

/** Célula de CSV: aspas quando preciso e nada que a planilha execute como fórmula. */
export function celulaCSV(v: string): string {
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function gerarCSV(lista: Conta[], categorias: Category[], responsaveis: Responsible[]): string {
  const linhas = lista.map(e => [
    e.due_date ? br(e.due_date) : "", celulaCSV(e.description ?? ""),
    celulaCSV(categorias.find(c => c.id === e.category_id)?.name ?? ""),
    centavos(e.value).toFixed(2).replace(".", ","),
    celulaCSV(responsaveis.find(r => r.id === e.responsible_id)?.name ?? ""), situacao(e), celulaCSV(e.notes ?? ""),
  ]);
  return "\uFEFF" + [["Vencimento", "Descrição", "Categoria", "Valor", "Responsável", "Status", "Notas"], ...linhas].map(l => l.join(";")).join("\n");
}

export function textoWhatsApp(lista: Conta[], categorias: Category[], periodo: string): string {
  const total = centavos(lista.reduce((s, e) => s + e.value, 0));
  return [`*Relatório de despesas*`, `Período: ${periodo}`, "",
    ...lista.map(e => `*${e.due_date ? br(e.due_date) : "Sem data"}* ${e.description || "Sem descrição"} (${
      categorias.find(c => c.id === e.category_id)?.name ?? "Sem categoria"}): R$ ${formatCurrency(e.value)} (${situacao(e)})`),
    "", `*Total: ${formatarReais(total)}* em ${lista.length} ${lista.length === 1 ? "item" : "itens"}`].join("\n");
}
