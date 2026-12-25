import React, { useMemo, useState, useEffect } from "react";
import { format, parseISO, startOfToday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { motion } from "motion/react";
import {
  CheckCircle2, Clock, Plus, StickyNote, Edit2, Trash2, RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { cn, buildSkipSet } from "../lib/utils";
import { contasEmAberto, diasEntre, materializar, somarDias, type Conta } from "../lib/vencimentos";
import { soma, type Explicacao } from "../lib/indicadores";
import BotaoExplicar from "./Explicacao";
import { Expense } from "../types";
import BotaoIcone from "./BotaoIcone";
import FaixaRolavel from "./FaixaRolavel";
import ExpenseModal from "./ExpenseModal";
import { NA_LIXEIRA } from "../lib/lixeira";
import ConfirmModal from "./ConfirmModal";

type FutureEntry = Conta;
export type FiltroVencimentos = "tudo" | "overdue" | "upcoming" | "pending" | "recurring";

const FILTROS: { id: FiltroVencimentos; rotulo: string }[] = [
  { id: "tudo",      rotulo: "Tudo" },
  { id: "overdue",   rotulo: "Vencidas" },
  { id: "upcoming",  rotulo: "7 dias" },
  { id: "pending",   rotulo: "Este mês" },
  { id: "recurring", rotulo: "Recorrentes" },
];

interface Props {
  filter?: FiltroVencimentos;
}

export default function FutureExpenses({ filter }: Props) {
  const {
    expenses, categories, responsibles, recurring, recurringSkips,
    togglePaid, deleteItem, lancarDespesas, pularOcorrencia, reais,
  } = useData();
  const [showModal,       setShowModal]       = useState(false);
  const [editingExp,      setEditingExp]      = useState<Expense | null>(null);
  const [confirmId,       setConfirmId]       = useState<string | null>(null);
  const [virtualDefaults, setVirtualDefaults] = useState<Partial<Expense> | null>(null);
  const [virtualConfirm,  setVirtualConfirm]  = useState<Conta | null>(null);
  const [filtro,          setFiltro]          = useState<FiltroVencimentos>(filter ?? "tudo");
  const [mesesAFrente,    setMesesAFrente]    = useState(1);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  const today    = startOfToday();
  const todayStr = format(today, "yyyy-MM-dd");
  const fimDoMes = (n: number) => format(new Date(today.getFullYear(), today.getMonth() + n + 1, 0), "yyyy-MM-dd");
  const in7days  = somarDias(todayStr, 7);
  const ate      = fimDoMes(mesesAFrente);

  // Vencidas e a vencer saem da mesma regra (lib/vencimentos.ts), a mesma do
  // resumo do início e das notificações.
  const contas = useMemo(
    () => contasEmAberto(expenses, recurring, buildSkipSet(recurringSkips), todayStr, ate),
    [expenses, recurring, recurringSkips, todayStr, ate],
  );
  const recorrente = (e: Conta) => e.isVirtual || !!e.recurring_id;

  // As vencidas aparecem em TODOS os filtros (só "Recorrentes" as restringe).
  // Antes, quem abria por "Vence em breve" via a conta sumir no dia seguinte ao
  // vencimento — o filtro escondia justamente o que ficou para trás.
  const filteredOverdue = contas.filter(e => e.due_date < todayStr && (filtro !== "recurring" || recorrente(e)));
  const futuras = contas.filter(e => e.due_date >= todayStr && (
    filtro === "overdue"   ? false :
    filtro === "upcoming"  ? e.due_date <= in7days :
    filtro === "pending"   ? e.due_date <= fimDoMes(0) :
    filtro === "recurring" ? recorrente(e) : true));

  const filteredGrouped: Record<string, Conta[]> = {};
  for (const e of futuras) (filteredGrouped[e.due_date.slice(0, 7)] ??= []).push(e);

  const monthCount   = Object.keys(filteredGrouped).length;
  const alvo = expenses.find(e => e.id === confirmId);

  const br = (d: string) => d.split("-").reverse().join("/");
  const janela = filtro === "upcoming" ? `De hoje até ${br(in7days)}.` : filtro === "pending" ? `De hoje até ${br(fimDoMes(0))}.` : `De hoje até ${br(ate)}.`;
  const explicaVencidas: Explicacao = {
    titulo: "Vencidas", periodo: `Vencimento antes de hoje, ${br(todayStr)}, de qualquer mês.`,
    inclui: filtro === "recurring" ? "Só recorrentes não pagas, por causa do filtro escolhido." : "Todas as contas não pagas. Elas aparecem em qualquer filtro, para nenhuma ser esquecida.",
    conta: "Soma do valor de cada conta. O número ao lado do nome é a quantidade." };
  const explicaAVencer: Explicacao = {
    titulo: "A vencer", periodo: filtro === "overdue" ? "O filtro Vencidas não mostra contas a vencer." : janela,
    inclui: filtro === "recurring" ? "Só recorrentes não pagas, já lançadas ou previstas." : "Contas não pagas: avulsas, parcelas e recorrentes, já lançadas ou previstas.",
    conta: "Soma do valor de cada conta. O número ao lado do nome é a quantidade." };

  // ── Shared expense row renderer ───────────────────────────────────────────────
  const renderExpenseRow = (e: FutureEntry, isOverdueSection = false) => {
    const cat       = categories.find(c => c.id === e.category_id);
    const resp      = responsibles.find(r => r.id === e.responsible_id);
    const dueDate   = parseISO(e.due_date);
    const daysUntil = diasEntre(todayStr, e.due_date);
    const nome      = e.description || "despesa sem descrição";
    const daysLate  = Math.abs(daysUntil);

    // Future urgency
    const isUrgent   = !isOverdueSection && daysUntil <= 3;
    const isWarning  = !isOverdueSection && daysUntil <= 7;

    return (
      <div
        key={e.id}
        className={cn(
          "px-4 py-4 hover:bg-slate-50 transition-colors",
          e.isVirtual && "bg-violet-50/40",
          isOverdueSection && "bg-red-50/30",
        )}
      >
        <div className="flex items-start gap-3">
        {/* Date badge */}
        <div className={cn(
          "w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white shrink-0",
          isOverdueSection ? "bg-red-600" : isUrgent ? "bg-red-500" : isWarning ? "bg-amber-500" : "bg-slate-600",
        )}>
          <span className="text-base font-black leading-none">{dueDate.getDate()}</span>
          <span className="text-[11px] font-bold">
            {format(dueDate, "MMM", { locale: ptBR })}
          </span>
        </div>

        {/* Valor grande em tela estreita desce de linha, em vez de espremer o nome. */}
        <div className="flex-1 min-w-0 flex flex-wrap gap-x-3">
        <div className="flex-1 min-w-[7.5rem]">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="min-w-0 text-sm font-bold text-slate-900 break-words">{nome}</p>
            {!!e.installment_total && e.installment_total > 1 && (
              <span className="shrink-0 text-[10px] font-bold text-indigo-600 bg-indigo-100 px-1.5 py-0.5 rounded-full">
                {e.installment_no}/{e.installment_total}
              </span>
            )}
            {recorrente(e) && (
              <span className="shrink-0 flex items-center gap-0.5 text-[9px] font-bold text-violet-500 bg-violet-100 px-1.5 py-0.5 rounded-full uppercase tracking-widest">
                <RefreshCw size={8} />
                REC
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cat?.color ?? "#94a3b8" }} />
            <p className="text-[11px] text-slate-500 uppercase font-medium">
              {cat?.name ?? "Sem categoria"} · {resp?.name ?? "Sem responsável"}
            </p>
          </div>
          {!e.isVirtual && e.notes && (
            <p className="text-[11px] text-slate-600 italic mt-0.5 flex items-center gap-1">
              <StickyNote size={10} />
              {e.notes}
            </p>
          )}
          {/* Overdue indicator */}
          {isOverdueSection && (
            <p className="text-[11px] font-bold text-red-600 mt-0.5 flex items-center gap-1">
              <AlertTriangle size={10} />
              {daysLate === 1 ? "Vencida há 1 dia" : `Vencida há ${daysLate} dias`}
            </p>
          )}
          {/* Future urgency indicator */}
          {!isOverdueSection && isWarning && (
            <p className={cn(
              "text-[11px] font-bold mt-0.5 flex items-center gap-1",
              isUrgent ? "text-red-500" : "text-amber-500",
            )}>
              <Clock size={10} />
              {daysUntil === 0
                ? "Vence hoje!"
                : daysUntil === 1
                ? "Vence amanhã!"
                : `Vence em ${daysUntil} dias`}
            </p>
          )}
        </div>

        <p className="ml-auto text-sm font-black text-slate-900 shrink-0">{reais(e.value)}</p>
        </div>
        </div>

        {/* Ações numa linha própria: ao lado do valor, os alvos de 44 px não
            deixariam espaço para o nome da despesa. */}
        <div className="flex items-center gap-3 mt-3">
          <button aria-label={`Marcar pago: ${nome}`}
            onClick={() => {
              if (e.isVirtual) {
                // A linha prevista já traz o id determinístico da ocorrência.
                lancarDespesas([materializar(e, { paid: 1 })], [], "Pagamento registrado!");
              } else {
                togglePaid(e.id);
              }
            }}
            className="px-4 rounded-full text-xs font-bold flex items-center gap-1.5 bg-slate-100 text-slate-700 hover:bg-emerald-50 transition-colors">
            <CheckCircle2 size={15} /> Marcar pago
          </button>
          <span className="flex-1" />
          <BotaoIcone rotulo={`Editar ${nome}`} icone={Edit2} onClick={() => {
            if (e.isVirtual) {
              setVirtualDefaults({
                id: e.id,
                category_id: e.category_id,
                description: e.description,
                due_date: e.due_date,
                value: e.value,
                responsible_id: e.responsible_id,
                recurring_id: e.recurring_id,
              });
            } else {
              setEditingExp(e);
            }
          }} />
          <BotaoIcone rotulo={`${e.isVirtual ? "Ignorar esta" : "Excluir"}: ${nome}`} icone={Trash2} tom="perigo"
            onClick={() => e.isVirtual ? setVirtualConfirm(e) : setConfirmId(e.id)} />
        </div>
      </div>
    );
  };

  return (
    <motion.div
      key="futures"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      className="space-y-5 pb-20"
    >
      {/* Filtro sempre visível: antes ele vinha da tela inicial e não havia como
          sair dele aqui dentro. */}
      <FaixaRolavel rotulo="Filtrar vencimentos">
        {FILTROS.map(f => (
          <button key={f.id} onClick={() => setFiltro(f.id)} aria-pressed={filtro === f.id}
            className={cn("shrink-0 px-4 rounded-full text-xs font-bold border transition-colors",
              filtro === f.id ? "bg-violet-600 text-white border-violet-600" : "bg-white text-slate-600 border-slate-200")}>
            {f.rotulo}
          </button>
        ))}
      </FaixaRolavel>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3">
        <div className={cn("card p-4", filteredOverdue.length > 0 && "border-red-200 bg-red-50/50")}>
          <div className="flex items-start justify-between">
            <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Vencidas · {filteredOverdue.length}</p>
            <BotaoExplicar explica={explicaVencidas} className="-mt-3 -mr-3" />
          </div>
          <p className={cn("text-lg min-[400px]:text-xl font-black tracking-tight", filteredOverdue.length ? "text-red-600" : "text-slate-800")}>
            {reais(soma(filteredOverdue))}
          </p>
        </div>
        <div className="card p-4">
          <div className="flex items-start justify-between">
            <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">A vencer · {futuras.length}</p>
            <BotaoExplicar explica={explicaAVencer} className="-mt-3 -mr-3" />
          </div>
          <p className="text-lg min-[400px]:text-xl font-black tracking-tight text-slate-800">{reais(soma(futuras))}</p>
        </div>
      </div>

      {/* Empty state */}
      {filteredOverdue.length === 0 && monthCount === 0 ? (
        <div className="card p-12 text-center">
          <CheckCircle2 size={44} className="text-emerald-400 mx-auto mb-3" />
          <p className="text-slate-500 font-bold text-sm">
            {filtro !== "tudo" ? "Nenhuma despesa neste filtro." : "Nenhuma despesa pendente!"}
          </p>
          <p className="text-slate-600 text-xs mt-1">
            {filtro !== "tudo" ? "Escolha outro filtro acima." : "Você está em dia com tudo."}
          </p>
        </div>
      ) : (
        <>
          {/* ── Overdue section ──────────────────────────────────────────────── */}
          {filteredOverdue.length > 0 && (
            <div className="card overflow-hidden border border-red-200">
              <div className="bg-red-500 px-5 py-3.5 flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={14} className="text-white" />
                  <span className="text-xs font-black uppercase tracking-widest text-white">
                    {filteredOverdue.length} vencida{filteredOverdue.length > 1 ? "s" : ""}
                  </span>
                </div>
                <span className="text-sm font-black text-white">
                  {reais(soma(filteredOverdue))}
                </span>
              </div>
              <div className="divide-y divide-slate-50">
                {filteredOverdue.map(e => renderExpenseRow(e, true))}
              </div>
            </div>
          )}

          {/* ── Future months ────────────────────────────────────────────────── */}
          {Object.entries(filteredGrouped).map(([month, exps]: [string, FutureEntry[]]) => {
            const [yearStr, monthStr] = month.split("-");
            const monthDate  = new Date(parseInt(yearStr), parseInt(monthStr) - 1, 1);
            const monthTotal = soma(exps);

            return (
              <div key={month} className="card overflow-hidden">
                {/* Month header */}
                <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-100 flex justify-between items-center">
                  <span className="text-xs font-black uppercase tracking-widest text-slate-700">
                    {format(monthDate, "MMMM yyyy", { locale: ptBR })}
                  </span>
                  <span className="text-sm font-black text-red-500">
                    {reais(monthTotal)}
                  </span>
                </div>
                <div className="divide-y divide-slate-50">
                  {exps.map(e => renderExpenseRow(e, false))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {(filtro === "tudo" || filtro === "recurring") && mesesAFrente < 12 && (
        <button onClick={() => setMesesAFrente(12)} className="btn-secondary w-full">
          Ver os próximos 12 meses
        </button>
      )}


      <ExpenseModal
        open={showModal || !!editingExp || !!virtualDefaults}
        editing={editingExp}
        defaultValues={virtualDefaults ?? undefined}
        onClose={() => { setShowModal(false); setEditingExp(null); setVirtualDefaults(null); }}
      />

      <ConfirmModal
        open={!!confirmId}
        title={`Excluir "${alvo?.description || "despesa sem descrição"}"?`}
        message={`${alvo ? `${reais(alvo.value)}, vencimento em ${alvo.due_date.split("-").reverse().join("/")}. ` : ""}${NA_LIXEIRA}`}
        onConfirm={() => {
          if (confirmId) deleteItem("expenses", confirmId);
          setConfirmId(null);
        }}
        onCancel={() => setConfirmId(null)}
      />

      <ConfirmModal
        open={!!virtualConfirm}
        title="Ignorar esta ocorrência"
        confirmLabel="Ignorar"
        message={`Tirar "${virtualConfirm?.description}" de ${virtualConfirm?.due_date.split("-").reverse().join("/")} da lista? As próximas continuam. Para parar de repetir, edite e desligue "Repetir automaticamente".`}
        onConfirm={() => { if (virtualConfirm) pularOcorrencia(virtualConfirm); setVirtualConfirm(null); }}
        onCancel={() => setVirtualConfirm(null)}
      />
    </motion.div>
  );
}
