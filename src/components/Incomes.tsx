import React, { useState, useMemo } from "react";
import { format, parseISO, startOfMonth, endOfMonth, isWithinInterval, subMonths, addMonths } from "date-fns";
import { ptBR } from "date-fns/locale";
import { motion } from "motion/react";
import {
  ChevronLeft, ChevronRight, Clock, Trash2, Edit2,
  TrendingUp, StickyNote, RefreshCw, UserCheck, Search,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { cn, buildSkipSet } from "../lib/utils";
import { Income } from "../types";
import { NA_LIXEIRA } from "../lib/lixeira";
import ConfirmModal from "./ConfirmModal";
import MultiSelect from "./MultiSelect";
import IncomeModal from "./IncomeModal";
import LancamentoRapido, { BotoesRapidos, type EntradaRapida } from "./LancamentoRapido";
import { resumoDoMes, soma, type Explicacao } from "../lib/indicadores";
import BotaoExplicar from "./Explicacao";
import { entradasPrevistas, jaRecebida, resumoEntradas, type Entrada } from "../lib/entradas";

type IncomeRow = Entrada;

export default function Incomes() {
  const {
    incomes, expenses, recurring, responsibles, incomeTypes, recurringIncomes, recurringSkips,
    deleteItem, saveRecurringIncome, reais,
  } = useData();

  const [selectedMonth,  setSelectedMonth]  = useState(new Date());
  const [showModal,      setShowModal]      = useState(false);
  const [editingIncome,  setEditingIncome]  = useState<Income | null>(null);
  const [confirmId,      setConfirmId]      = useState<string | null>(null);
  const [rapido,         setRapido]         = useState<EntradaRapida | null>(null);
  const hoje = format(new Date(), "yyyy-MM-dd");
  const [virtualConfirmId, setVirtualConfirmId] = useState<string | null>(null);
  // Filtros da tela — a busca e os multi-seleção seguem o padrão de Minhas Despesas.
  const [busca,      setBusca]      = useState("");
  const [filtroTipo, setFiltroTipo] = useState<string[]>([]);
  const [filtroResp, setFiltroResp] = useState<string[]>([]);

  const activeRecurringIncomeIds = new Set(recurringIncomes.filter(r => r.active).map(r => r.id));

  const prevMonth = () => setSelectedMonth(m => subMonths(m, 1));
  const nextMonth = () => setSelectedMonth(m => addMonths(m, 1));

  // Incomes of selected month
  const monthIncomes = useMemo(() => {
    const start = startOfMonth(selectedMonth);
    const end   = endOfMonth(selectedMonth);
    return incomes
      .filter(i => {
        try { return isWithinInterval(parseISO(i.date), { start, end }); }
        catch { return false; }
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [incomes, selectedMonth]);

  // Ocorrências previstas das entradas que se repetem.
  // O app materializa a recorrência do mês corrente ao abrir; para os meses
  // seguintes ela ainda não existe como lançamento. Sem esta projeção o mês que
  // vem aparecia vazio, dava a impressão de que a recorrência não funcionava e
  // levava a lançar tudo de novo na mão (o lançamento manual então "cobria" o
  // mês e a automática nunca aparecia).
  const virtualIncomes = useMemo<IncomeRow[]>(() => {
    const mes = format(selectedMonth, "yyyy-MM");
    return entradasPrevistas(incomes, recurringIncomes, buildSkipSet(recurringSkips), hoje,
      format(endOfMonth(selectedMonth), "yyyy-MM-dd")).filter(i => i.date.startsWith(mes));
  }, [selectedMonth, recurringIncomes, incomes, recurringSkips, hoje]);

  // Lista exibida = lançamentos reais do mês + previstos das recorrências,
  // já passados pelos filtros da tela.
  const displayedIncomes = useMemo<IncomeRow[]>(() => {
    const q = busca.trim().toLowerCase();
    return [...monthIncomes, ...virtualIncomes]
      .filter(i => {
        if (filtroTipo.length && !filtroTipo.includes(i.type)) return false;
        if (filtroResp.length && !filtroResp.includes(i.responsible_id ?? "")) return false;
        if (!q) return true;
        const tipoNome = incomeTypes.find(t => t.id === i.type)?.name ?? i.type;
        return i.description.toLowerCase().includes(q)
          || (i.notes ?? "").toLowerCase().includes(q)
          || tipoNome.toLowerCase().includes(q)
          || (i.created_by ?? "").toLowerCase().includes(q);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [monthIncomes, virtualIncomes, busca, filtroTipo, filtroResp, incomeTypes]);

  const temFiltro = !!(busca || filtroTipo.length || filtroResp.length);
  const limparFiltros = () => { setBusca(""); setFiltroTipo([]); setFiltroResp([]); };

  // Balanço do mês inteiro, sem os filtros: buscar "salário" não muda o saldo da
  // família. Mesma conta do início (lib/indicadores.ts).
  const mesTela = format(selectedMonth, "yyyy-MM");
  const b = useMemo(
    () => resumoDoMes({ expenses, recurring, recurringSkips, incomes, recurringIncomes }, mesTela, hoje),
    [expenses, recurring, recurringSkips, incomes, recurringIncomes, mesTela, hoje]);
  // Só da lista na tela, já filtrada.
  const { recebido, aReceber, total: totalIncome } = resumoEntradas(displayedIncomes, hoje);
  // Num mês que ainda não começou não há saldo, só previsão.
  const mesFuturo = mesTela > hoje.slice(0, 7);
  const destaque  = mesFuturo ? b.previsto : b.saldoAtual;
  const explica: Explicacao = {
    titulo: mesFuturo ? "Previsto para o mês" : "Saldo atual",
    periodo: `${format(selectedMonth, "MMMM 'de' yyyy", { locale: ptBR })}, do primeiro ao último dia.`,
    inclui: "Entradas e despesas do mês, com parcelas e recorrentes. Não inclui sobra de meses anteriores nem o saldo do banco. Os filtros abaixo não mudam este quadro.",
    conta: mesFuturo
      ? "Tudo o que vai entrar menos todas as despesas do mês."
      : "Saldo atual = recebido até hoje menos despesas já pagas. Previsto no fim do mês = todas as entradas menos todas as despesas, pagas ou não.",
  };

  // Comparativo com o mês anterior: um número solto não diz se o mês foi bom.
  const totalMesAnterior = useMemo(() => {
    const anterior = subMonths(selectedMonth, 1);
    const start = startOfMonth(anterior);
    const end   = endOfMonth(anterior);
    return soma(incomes
      .filter(i => { try { return isWithinInterval(parseISO(i.date), { start, end }); } catch { return false; } }));
  }, [incomes, selectedMonth]);

  const variacao = totalMesAnterior > 0
    ? ((b.entradas - totalMesAnterior) / totalMesAnterior) * 100
    : null;

  const openAdd  = () => { setEditingIncome(null); setShowModal(true); };

  // A ocorrência prevista já traz o id que o app usaria ao gerá-la: salvar cria
  // a linha real daquele mês (nunca duplicada) e, com "repetir" ligado, atualiza
  // o modelo — o novo valor vale para os meses seguintes.
  const openEdit = ({ isVirtual: _v, ...inc }: IncomeRow) => { setEditingIncome(inc); setShowModal(true); };
  const closeModal = () => { setShowModal(false); setEditingIncome(null); };

  const alvo = incomes.find(i => i.id === confirmId);

  // Excluir uma ocorrência prevista = parar a recorrência (a linha ainda não
  // existe para ser apagada). Mesmo comportamento da tela de vencimentos.
  const virtualToStop = virtualIncomes.find(i => i.id === virtualConfirmId);
  const stopRecurring = () => {
    const tpl = recurringIncomes.find(r => r.id === virtualToStop?.recurring_income_id);
    if (tpl) saveRecurringIncome({ ...tpl, active: 0 }, true);
    setVirtualConfirmId(null);
  };

  return (
    <motion.div
      key="incomes"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      className="space-y-5 pb-20"
    >
      <BotoesRapidos onRapido={setRapido} onManual={openAdd} />

      {/* Month nav — o título da tela vive no cabeçalho verde do App. */}
      <div className="flex items-center justify-center gap-2">
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={prevMonth} aria-label="Mês anterior"
            className="p-2 rounded-xl hover:bg-slate-100 active:scale-95 transition-all">
            <ChevronLeft size={16} />
          </button>
          <span className="text-sm font-black uppercase tracking-widest w-24 text-center">
            {format(selectedMonth, "MMM yyyy", { locale: ptBR })}
          </span>
          <button onClick={nextMonth} aria-label="Próximo mês"
            className="p-2 rounded-xl hover:bg-slate-100 active:scale-95 transition-all">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* Balanço do mês */}
      <div className="card p-5">
        <div className="flex items-start justify-between">
          <p className="text-xs font-bold text-slate-600">{mesFuturo ? "Previsto para o mês" : "Saldo atual"}</p>
          <BotaoExplicar explica={explica} valor={reais(destaque)} className="-mt-3 -mr-3" />
        </div>
        <p className={cn("text-2xl font-black tracking-tight", destaque >= 0 ? "text-emerald-600" : "text-red-600")}>{reais(destaque)}</p>
        <p className="text-[11px] text-slate-500">
          {mesFuturo ? "o que vai entrar menos as despesas do mês" : "recebido até hoje menos despesas já pagas"}
        </p>
        <dl className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-sm">
          {[
            { r: "Recebido",           v: b.recebido, c: "text-emerald-600" },
            { r: "A receber",          v: b.aReceber, c: "text-violet-600" },
            { r: "Despesas pagas",     v: b.pago,     c: "text-slate-700" },
            { r: "Despesas em aberto", v: b.aberto,   c: "text-amber-600" },
          ].map(x => (
            <div key={x.r} className="flex justify-between gap-3">
              <dt className="text-slate-600 font-medium">{x.r}</dt>
              <dd className={cn("font-black whitespace-nowrap", x.c)}>{reais(x.v)}</dd>
            </div>
          ))}
          {!mesFuturo && <div className="flex justify-between gap-3 pt-2 border-t border-slate-100">
            <dt className="font-bold text-slate-700">Previsto no fim do mês</dt>
            <dd className={cn("font-black whitespace-nowrap", b.previsto >= 0 ? "text-emerald-600" : "text-red-600")}>{reais(b.previsto)}</dd>
          </div>}
        </dl>
        {variacao !== null && Math.abs(variacao) >= 1 && (
          <p className={cn("text-[12px] font-bold mt-2 flex items-center gap-1",
            variacao > 0 ? "text-emerald-600" : "text-amber-600")}>
            {variacao > 0 ? "▲" : "▼"} {Math.abs(variacao).toFixed(0)}% em entradas em relação ao mês anterior
            <span className="text-slate-400 font-medium">
              ({reais(totalMesAnterior)})
            </span>
          </p>
        )}
      </div>

      {/* Filtros — mesmo padrão de Minhas Despesas */}
      <div className="card p-4 space-y-3">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text" placeholder="Buscar por descrição, tipo, notas ou quem lançou…"
            value={busca} onChange={e => setBusca(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <MultiSelect
            allLabel="Todos os tipos" countLabel="tipos"
            emptyMessage="Nenhum tipo cadastrado"
            options={incomeTypes} selected={filtroTipo} onChange={setFiltroTipo}
          />
          <MultiSelect
            allLabel="Todos responsáveis" countLabel="responsáveis"
            emptyMessage="Nenhum responsável cadastrado"
            options={responsibles} selected={filtroResp} onChange={setFiltroResp}
          />
        </div>
        {temFiltro && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500 font-medium">
              {displayedIncomes.length} entrada{displayedIncomes.length === 1 ? "" : "s"} · {reais(totalIncome)}
            </span>
            <button onClick={limparFiltros} className="text-xs text-emerald-600 font-bold hover:underline shrink-0">
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {/* Empty state / list */}
      {displayedIncomes.length === 0 ? (
        <div className="card p-12 text-center">
          <TrendingUp size={44} className="text-emerald-300 mx-auto mb-3" />
          <p className="text-slate-500 font-bold text-sm">
            {temFiltro
              ? "Nenhuma entrada encontrada com esses filtros"
              : `Nenhuma entrada em ${format(selectedMonth, "MMMM yyyy", { locale: ptBR })}`}
          </p>
          <p className="text-slate-400 text-xs mt-1">
            {temFiltro ? "Ajuste ou limpe os filtros para ver os lançamentos." : "Use Falar, Foto ou Digitar para incluir uma entrada."}
          </p>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-100 flex justify-between items-center">
            <span className="text-xs font-black uppercase tracking-widest text-slate-700">
              {format(selectedMonth, "MMMM yyyy", { locale: ptBR })}
            </span>
            <span className="text-right">
              <span className="block text-sm font-black text-emerald-600">{reais(recebido)}</span>
              {aReceber > 0 && <span className="block text-[11px] font-bold text-violet-600">+ {reais(aReceber)} a receber</span>}
            </span>
          </div>

          <div className="divide-y divide-slate-50">
            {displayedIncomes.map(inc => {
              const resp = responsibles.find(r => r.id === inc.responsible_id);
              const [yearStr, monthStr, dayStr] = inc.date.split("-");
              const dateObj = new Date(parseInt(yearStr), parseInt(monthStr) - 1, parseInt(dayStr));
              const it = incomeTypes.find(t => t.id === inc.type);
              const futura = !jaRecebida(inc, hoje);
              return (
                <div key={inc.id} className={cn(
                  "flex items-center gap-4 px-5 py-4 hover:bg-slate-50 transition-colors",
                  futura && "bg-violet-50/40",
                )}>
                  {/* Date badge */}
                  <div className={cn(
                    "w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white shrink-0",
                    futura ? "bg-violet-400" : "bg-emerald-500",
                  )}>
                    <span className="text-base font-black leading-none">{dateObj.getDate()}</span>
                    <span className="text-[11px] opacity-80 font-bold">{format(dateObj, "MMM", { locale: ptBR })}</span>
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    {/* O título fica sozinho na linha para não ser truncado cedo
                        demais; os marcadores vão para a linha dos chips abaixo. */}
                    <p className="text-sm font-bold text-slate-900 truncate">{inc.description}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest"
                        style={it ? { backgroundColor: it.color + "22", color: it.color } : { backgroundColor: "#64748b22", color: "#64748b" }}
                      >
                        {it?.name ?? inc.type}
                      </span>
                      {futura && (
                        <span title="Só entra no saldo nesta data"
                          className="shrink-0 flex items-center gap-1 text-[10px] font-bold text-violet-700 bg-violet-100 px-2 py-0.5 rounded-full">
                          <Clock size={10} /> A receber
                        </span>
                      )}
                      {inc.recurring_income_id && activeRecurringIncomeIds.has(inc.recurring_income_id) && (
                        <span title="Repete todo mês"
                          className="shrink-0 flex items-center gap-0.5 text-[9px] font-bold text-teal-600 bg-teal-100 px-2 py-0.5 rounded-full uppercase tracking-widest">
                          <RefreshCw size={9} /> Mês
                        </span>
                      )}
                      {resp && <p className="text-[11px] text-slate-500 uppercase font-medium">{resp.name}</p>}
                    </div>
                    {inc.created_by && !inc.isVirtual && (
                      <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                        <UserCheck size={10} /> lançado por {inc.created_by}
                      </p>
                    )}
                    {inc.notes && (
                      <p className="text-[11px] text-slate-400 italic mt-0.5 flex items-center gap-1">
                        <StickyNote size={10} /> {inc.notes}
                      </p>
                    )}
                  </div>

                  {/* Value + actions */}
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <p className={cn("text-sm font-black", futura ? "text-violet-600" : "text-emerald-600")}>
                      {reais(inc.value)}
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(inc)}
                        title={inc.isVirtual ? "Editar esta entrada futura" : "Editar"}
                        className="p-2.5 text-slate-500 hover:text-blue-600 bg-slate-50 hover:bg-blue-50 rounded-lg transition-colors">
                        <Edit2 size={16} />
                      </button>
                      <button
                        onClick={() => inc.isVirtual ? setVirtualConfirmId(inc.id) : setConfirmId(inc.id)}
                        title={inc.isVirtual ? "Parar de repetir" : "Excluir"}
                        className="p-2.5 text-slate-500 hover:text-red-600 bg-slate-50 hover:bg-red-50 rounded-lg transition-colors">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {aReceber > 0 && (
        <p className="text-[12px] text-violet-700 font-medium px-1">
          As entradas <strong>a receber</strong> passam para o saldo sozinhas na data marcada.
        </p>
      )}

      {rapido && <LancamentoRapido entrada={rapido} destino="entrada" onClose={() => setRapido(null)} />}
      <IncomeModal open={showModal} editing={editingIncome} onClose={closeModal} />

      <ConfirmModal
        open={!!virtualConfirmId}
        title="Parar de repetir?"
        confirmLabel="Parar"
        message={`"${virtualToStop?.description ?? ""}" deixará de ser lançada automaticamente nos próximos meses. Os lançamentos já feitos não são afetados.`}
        onConfirm={stopRecurring}
        onCancel={() => setVirtualConfirmId(null)}
      />

      <ConfirmModal
        open={!!confirmId}
        title={`Excluir "${alvo?.description ?? ""}"?`}
        message={`${alvo ? `Entrada de ${reais(alvo.value)} em ${alvo.date.split("-").reverse().join("/")}. ` : ""}${NA_LIXEIRA}`}
        onConfirm={() => { if (confirmId) deleteItem("incomes", confirmId); setConfirmId(null); }}
        onCancel={() => setConfirmId(null)}
      />
    </motion.div>
  );
}
