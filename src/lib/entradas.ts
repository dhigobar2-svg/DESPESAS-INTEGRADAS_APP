// Entradas e a data em que elas passam a existir como dinheiro. Módulo puro.
//
// Regra única: uma entrada só é RECEBIDA a partir da própria data. Antes disso
// ela é "a receber" — aparece na previsão, nunca no saldo atual.
import type { Income, RecurringIncome } from "../types";
import { chaveOcorrencia, isRecurringIncomeCovered, ocorrenciasNoMes } from "./utils";

/** Ocorrência que ainda não virou lançamento; o id já é o definitivo. */
export type Entrada = Income & { isVirtual?: boolean };

export const jaRecebida = (i: Pick<Income, "date">, hoje: string) => !!i.date && i.date <= hoje;

export function resumoEntradas(lista: Income[], hoje: string) {
  let recebido = 0, aReceber = 0;
  for (const i of lista) if (jaRecebida(i, hoje)) recebido += i.value; else aReceber += i.value;
  return { recebido, aReceber, total: recebido + aReceber };
}

/** Recorrências previstas do mês atual até `ate`, ainda não lançadas. */
export function entradasPrevistas(
  incomes: Income[], modelos: RecurringIncome[], pulos: Set<string>, hoje: string, ate: string,
): Entrada[] {
  const [a, m] = hoje.split("-").map(Number);
  const [af, mf] = ate.split("-").map(Number);
  const meses = Math.min(36, (af - a) * 12 + mf - m);
  const out: Entrada[] = [];
  for (const tpl of modelos) {
    if (!tpl.active) continue;
    for (let k = 0; k <= meses; k++) {
      const d = new Date(a, m - 1 + k, 1);
      for (const date of ocorrenciasNoMes(tpl, d.getFullYear(), d.getMonth() + 1)) {
        const chave = chaveOcorrencia(tpl, date);
        if (date > ate || pulos.has(`${tpl.id}_${chave}`) || isRecurringIncomeCovered(incomes, tpl, date)) continue;
        out.push({
          id: `recinc_${tpl.id}_${chave}`, description: tpl.description, value: tpl.value, date, type: tpl.type,
          responsible_id: tpl.responsible_id, recurring: 0, recurring_income_id: tpl.id, isVirtual: true,
        });
      }
    }
  }
  return out;
}
