// Regra ÚNICA de "o que está em aberto": telas, resumo do início, Visão Geral e
// notificações (servidor) usam estas funções. Antes cada tela tinha a sua, com
// janelas diferentes — a de vencidas só olhava 3 meses para trás, e a conta
// recorrente que ninguém pagou simplesmente sumia da lista depois disso.
//
// Módulo puro (sem React nem DOM): também roda dentro das funções do servidor.
import type { Expense, RecurringExpense } from "../types";
import { chaveDaLinha, chaveOcorrencia, idOcorrencia, ocorrenciasNoMes } from "./utils";

/** Despesa real, ou ocorrência de recorrência ainda não lançada (`isVirtual`). */
export type Conta = Expense & { isVirtual?: boolean };

const MESES_PARA_TRAS  = 12;
const MESES_PARA_FRENTE = 36;

const mesDe  = (iso: string) => iso.slice(0, 7);
const indice = (mes: string) => Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1;

/** Soma dias a uma data `yyyy-MM-dd`, em data local (sem passar por UTC). */
export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  const r = new Date(a, m - 1, d + dias);
  return `${r.getFullYear()}-${String(r.getMonth() + 1).padStart(2, "0")}-${String(r.getDate()).padStart(2, "0")}`;
}

/** Diferença em dias inteiros entre duas datas ISO (b − a). */
export function diasEntre(a: string, b: string): number {
  const utc = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/**
 * Ocorrências de recorrências ativas que ainda não viraram despesa, entre `de`
 * (opcional) e `ate`. O id é o determinístico: gravar a linha virtual como está
 * a transforma na despesa real, sem risco de duplicar.
 */
export function ocorrenciasPrevistas(
  expenses: Expense[], recurring: RecurringExpense[], skips: Set<string>,
  hoje: string, ate: string, de?: string,
): Conta[] {
  const ativas = recurring.filter(r => r.active);
  if (!ativas.length) return [];

  const porTemplate = new Map<string, Expense[]>();
  // Lançamentos antigos, de antes do vínculo por recurring_id.
  const legado = new Set<string>();
  for (const e of expenses) {
    legado.add(`${e.description}|${e.due_date}|${e.value}`);
    if (!e.recurring_id) continue;
    const l = porTemplate.get(e.recurring_id);
    if (l) l.push(e); else porTemplate.set(e.recurring_id, [e]);
  }

  const out: Conta[] = [];
  const iHoje = indice(mesDe(hoje));
  for (const rec of ativas) {
    const linhas    = porTemplate.get(rec.id) ?? [];
    const cobertas  = new Set(linhas.map(e => chaveDaLinha(e, rec)));
    const primeira  = linhas.reduce<string | undefined>(
      (m, e) => e.due_date && (!m || e.due_date < m) ? e.due_date : m, undefined);
    // Início: o que vier antes entre a âncora e o primeiro lançamento. Cadastro
    // antigo sem nenhum dos dois só vale do mês atual em diante.
    const inicio = [rec.start_date, primeira].filter((x): x is string => !!x).sort()[0] ?? `${mesDe(hoje)}-01`;
    // Só o mensal simples pode ter a âncora movida; nos demais ela define o ciclo.
    const simples = (rec.frequency ?? "monthly") === "monthly" && (rec.interval_n ?? 1) <= 1;
    const regra   = simples ? { ...rec, start_date: inicio } : rec;

    const i0 = Math.max(indice(mesDe(inicio)), iHoje - MESES_PARA_TRAS, de ? indice(mesDe(de)) : -Infinity);
    const i1 = Math.min(indice(mesDe(ate)), iHoje + MESES_PARA_FRENTE);
    for (let i = i0; i <= i1; i++) {
      for (const due of ocorrenciasNoMes(regra, Math.floor(i / 12), (i % 12) + 1)) {
        if (due > ate || (de && due < de)) continue;
        const chave = chaveOcorrencia(rec, due);
        if (cobertas.has(chave) || skips.has(`${rec.id}_${chave}`)) continue;
        if (legado.has(`${rec.description}|${due}|${rec.value}`)) continue;
        out.push({
          id:             idOcorrencia(rec, due),
          category_id:    rec.category_id,
          description:    rec.description,
          date:           hoje,
          due_date:       due,
          value:          rec.value,
          responsible_id: rec.responsible_id,
          paid:           0,
          recurring_id:   rec.id,
          isVirtual:      true,
        });
      }
    }
  }
  return out;
}

/**
 * Tudo que está em aberto com vencimento até `ate`, do mais antigo ao mais novo.
 * Uma conta não paga NUNCA sai daqui pelo tempo — só quando é paga ou excluída.
 */
export function contasEmAberto(
  expenses: Expense[], recurring: RecurringExpense[], skips: Set<string>,
  hoje: string, ate: string,
): Conta[] {
  return [
    ...expenses.filter(e => !e.paid && !!e.due_date && e.due_date <= ate),
    ...ocorrenciasPrevistas(expenses, recurring, skips, hoje, ate),
  ].sort((a, b) => a.due_date.localeCompare(b.due_date) || (a.description ?? "").localeCompare(b.description ?? ""));
}

/** Linha virtual → despesa pronta para gravar. */
export function materializar(c: Conta, extra: Partial<Expense> = {}): Expense {
  const { isVirtual: _virtual, ...linha } = c;
  return { ...linha, ...extra };
}

/** Quanto uma recorrência pesa por mês (semanal ×52/12, anual ÷12…). */
export function valorMensal(rec: RecurringExpense): number {
  const n = Math.max(1, rec.interval_n ?? 1);
  switch (rec.frequency ?? "monthly") {
    case "weekly": return rec.value * 52 / 12 / n;
    case "yearly": return rec.value / 12 / n;
    default:       return rec.value / n;
  }
}

// ─── Lista de despesas ────────────────────────────────────────────────────────

/**
 * Ordem útil para quem abre a lista: vencidas (mais antiga primeiro), depois as
 * a vencer (mais próxima primeiro), por fim as pagas (mais recente primeiro).
 * A ordem antiga — vencimento decrescente — punha no topo a última parcela de
 * cada compra, anos à frente.
 */
export function ordenarPorUrgencia<T extends Expense>(lista: T[], hoje: string): T[] {
  const grupo = (e: Expense) => e.paid ? 2 : e.due_date < hoje ? 0 : 1;
  return [...lista].sort((a, b) =>
    grupo(a) - grupo(b) ||
    (a.paid ? b.due_date.localeCompare(a.due_date) : a.due_date.localeCompare(b.due_date)) ||
    (a.description ?? "").localeCompare(b.description ?? ""));
}

/**
 * Recolhe as parcelas futuras: de cada compra parcelada ficam as que vencem até
 * `limite` e, se nenhuma vence, só a próxima. `ocultas` diz quantas ficaram de
 * fora por compra, para a tela oferecer "ver todas".
 */
export function recolherParcelas<T extends Expense>(
  lista: T[], limite: string, expandidas: Set<string> = new Set(),
): { visiveis: T[]; ocultas: Map<string, number> } {
  const futuras = new Map<string, T[]>();
  const temAtual = new Set<string>();
  for (const e of lista) {
    if (!e.installment_id) continue;
    if (e.due_date <= limite) { temAtual.add(e.installment_id); continue; }
    const l = futuras.get(e.installment_id);
    if (l) l.push(e); else futuras.set(e.installment_id, [e]);
  }
  const esconder = new Set<string>();
  const ocultas  = new Map<string, number>();
  for (const [grupo, linhas] of futuras) {
    const ordenadas = [...linhas].sort((a, b) => a.due_date.localeCompare(b.due_date));
    const fora = temAtual.has(grupo) ? ordenadas : ordenadas.slice(1);
    if (!fora.length) continue;
    ocultas.set(grupo, fora.length);
    if (!expandidas.has(grupo)) for (const e of fora) esconder.add(e.id);
  }
  return { visiveis: lista.filter(e => !esconder.has(e.id)), ocultas };
}
