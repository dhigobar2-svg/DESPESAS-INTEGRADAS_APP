import React, { useState, useMemo, useEffect } from "react";
import { format, parseISO } from "date-fns";
import {
  FileText, Share2, Trash2, Edit2,
  ChevronLeft, ChevronRight, CheckCircle2, Download, StickyNote, RefreshCw, UserCheck,
} from "lucide-react";
import { motion } from "motion/react";
import { useData } from "../context/DataContext";
import { buildSkipSet, formatarReais, cn, rotuloMes } from "../lib/utils";
import { entradasPrevistas, jaRecebida, resumoEntradas } from "../lib/entradas";
import { materializar, ocorrenciasPrevistas, ordenarPorUrgencia, recolherParcelas, type Conta } from "../lib/vencimentos";
import { gerarCSV, nomeArquivo, rotuloPeriodo, situacao, textoWhatsApp } from "../lib/exportar";
import { soma } from "../lib/indicadores";
import BotaoExplicar from "./Explicacao";
import ConfirmarEnvio, { type Formato } from "./ConfirmarEnvio";
import ExpenseModal from "./ExpenseModal";
import { NA_LIXEIRA } from "../lib/lixeira";
import ConfirmModal from "./ConfirmModal";
import BotaoIcone from "./BotaoIcone";
import FilterBar from "./FilterBar";
import FutureExpenses, { type FiltroVencimentos } from "./FutureExpenses";
import { BotoesRapidos, type EntradaRapida } from "./LancamentoRapido";
import { Expense } from "../types";

const PAGE_SIZE = 30;

interface Props {
  openNewOnMount?: boolean;
  initialResponsibleFilter?: string;
  initialView?: "list" | "futures";
  initialFutureFilter?: FiltroVencimentos;
  onRapido: (e: EntradaRapida) => void;
}

export default function ExpenseList({
  openNewOnMount = false,
  initialResponsibleFilter = "", initialView = "list", initialFutureFilter, onRapido,
}: Props) {
  const {
    expenses, categories, responsibles, incomes, incomeTypes, recurring, recurringIncomes, recurringSkips,
    togglePaid, marcarPagas, deleteItem, excluirVarias, lancarDespesas, pularOcorrencia, reais, addToast,
  } = useData();
  const activeRecurringIds = new Set(recurring.filter(r => r.active).map(r => r.id));

  const [view,             setView]             = useState<"list" | "futures">(initialView);
  // Atalho do ícone instalado ("Nova despesa") abre o modal já na montagem.
  const [showModal,        setShowModal]        = useState(openNewOnMount);
  // Seleção em lote: ids marcados na lista atual.
  const [selecionados,     setSelecionados]     = useState<string[]>([]);
  const [confirmLote,      setConfirmLote]      = useState(false);
  const [editingExp,       setEditingExp]        = useState<Expense | null>(null);
  const [prevista,         setPrevista]         = useState<Partial<Expense> | null>(null);
  const [pular,            setPular]            = useState<Conta | null>(null);
  const [confirmId,        setConfirmId]        = useState<string | null>(null);
  const [limite,           setLimite]           = useState(PAGE_SIZE);
  // Período: mês a mês por padrão — cada compra parcelada entra só com a parcela
  // daquele mês. "todas" mostra tudo, com as parcelas futuras recolhidas.
  const hoje     = format(new Date(), "yyyy-MM-dd");
  const mesAtual = hoje.slice(0, 7);
  const [mes,              setMes]              = useState(mesAtual);
  const [todas,            setTodas]            = useState(false);
  const [expandidas,       setExpandidas]       = useState<Set<string>>(new Set());
  const [search,           setSearch]           = useState("");
  const [filterDateFrom,   setFilterDateFrom]   = useState("");
  const [filterDateTo,     setFilterDateTo]     = useState("");
  // Filtros de múltipla escolha: lista vazia = todos.
  const [filterCat,        setFilterCat]        = useState<string[]>([]);
  const [filterResp,       setFilterResp]       = useState<string[]>(
    initialResponsibleFilter ? [initialResponsibleFilter] : [],
  );
  const [filterPaid,       setFilterPaid]       = useState<string[]>([]);

  // Sync external drill-down filter
  useEffect(() => {
    if (initialResponsibleFilter) {
      setFilterResp([initialResponsibleFilter]);
      setLimite(PAGE_SIZE);
    }
  }, [initialResponsibleFilter]);

  // ── Seleção em lote ───────────────────────────────────────────────────────────
  const alternarSelecao = (id: string) =>
    setSelecionados(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  // ── Filtering ─────────────────────────────────────────────────────────────────
  // Busca e datas valem sobre tudo; sem elas, vale o mês escolhido.
  const porMes = !todas && !search.trim() && !filterDateFrom && !filterDateTo;
  // Recorrentes ainda não lançadas entram como previstas, até o fim do período na
  // tela: abrir janeiro em dezembro já mostra aluguel, luz, internet…
  const fimDe = (m: string) => format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0), "yyyy-MM-dd");
  const ate   = porMes ? fimDe(mes > mesAtual ? mes : mesAtual) : filterDateTo || fimDe(mesAtual);
  const previstas = useMemo(
    () => ocorrenciasPrevistas(expenses, recurring, buildSkipSet(recurringSkips), hoje, ate),
    [expenses, recurring, recurringSkips, hoje, ate]);
  const filtered = useMemo(() => {
    let list: Conta[] = ordenarPorUrgencia([...expenses, ...previstas], hoje);

    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(e =>
        (e.description ?? "").toLowerCase().includes(q) ||
        (categories.find(c => c.id === e.category_id)?.name ?? "").toLowerCase().includes(q) ||
        (e.notes ?? "").toLowerCase().includes(q),
      );
    }
    if (filterDateFrom) list = list.filter(e => e.due_date >= filterDateFrom);
    if (filterDateTo)   list = list.filter(e => e.due_date <= filterDateTo);
    // No mês atual entram também as vencidas de meses anteriores: conta em
    // atraso não pode depender de alguém lembrar de voltar o mês.
    if (porMes) list = list.filter(e => e.due_date.startsWith(mes) || (mes === mesAtual && !e.paid && e.due_date < mes));
    if (filterCat.length)  list = list.filter(e => filterCat.includes(e.category_id));
    if (filterResp.length) list = list.filter(e => filterResp.includes(e.responsible_id));
    if (filterPaid.length) list = list.filter(e => filterPaid.includes(String(e.paid)));

    return list;
  }, [expenses, previstas, search, filterDateFrom, filterDateTo, filterCat, filterResp, filterPaid, categories, porMes, mes, mesAtual, hoje]);

  // Fora da visão por mês, as parcelas futuras de cada compra ficam recolhidas
  // (só na tela: totais e relatórios usam `filtered`, completo).
  const { visiveis, ocultas } = useMemo(
    () => porMes ? { visiveis: filtered, ocultas: new Map<string, number>() }
                 : recolherParcelas(filtered, `${mesAtual}-31`, expandidas),
    [filtered, porMes, mesAtual, expandidas]);
  const paginated  = visiveis.slice(0, limite);
  // O botão "ver parcelas" sai na última linha visível de cada compra.
  const ultimaDoGrupo = new Map<string, string>();
  for (const e of visiveis) if (e.installment_id && ocultas.has(e.installment_id)) ultimaDoGrupo.set(e.installment_id, e.id);

  const doPeriodo  = porMes ? filtered.filter(e => e.due_date.startsWith(mes)) : filtered;
  const atrasadas  = filtered.filter(e => !e.paid && e.due_date < hoje);
  const pagar      = (e: Conta) => e.isVirtual
    ? lancarDespesas([materializar(e, { paid: 1 })], [], "Pagamento registrado!") : togglePaid(e.id);
  const marcadas   = filtered.filter(e => selecionados.includes(e.id));
  const pagarMarcadas = () => {
    const novas = marcadas.filter(e => e.isVirtual).map(e => materializar(e, { paid: 1 }));
    const reais = marcadas.filter(e => !e.isVirtual).map(e => e.id);
    const msg   = `${marcadas.length} despesa(s) marcada(s) como paga(s).`;
    if (reais.length) marcarPagas(reais, novas.length ? "" : msg);
    if (novas.length) lancarDespesas(novas, [], msg);
    setSelecionados([]);
  };
  const excluirMarcadas = () => { excluirVarias(marcadas); setSelecionados([]); };
  const alvo = expenses.find(e => e.id === confirmId);
  const mudarMes   = (d: number) => {
    const [a, m] = mes.split("-").map(Number);
    setMes(format(new Date(a, m - 1 + d, 1), "yyyy-MM"));
    setSelecionados([]);
    resetPage();
  };
  const filteredTotal = soma(filtered);

  // Incomes filtered by the same date range (for PDF report)
  const filteredIncomes = useMemo(() => {
    let list = [...incomes, ...entradasPrevistas(incomes, recurringIncomes, buildSkipSet(recurringSkips), hoje, ate)].sort((a, b) => b.date.localeCompare(a.date));
    if (filterDateFrom) list = list.filter(i => i.date >= filterDateFrom);
    if (filterDateTo)   list = list.filter(i => i.date <= filterDateTo);
    if (porMes) list = list.filter(i => i.date.startsWith(mes));
    return list;
  }, [incomes, recurringIncomes, recurringSkips, hoje, ate, filterDateFrom, filterDateTo, porMes, mes]);

  const filteredIncomeTotal = soma(filteredIncomes);
  const filteredBalance     = filteredIncomeTotal - filteredTotal;

  const resetPage = () => setLimite(PAGE_SIZE);

  // ── Prévia antes de sair do app ───────────────────────────────────────────────
  const [envio, setEnvio] = useState<Formato | null>(null);
  const recorte = { mes: porMes ? mes : undefined, de: filterDateFrom || undefined, ate: filterDateTo || undefined, mesAtual };
  const periodoTexto = rotuloPeriodo(recorte);
  const nomes = (ids: string[], l: { id: string; name: string }[]) => l.filter(x => ids.includes(x.id)).map(x => x.name);
  const filtrosLigados = [
    ...(search.trim() ? [`busca "${search.trim()}"`] : []), ...nomes(filterCat, categories), ...nomes(filterResp, responsibles),
    ...filterPaid.map(p => p === "1" ? "só pagas" : "só pendentes"),
  ];
  // No mês atual a lista leva também as atrasadas de meses anteriores: quem lê o
  // relatório precisa saber que o total não é só o do mês.
  const antigas = porMes ? filtered.filter(e => !e.due_date.startsWith(mes)) : [];
  const confirmarEnvio = () => {
    if (envio === "pdf") {
      generatePDF().catch(() => addToast("error", "Não conseguimos gerar o PDF. Tente de novo."));
    } else if (envio === "csv") exportCSV();
    else if (envio === "whatsapp") shareWhatsApp();
    setEnvio(null);
  };

  // ── Export PDF ────────────────────────────────────────────────────────────────
  const generatePDF = async () => {
    // Loaded on demand so the ~250 KB PDF libraries stay out of the page load.
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const doc = new jsPDF();
    const ent = resumoEntradas(filteredIncomes, hoje);

    // Title
    doc.setFontSize(14);
    doc.text("Relatório financeiro: Despesas Integradas", 14, 15);

    // Period / filter description
    const respNames = responsibles.filter(r => filterResp.includes(r.id)).map(r => r.name);
    const respPart = respNames.length
      ? ` · ${respNames.length > 1 ? "Responsáveis" : "Responsável"}: ${respNames.join(", ")}`
      : "";
    doc.setFontSize(9);
    doc.text(`Período: ${periodoTexto}${respPart}`, 14, 22);

    // Summary table
    autoTable(doc, {
      head: [["Resumo", ""]],
      body: [
        ["Total Despesas", formatarReais(filteredTotal)],
        ...(antigas.length ? [["Desse total, atrasadas de meses anteriores", formatarReais(soma(antigas))]] : []),
        ["Entradas recebidas", formatarReais(ent.recebido)],
        ["Entradas a receber", formatarReais(ent.aReceber)],
        ["Saldo atual (recebido menos pago)", formatarReais(ent.recebido - soma(filtered.filter(e => e.paid)))],
        [antigas.length ? "Saldo previsto, pagando também as atrasadas" : "Saldo previsto", formatarReais(filteredBalance)],
      ],
      startY: 27,
      theme: "plain",
      styles: { fontSize: 9 },
      headStyles: { fontStyle: "bold", fillColor: [241, 245, 249] },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 95 }, 1: { halign: "right" } },
    });

    // Expenses table
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const expStartY = (doc as any).lastAutoTable.finalY + 8;
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Despesas", 14, expStartY);
    doc.setFont("helvetica", "normal");
    autoTable(doc, {
      head: [["Vencimento", "Descrição", "Categoria", "Valor", "Responsável", "Status", "Notas"]],
      body: filtered.map(e => [
        e.due_date ? format(parseISO(e.due_date), "dd/MM/yyyy") : "-",
        e.description || "Sem descrição",
        categories.find(c => c.id === e.category_id)?.name ?? "-",
        formatarReais(e.value),
        responsibles.find(r => r.id === e.responsible_id)?.name ?? "-",
        situacao(e),
        e.notes || "-",
      ]),
      startY: expStartY + 3,
      foot: [["", "", "TOTAL", formatarReais(filteredTotal), "", "", ""]],
    });

    // Income table (only when there are incomes in the filtered range)
    if (filteredIncomes.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const incStartY = (doc as any).lastAutoTable.finalY + 10;
      doc.setFontSize(10);
      doc.setFont("helvetica", "bold");
      doc.text("Entradas / Receitas", 14, incStartY);
      doc.setFont("helvetica", "normal");
      autoTable(doc, {
        head: [["Data", "Descrição", "Tipo", "Valor", "Responsável", "Situação", "Observações"]],
        body: filteredIncomes.map(i => [
          i.date ? format(parseISO(i.date), "dd/MM/yyyy") : "-",
          i.description || "Sem descrição",
          incomeTypes.find(t => t.id === i.type)?.name ?? i.type ?? "-",
          formatarReais(i.value),
          responsibles.find(r => r.id === i.responsible_id)?.name ?? "-",
          jaRecebida(i, hoje) ? "Recebida" : "A receber",
          i.notes || "-",
        ]),
        startY: incStartY + 3,
        foot: [["", "", "TOTAL", formatarReais(filteredIncomeTotal), "", "", ""]],
      });
    }

    doc.save(nomeArquivo("relatorio", recorte, "pdf"));
  };

  // ── Export CSV ────────────────────────────────────────────────────────────────
  const exportCSV = () => {
    const blob = new Blob([gerarCSV(filtered, categories, responsibles)], { type: "text/csv;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = nomeArquivo("despesas", recorte, "csv"); a.click();
    URL.revokeObjectURL(url);
  };

  // ── WhatsApp ──────────────────────────────────────────────────────────────────
  const shareWhatsApp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(textoWhatsApp(filtered, categories, periodoTexto))}`, "_blank");
  };

  // ── Modal helpers ─────────────────────────────────────────────────────────────
  const openEdit = (e: Conta) => {
    // Prevista: abre com o id da ocorrência; salvar cria a despesa daquele mês.
    if (e.isVirtual) setPrevista(materializar(e)); else setEditingExp(e);
    setShowModal(true);
  };

  const openAdd = () => {
    setEditingExp(null);
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingExp(null);
    setPrevista(null);
  };


  return (
    <motion.div
      key="expenses"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      className="space-y-5"
    >
      <BotoesRapidos onRapido={onRapido} onManual={openAdd} />

      {/* Sub-tabs: lista completa vs. próximos vencimentos */}
      <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl">
        <button onClick={() => setView("list")} aria-pressed={view === "list"}
          className={cn("py-2 rounded-xl text-xs font-bold uppercase tracking-wide transition-all",
            view === "list" ? "bg-white text-emerald-700 shadow-sm" : "text-slate-600 hover:text-slate-700")}>
          Lista
        </button>
        <button onClick={() => setView("futures")} aria-pressed={view === "futures"}
          className={cn("py-2 rounded-xl text-xs font-bold uppercase tracking-wide transition-all",
            view === "futures" ? "bg-white text-violet-700 shadow-sm" : "text-slate-600 hover:text-slate-700")}>
          Vencimentos
        </button>
      </div>

      {view === "futures" ? (
        <FutureExpenses filter={initialFutureFilter} />
      ) : (
      <>
      {/* Período */}
      <div className="flex items-center gap-2">
        <div className={cn("flex-1 flex items-center justify-between card px-1 py-1", !porMes && "opacity-70")}>
          <button onClick={() => { setTodas(false); mudarMes(-1); }} aria-label="Mês anterior" className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100">
            <ChevronLeft size={18} />
          </button>
          <button onClick={() => { setTodas(false); setMes(mesAtual); resetPage(); }} title="Ir para o mês atual" aria-label={`${rotuloMes(mes)}. Ir para o mês atual`}
            className="text-sm font-black uppercase tracking-wide">
            {rotuloMes(mes)}
          </button>
          <button onClick={() => { setTodas(false); mudarMes(1); }} aria-label="Próximo mês" className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100">
            <ChevronRight size={18} />
          </button>
        </div>
        <button onClick={() => { setTodas(v => !v); resetPage(); }} aria-pressed={todas}
          className={cn("px-4 py-3.5 rounded-2xl text-xs font-bold uppercase tracking-wide border transition-colors",
            todas ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-600 border-slate-200")}>
          Todas
        </button>
      </div>

      {/* Resumo do que está na tela */}
      <div className="card py-2">
      <div className="flex items-center justify-between pl-4 pr-1">
        <p className="text-xs font-medium text-slate-600">{porMes ? `Vencimento em ${rotuloMes(mes)}` : periodoTexto}{filtrosLigados.length ? ", com filtros" : ""}</p>
        <BotaoExplicar explica={{
          titulo: "Total, pago e em aberto", periodo: porMes ? `Vencimento em ${rotuloMes(mes)}.` : `${periodoTexto}.`,
          inclui: "As despesas da lista abaixo, já com os filtros escolhidos: avulsas, parcelas do período e recorrentes, mesmo as ainda previstas."
            + (porMes && mes === mesAtual ? " As atrasadas de meses anteriores aparecem na lista, mas ficam fora deste total e são somadas na linha vermelha." : ""),
          conta: "Total = pago + em aberto. Uma despesa passa para pago quando alguém toca em Marcar pago.",
        }} />
      </div>
      <div className="grid grid-cols-3 divide-x divide-slate-100 text-center pb-1">
        {[
          { r: "Total",     v: soma(doPeriodo),                       c: "text-slate-800" },
          { r: "Pago",      v: soma(doPeriodo.filter(e => e.paid)),   c: "text-emerald-600" },
          { r: "Em aberto", v: soma(doPeriodo.filter(e => !e.paid)),  c: "text-amber-600" },
        ].map(x => (
          <div key={x.r} className="px-1 min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-600">{x.r}</p>
            <p className={cn("text-xs min-[360px]:text-sm min-[400px]:text-base font-black tracking-tight whitespace-nowrap", x.c)}>{reais(x.v)}</p>
          </div>
        ))}
      </div>
      </div>
      {atrasadas.length > 0 && (
        <p className="text-xs font-bold text-red-600 px-1">
          {atrasadas.length} vencida{atrasadas.length > 1 ? "s" : ""} em aberto · {reais(soma(atrasadas))}
        </p>
      )}

      {/* Filters */}
      <FilterBar
        categories={categories}
        responsibles={responsibles}
        search={search}             onSearch={v => { setSearch(v); resetPage(); }}
        dateFrom={filterDateFrom}    onDateFrom={v => { setFilterDateFrom(v); resetPage(); }}
        dateTo={filterDateTo}        onDateTo={v => { setFilterDateTo(v); resetPage(); }}
        category={filterCat}         onCategory={v => { setFilterCat(v); resetPage(); }}
        responsible={filterResp}     onResponsible={v => { setFilterResp(v); resetPage(); }}
        status={filterPaid}          onStatus={v => { setFilterPaid(v); resetPage(); }}
        resultSummary={(search || filterDateFrom || filterDateTo || filterCat.length || filterResp.length || filterPaid.length)
          ? `${filtered.length} resultado${filtered.length !== 1 ? "s" : ""} · Total: ${reais(filteredTotal)}`
          : null}
      />

      {/* Ações em lote — só aparece com algo marcado */}
      {selecionados.length > 0 && (
        <div className="card p-3 flex flex-wrap items-center gap-2 border-emerald-200 bg-emerald-50/60">
          <span className="text-xs font-black uppercase tracking-widest text-emerald-700 flex-1">
            {selecionados.length} selecionada{selecionados.length > 1 ? "s" : ""}
            <span className="text-emerald-600 font-bold normal-case tracking-normal">
              {" · "}
              {reais(soma(marcadas))}
            </span>
          </span>
          <button
            onClick={pagarMarcadas}
            className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-[12px] font-black uppercase tracking-widest flex items-center gap-1.5 active:scale-95 transition-transform">
            <CheckCircle2 size={14} /> Marcar pagas
          </button>
          <button
            onClick={() => setConfirmLote(true)}
            className="px-3 py-2 rounded-xl bg-white border border-red-200 text-red-600 text-[12px] font-black uppercase tracking-widest flex items-center gap-1.5 active:scale-95 transition-transform">
            <Trash2 size={14} /> Excluir
          </button>
          <button
            onClick={() => setSelecionados([])}
            className="px-3 py-2 rounded-xl text-slate-600 text-[12px] font-bold uppercase tracking-widest">
            Limpar
          </button>
        </div>
      )}

      {/* Lista em linhas, e não em tabela: a tabela de cinco colunas obrigava a
          rolar para o lado no celular para achar valor e ações. */}
      <div className="card overflow-hidden divide-y divide-slate-100">
        {paginated.length > 0 && (
          <label className="flex items-center gap-3 px-4 min-h-11 bg-slate-50 text-[11px] font-bold uppercase tracking-widest text-slate-500">
            <input
              type="checkbox"
              checked={paginated.every(e => selecionados.includes(e.id))}
              onChange={e => setSelecionados(e.target.checked
                ? Array.from(new Set([...selecionados, ...paginated.map(x => x.id)]))
                : selecionados.filter(id => !paginated.some(x => x.id === id)))}
              className="w-5 h-5 rounded accent-emerald-600 foco-dentro"
            />
            Selecionar tudo · {filtered.length} registro{filtered.length !== 1 ? "s" : ""}
          </label>
        )}
        {paginated.map(expense => {
          const cat     = categories.find(c => c.id === expense.category_id);
          const resp    = responsibles.find(r => r.id === expense.responsible_id);
          const vencida = !expense.paid && expense.due_date < hoje;
          const grupo   = expense.installment_id;
          const nOcultas = grupo && ultimaDoGrupo.get(grupo) === expense.id ? ocultas.get(grupo) : undefined;
          return (
            <div key={expense.id} className={cn("pl-1.5 pr-4 py-3 flex gap-1",
              vencida && "bg-red-50/50", selecionados.includes(expense.id) && "bg-emerald-50/60")}>
              <label className="w-11 h-11 -mt-2.5 shrink-0 flex items-center justify-center cursor-pointer"><input
                type="checkbox"
                aria-label={`Selecionar ${expense.description || "despesa"}`}
                checked={selecionados.includes(expense.id)}
                onChange={() => alternarSelecao(expense.id)}
                className="w-5 h-5 rounded accent-emerald-600"
              /></label>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-start gap-x-2">
                  <p className="flex-1 min-w-[7rem] text-sm font-bold text-slate-900 break-words">
                    {expense.description || "Sem descrição"}
                    {!!expense.installment_total && expense.installment_total > 1 && (
                      <span title={`Parcela ${expense.installment_no} de ${expense.installment_total}`}
                        className="ml-1.5 text-[10px] font-bold text-indigo-600 bg-indigo-100 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                        {expense.installment_no}/{expense.installment_total}
                      </span>
                    )}
                    {expense.recurring_id && activeRecurringIds.has(expense.recurring_id) && (
                      <RefreshCw size={11} className="inline ml-1.5 text-orange-500" aria-label="Recorrente" />
                    )}
                    {expense.isVirtual && (
                      <span className="ml-1.5 text-[10px] font-bold text-violet-700 bg-violet-100 px-1.5 py-0.5 rounded-full">Prevista</span>
                    )}
                  </p>
                  <p className="ml-auto text-sm font-black whitespace-nowrap">{reais(expense.value)}</p>
                </div>
                <p className="text-[12px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span className={cn("font-bold", vencida ? "text-red-600" : "text-slate-600")}>
                    {vencida ? "Venceu " : ""}{expense.due_date ? format(parseISO(expense.due_date), "dd/MM/yyyy") : "Sem data"}
                  </span>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cat?.color ?? "#cbd5e1" }} />
                  <span>{cat?.name ?? "Sem categoria"} · {resp?.name ?? "Sem responsável"}</span>
                </p>
                {expense.notes && (
                  <p className="text-[11px] text-slate-600 italic mt-0.5 flex items-center gap-1">
                    <StickyNote size={9} className="shrink-0" /> {expense.notes}
                  </p>
                )}
                {expense.created_by && (
                  <p className="text-[11px] text-slate-600 mt-0.5 flex items-center gap-1">
                    <UserCheck size={9} className="shrink-0" /> lançado por {expense.created_by}
                  </p>
                )}
                <div className="flex items-center gap-3 mt-2 -ml-2">
                  <button
                    onClick={() => pagar(expense)}
                    title={expense.paid ? "Marcar como pendente" : "Marcar como pago"}
                    aria-label={expense.paid ? `Pago: ${expense.description || "despesa"}. Marcar como pendente` : `Marcar pago: ${expense.description || "despesa"}`}
                    className={cn("px-3 mr-auto rounded-full text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-colors",
                      expense.paid ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-700 hover:bg-emerald-50")}
                  >
                    <CheckCircle2 size={13} /> {expense.paid ? "Pago" : "Marcar pago"}
                  </button>
                  <BotaoIcone rotulo={`Editar ${expense.description || "despesa"}`} icone={Edit2} onClick={() => openEdit(expense)} />
                  <BotaoIcone rotulo={`${expense.isVirtual ? "Ignorar esta" : "Excluir"}: ${expense.description || "despesa"}`} icone={Trash2} tom="perigo"
                    onClick={() => expense.isVirtual ? setPular(expense) : setConfirmId(expense.id)} />
                </div>
                {!!nOcultas && grupo && (
                  <button
                    onClick={() => setExpandidas(prev => {
                      const n = new Set(prev);
                      if (n.has(grupo)) n.delete(grupo); else n.add(grupo);
                      return n;
                    })}
                    className="mt-1 text-xs font-bold text-indigo-600 text-left hover:underline">
                    {expandidas.has(grupo) ? "Recolher parcelas" : `Ver mais ${nOcultas} parcela${nOcultas > 1 ? "s" : ""} futura${nOcultas > 1 ? "s" : ""}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {paginated.length === 0 && (
          <p className="px-5 py-12 text-center text-slate-600 text-sm font-medium">
            {porMes ? `Nenhuma despesa em ${rotuloMes(mes)}.` : "Nenhuma despesa encontrada."}
          </p>
        )}
      </div>
      {visiveis.length > limite && (
        <button onClick={() => setLimite(l => l + PAGE_SIZE)} className="btn-secondary w-full">
          Mostrar mais ({visiveis.length - limite})
        </button>
      )}

      {/* Relatórios do que está filtrado */}
      <div>
        <div className="flex gap-2">
          {([["pdf", "PDF", FileText], ["csv", "CSV", Download], ["whatsapp", "WhatsApp", Share2]] as const).map(([f, nome, Icone]) => (
            <button key={f} onClick={() => setEnvio(f)} disabled={!filtered.length}
              aria-describedby={filtered.length ? undefined : "sem-itens"}
              className={cn("flex-1 min-h-11 flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-bold border transition-colors",
                "disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed",
                f === "whatsapp" ? "bg-emerald-50 text-emerald-700 border-emerald-100" : "bg-white border-slate-200")}>
              <Icone size={14} /> {nome}
            </button>
          ))}
        </div>
        {!filtered.length && <p id="sem-itens" className="text-xs text-slate-600 mt-2 text-center">Não há despesas para exportar ou enviar. Mude o período ou os filtros.</p>}
      </div>

      {envio && filtered.length > 0 && (
        <ConfirmarEnvio formato={envio} itens={filtered} periodo={periodoTexto} filtros={filtrosLigados} antigas={antigas}
          entradas={envio === "pdf" ? { qtd: filteredIncomes.length, total: filteredIncomeTotal } : undefined}
          texto={envio === "whatsapp" ? textoWhatsApp(filtered, categories, periodoTexto) : undefined}
          arquivo={envio === "whatsapp" ? undefined : nomeArquivo(envio === "pdf" ? "relatorio" : "despesas", recorte, envio)}
          onConfirmar={confirmarEnvio} onFechar={() => setEnvio(null)} />
      )}

      <ExpenseModal
        open={showModal}
        editing={editingExp}
        defaultValues={prevista ?? undefined}
        onClose={closeModal}
      />

      <ConfirmModal
        open={!!confirmId}
        title={`Excluir "${alvo?.description || "despesa sem descrição"}"?`}
        message={`${alvo ? `${reais(alvo.value)}, vencimento em ${alvo.due_date.split("-").reverse().join("/")}. ` : ""}${NA_LIXEIRA}`}
        onConfirm={() => { if (confirmId) deleteItem("expenses", confirmId); setConfirmId(null); }}
        onCancel={() => setConfirmId(null)}
      />

      <ConfirmModal
        open={!!pular}
        title={`Ignorar "${pular?.description ?? ""}"?`}
        confirmLabel="Ignorar"
        message={`Some só a de ${pular?.due_date.split("-").reverse().join("/") ?? ""}. As próximas continuam. ${NA_LIXEIRA}`}
        onConfirm={() => { if (pular) pularOcorrencia(pular); setPular(null); }}
        onCancel={() => setPular(null)}
      />

      <ConfirmModal
        open={confirmLote}
        title={`Excluir ${marcadas.length} ${marcadas.length === 1 ? "despesa" : "despesas"}?`}
        message={`${marcadas.slice(0, 3).map(e => `"${e.description || "Sem descrição"}"`).join(", ")}${marcadas.length > 3 ? ` e mais ${marcadas.length - 3}` : ""}, somando ${reais(soma(marcadas))}.${marcadas.some(e => e.isVirtual) ? " As previstas somem só na data marcada." : ""} Ficam na Lixeira por 30 dias e podem voltar, em Configurações.`}
        onConfirm={() => {
          excluirMarcadas();
          setConfirmLote(false);
        }}
        onCancel={() => setConfirmLote(false)}
      />
      </>
      )}
    </motion.div>
  );
}
