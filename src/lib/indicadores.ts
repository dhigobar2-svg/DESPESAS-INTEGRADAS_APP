// Cálculo de TODOS os indicadores do app (início, Entradas e Visão Geral) e a
// explicação de cada um. Módulo puro, coberto por indicadores.test.ts: a tela só
// mostra, nunca soma por conta própria. Antes cada tela tinha a sua conta e o
// mesmo "previsto" podia sair diferente em lugares diferentes.
import type { Budget, Category, Expense, Income, RecurringExpense, RecurringIncome, RecurringSkip, Responsible } from "../types";
import { entradasPrevistas, resumoEntradas, type Entrada } from "./entradas";
import { faixas, type CartaoId, type Modo, type Periodo, type SecaoId } from "./painel";
import { buildSkipSet, centavos, rotuloMes } from "./utils";
import { contasEmAberto, diasEntre, ocorrenciasPrevistas, somarDias, valorMensal, type Conta } from "./vencimentos";

export interface Dados {
  expenses: Expense[]; recurring: RecurringExpense[]; recurringSkips: RecurringSkip[];
  incomes: Income[]; recurringIncomes: RecurringIncome[];
}

/** Soma já em centavos exatos (sem a sobra de ponto flutuante). */
export const soma = (l: { value: number }[]) => centavos(l.reduce((s, x) => s + (Number(x.value) || 0), 0));
const menos = (a: number, b: number) => centavos(a - b);
const na    = (d: string | undefined, p: Pick<Periodo, "de" | "ate">) => !!d && d >= p.de && d <= p.ate;

/** Último dia do mês que fica `n` meses depois do mês `yyyy-MM` (0 = o próprio). */
export function fimDoMes(mes: string, n = 0): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(a, m + n, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ─── Mês (início e tela de Entradas) ──────────────────────────────────────────

export function resumoDoMes(dados: Dados, mes: string, hoje: string) {
  const skips = buildSkipSet(dados.recurringSkips), fim = fimDoMes(mes);
  const p = { de: `${mes}-01`, ate: fim };
  const despesas = ([...dados.expenses, ...ocorrenciasPrevistas(dados.expenses, dados.recurring, skips, hoje, fim)] as Conta[])
    .filter(e => na(e.due_date, p));
  const entradas = ([...dados.incomes, ...entradasPrevistas(dados.incomes, dados.recurringIncomes, skips, hoje, fim)] as Entrada[])
    .filter(i => na(i.date, p));
  const r = resumoEntradas(entradas, hoje);
  const recebido = centavos(r.recebido), aReceber = centavos(r.aReceber), total = soma(despesas);
  const pago = soma(despesas.filter(e => e.paid));
  return {
    total, pago, aberto: menos(total, pago), recebido, aReceber, entradas: centavos(recebido + aReceber),
    saldoAtual: menos(recebido, pago), previsto: menos(recebido + aReceber, total), qtd: despesas.length,
  };
}

export function resumoInicio(dados: Dados, hoje: string) {
  const mes = hoje.slice(0, 7), fimMes = fimDoMes(mes), fimProx = fimDoMes(mes, 1), em7 = somarDias(hoje, 7);
  // Mesma regra da tela Vencimentos e das notificações (lib/vencimentos.ts).
  const abertas  = contasEmAberto(dados.expenses, dados.recurring, buildSkipSet(dados.recurringSkips), hoje, fimProx);
  const vencidas = abertas.filter(e => e.due_date < hoje);
  const ativas   = dados.recurring.filter(r => r.active);
  return {
    ...resumoDoMes(dados, mes, hoje), mes, fimMes, fimProx, vencidas, totalVencidas: soma(vencidas),
    pendente:  soma(abertas.filter(e => e.due_date <= fimMes)),
    aVencer:   abertas.length - vencidas.length,
    em7dias:   abertas.filter(e => e.due_date >= hoje && e.due_date <= em7).length,
    // Semanal e anual pelo peso mensal: somar o IPVA cheio parecia conta de todo mês.
    recorrentes: ativas.length, recorrenteMes: soma(ativas.map(r => ({ value: valorMensal(r) }))),
  };
}

// ─── Visão Geral ──────────────────────────────────────────────────────────────

export interface Filtros { categorias: string[]; responsaveis: string[] }
export interface Pedido extends Dados {
  categories: Category[]; responsibles: Responsible[]; budgets: Budget[];
  modo: Modo; ancora: Date; p: Periodo; anterior: Periodo | null; filtros: Filtros; hoje: string;
}

export function calcularPainel(x: Pedido) {
  const { p, anterior, hoje, categories, responsibles, filtros } = x;
  const mesHoje = hoje.slice(0, 7), fim6 = fimDoMes(mesHoje, 6), ate = p.ate > fim6 ? p.ate : fim6;
  const passaCat  = (id: string) => !filtros.categorias.length || filtros.categorias.includes(id);
  const passaResp = (id?: string) => !filtros.responsaveis.length || filtros.responsaveis.includes(id ?? "");
  const skips = buildSkipSet(x.recurringSkips), f = (e: Conta) => passaCat(e.category_id) && passaResp(e.responsible_id);

  // Lançadas + recorrentes previstas ainda não lançadas. Sem as previstas, o mês
  // que vem parecia folgado e "sobrava" dinheiro que já tinha dono.
  const todas = ([...x.expenses, ...ocorrenciasPrevistas(x.expenses, x.recurring, skips, hoje, ate)] as Conta[]).filter(f);
  const abertas7 = contasEmAberto(x.expenses, x.recurring, skips, hoje, somarDias(hoje, 7)).filter(f);
  const todasEntradas = ([...x.incomes, ...entradasPrevistas(x.incomes, x.recurringIncomes, skips, hoje, ate)] as Entrada[])
    .filter(i => passaResp(i.responsible_id));

  const doPeriodo = todas.filter(e => na(e.due_date, p));
  const antes     = anterior ? todas.filter(e => na(e.due_date, anterior)) : [];
  const saidas    = soma(doPeriodo);
  const r         = resumoEntradas(todasEntradas.filter(i => na(i.date, p)), hoje);
  const recebido  = centavos(r.recebido), aReceber = centavos(r.aReceber), entradas = centavos(r.total);
  const pago      = soma(doPeriodo.filter(e => e.paid));
  const vencidas  = abertas7.filter(e => e.due_date < hoje), prox = abertas7.filter(e => e.due_date >= hoje);

  // Média só sobre os dias que já passaram: dividir dezembro por 31 no dia 5
  // fazia o ritmo de gasto parecer seis vezes menor.
  const ateMedia  = p.ate < hoje ? p.ate : hoje;
  const primeira  = todas.reduce((m, e) => e.due_date && e.due_date < m ? e.due_date : m, hoje);
  const deMedia   = p.de < primeira ? primeira : p.de;
  const diasMedia = deMedia <= ateMedia ? diasEntre(deMedia, ateMedia) + 1 : 0;

  const porCat = categories.map(c => {
    const v = soma(doPeriodo.filter(e => e.category_id === c.id)), a = soma(antes.filter(e => e.category_id === c.id));
    return { id: c.id, name: c.name, color: c.color, value: v, antes: a, dif: menos(v, a) };
  });
  const conhecidas = new Set(categories.map(c => c.id));
  const semCat = soma(doPeriodo.filter(e => !conhecidas.has(e.category_id)));
  if (semCat > 0) porCat.push({ id: "", name: "Sem categoria", color: "#94a3b8", value: semCat, antes: 0, dif: 0 });

  // Compras parceladas ainda em aberto (independe do período).
  const grupos = new Map<string, Conta[]>();
  for (const e of todas) if (e.installment_id) grupos.set(e.installment_id, [...(grupos.get(e.installment_id) ?? []), e]);
  const parceladas = [...grupos.entries()].map(([id, l]) => {
    const falta = l.filter(e => !e.paid), total = l[0].installment_total ?? l.length;
    return { id, nome: l[0].description, falta: soma(falta), restam: falta.length, total, pagas: total - falta.length,
             fim: falta.reduce((m, e) => e.due_date > m ? e.due_date : m, "") };
  }).filter(g => g.restam > 0).sort((a, b) => b.falta - a.falta);

  // Próximos 6 meses, a partir do mês que vem.
  const projecao = Array.from({ length: 6 }, (_, i) => {
    const mes = fimDoMes(mesHoje, i + 1).slice(0, 7), l = todas.filter(e => e.due_date.startsWith(mes) && !e.paid);
    const parcelas = soma(l.filter(e => e.installment_id)), recorrentes = soma(l.filter(e => !e.installment_id && e.recurring_id));
    return { mes, name: rotuloMes(mes).replace("/20", "/"), value: soma(l), parcelas, recorrentes, avulsas: menos(soma(l), parcelas + recorrentes) };
  });

  const mesOrc = x.modo === "month" ? p.de.slice(0, 7) : mesHoje;
  const orcamentos = x.budgets.filter(b => b.month === mesOrc && b.limit_value > 0 && passaCat(b.category_id)).map(b => {
    const cat = categories.find(c => c.id === b.category_id);
    // O orçamento é da família: não encolhe com o filtro de responsável.
    const gasto = soma(x.expenses.filter(e => e.category_id === b.category_id && e.due_date?.startsWith(mesOrc)));
    return { ...b, nome: cat?.name ?? "Sem categoria", cor: cat?.color ?? "#94a3b8", gasto, resta: menos(b.limit_value, gasto), pct: gasto / b.limit_value * 100 };
  }).sort((a, b) => b.pct - a.pct);

  const tendencia = faixas(x.modo, x.ancora, p, primeira).map(k => ({
    name: k.rotulo, Entradas: soma(todasEntradas.filter(i => na(i.date, k))), Saídas: soma(todas.filter(e => na(e.due_date, k))),
  }));

  const aberto = menos(saidas, pago), vencidasP = soma(doPeriodo.filter(e => !e.paid && e.due_date < hoje));
  return {
    doPeriodo, saidas, entradas, recebido, aReceber, pago, aberto, vencidasP, aVencer: menos(aberto, vencidasP),
    saldoAtual: menos(recebido, pago), saldo: menos(entradas, saidas),
    saidasAntes: soma(antes), entradasAntes: anterior ? soma(todasEntradas.filter(i => na(i.date, anterior))) : 0,
    vencidas, prox, diasMedia, media: diasMedia ? centavos(soma(doPeriodo.filter(e => e.due_date <= ateMedia)) / diasMedia) : 0,
    fixas: soma(doPeriodo.filter(e => e.recurring_id)),
    maior: [...doPeriodo].sort((a, b) => b.value - a.value),
    porCat: porCat.filter(c => c.value > 0).sort((a, b) => b.value - a.value),
    variacao: porCat.filter(c => anterior && c.id && Math.abs(c.dif) >= 1).sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif)).slice(0, 6),
    porResp: [...responsibles.map(q => ({ name: q.name, value: soma(doPeriodo.filter(e => e.responsible_id === q.id)) })),
      { name: "Sem responsável", value: soma(doPeriodo.filter(e => !responsibles.some(q => q.id === e.responsible_id))) }]
      .filter(q => q.value > 0).sort((a, b) => b.value - a.value),
    parceladas, totalParcelas: centavos(parceladas.reduce((s, g) => s + g.falta, 0)), projecao, mesOrc, orcamentos, tendencia,
  };
}

// ─── De onde veio cada número ─────────────────────────────────────────────────

export interface Explicacao { titulo: string; periodo: string; inclui: string; conta: string }
const br = (d: string) => d.split("-").reverse().join("/");

export type InicioId = "total" | "pendente" | "entradas" | "saldo" | "breve" | "recorrente" | "vencidas";

export function explicarInicio(id: InicioId, hoje: string): Explicacao {
  const mes = hoje.slice(0, 7), nome = rotuloMes(mes), doMes = `De 01/${mes.slice(5)} a ${br(fimDoMes(mes))}.`;
  const lista: Record<InicioId, Explicacao> = {
    total: { titulo: "Total geral", periodo: doMes,
      inclui: "Todas as despesas com vencimento neste mês, pagas ou não: avulsas, parcelas do mês e recorrentes.",
      conta: "Soma do valor de cada despesa. Contas atrasadas de meses anteriores ficam de fora daqui e aparecem em Pendente." },
    pendente: { titulo: "Pendente", periodo: `Tudo o que vence até ${br(fimDoMes(mes))}, inclusive o que ficou atrasado de meses anteriores.`,
      inclui: "Só despesas ainda não pagas: avulsas, parcelas e recorrentes.",
      conta: "Soma do que falta pagar. Quando você marca uma conta como paga, ela sai daqui. Por incluir atrasos antigos, pode passar do Total geral." },
    entradas: { titulo: "Entradas", periodo: doMes,
      inclui: "O número grande é o dinheiro que já entrou, com data até hoje. Abaixo fica o que ainda vai entrar neste mês, contando entradas que se repetem.",
      conta: "Soma das entradas do mês. Cada uma passa de \"a receber\" para recebida sozinha, no dia marcado." },
    saldo: { titulo: "Saldo atual e previsto", periodo: doMes,
      inclui: "Entradas e despesas deste mês. Não inclui sobra de meses anteriores nem o saldo do banco.",
      conta: "Saldo atual = entradas já recebidas menos despesas já pagas. Previsto = todas as entradas do mês menos todas as despesas do mês, pagas ou não." },
    breve: { titulo: "Vence em breve", periodo: `De hoje até ${br(somarDias(hoje, 7))}. Se nada vence nesses 7 dias, mostra o que vence até ${br(fimDoMes(mes, 1))}.`,
      inclui: "Quantidade de contas não pagas, contando as que vencem hoje e as recorrentes. Contas já vencidas aparecem no aviso vermelho.",
      conta: "É uma contagem de contas, não um valor. É o mesmo número do selo em Minhas Despesas." },
    recorrente: { titulo: "Recorrente por mês", periodo: "Um mês típico, não um mês específico.",
      inclui: "Despesas que se repetem e estão ligadas.",
      conta: "Soma do peso mensal de cada uma: a mensal entra inteira, a anual é dividida por 12 e a semanal vira a média de um mês." },
    vencidas: { titulo: "Contas vencidas", periodo: `Vencimento antes de hoje, ${br(hoje)}.`,
      inclui: "Despesas não pagas de qualquer mês, inclusive recorrentes que não foram marcadas como pagas.",
      conta: `Soma do valor de cada conta atrasada. O resumo é de ${nome}, mas o atraso não some quando o mês vira.` },
  };
  return lista[id];
}

export function explicarCartao(id: CartaoId, p: Periodo, hoje: string): Explicacao {
  const per = p.de <= "2000-01-01" ? `Do primeiro lançamento até ${br(p.ate)}.` : `De ${br(p.de)} a ${br(p.ate)}.`;
  const agora = "Situação de hoje, não muda com o período escolhido.";
  const saidas = "Despesas com vencimento no período, pagas ou não, incluindo parcelas e recorrentes previstas.";
  const lista: Record<CartaoId, Omit<Explicacao, "titulo"> & { titulo: string }> = {
    entradas: { titulo: "Entradas", periodo: per, inclui: "O número grande é o que já foi recebido até hoje. O que tem data futura aparece como \"a receber\".", conta: "Soma das entradas do período. A comparação usa o total de entradas do período anterior." },
    saidas: { titulo: "Saídas", periodo: per, inclui: saidas, conta: "Soma do valor de cada despesa. A comparação usa o período anterior do mesmo tamanho." },
    saldo: { titulo: "Saldo atual", periodo: per, inclui: "Entradas e despesas do período. Não inclui sobra de períodos anteriores nem o saldo do banco.", conta: "Recebido até hoje menos despesas já pagas. O previsto é o total de entradas menos o total de despesas do período." },
    areceber: { titulo: "A receber", periodo: per, inclui: "Entradas com data depois de hoje, inclusive as que se repetem.", conta: "Soma dessas entradas. Elas só entram no saldo no dia marcado." },
    comprometida: { titulo: "Renda comprometida", periodo: per, inclui: `${saidas} E todas as entradas do período, recebidas ou não.`, conta: "Saídas divididas pelas entradas. Até 70% é saudável, de 70% a 90% pede atenção e acima de 90% é apertado." },
    vencidas: { titulo: "Contas vencidas", periodo: agora, inclui: "Contas não pagas com vencimento antes de hoje, de qualquer mês.", conta: "Soma do valor dessas contas." },
    proximos7: { titulo: "Vence em 7 dias", periodo: `De hoje até ${br(somarDias(hoje, 7))}. Não muda com o período escolhido.`, inclui: "Contas não pagas que vencem nesses dias, inclusive hoje e as recorrentes.", conta: "Soma do valor dessas contas." },
    abertas: { titulo: "Em aberto no período", periodo: per, inclui: "Despesas do período ainda não pagas, vencidas ou a vencer.", conta: "Saídas menos o que já foi pago." },
    pago: { titulo: "Já pago no período", periodo: per, inclui: "Despesas do período marcadas como pagas.", conta: "Soma do valor de cada uma. O mês é o do vencimento, não o do dia do pagamento." },
    mediaDia: { titulo: "Média por dia", periodo: per, inclui: "Despesas com vencimento até hoje, pagas ou não.", conta: "Total dividido pelos dias que já passaram no período. Dias que ainda não chegaram não contam." },
    maior: { titulo: "Maior despesa", periodo: per, inclui: saidas, conta: "A despesa de maior valor do período. Em compras parceladas, vale a parcela, não a compra toda." },
    fixas: { titulo: "Gastos fixos", periodo: per, inclui: "Despesas do período que vêm de uma recorrência.", conta: "Soma do valor delas. O percentual é a parte que representam das saídas." },
    parcelado: { titulo: "Dívida em parcelas", periodo: "Tudo o que falta pagar, em qualquer mês.", inclui: "Parcelas ainda não pagas de todas as compras parceladas.", conta: "Soma dessas parcelas." },
  };
  return lista[id];
}

export function explicarSecao(id: SecaoId, p: Periodo, hoje: string, mesOrc: string): Explicacao {
  const per = p.de <= "2000-01-01" ? `Do primeiro lançamento até ${br(p.ate)}.` : `De ${br(p.de)} a ${br(p.ate)}.`;
  const desp = "Despesas com vencimento no período, pagas ou não, incluindo parcelas e recorrentes previstas.";
  const m1 = fimDoMes(hoje.slice(0, 7), 1).slice(0, 7), m6 = fimDoMes(hoje.slice(0, 7), 6).slice(0, 7);
  const lista: Record<SecaoId, Explicacao> = {
    diagnostico: { titulo: "O que merece atenção", periodo: "Contas vencidas e dos próximos 7 dias valem para hoje. O resto segue o período escolhido.", inclui: "Atrasos, vencimentos próximos, orçamentos a partir de 80%, saídas maiores que entradas e categorias que subiram 20% ou mais.", conta: "O app compara os mesmos números dos cartões acima e mostra só o que pede uma decisão." },
    fluxo: { titulo: "Fluxo do período", periodo: per, inclui: desp, conta: "Pago + vencido + a vencer = total de saídas. A sobra ou falta é o total de entradas menos o total de saídas." },
    tendencia: { titulo: "Entradas e saídas", periodo: "Cada barra é um pedaço do tempo, com o período escolhido no fim.", inclui: "Entradas e despesas lançadas mais as recorrentes previstas.", conta: "Soma de cada pedaço. Uma barra de mês futuro é previsão." },
    categorias: { titulo: "Gastos por categoria", periodo: per, inclui: desp, conta: "Soma das despesas de cada categoria." },
    variacao: { titulo: "O que mais mudou", periodo: `${per} Comparado com o período anterior do mesmo tamanho.`, inclui: "Até 6 categorias, com diferença de pelo menos R$ 1,00.", conta: "Gasto deste período menos o gasto do anterior, por categoria." },
    orcamentos: { titulo: "Orçamentos do mês", periodo: `${rotuloMes(mesOrc)}.`, inclui: "Categorias com limite definido em Configurações e as despesas já lançadas nelas, de toda a família.", conta: "Gasto dividido pelo limite. Fica amarelo a partir de 80% e vermelho acima de 100%." },
    projecao: { titulo: "Próximos 6 meses", periodo: `De ${rotuloMes(m1)} a ${rotuloMes(m6)}. O mês atual e as contas vencidas ficam de fora.`, inclui: "Recorrentes ligadas, parcelas em aberto e contas avulsas já lançadas para esses meses.", conta: "A recorrente repete o valor de hoje, sem reajuste. A parcela entra no mês em que vence. O orçamento e as entradas não entram, e gastos ainda não lançados, como mercado, também não. Por isso o gasto real tende a ser maior." },
    parcelamentos: { titulo: "Compras parceladas", periodo: "Tudo o que falta pagar, em qualquer mês.", inclui: "Compras com pelo menos uma parcela em aberto.", conta: "Soma das parcelas não pagas de cada compra." },
    maiores: { titulo: "Maiores despesas", periodo: per, inclui: desp, conta: "As 7 despesas de maior valor. Compra parcelada entra com o valor da parcela." },
    responsaveis: { titulo: "Gastos por responsável", periodo: per, inclui: desp, conta: "Soma das despesas em nome de cada pessoa." },
  };
  return lista[id];
}
