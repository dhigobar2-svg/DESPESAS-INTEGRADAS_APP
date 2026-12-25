import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from "react";
import { format } from "date-fns";
import {
  BarChart3, ListOrdered, Settings as SettingsIcon,
  ChevronLeft, ChevronRight, Wifi, WifiOff, HardDrive,
  TrendingUp, NotebookPen, Loader2, UploadCloud,
  AlertTriangle, Wallet, Coins, Eye, EyeOff, Clock, ArrowDown, TrendingDown, CalendarClock, CalendarSync,
} from "lucide-react";
import { DataProvider, useData, type EstadoDados } from "./context/DataContext";
import { cn, rotuloMes } from "./lib/utils";
import { explicarInicio, resumoInicio, type Explicacao } from "./lib/indicadores";
import { TELAS, ehTela, tituloTela, type Tab, type TelaId } from "./lib/menu";
import BotaoExplicar from "./components/Explicacao";
import { EsqueletoResumo, EsqueletoTela, FaixaDados, FalhaAoCarregar } from "./components/EstadoDados";
import Toast from "./components/Toast";
import LockScreen from "./components/LockScreen";
import QuemUsa from "./components/QuemUsa";
import ExpenseModal from "./components/ExpenseModal";
import LancamentoRapido, { BotoesRapidos, type EntradaRapida } from "./components/LancamentoRapido";
import type { FiltroVencimentos } from "./components/FutureExpenses";

// Lazy-loaded tabs keep the heavy chart/PDF libraries out of the initial bundle.
const Dashboard         = lazy(() => import("./components/Dashboard"));
const ExpenseList       = lazy(() => import("./components/ExpenseList"));
const Incomes           = lazy(() => import("./components/Incomes"));
const Notes             = lazy(() => import("./components/Notes"));
const Settings          = lazy(() => import("./components/Settings"));

const ICONE_TELA: Record<TelaId, { icone: React.ElementType; cor: string }> = {
  overview: { icone: BarChart3,    cor: "bg-blue-500" },
  expenses: { icone: ListOrdered,  cor: "bg-emerald-500" },
  incomes:  { icone: TrendingUp,   cor: "bg-teal-500" },
  notes:    { icone: NotebookPen,  cor: "bg-amber-500" },
  settings: { icone: SettingsIcon, cor: "bg-slate-700" },
};

const saudacaoDoDia = (h: number) =>
  h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";

// State stored in browser history entries so the system/browser back button
// navigates inside the app instead of leaving it.
interface NavState {
  despTab?: Tab;
  view?: "list" | "futures";
  filter?: FiltroVencimentos;
  noteEditor?: boolean; // entry owned by the Notes full-screen editor
}

const temDadosNaTela = (e: EstadoDados) => e === "pronto" || e === "salvos";

// Fora do Shell de propósito: declarados lá dentro, viravam outro componente a
// cada atualização e fechavam sozinhos a explicação aberta.

const MenuButton = ({
  icon: Icon, title, subtitle, onClick, colorClass, badge, badgeUrgent, badgeTexto,
}: {
  icon: React.ElementType; title: string; subtitle: string;
  onClick: () => void; colorClass: string;
  badge?: number; badgeUrgent?: boolean; badgeTexto?: string;
}) => (
  <button
    onClick={onClick}
    className="w-full h-full bg-white p-3.5 min-[360px]:p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex items-center gap-4 text-left group active:scale-[0.98]"
  >
    <div className={cn("w-14 h-14 min-[360px]:w-16 min-[360px]:h-16 shrink-0 rounded-2xl text-white shadow-md flex items-center justify-center transition-transform group-hover:scale-105 relative", colorClass)}>
      <Icon size={30} />
      {/* Numeric badge — amber when urgent, red otherwise */}
      {badge !== undefined && badge > 0 && (
        <span aria-hidden className={cn(
          "absolute -top-2 -right-2 min-w-6 h-6 px-1.5 text-white text-[11px] font-black rounded-full flex items-center justify-center ring-2 ring-white",
          badgeUrgent ? "bg-amber-500" : "bg-red-500",
        )}>
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </div>
    <div className="flex-1 min-w-0">
      <h3 className="text-base min-[360px]:text-lg font-black tracking-tight uppercase leading-tight">{title}</h3>
      <p className="text-[13px] font-semibold text-slate-600 leading-tight mt-0.5">{subtitle}</p>
      {/* O selo sozinho não dizia o que contava. */}
      {!!badge && badgeTexto && (
        <p className={cn("text-xs font-bold mt-1", badgeUrgent ? "text-amber-700" : "text-slate-600")}>{badgeTexto}</p>
      )}
    </div>
    <ChevronRight size={22} className="text-slate-500 group-hover:text-slate-600 transition-colors shrink-0" />
  </button>
);

/**
 * Um dos quatro indicadores do cartão "Resumo Financeiro".
 *
 * No celular o ícone fica ACIMA do texto: lado a lado, numa célula de ~150 px,
 * sobrava tão pouca largura que todo valor era cortado ("R$ 36…"). Empilhado,
 * o número usa a célula inteira e coube em corpo maior. A partir de `sm` volta
 * a ficar ao lado do texto, como no modelo de referência.
 */
const ResumoTile = ({
  icon: Icon, iconClass, label, valor, valorClass, legenda, legendaClass, onClick, className, explicacao,
}: {
  icon: React.ElementType; iconClass: string; label: string;
  valor: string; valorClass?: string; legenda: string; legendaClass?: string;
  onClick: () => void; className?: string; explicacao: Explicacao;
}) => (
  <div className={cn("relative", className)}>
  <button
    onClick={onClick}
    className={cn(
      "w-full h-full flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-2.5 sm:p-3.5 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors foco-dentro",
    )}
  >
    <span className={cn(
      "w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-full flex items-center justify-center text-white shadow-md",
      iconClass,
    )}>
      <Icon size={21} />
    </span>
    <span className="min-w-0">
      <span className="block text-[10px] sm:text-[11px] font-black uppercase tracking-wide text-slate-500 leading-tight">
        {label}
      </span>
      <span className={cn(
        "block text-lg min-[400px]:text-xl font-black tracking-tight leading-tight mt-0.5 truncate",
        valorClass ?? "text-slate-800",
      )}>
        {valor}
      </span>
      <span className={cn("block text-[10px] font-semibold leading-tight mt-0.5", legendaClass ?? "text-slate-600")}>
        {legenda}
      </span>
    </span>
  </button>
  {/* Ao lado do ícone, fora do botão do cartão: cada toque faz uma coisa só. */}
  <BotaoExplicar explica={explicacao} valor={valor} className="absolute top-1.5 right-1" />
  </div>
);

// ─── Inner shell (has access to DataContext) ──────────────────────────────────

function Shell() {
  const {
    profile, isOnline, isConnected, realtime, serverReachable, needsAuth, pendingCount, forceSync,
    expenses, recurring, recurringSkips, incomes, recurringIncomes,
    valoresOcultos, alternarValores, reais, estadoDados, atualizadoEm,
  } = useData();
  const [activeTab, setActiveTab] = useState<Tab>("menu");
  // Drives the "Minhas Despesas" sub-tab (full list vs. próximos vencimentos).
  const [expensesView,   setExpensesView]   = useState<"list" | "futures">("list");
  const [futuresFilter,  setFuturesFilter]  = useState<FiltroVencimentos | undefined>(undefined);
  const [expensesNonce,  setExpensesNonce]  = useState(0);

  const isMenu = activeTab === "menu";
  // Faixa de aviso entre o cabeçalho e o conteúdo (mesma regra de FaixaDados).
  const temBanner = temDadosNaTela(estadoDados) && (!isOnline || !serverReachable || estadoDados === "salvos");

  /** Contagem do resumo, respeitando o "ocultar valores". */
  const contagem = (valor: number) => valoresOcultos ? "•••" : String(valor);

  // Local (não UTC): em UTC-3 o dia "virava" às 21h.
  const now   = new Date();
  const today = format(now, "yyyy-MM-dd");
  // Todas as contas do resumo saem de lib/indicadores.ts, com teste.
  const r = useMemo(
    () => resumoInicio({ expenses, recurring, recurringSkips, incomes, recurringIncomes }, today),
    [expenses, recurring, recurringSkips, incomes, recurringIncomes, today],
  );
  const explica    = (id: Parameters<typeof explicarInicio>[0]) => explicarInicio(id, today);
  const diaMes     = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`;
  // Zero só é mostrado quando os números realmente chegaram.
  const temDados   = temDadosNaTela(estadoDados);
  const semNada    = temDados && !expenses.length && !incomes.length && !recurring.length && !recurringIncomes.length;

  // Apply a navigation state to the UI (used by both in-app navigation and the
  // browser/system back button via popstate).
  const applyNav = (st: NavState | null) => {
    navAtual.current = st ?? { despTab: "menu" };
    setActiveTab(st?.despTab ?? "menu");
    setExpensesView(st?.view ?? "list");
    setFuturesFilter(st?.filter);
    setExpensesNonce(n => n + 1);
    window.scrollTo(0, 0);
  };

  // Browser-history integration: every screen gets its own history entry, so
  // the system/browser back button navigates inside the app (menu ← tab ←
  // editor) instead of leaving the page.
  // Atalhos do ícone instalado (manifest.shortcuts): /?tela=expenses&novo=1
  // abre a tela pedida — e o modal de nova despesa — já na abertura. O
  // parâmetro é consumido na hora para não reabrir o modal ao voltar.
  const [abrirNovaDespesa, setAbrirNovaDespesa] = useState(false);
  // Lançamento por voz, foto, print ou conteúdo compartilhado por outro app.
  const [rapido, setRapido] = useState<EntradaRapida | null>(null);
  const [novaDespesa, setNovaDespesa] = useState(false);
  // O gesto de voltar fecha o lançamento aberto em vez de trocar a tela por baixo.
  const aberto = useRef(false);
  aberto.current = !!rapido || novaDespesa;
  const navAtual = useRef<NavState>({ despTab: "menu" });
  // Pergunta "quem usa este aparelho" — uma vez só, guardada neste aparelho.
  const [perguntarQuemUsa, setPerguntarQuemUsa] = useState(() => {
    try { return !localStorage.getItem("device_user_asked") && !localStorage.getItem("device_user"); }
    catch { return false; }
  });

  useEffect(() => {
    let atalho: Tab | null = null;
    try {
      const params = new URLSearchParams(location.search);
      const tela   = params.get("tela");
      if (ehTela(tela)) {
        atalho = tela;
        setAbrirNovaDespesa(params.get("novo") === "1");
        const st: NavState = { despTab: tela, view: params.get("ver") === "vencimentos" ? "futures" : undefined };
        applyNav(st);
        // O menu fica embaixo na pilha: o voltar do celular leva ao início em vez
        // de fechar o app aberto pela notificação ou pelo atalho.
        history.replaceState({ despTab: "menu" } as NavState, "", location.pathname);
        history.pushState(st, "");
      }
      const modo = params.get("rapido");
      if (modo) history.replaceState({ despTab: "menu" } as NavState, "", location.pathname);
      if (modo === "voz") setRapido({ tipo: "voz" });
      if (modo === "compartilhado") {
        caches.open("compartilhado").then(async cache => {
          const arquivos: Blob[] = [];
          let texto = "";
          for (const k of await cache.keys()) {
            const res = await cache.match(k);
            if (!res) continue;
            if (k.url.endsWith("/texto")) texto = await res.text(); else arquivos.push(await res.blob());
          }
          await caches.delete("compartilhado");
          if (arquivos.length)   setRapido({ tipo: "arquivos", arquivos, texto });
          else if (texto.trim()) setRapido({ tipo: "texto", texto });
        }).catch(() => { /* nada foi compartilhado */ });
      }
    } catch { /* ignore */ }
    if (!atalho) {
      try { history.replaceState({ despTab: "menu" } as NavState, ""); } catch { /* ignore */ }
    }
    const onPop = (ev: PopStateEvent) => {
      const st = ev.state as NavState | null;
      if (st?.noteEditor) return; // that entry belongs to the notes editor
      if (aberto.current) {
        setRapido(null); setNovaDespesa(false);
        history.pushState(navAtual.current, "");
        return;
      }
      applyNav(st);
    };
    // Toque na notificação com o app já aberto: navega sem recarregar. Recarregar
    // perderia o que estava em edição e a permissão do microfone no iPhone.
    const onAviso = (ev: MessageEvent) => {
      if (ev.data?.tipo !== "abrir") return;
      const q = new URL(ev.data.url, location.origin).searchParams;
      const tela = q.get("tela");
      ev.ports[0]?.postMessage("ok");
      if (aberto.current || !ehTela(tela)) return;
      navigate({ despTab: tela, view: q.get("ver") === "vencimentos" ? "futures" : undefined });
    };
    navigator.serviceWorker?.addEventListener("message", onAviso);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      navigator.serviceWorker?.removeEventListener("message", onAviso);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigate = (st: NavState) => {
    setAbrirNovaDespesa(false); // só na abertura pelo atalho, não a cada visita
    try { history.pushState(st, ""); } catch { /* ignore */ }
    applyNav(st);
  };

  const handleTabChange = (tab: Tab) => {
    if (tab === "menu") {
      // Going back to the menu consumes the history entry pushed when the tab
      // was opened, keeping the in-app arrow and the system back in sync.
      const cur = history.state as NavState | null;
      if (cur?.despTab && cur.despTab !== "menu") { history.back(); return; }
      applyNav({ despTab: "menu" });
      return;
    }
    navigate({ despTab: tab });
  };

  // Open "Minhas Despesas" already on the upcoming/overdue sub-tab with a filter.
  const goToFutures = (filter?: FiltroVencimentos) => navigate({ despTab: "expenses", view: "futures", filter });

  const goToIncomes = () => navigate({ despTab: "incomes" });

  // Open the full expense list filtered to the current month (Total Geral tile).
  const goToMonthExpenses = () => {
    navigate({ despTab: "expenses", view: "list" });
  };

  // Servidor exige senha e este aparelho ainda não entrou: nada do app é
  // montado até a senha ser aceita.
  if (needsAuth) return <><LockScreen /><Toast /></>;

  // Logo depois da senha, uma única vez: quem usa este aparelho. Perguntar aqui
  // (em vez de esperar o usuário achar a opção em Configurações) é o que faz o
  // "lançado por" realmente ser preenchido. Responder é opcional.
  if (perguntarQuemUsa) {
    return <><QuemUsa onPronto={() => {
      try { localStorage.setItem("device_user_asked", "1"); } catch { /* ignore */ }
      setPerguntarQuemUsa(false);
    }} /><Toast /></>;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Header verde — mesma identidade na home e nas telas internas.
          O topo respeita a área segura do aparelho (barra de status/notch) e
          ainda desce um pouco mais: encostado no topo, o botão de voltar caía
          na faixa de gestos do sistema e ficava impossível de tocar no celular.
          Na home ele não é sticky (é alto e o cartão de resumo sobe por cima);
          nas telas internas continua fixo para o voltar ficar sempre à mão. */}
      <header
        className={cn(
          "bg-gradient-to-br from-emerald-500 via-emerald-600 to-green-700 text-white relative overflow-hidden pb-4",
          isMenu ? "z-0" : "sticky top-0 z-30 shadow-lg shadow-emerald-900/10",
        )}
        style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 1.5rem)" }}
      >
        {/* Formas suaves de fundo (no lugar da ilustração) */}
        <div className="absolute -right-16 -top-16 w-56 h-56 bg-white/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -left-12 bottom-0 w-44 h-44 bg-white/[0.07] rounded-full blur-2xl pointer-events-none" />

        <div className={cn("mx-auto relative px-4", isMenu ? "max-w-6xl" : "max-w-4xl")}>
          <div className="flex items-center justify-between gap-2 min-h-11">
            {isMenu ? (
              <span className="text-[11px] font-black uppercase tracking-[0.2em] text-white">
                Despesas Integradas
              </span>
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                <button
                  onClick={() => handleTabChange("menu")}
                  aria-label="Voltar"
                  className="w-11 h-11 -ml-2.5 shrink-0 flex items-center justify-center text-white hover:text-white active:scale-95 transition-all"
                >
                  <ChevronLeft size={24} />
                </button>
                <h1 className="text-lg font-black tracking-tight leading-tight min-w-0">
                  {tituloTela(activeTab)}
                </h1>
              </div>
            )}

            {/* Status de conexão + fila de envio + ocultar valores */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Alterações ainda não confirmadas pelo servidor (fila de envio) */}
              {pendingCount > 0 && (
                <button
                  onClick={forceSync}
                  className="flex items-center gap-1 bg-white/20 border border-white/25 rounded-full px-2 py-1 hover:bg-white/30 active:scale-95 transition-all"
                  aria-label={`${pendingCount} ${pendingCount > 1 ? "alterações" : "alteração"} deste aparelho aguardando envio. Toque para enviar agora.`}
                  title={`${pendingCount} ${pendingCount > 1 ? "alterações" : "alteração"} aguardando envio. Toque para enviar agora.`}
                >
                  <UploadCloud size={12} className="text-amber-200" />
                  <span className="text-[10px] font-black text-amber-100">{pendingCount} a enviar</span>
                </button>
              )}
              {!isOnline ? (
                <div className="flex items-center gap-1.5 bg-white/15 rounded-full px-2 py-1.5" role="img" aria-label="Sem internet" title="Sem internet">
                  <WifiOff size={14} className="text-red-200" />
                  <div className="w-2 h-2 rounded-full bg-red-300" />
                </div>
              ) : !serverReachable ? (
                <div className="flex items-center gap-1.5 bg-white/15 rounded-full px-2 py-1.5" role="img" aria-label="Servidor sem resposta" title="Servidor sem resposta">
                  <HardDrive size={14} className="text-white/70" />
                  <div className="w-2 h-2 rounded-full bg-white/50" />
                </div>
              ) : (
                // Sem Socket.IO (backend serverless) "conectado" é o estado normal:
                // os dados vão para o banco do mesmo jeito, só sem push em tempo real.
                <div className="flex items-center gap-1.5 bg-white/15 rounded-full px-2 py-1.5" role="img" aria-label={estadoDados === "carregando" ? "Conectando" : isConnected || !realtime ? "Conectado ao servidor" : "Reconectando"}>
                  <Wifi size={14} className={cn(isConnected || !realtime ? "text-white" : "text-amber-200")} />
                  <div className={cn(
                    "w-2 h-2 rounded-full animate-pulse",
                    isConnected || !realtime ? "bg-white" : "bg-amber-300",
                  )} />
                </div>
              )}
              {/* Ocultar valores vale para o app inteiro, então o botão fica
                  no cabeçalho de todas as telas — esconder na home e continuar
                  mostrando tudo na lista de despesas não protegia nada. */}
              <button
                onClick={alternarValores}
                aria-label={valoresOcultos ? "Mostrar valores" : "Ocultar valores"}
                title={valoresOcultos ? "Mostrar valores" : "Ocultar valores"}
                className="w-11 h-11 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center active:scale-95 transition-all"
              >
                {valoresOcultos ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* Saudação (só na home) */}
          {isMenu && (
            <div className="mt-5 pb-10">
              <p className="text-sm font-semibold text-white/80">{saudacaoDoDia(now.getHours())},</p>
              {/* text-2xl no celular: em 3xl um nome longo empurrava o 👋
                  sozinho para a linha de baixo. */}
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight mt-0.5">
                {estadoDados === "carregando" && !atualizadoEm
                  ? <span aria-hidden className="inline-block w-40 h-7 rounded-lg bg-white/25 animate-pulse align-middle" />
                  : <>{profile.name} <span className="align-middle">👋</span></>}
              </h2>
              <p className="text-sm font-medium text-white/75 mt-2">
                {temDados ? "Aqui está o resumo das suas finanças." : "Seu resumo aparece aqui em instantes."}
              </p>
            </div>
          )}
        </div>
      </header>

      <FaixaDados />

      {/* Content */}
      <main className={cn("mx-auto p-4", isMenu ? "max-w-6xl" : "max-w-4xl")}>
        <>
          {isMenu && (
            <div className="space-y-3">
              {/* ── Resumo Financeiro ────────────────────────────────────────
                  Cartão branco que sobe por cima do verde do cabeçalho. Quando
                  há uma faixa de aviso (offline / modo local) ele não sobe, para
                  não cobrir o aviso. */}
              <div className={cn(
                "bg-gradient-to-br from-emerald-600 to-green-700 rounded-[1.75rem] shadow-xl shadow-emerald-900/20 p-2 sm:p-4 relative",
                temBanner ? "mt-1" : "-mt-14",
              )}>
                <div className="flex items-center gap-2.5 px-2 sm:px-1.5 pt-1.5 sm:pt-1 pb-3.5">
                  <span className="w-10 h-10 rounded-xl bg-lime-400 text-emerald-900 flex items-center justify-center shrink-0">
                    <Wallet size={20} />
                  </span>
                  <h3 className="text-xs font-black uppercase tracking-[0.15em] text-white">
                    Resumo Financeiro
                  </h3>
                </div>

                {estadoDados === "carregando" && <EsqueletoResumo />}
                {estadoDados === "erro" && <FalhaAoCarregar />}
                {semNada && (
                  <div className="bg-white rounded-2xl p-6 text-center">
                    <p className="text-base font-black text-slate-800">Ainda não há lançamentos</p>
                    <p className="text-sm text-slate-600 mt-1">Use Falar, Foto ou Digitar, logo abaixo, para lançar a primeira despesa. Os totais aparecem aqui.</p>
                  </div>
                )}
                {temDados && !semNada && <>

                {/* Uma coluna no celular, duas a partir de sm. Lado a lado num
                    aparelho estreito, cada metade fica com ~130 px — e o valor
                    em corpo `text-xl` (o mesmo da Visão Geral) não cabe sem
                    cortar. Empilhados, cada um usa a largura inteira do cartão. */}
                <div className="grid grid-cols-1 sm:grid-cols-2 items-stretch gap-2 sm:gap-2.5 px-1 sm:px-1.5 pb-3.5">
                  {/* Total Geral → lista de despesas do mês */}
                  <div className="flex items-center min-w-0">
                    <button
                      onClick={goToMonthExpenses}
                      className="flex-1 flex items-center gap-3 min-w-0 text-left px-1 sm:px-0 active:opacity-80 transition-opacity"
                    >
                      <span className="w-12 h-12 rounded-2xl bg-white/15 hidden sm:flex items-center justify-center text-white shrink-0">
                        <Coins size={22} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[10px] font-black uppercase tracking-widest text-white/80">Total Geral</span>
                        <span className="block text-xl font-black tracking-tight text-white truncate">{reais(r.total)}</span>
                        <span className="block text-[11px] font-medium text-white/85">Despesas de {rotuloMes(r.mes)}, pagas ou não</span>
                      </span>
                    </button>
                    <BotaoExplicar explica={explica("total")} valor={reais(r.total)} className="text-white" />
                  </div>
                  {/* Pendente → vencimentos em aberto */}
                  <div className={cn(
                    "flex items-center min-w-0 rounded-2xl border",
                    r.pendente > 0 ? "bg-red-500/30 border-red-300/50" : "bg-white/15 border-white/35",
                  )}>
                    <button
                      onClick={() => goToFutures("pending")}
                      className="flex-1 flex items-center gap-2.5 min-w-0 pl-3 py-2.5 active:opacity-80 transition-opacity"
                    >
                      <span className="w-9 h-9 rounded-full border-2 border-white/40 hidden sm:flex items-center justify-center text-white shrink-0">
                        <Clock size={17} />
                      </span>
                      <span className="text-left min-w-0">
                        <span className="block text-[9px] font-black uppercase tracking-widest text-white/85">Pendente</span>
                        <span className="block text-xl font-black tracking-tight text-white truncate">{reais(r.pendente)}</span>
                        <span className="block text-[11px] font-medium text-white/85">Falta pagar até {diaMes(r.fimMes)}, com atrasadas</span>
                      </span>
                    </button>
                    <BotaoExplicar explica={explica("pendente")} valor={reais(r.pendente)} className="text-white" />
                  </div>
                </div>

                {/* Painel branco: 2×2 no celular, 4 colunas no desktop. As bordas
                    são por célula porque o número de colunas muda com a largura. */}
                <div className="bg-white rounded-2xl grid grid-cols-2 lg:grid-cols-4 overflow-hidden">
                  <ResumoTile
                    className="border-b border-r border-slate-100 lg:border-b-0"
                    icon={ArrowDown} iconClass="bg-emerald-600"
                    label="Entradas" valor={reais(r.recebido)} valorClass="text-emerald-600"
                    legenda={r.aReceber > 0 ? `Já recebido. Mais ${reais(r.aReceber)} a receber` : `Recebido em ${rotuloMes(r.mes)}`}
                    explicacao={explica("entradas")} onClick={goToIncomes}
                  />
                  {/* Seta de tendência (não a seta reta de "Entradas") e virada
                      conforme o sinal: uma seta para cima sobre um saldo negativo
                      lia exatamente ao contrário do que o número diz. */}
                  <ResumoTile
                    className="border-b border-slate-100 lg:border-b-0 lg:border-r"
                    icon={r.saldoAtual >= 0 ? TrendingUp : TrendingDown}
                    iconClass={r.saldoAtual >= 0 ? "bg-lime-500" : "bg-red-500"}
                    label="Saldo atual" valor={reais(r.saldoAtual, true)}
                    valorClass={r.saldoAtual >= 0 ? "text-emerald-600" : "text-red-600"}
                    legenda={`Recebido menos pago. Previsto no mês: ${reais(r.previsto)}`}
                    explicacao={explica("saldo")} onClick={() => handleTabChange("overview")}
                  />
                  <ResumoTile
                    className="border-r border-slate-100"
                    icon={CalendarClock} iconClass={r.em7dias > 0 ? "bg-amber-500" : "bg-emerald-600"}
                    label="Vence em breve"
                    valor={r.em7dias || r.aVencer ? `${contagem(r.em7dias || r.aVencer)} ${(r.em7dias || r.aVencer) === 1 ? "conta" : "contas"}` : "Nenhuma"}
                    valorClass="text-slate-900"
                    legenda={r.em7dias > 0 ? "Hoje e próximos 7 dias" : `Até ${diaMes(r.fimProx)}`}
                    legendaClass={r.em7dias > 0 ? "text-amber-700" : undefined}
                    explicacao={explica("breve")} onClick={() => goToFutures("upcoming")}
                  />
                  <ResumoTile
                    icon={CalendarSync} iconClass="bg-emerald-500"
                    label="Recorrente/mês" valor={reais(r.recorrenteMes)} valorClass="text-emerald-600"
                    legenda={`${r.recorrentes} ${r.recorrentes === 1 ? "despesa que se repete" : "despesas que se repetem"}`}
                    explicacao={explica("recorrente")} onClick={() => goToFutures("recurring")}
                  />
                </div>
                </>}
              </div>

              {/* Conta vencida nunca pode passar despercebida */}
              {temDados && r.vencidas.length > 0 && (
                <div className="flex items-center rounded-2xl bg-red-600 text-white shadow-md pr-1">
                  <button onClick={() => goToFutures("overdue")}
                    className="flex-1 min-w-0 flex items-center gap-3 pl-4 py-3.5 text-left active:opacity-80 transition-opacity">
                    <AlertTriangle size={22} className="shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-black">
                        {contagem(r.vencidas.length)} conta{r.vencidas.length > 1 ? "s" : ""} vencida{r.vencidas.length > 1 ? "s" : ""} · {reais(r.totalVencidas)}
                      </span>
                      <span className="block text-xs font-medium text-white/90">
                        {r.vencidas.slice(0, 3).map(e => e.description).join(", ")}{r.vencidas.length > 3 ? ` e mais ${r.vencidas.length - 3}` : ""}
                      </span>
                    </span>
                    <ChevronRight size={20} className="shrink-0" />
                  </button>
                  <BotaoExplicar explica={explica("vencidas")} valor={reais(r.totalVencidas)} className="text-white" />
                </div>
              )}

              <h3 className="text-xs font-black uppercase tracking-[0.15em] text-slate-500 pt-3">Lançar despesa</h3>
              <BotoesRapidos onRapido={setRapido}
                onManual={() => setNovaDespesa(true)} />

              {/* ── Menu ─────────────────────────────────────────────────────── */}
              <h3 className="text-xs font-black uppercase tracking-[0.15em] text-slate-500 pt-5 pb-1">
                O que você deseja fazer?
              </h3>

              {/* Em telas largas os cartões se distribuem em colunas — empilhados
                  eles deixavam metade do monitor vazia e jogavam Configurações
                  para fora da primeira dobra. */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {/* Sempre os mesmos itens, na mesma ordem (lib/menu.ts). */}
                {TELAS.map(t => (
                  <MenuButton key={t.id} icon={ICONE_TELA[t.id].icone} colorClass={ICONE_TELA[t.id].cor}
                    title={t.titulo} subtitle={t.resumo} onClick={() => handleTabChange(t.id)}
                    {...(t.id === "expenses" && temDados ? {
                      badge: r.em7dias || r.aVencer, badgeUrgent: r.em7dias > 0,
                      badgeTexto: r.em7dias > 0
                        ? `${r.em7dias} ${r.em7dias > 1 ? "contas vencem" : "conta vence"} em até 7 dias`
                        : `${r.aVencer} ${r.aVencer > 1 ? "contas a vencer" : "conta a vencer"} até ${diaMes(r.fimProx)}`,
                    } : {})} />
                ))}
              </div>
            </div>
          )}

          {/* Telas com números esperam os dados: vazio e "ainda carregando" não
              podem parecer a mesma coisa. Configurações não depende deles. */}
          {!isMenu && activeTab !== "settings" && estadoDados === "carregando" && <EsqueletoTela />}
          {!isMenu && activeTab !== "settings" && estadoDados === "erro" && <FalhaAoCarregar />}

          {(temDados || activeTab === "settings") && <Suspense fallback={
            <div className="flex items-center justify-center py-24">
              <Loader2 className="animate-spin text-emerald-500" size={32} />
            </div>
          }>
            {activeTab === "overview"  && <Dashboard onRapido={setRapido} />}
            {activeTab === "expenses"  && (
              <ExpenseList
                key={`exp-${expensesNonce}`}
                initialView={expensesView}
                openNewOnMount={abrirNovaDespesa}
                initialFutureFilter={futuresFilter}
                onRapido={setRapido}
              />
            )}
            {activeTab === "incomes"   && <Incomes />}
            {activeTab === "notes"     && <Notes />}
            {activeTab === "settings"  && <Settings />}
          </Suspense>}
        </>
      </main>

      {rapido && <LancamentoRapido entrada={rapido} onClose={() => setRapido(null)} />}
      {/* Abre por cima do início: salvar ou fechar deixa a pessoa onde estava. */}
      <ExpenseModal open={novaDespesa} editing={null} onClose={() => setNovaDespesa(false)} />
      <Toast />
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────

export default function App() {
  return (
    <DataProvider>
      <Shell />
    </DataProvider>
  );
}
