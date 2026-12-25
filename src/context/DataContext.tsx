import React, {
  createContext, useContext, useState, useEffect, useCallback,
  useRef, ReactNode,
} from "react";
import { io, Socket } from "socket.io-client";
import { format } from "date-fns";
import {
  Category, Responsible, Expense, UserProfile,
  Budget, RecurringExpense, Income, IncomeType, RecurringIncome, RecurringSkip, ToastMessage, Note,
} from "../types";
import {
  generateId, compressImage, isRecurringIncomeCovered, buildSkipSet,
  findRecurringDuplicates, sha256Hex, ocorrenciasNoMes, chaveOcorrencia, chaveDaLinha, formatCurrency, formatarReais,
} from "../lib/utils";
import { materializar, ocorrenciasPrevistas, type Conta } from "../lib/vencimentos";
import { nomeItem } from "../lib/lixeira";
import { CHAVES, type Backup, type Modo } from "../lib/backup";
import { avisarNoAparelho, renovarInscricao } from "../lib/pushCliente";

// ─── Types ────────────────────────────────────────────────────────────────────

export type EstadoDados = "carregando" | "pronto" | "salvos" | "erro";

interface DataContextValue {
  // State
  expenses:     Expense[];
  categories:   Category[];
  responsibles: Responsible[];
  profile:      UserProfile;
  budgets:      Budget[];
  recurring:    RecurringExpense[];
  incomes:          Income[];
  incomeTypes:      IncomeType[];
  recurringIncomes: RecurringIncome[];
  recurringSkips:   RecurringSkip[];
  notes:            Note[];
  isOnline:     boolean;
  isConnected:  boolean;
  realtime:     boolean;
  serverReachable: boolean;
  /**
   * Situação dos números na tela. Nenhum total aparece em "carregando" nem em
   * "erro": zero só é mostrado quando é um zero de verdade.
   *  - carregando: a primeira resposta ainda não chegou
   *  - pronto:     vieram do servidor
   *  - salvos:     cópia deste aparelho (sem internet, servidor fora ou lento)
   *  - erro:       não veio nada e o aparelho não tem cópia
   */
  estadoDados:  EstadoDados;
  /** A primeira carga passou de alguns segundos. */
  demorando:    boolean;
  /** Última resposta do servidor (ISO), para dizer a idade dos dados salvos. */
  atualizadoEm: string;
  recarregar:   () => Promise<void>;
  /** true quando o servidor exige senha e este aparelho ainda não entrou. */
  needsAuth:    boolean;
  /** true quando este aparelho tem senha guardada (permite bloquear). */
  authEnabled:  boolean;
  /** Nome de quem usa ESTE aparelho — carimbado em cada lançamento. */
  deviceUser:   string;
  setDeviceUser: (nome: string) => void;
  pendingCount: number;
  toasts:       ToastMessage[];
  /** Privacidade: esconde os valores em todas as telas. Só neste aparelho. */
  valoresOcultos: boolean;
  alternarValores: () => void;
  /**
   * Formata um valor respeitando o "ocultar valores" — devolve `••••` quando
   * ligado. Mesmo contrato de `formatCurrency` (sem o "R$"), então use nos
   * lugares que **mostram** dinheiro na tela. Não use no que o usuário está
   * digitando (campos, modais) nem no que ele exporta (PDF/CSV/WhatsApp):
   * ali o valor real é justamente o que se quer.
   */
  moeda: (valor: number) => string;
  /** Valor completo ("-R$ 10,00"), também respeitando o "ocultar valores". */
  reais: (valor: number, sinal?: boolean) => string;

  // Handlers
  saveExpense:      (expense: Expense, isEdit: boolean, toastMsg?: string) => void;
  /** Grava um lote (parcelas, lançamento por voz/foto) num envio e aviso só. */
  lancarDespesas:   (linhas: Expense[], recorrentes: RecurringExpense[], mensagem: string) => void;
  /** Igual, para entradas. Data futura = programada: só entra no saldo no dia. */
  lancarEntradas:   (linhas: Income[], modelos: RecurringIncome[], mensagem: string) => void;
  /** Ignora UMA ocorrência de recorrência, sem desligar as próximas. */
  pularOcorrencia:  (conta: Conta) => void;
  /** Vai para a lixeira, com "Desfazer" no aviso. */
  deleteItem:       (table: string, id: string) => Promise<unknown>;
  /** Exclui várias despesas (previstas inclusive) com um "Desfazer" do lote todo. */
  excluirVarias:    (contas: Conta[]) => Promise<void>;
  /** Exclui um cadastro em uso depois de mandar os lançamentos dele para outro. */
  excluirTransferindo: (table: string, id: string, destino: string) => Promise<boolean>;
  /** Devolve um item da lixeira. false = não voltou (o motivo já foi avisado). */
  restaurarDaLixeira:  (table: string, id: string) => Promise<boolean>;
  togglePaid:       (id: string) => void;
  /** Marca várias despesas como pagas de uma vez (seleção em lote). */
  marcarPagas:      (ids: string[], mensagem: string) => void;
  forceSync:        () => Promise<void>;
  signIn:           (senha: string) => Promise<boolean>;
  signOut:          () => void;
  saveProfile:      (p: UserProfile) => Promise<void>;
  saveCategory:     (cat: Category, isEdit: boolean) => void;
  saveResponsible:  (resp: Responsible, isEdit: boolean) => void;
  saveBudget:       (budget: Budget) => void;
  /** `jaLancada`: id da ocorrência que o chamador acabou de gravar. */
  saveRecurring:    (rec: RecurringExpense, isEdit: boolean, jaLancada?: string) => void;
  saveIncome:       (inc: Income, isEdit: boolean) => void;
  saveIncomeType:   (it: IncomeType, isEdit: boolean) => void;
  saveRecurringIncome: (rec: RecurringIncome, isEdit: boolean) => void;
  saveNote:         (note: Note) => void;
  /** Tudo o que vai no arquivo de backup, relido do servidor quando dá. */
  dadosParaBackup:  () => Promise<Partial<Backup>>;
  /** Restaura no servidor, tudo ou nada. Devolve o motivo quando não deu. */
  restaurarBackup:  (backup: Backup, modo: Modo) => Promise<string | null>;
  readPhoto:        (file: File) => Promise<string>;
  addToast:         (type: ToastMessage["type"], message: string, action?: ToastMessage["action"]) => void;
  dismissToast:     (id: string) => void;
}

const DataContext = createContext<DataContextValue | null>(null);

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used inside DataProvider");
  return ctx;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ─── Acesso por senha ─────────────────────────────────────────────────────────
// Só entra em cena quando o servidor exige (variável APP_PASSWORD definida).
// Sem senha configurada nada muda — é o que evita ficar trancado para fora.
const AUTH_KEY = "app_auth_token";
const getAuthToken = () => { try { return localStorage.getItem(AUTH_KEY) ?? ""; } catch { return ""; } };

// Sinaliza para o provider que o servidor recusou o acesso (HTTP 401).
let onUnauthorized: (() => void) | null = null;

/** fetch para a API, sempre com o resumo da senha (quando houver). */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("x-app-token", token);
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401) onUnauthorized?.();
  return res;
}

function lsGet<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch { return fallback; }
}
function lsSet(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

/** Este aparelho já recebeu os dados alguma vez (mesmo que a lista fosse vazia). */
const temCopiaLocal = () => {
  try { return localStorage.getItem("expenses") !== null || localStorage.getItem("incomes") !== null; } catch { return false; }
};

// ─── Pending-sync queue ───────────────────────────────────────────────────────
// Rows that still need to reach the server, keyed by payload table then row id.
// Persisted in localStorage so a failed save survives reloads and is retried —
// a save must never be silently lost just because one request failed.

interface SyncData {
  expenses?:         Expense[];
  categories?:       Category[];
  responsibles?:     Responsible[];
  profile?:          UserProfile;
  budgets?:          Budget[];
  recurring?:        RecurringExpense[];
  incomes?:          Income[];
  incomeTypes?:      IncomeType[];
  recurringIncomes?: RecurringIncome[];
  recurringSkips?:   RecurringSkip[];
  notes?:            Note[];
}

const PAYLOAD_TABLES = [
  "expenses", "categories", "responsibles", "budgets", "recurring",
  "incomes", "incomeTypes", "recurringIncomes", "recurringSkips", "notes",
] as const;
type PayloadTable = typeof PAYLOAD_TABLES[number];

// Payload key → server table name (the delete queue uses server table names).
const TABLE_FOR_PAYLOAD: Record<PayloadTable, string> = {
  expenses: "expenses", categories: "categories", responsibles: "responsibles",
  budgets: "budgets", recurring: "recurring_expenses", incomes: "incomes",
  incomeTypes: "income_types", recurringIncomes: "recurring_incomes",
  recurringSkips: "recurring_skips", notes: "notes",
};
const PAYLOAD_FOR_TABLE = Object.fromEntries(
  Object.entries(TABLE_FOR_PAYLOAD).map(([k, v]) => [v, k]),
) as Record<string, PayloadTable>;

/**
 * Como terminou uma exclusão. Interessa para o "Desfazer": só faz sentido
 * oferecer a volta quando a linha realmente saiu (`ok`/`local`) — com a
 * exclusão ainda na fila, regravá-la agora seria apagada de novo no flush.
 */
type ResultadoExclusao = "ok" | "local" | "fila" | "erro";

/** `dados`: linha que o servidor ainda não conhecia, para também ir para a lixeira. */
interface ExclusaoPendente { table: string; id: string; por?: string; dados?: unknown }
const lerExclusoes = () => lsGet<ExclusaoPendente[]>("pendingDeletes", []);
/** Relê a fila antes de gravar: um "Desfazer" no meio do envio não pode ser perdido. */
const tirarExclusao = (table: string, id: string) => {
  lsSet("pendingDeletes", lerExclusoes().filter(q => q.table !== table || q.id !== id));
  pendingNotify?.();
};
const pedirExclusao = ({ table, id, ...corpo }: ExclusaoPendente & { transferir_para?: string }) =>
  apiFetch(`/api/delete/${table}/${encodeURIComponent(id)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
  });

interface PendingStore {
  rows: Partial<Record<PayloadTable, Record<string, unknown>>>;
  profile?: UserProfile;
}

const getPending = (): PendingStore => lsGet<PendingStore>("pendingSync", { rows: {} });

// The provider registers a listener here so the header badge ("alterações
// aguardando envio") reflects the queue without polling.
let pendingNotify: (() => void) | null = null;

const setPending = (p: PendingStore) => {
  lsSet("pendingSync", p);
  pendingNotify?.();
};

function countPendingChanges(): number {
  const store = getPending();
  let n = store.profile ? 1 : 0;
  for (const t of PAYLOAD_TABLES) n += Object.keys(store.rows[t] ?? {}).length;
  n += lsGet<unknown[]>("pendingDeletes", []).length;
  return n;
}

// Ponto único onde a alteração ganha o carimbo de "editado agora" (ISO UTC).
// É esse carimbo que o servidor compara para recusar uma escrita mais antiga
// que a versão já guardada — inclusive a que ficou dias parada na fila offline.
// `recurringSkips` fica de fora: marcador imutável, nunca conflita.
const carimbar = <T extends object>(row: T, agora: string): T =>
  ({ ...row, updated_at: agora });

// Conta as alterações locais. Uma busca que começou antes de uma alteração traz
// um retrato velho do servidor: aplicá-lo fazia o lançamento recém-feito sumir da
// tela (e o recém-excluído voltar) até a busca seguinte.
let mutacoes = 0;

function queuePending(data: SyncData) {
  mutacoes++;
  const store = getPending();
  const agora = new Date().toISOString();
  for (const t of PAYLOAD_TABLES) {
    const rows = data[t] as { id: string }[] | undefined;
    if (!rows?.length) continue;
    const bucket = store.rows[t] ?? (store.rows[t] = {});
    for (const r of rows) bucket[r.id] = t === "recurringSkips" ? r : carimbar(r, agora);
  }
  if (data.profile) store.profile = carimbar(data.profile, agora);
  setPending(store);
}

function pendingIsEmpty(store: PendingStore): boolean {
  return !store.profile &&
    PAYLOAD_TABLES.every(t => !store.rows[t] || Object.keys(store.rows[t]!).length === 0);
}

function pendingToPayload(store: PendingStore): SyncData {
  const out: SyncData = {};
  for (const t of PAYLOAD_TABLES) {
    const bucket = store.rows[t];
    if (bucket && Object.keys(bucket).length) {
      (out as Record<string, unknown>)[t] = Object.values(bucket);
    }
  }
  if (store.profile) out.profile = store.profile;
  return out;
}

// Remove sent rows from the queue — unless re-edited while the request was in flight.
function clearSentPending(sent: SyncData) {
  const store = getPending();
  for (const t of PAYLOAD_TABLES) {
    const rows = sent[t] as { id: string }[] | undefined;
    const bucket = store.rows[t];
    if (!rows || !bucket) continue;
    for (const r of rows) {
      if (JSON.stringify(bucket[r.id]) === JSON.stringify(r)) delete bucket[r.id];
    }
  }
  if (sent.profile && JSON.stringify(store.profile) === JSON.stringify(sent.profile)) {
    delete store.profile;
  }
  setPending(store);
}

// A row created offline and then deleted must leave the queue, or it would resurrect.
function removePendingRow(payloadTable: PayloadTable, id: string) {
  const store = getPending();
  const bucket = store.rows[payloadTable];
  if (bucket && id in bucket) {
    delete bucket[id];
    setPending(store);
  }
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function DataProvider({ children }: { children: ReactNode }) {
  // Começa pela cópia do aparelho, mas a tela só a mostra quando `fase` permitir.
  // Começar vazio fazia um lançamento feito durante a carga sobrescrever a cópia
  // local inteira com uma linha só.
  const [expenses,     setExpenses]     = useState<Expense[]>(() => lsGet("expenses", []));
  const [categories,   setCategories]   = useState<Category[]>(() => lsGet("categories", []));
  const [responsibles, setResponsibles] = useState<Responsible[]>(() => lsGet("responsibles", []));
  const [profile,      setProfile]      = useState<UserProfile>(() => lsGet<UserProfile | null>("profile", null) ?? { name: "Família" });
  const [budgets,      setBudgets]      = useState<Budget[]>(() => lsGet("budgets", []));
  const [recurring,    setRecurring]    = useState<RecurringExpense[]>(() => lsGet("recurring", []));
  const [incomes,         setIncomes]         = useState<Income[]>(() => lsGet("incomes", []));
  const [incomeTypes,     setIncomeTypes]     = useState<IncomeType[]>(() => lsGet("incomeTypes", []));
  const [recurringIncomes, setRecurringIncomes] = useState<RecurringIncome[]>(() => lsGet("recurringIncomes", []));
  const [recurringSkips,  setRecurringSkips]  = useState<RecurringSkip[]>(() => lsGet("recurringSkips", []));
  const [notes,           setNotes]           = useState<Note[]>(() => lsGet("notes", []));
  const [isOnline,     setIsOnline]     = useState(navigator.onLine);
  const [isConnected,  setIsConnected]  = useState(false);
  // false = backend sem Socket.IO (serverless): atualizamos por polling, e a
  // ausência de socket não deve aparecer como "reconectando" no cabeçalho.
  const [realtime,     setRealtime]     = useState(true);
  // false when online but the API isn't reachable (e.g. deployed to a static
  // host with no backend) — the app then runs in local-only mode.
  const [serverReachable, setServerReachable] = useState(true);
  const [fase,         setFase]         = useState<EstadoDados>("carregando");
  const faseRef = useRef<EstadoDados>("carregando");
  faseRef.current = fase;
  const [demorando,    setDemorando]    = useState(false);
  const [atualizadoEm, setAtualizadoEm] = useState<string>(() => lsGet<string>("dados_em", ""));
  const [pendingCount, setPendingCount] = useState(0);
  const [needsAuth,    setNeedsAuth]    = useState(false);
  const [authEnabled,  setAuthEnabled]  = useState(() => !!getAuthToken());
  // Guardado por aparelho (não sincroniza): o perfil é da família, então não
  // serve para distinguir quem lançou. Escolhido em Configurações.
  const [deviceUser,   setDeviceUserState] = useState<string>(() => lsGet<string>("device_user", ""));
  const [toasts,       setToasts]       = useState<ToastMessage[]>([]);
  // Preferência deste aparelho (nunca sincronizada): útil para abrir o app em
  // público sem expor os números.
  const [valoresOcultos, setValoresOcultos] = useState<boolean>(
    () => lsGet<boolean>("ocultar_valores", false),
  );

  const socketRef             = useRef<Socket | null>(null);
  // Track the month each generator last ran for, so it re-materialises when the
  // month rolls over (e.g. the app was left open / backgrounded across midnight).
  const recurringAppliedMonth       = useRef<string>("");
  const recurringIncomeAppliedMonth = useRef<string>("");
  const firstSocketConnect    = useRef(true);
  const fetchDataRef          = useRef<(onSuccess?: () => void) => Promise<unknown>>(async () => {});

  // ── Toast ────────────────────────────────────────────────────────────────────

  const addToast = useCallback((
    type: ToastMessage["type"], message: string, action?: ToastMessage["action"],
  ) => {
    const id = generateId();
    setToasts(prev => [...prev, { id, type, message, action }]);
    // Aviso com ação fica mais tempo: "Desfazer" precisa dar tempo de ler e tocar.
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), action ? 9000 : 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  // ── Sync ─────────────────────────────────────────────────────────────────────
  // Every save goes through the pending queue first, then a flush attempt. A
  // failed flush keeps the rows queued and schedules a retry, so nothing is
  // lost when the server is briefly unreachable.

  const flushInFlight  = useRef(false);
  const conflitosRef   = useRef(0);
  const recusouRef     = useRef(false);
  const flushTimer     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushPendingRef = useRef<() => Promise<boolean>>(async () => true);

  const scheduleFlush = useCallback((delayMs: number) => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = setTimeout(() => { flushPendingRef.current(); }, delayMs);
  }, []);

  // POSTs one payload. "rejected" = the app itself refused it (JSON {error}) —
  // terminal, the rows must leave the queue; "failed" = no usable backend
  // answer (proxy error, size limit, blocked method…) — keep the rows queued.
  const postSync = useCallback(async (payload: SyncData): Promise<"ok" | "rejected" | "failed"> => {
    const res = await apiFetch("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      // Um 200 não basta: em hospedagem estática o fallback do SPA responde 200
      // com o index.html, e tratar isso como sucesso descartava a fila de envio
      // — o save sumia sem nunca ter chegado a um banco. Só confirmamos quando a
      // resposta é realmente JSON da nossa API.
      try {
        const body = await res.json();
        if (body && typeof body === "object" && !("error" in body)) {
          // Linhas recusadas por já existir versão mais nova no servidor: a
          // cópia local está velha, o flush conta quantas foram e recarrega.
          const conflitos = (body as { conflicts?: unknown[] }).conflicts;
          if (Array.isArray(conflitos) && conflitos.length) {
            conflitosRef.current += conflitos.length;
          }
          // O servidor confere de novo cada lançamento. O recusado não foi salvo:
          // a pessoa fica sabendo qual e por quê, e a lista volta a ser a real.
          const recusadas = (body as { recusadas?: { nome: string; motivos: string[] }[] }).recusadas;
          if (Array.isArray(recusadas) && recusadas.length) {
            for (const x of recusadas.slice(0, 3)) addToast("error", `"${x.nome || "Lançamento sem descrição"}" não foi salvo. ${x.motivos.join(" ")}`);
            recusouRef.current = true;
          }
          return "ok";
        }
      } catch { /* HTML/vazio: não existe backend nesta URL */ }
      return "failed";
    }
    let serverError: string | null = null;
    try { serverError = (await res.json())?.error ?? null; } catch { /* non-JSON body */ }
    if (serverError) {
      addToast("error", serverError);
      return "rejected";
    }
    return "failed";
  }, [addToast]);

  // Alguma linha enviada era mais velha que a versão no servidor: a versão mais
  // nova (do outro aparelho) foi mantida. Recarrega e avisa — a alteração local
  // não some em silêncio, o usuário sabe que a tela mudou por causa disso.
  const avisarConflitos = useCallback(() => {
    const n = conflitosRef.current;
    if (recusouRef.current) { recusouRef.current = false; fetchDataRef.current(); }
    if (!n) return;
    conflitosRef.current = 0;
    fetchDataRef.current();
    addToast("info", n === 1
      ? "Uma alteração sua era mais antiga que a versão em outro aparelho. Mantivemos a mais recente."
      : `${n} alterações suas eram mais antigas que as de outro aparelho. Mantivemos as mais recentes.`);
  }, [addToast]);

  const flushPending = useCallback(async (): Promise<boolean> => {
    if (flushInFlight.current) return false;
    const store = getPending();
    if (pendingIsEmpty(store)) return true;
    if (!navigator.onLine) return false;

    flushInFlight.current = true;
    try {
      const payload = pendingToPayload(store);
      const result = await postSync(payload);
      if (result !== "failed") {
        clearSentPending(payload);
        setServerReachable(true);
        avisarConflitos();
        if (result === "rejected") fetchDataRef.current(); // resync after an app-level rejection
        // Rows queued while this request was in flight: flush again shortly.
        if (!pendingIsEmpty(getPending())) scheduleFlush(500);
        return result === "ok";
      }

      // The whole batch failed without a JSON error (no backend here, or the
      // request was blocked/too large along the way). Retry in small chunks so
      // one oversized row can't wedge the entire queue forever — this is what
      // made the header counter climb without ever going down.
      let anyOk = false;
      let anyRejected = false;
      const rowCount = PAYLOAD_TABLES.reduce(
        (s, t) => s + ((payload[t] as unknown[] | undefined)?.length ?? 0), 0,
      ) + (payload.profile ? 1 : 0);
      if (rowCount > 1) {
        const CHUNK = 10;
        for (const t of PAYLOAD_TABLES) {
          const rows = payload[t] as { id: string }[] | undefined;
          if (!rows?.length) continue;
          for (let i = 0; i < rows.length; i += CHUNK) {
            const chunk = { [t]: rows.slice(i, i + CHUNK) } as SyncData;
            const r = await postSync(chunk);
            if (r !== "failed") { clearSentPending(chunk); anyOk = anyOk || r === "ok"; anyRejected = anyRejected || r === "rejected"; }
          }
        }
        if (payload.profile) {
          const r = await postSync({ profile: payload.profile });
          if (r !== "failed") { clearSentPending({ profile: payload.profile }); anyOk = anyOk || r === "ok"; anyRejected = anyRejected || r === "rejected"; }
        }
      }

      setServerReachable(anyOk || anyRejected);
      avisarConflitos();
      if (anyRejected) fetchDataRef.current();
      // Keep retrying on our own — without this, a failed queue was only
      // re-sent on the next user action and the badge never went down.
      if (!pendingIsEmpty(getPending())) scheduleFlush(30_000);
      return pendingIsEmpty(getPending());
    } catch (err) {
      console.error("Sync falhou: alterações mantidas na fila para reenvio", err);
      scheduleFlush(10_000);
      return false;
    } finally {
      flushInFlight.current = false;
    }
  }, [postSync, scheduleFlush, avisarConflitos]);
  flushPendingRef.current = flushPending;

  const syncWithServer = useCallback(async (data: SyncData) => {
    queuePending(data);
    await flushPending();
  }, [flushPending]);

  // ── Offline reconciliation ────────────────────────────────────────────────────
  // Deletions can't go through /api/sync (which only upserts), so offline deletes
  // are queued and replayed on reconnect.

  const enqueueDelete = useCallback((item: ExclusaoPendente) => {
    const queue = lerExclusoes();
    if (!queue.some(q => q.table === item.table && q.id === item.id)) {
      lsSet("pendingDeletes", [...queue, item]);
      pendingNotify?.();
    }
  }, []);

  const flushPendingDeletes = useCallback(async () => {
    for (const item of lerExclusoes()) {
      if (!lerExclusoes().some(q => q.table === item.table && q.id === item.id)) continue; // desfeita agora há pouco
      try {
        const res = await pedirExclusao(item);
        // Keep retrying on server (5xx) errors and while locked out (401/429);
        // 2xx and the other 4xx are terminal.
        if (res.status >= 500 || res.status === 401 || res.status === 429) continue;
        tirarExclusao(item.table, item.id);
        // Recusada (cadastro em uso): o item volta na próxima busca, e a pessoa fica sabendo.
        if (res.status === 409) addToast("error", (await res.json().catch(() => null))?.error ?? "Uma exclusão não pôde ser feita.");
      } catch { return; } // network still down — retry next time
    }
  }, [addToast]);

  // Record that a recurrence occurrence was deleted so it isn't regenerated.
  const addRecurringSkip = useCallback((recurring_id: string, month: string) => {
    const skip: RecurringSkip = { id: `${recurring_id}_${month}`, recurring_id, month };
    setRecurringSkips(prev => {
      if (prev.some(s => s.id === skip.id)) return prev;
      const updated = [...prev, skip];
      lsSet("recurringSkips", updated);
      return updated;
    });
    syncWithServer({ recurringSkips: [skip] });
  }, [syncWithServer]);

  // ── Auto-apply recurring expenses for current month ──────────────────────────

  const applyRecurring = useCallback((
    currentExpenses: Expense[],
    currentRecurring: RecurringExpense[],
    skipSet: Set<string>,
  ): Expense[] => {
    const hoje = format(new Date(), "yyyy-MM-dd");
    const [ano, mes] = hoje.split("-").map(Number);
    const fim = format(new Date(ano, mes, 0), "yyyy-MM-dd");
    // Só o mês atual vira linha de verdade. Meses anteriores não lançados
    // aparecem como vencidos em Vencimentos (ocorrenciasPrevistas), onde a
    // pessoa paga ou ignora cada um — sem criar dívida antiga em massa.
    return ocorrenciasPrevistas(currentExpenses, currentRecurring, skipSet, hoje, fim, `${hoje.slice(0, 7)}-01`)
      .map(c => materializar(c));
  }, []);

  // ── Auto-apply recurring incomes for current month ───────────────────────────
  // Mirrors recurring expenses: each active template in `recurring_incomes`
  // materialises one income per month, linked back via recurring_income_id.

  const applyRecurringIncomes = useCallback((
    currentIncomes: Income[],
    currentTemplates: RecurringIncome[],
    skipSet: Set<string>,
  ): Income[] => {
    const now = new Date();
    const year = now.getFullYear();
    const month1 = now.getMonth() + 1;
    const generated: Income[] = [];

    for (const tpl of currentTemplates) {
      if (!tpl.active) continue;
      for (const date of ocorrenciasNoMes(tpl, year, month1)) {
        const chave = chaveOcorrencia(tpl, date);
        // Ocorrência que o usuário apagou não pode voltar na próxima abertura —
        // é o mesmo registro de "pulo" que as despesas recorrentes já usavam.
        if (skipSet.has(`${tpl.id}_${chave}`)) continue;
        if (isRecurringIncomeCovered(currentIncomes, tpl, date)) continue;
        if (generated.some(i => i.recurring_income_id === tpl.id && i.date === date)) continue;

        generated.push({
          id:                  `recinc_${tpl.id}_${chave}`,
          description:         tpl.description,
          value:               tpl.value,
          date,
          type:                tpl.type,
          responsible_id:      tpl.responsible_id,
          recurring:           0,
          recurring_income_id: tpl.id,
        });
      }
    }
    return generated;
  }, []);

  // ── Modo de atualização: tempo real ou polling ───────────────────────────────
  // Com Express + Socket.IO (local/Railway) o servidor avisa cada cliente por
  // `data_updated`. Em serverless (Netlify) não há conexão persistente, então
  // `/api/data` responde `meta.realtime: false` e passamos a buscar de tempos
  // em tempos — sem isso o socket ficaria tentando reconectar para sempre.
  const POLL_INTERVAL_MS = 25_000;
  const pollTimer   = useRef<ReturnType<typeof setInterval> | null>(null);
  const realtimeRef = useRef<boolean | null>(null);

  const configureRealtime = useCallback((realtime: boolean) => {
    if (realtimeRef.current === realtime) return;
    realtimeRef.current = realtime;
    setRealtime(realtime);

    if (realtime) {
      if (pollTimer.current) { clearInterval(pollTimer.current); pollTimer.current = null; }
      if (!socketRef.current?.connected) socketRef.current?.connect();
      return;
    }

    socketRef.current?.disconnect();
    setIsConnected(false);
    if (!pollTimer.current) {
      pollTimer.current = setInterval(() => {
        // Só busca com a tela à vista: economiza bateria e dados do celular.
        if (document.visibilityState === "visible" && navigator.onLine) fetchDataRef.current();
      }, POLL_INTERVAL_MS);
    }
  }, []);

  // ── Adoção dos dados locais ──────────────────────────────────────────────────
  // Quem usou o app sem backend (hospedagem estática) tem tudo só no aparelho.
  // No primeiro contato com um servidor vazio, mandamos esses dados para cima em
  // vez de deixar o snapshot vazio do servidor apagar a tela do usuário.
  const adoptLocalData = useCallback((data: Record<string, unknown>): boolean => {
    if (localStorage.getItem("local_data_adopted")) return false;

    const serverHasData = ["expenses", "incomes", "notes", "responsibles", "budgets", "recurring", "recurringIncomes"]
      .some(k => Array.isArray(data[k]) && (data[k] as unknown[]).length > 0);
    if (serverHasData) {
      localStorage.setItem("local_data_adopted", "1"); // servidor já é a fonte da verdade
      return false;
    }

    const local: SyncData = {
      expenses:         lsGet<Expense[]>("expenses", []),
      categories:       lsGet<Category[]>("categories", []),
      responsibles:     lsGet<Responsible[]>("responsibles", []),
      budgets:          lsGet<Budget[]>("budgets", []),
      recurring:        lsGet<RecurringExpense[]>("recurring", []),
      incomes:          lsGet<Income[]>("incomes", []),
      incomeTypes:      lsGet<IncomeType[]>("incomeTypes", []),
      recurringIncomes: lsGet<RecurringIncome[]>("recurringIncomes", []),
      recurringSkips:   lsGet<RecurringSkip[]>("recurringSkips", []),
      notes:            lsGet<Note[]>("notes", []),
    };
    const total = PAYLOAD_TABLES.reduce((s, t) => s + ((local[t] as unknown[] | undefined)?.length ?? 0), 0);
    const localProfile = lsGet<UserProfile | null>("profile", null);
    if (!total && !localProfile) return false;

    if (localProfile) local.profile = localProfile;
    queuePending(local);
    localStorage.setItem("local_data_adopted", "1");
    return true;
  }, []);

  // ── Fetch ─────────────────────────────────────────────────────────────────────

  /** Devolve true quando os números na tela passaram a ser os do servidor. */
  const fetchData = useCallback(async (onSuccess?: () => void): Promise<boolean> => {
    let semAcesso = false;
    try {
      // Push pending local changes (and replay queued deletes) BEFORE pulling,
      // so the server snapshot we apply already contains them and can't
      // clobber an unsent save.
      await flushPendingDeletes();
      await flushPending();

      const versao = mutacoes;
      const res = await apiFetch("/api/data");
      semAcesso = res.status === 401;
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      setServerReachable(true);
      // Algo mudou aqui enquanto a resposta vinha: ela está velha, busca outra.
      if (versao !== mutacoes) { setTimeout(() => fetchDataRef.current(onSuccess), 400); return true; }

      // Este backend empurra atualizações (Socket.IO) ou precisamos de polling?
      configureRealtime((data as { meta?: { realtime?: boolean } }).meta?.realtime !== false);

      // Primeiro contato com um servidor vazio: sobe o que só existia neste
      // aparelho, senão o snapshot vazio apagaria os dados do usuário.
      const adopted = adoptLocalData(data);

      // Overlay any still-pending rows on top of the server data (flush may have
      // failed) and drop rows with a queued offline deletion — the UI must keep
      // reflecting the user's intent until the server confirms.
      const pendingStore   = getPending();
      const pendingDeletes = lsGet<{ table: string; id: string }[]>("pendingDeletes", []);
      const overlay = <T extends { id: string }>(t: PayloadTable, rows: T[]): T[] => {
        const bucket  = pendingStore.rows[t] ?? {};
        const deleted = new Set(pendingDeletes.filter(d => d.table === TABLE_FOR_PAYLOAD[t]).map(d => d.id));
        const out = rows.filter(r => !deleted.has(r.id)).map(r => (bucket[r.id] as T) ?? r);
        for (const [id, row] of Object.entries(bucket)) {
          if (!deleted.has(id) && !rows.some(r => r.id === id)) out.push(row as T);
        }
        return out;
      };

      let exps: Expense[] = overlay("expenses", data.expenses ?? []);
      let incs: Income[]  = overlay("incomes",  data.incomes ?? []);
      let recIncomes: RecurringIncome[] = overlay("recurringIncomes", data.recurringIncomes ?? []);
      const recSkips: RecurringSkip[]   = overlay("recurringSkips",   data.recurringSkips ?? []);
      const cats     = overlay("categories",   (data.categories ?? []) as Category[]);
      const resps    = overlay("responsibles", (data.responsibles ?? []) as Responsible[]);
      const buds     = overlay("budgets",      (data.budgets ?? []) as Budget[]);
      const recs     = overlay("recurring",    (data.recurring ?? []) as RecurringExpense[]);
      const incTypes = overlay("incomeTypes",  (data.incomeTypes ?? []) as IncomeType[]);
      const nts      = overlay("notes",        (data.notes ?? []) as Note[]);
      const prof: UserProfile | undefined = pendingStore.profile ?? data.profile;
      const skipSet = buildSkipSet(recSkips);
      const monthNow = format(new Date(), "yyyy-MM");

      // One-time migration: convert legacy recurring incomes (a boolean flag on
      // the income) into proper templates so they keep generating each month.
      if (!localStorage.getItem("rec_incomes_migrated")) {
        localStorage.setItem("rec_incomes_migrated", "1");
        const legacyIds = new Set(incs.filter(i => i.recurring && !i.recurring_income_id).map(i => i.id));
        if (legacyIds.size) {
          const newTemplates: RecurringIncome[] = [];
          incs = incs.map(i => {
            if (!legacyIds.has(i.id)) return i;
            const tplId = generateId();
            newTemplates.push({
              id: tplId, description: i.description, value: i.value, type: i.type,
              responsible_id: i.responsible_id,
              day_of_month: parseInt(i.date?.slice(8, 10) || "1", 10) || 1,
              active: 1,
            });
            return { ...i, recurring: 0, recurring_income_id: tplId };
          });
          recIncomes = [...recIncomes, ...newTemplates];
          syncWithServer({ recurringIncomes: newTemplates, incomes: incs.filter(i => legacyIds.has(i.id)) });
        }
      }

      // Materialise recurring expenses for the current month (re-runs when the
      // month changes; idempotent — already-covered months are skipped).
      if (recurringAppliedMonth.current !== monthNow && recs.length) {
        recurringAppliedMonth.current = monthNow;
        const newOnes = applyRecurring(exps, recs, skipSet);
        if (newOnes.length) {
          exps = [...exps, ...newOnes];
          syncWithServer({ expenses: newOnes });
        }
      }

      // Materialise recurring incomes for the current month
      if (recurringIncomeAppliedMonth.current !== monthNow && recIncomes.length) {
        recurringIncomeAppliedMonth.current = monthNow;
        const newIncs = applyRecurringIncomes(incs, recIncomes, skipSet);
        if (newIncs.length) {
          incs = [...incs, ...newIncs];
          syncWithServer({ incomes: newIncs });
        }
      }

      // Self-heal exact duplicate recurring occurrences (a past bug let the
      // "mark as paid" button create copies). One row per template/month is
      // kept; redundant copies are removed here and deleted on the server.
      const dupeIds = findRecurringDuplicates(exps);
      if (dupeIds.size) {
        exps = exps.filter(e => !dupeIds.has(e.id));
        for (const id of dupeIds) {
          removePendingRow("expenses", id); // a queued copy must not resurrect
          enqueueDelete({ table: "expenses", id, por: "Limpeza de cópias repetidas" });
        }
        flushPendingDeletes();
      }

      setExpenses(exps);
      setCategories(cats);
      setResponsibles(resps);
      if (prof) setProfile(prof);
      setBudgets(buds);
      setRecurring(recs);
      setIncomes(incs);
      setIncomeTypes(incTypes);
      setRecurringIncomes(recIncomes);
      setRecurringSkips(recSkips);
      setNotes(nts);

      // Persist to localStorage for offline use
      lsSet("expenses",         exps);
      lsSet("categories",       cats);
      lsSet("responsibles",     resps);
      lsSet("profile",          prof);
      lsSet("budgets",          buds);
      lsSet("recurring",        recs);
      lsSet("incomes",          incs);
      lsSet("incomeTypes",      incTypes);
      lsSet("recurringIncomes", recIncomes);
      lsSet("recurringSkips",   recSkips);
      lsSet("notes",            nts);

      const agora = new Date().toISOString();
      lsSet("dados_em", agora);
      setAtualizadoEm(agora);
      setDemorando(false);
      setFase("pronto");

      onSuccess?.();

      // Envia agora o que acabou de ser adotado (a fila já está refletida na tela).
      if (adopted) {
        addToast("success", "Dados deste aparelho enviados para o servidor.");
        flushPending();
      }
      return true;
    } catch (err) {
      console.error("Fetch failed, using local data", err);
      // Online but the API didn't respond → no backend here (local-only mode).
      if (navigator.onLine) setServerReachable(false);
      // Falta a senha: a tela de bloqueio assume e a carga recomeça depois dela.
      if (!semAcesso) {
        setDemorando(false);
        setFase(temCopiaLocal() ? "salvos" : "erro");
      }
      setExpenses(    lsGet("expenses",     []));
      setCategories(  lsGet("categories",   []));
      setResponsibles(lsGet("responsibles", []));
      const p = lsGet<UserProfile | null>("profile", null);
      if (p) setProfile(p);
      setBudgets( lsGet("budgets",  []));
      setRecurring(lsGet("recurring", []));
      setIncomes(  lsGet("incomes",  []));
      setIncomeTypes(lsGet("incomeTypes", []));
      setRecurringIncomes(lsGet("recurringIncomes", []));
      setRecurringSkips(lsGet("recurringSkips", []));
      setNotes(    lsGet("notes",    []));

      // Local-only first run (no backend, no cached data): seed the defaults the
      // server normally provides so the app is usable straight away.
      if (lsGet<Category[]>("categories", []).length === 0) {
        const cats: Category[] = [
          { id: "1", name: "Alimentação", color: "#ef4444" },
          { id: "2", name: "Transporte",  color: "#3b82f6" },
          { id: "3", name: "Lazer",       color: "#10b981" },
          { id: "4", name: "Moradia",     color: "#f59e0b" },
        ];
        setCategories(cats); lsSet("categories", cats);
      }
      if (lsGet<IncomeType[]>("incomeTypes", []).length === 0) {
        const its: IncomeType[] = [
          { id: "salario",     name: "Salário",     color: "#3b82f6" },
          { id: "renda_extra", name: "Renda Extra", color: "#10b981" },
          { id: "outro",       name: "Outro",       color: "#64748b" },
        ];
        setIncomeTypes(its); lsSet("incomeTypes", its);
      }
      return false;
    }
  }, [applyRecurring, applyRecurringIncomes, syncWithServer, flushPending, flushPendingDeletes,
      enqueueDelete, configureRealtime, adoptLocalData, addToast]);

  // Keep a ref so syncWithServer (defined earlier) can reconcile after a failure.
  fetchDataRef.current = fetchData;

  // Manual "sync now" — triggered by tapping the pending badge in the header,
  // so the user can drain the queue (or learn why it isn't draining).
  const forceSync = useCallback(async () => {
    if (!navigator.onLine) {
      addToast("info", "Sem conexão. As alterações serão enviadas ao reconectar.");
      return;
    }
    await flushPendingDeletes();
    await flushPending();
    if (!await fetchData()) {
      addToast("error", "Ainda não conseguimos falar com o servidor. Tente de novo em instantes.");
      return;
    }
    const remaining = countPendingChanges();
    if (remaining === 0) {
      addToast("success", "Tudo sincronizado!");
    } else {
      addToast("error", `${remaining} alteraç${remaining > 1 ? "ões" : "ão"} ainda aguardando envio ao servidor.`);
    }
  }, [flushPendingDeletes, flushPending, fetchData, addToast]);

  const recarregar = useCallback(async () => {
    if (faseRef.current === "erro") setFase("carregando");
    setDemorando(false);
    await fetchData();
  }, [fetchData]);

  // Rede fraca: depois de alguns segundos avisa que está demorando e, se este
  // aparelho já entrou antes, mostra a cópia salva enquanto a resposta não vem.
  // Sem senha guardada só avisa: não dá para saber se o acesso é liberado.
  useEffect(() => {
    if (fase !== "carregando" || needsAuth) return;
    const t = setTimeout(() => {
      if (getAuthToken() && temCopiaLocal()) setFase("salvos"); else setDemorando(true);
    }, 8000);
    return () => clearTimeout(t);
  }, [fase, needsAuth, demorando]);

  // ── Notificações ─────────────────────────────────────────────────────────────
  // O aviso diário vem do servidor (Web Push) e chega com o app fechado. Aqui só
  // mantemos a inscrição em dia; sem servidor de push, o próprio app avisa ao
  // abrir, uma vez por dia, com o mesmo texto detalhado.
  const avisoRef = useRef("");
  useEffect(() => {
    const chave = `${deviceUser}|${expenses.length > 0}|${serverReachable}`;
    if (!expenses.length || fase === "carregando" || needsAuth || avisoRef.current === chave) return;
    avisoRef.current = chave;
    const dados = { expenses, recurring, recurringSkips, responsibles };
    renovarInscricao(deviceUser, apiFetch).then(ativa => { if (!ativa) avisarNoAparelho(dados, deviceUser); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenses, deviceUser, needsAuth, serverReachable, fase]);

  // One-time migration of device-local notes (legacy "despesas_notes") to the
  // synced server store, so existing notes aren't lost.
  const migrateLegacyNotes = useCallback(() => {
    if (localStorage.getItem("notes_migrated")) return;
    localStorage.setItem("notes_migrated", "1");
    const legacy = lsGet<{ id?: string; title?: string; content?: string; updatedAt?: string }[]>("despesas_notes", []);
    if (!Array.isArray(legacy) || !legacy.length) return;
    const mapped: Note[] = legacy.map(n => ({
      id:         n.id ?? generateId(),
      title:      n.title ?? "",
      content:    n.content ?? "",
      updated_at: n.updatedAt ?? new Date().toISOString(),
    }));
    setNotes(prev => {
      const merged = [...mapped, ...prev.filter(p => !mapped.some(m => m.id === p.id))];
      lsSet("notes", merged);
      syncWithServer({ notes: merged });
      return merged;
    });
  }, [syncWithServer]);

  // ── Socket + lifecycle ────────────────────────────────────────────────────────

  useEffect(() => {
    // Servidor recusou o acesso: pede a senha em vez de cair no modo offline.
    onUnauthorized = () => setNeedsAuth(true);

    // Badge de pendências: reflete a fila de envio sem polling.
    pendingNotify = () => setPendingCount(countPendingChanges());
    pendingNotify();

    // Default reconnection = infinite with backoff. A capped attempt count made
    // real-time updates stop for good after ~10 failures until a full reload.
    // `autoConnect: false`: só conectamos depois que /api/data confirmar que
    // este backend tem Socket.IO — em serverless a conexão nunca completaria.
    // O socket também leva o resumo da senha, quando houver.
    const s = io({ autoConnect: false, auth: { token: getAuthToken() } });
    socketRef.current = s;

    fetchData(migrateLegacyNotes);

    s.on("connect", () => {
      setIsConnected(true);
      if (!firstSocketConnect.current) {
        addToast("success", "Reconectado ao servidor.");
        // The socket coming back is also a "server is reachable again" signal:
        // replay anything that queued up while it was away.
        flushPendingRef.current();
        flushPendingDeletes();
      }
      firstSocketConnect.current = false;
    });
    s.on("disconnect",   () => setIsConnected(false));

    // Coalesce refetches: a single save can emit several data_updated events
    // (expense + recurring template), and overlapping full refetches can race
    // with edits still in flight.
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    s.on("data_updated", () => {
      if (refetchTimer) clearTimeout(refetchTimer);
      refetchTimer = setTimeout(() => fetchDataRef.current(), 300);
    });

    // On reconnect: push queued local changes and replay queued deletes BEFORE
    // re-pulling, otherwise the server snapshot would clobber them.
    const onOnline = async () => {
      setIsOnline(true);
      const hadPending = lsGet<unknown[]>("pendingDeletes", []).length > 0
        || !pendingIsEmpty(getPending());
      await flushPendingRef.current();
      await flushPendingDeletes();
      if (await fetchData()) addToast("success", hadPending ? "Alterações offline sincronizadas!" : "Conexão de volta. Dados atualizados.");
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online",  onOnline);
    window.addEventListener("offline", onOffline);

    // Another tab flushing/queueing changes must update this tab's badge too.
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === "pendingSync" || ev.key === "pendingDeletes") pendingNotify?.();
    };
    window.addEventListener("storage", onStorage);

    // Re-pull (and re-materialise recurrences) when the app is brought back to
    // the foreground — covers PWAs/tabs left open across a month boundary.
    const onVisible = () => { if (document.visibilityState === "visible") fetchData(); };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      pendingNotify = null;
      onUnauthorized = null;
      s.disconnect();
      if (refetchTimer) clearTimeout(refetchTimer);
      if (flushTimer.current) clearTimeout(flushTimer.current);
      if (pollTimer.current) { clearInterval(pollTimer.current); pollTimer.current = null; }
      realtimeRef.current = null;
      window.removeEventListener("online",  onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Acesso por senha ─────────────────────────────────────────────────────────
  // O aparelho guarda só o resumo (SHA-256) da senha; a senha em si nunca é
  // gravada. Enquanto o servidor não exigir, nada disso aparece para o usuário.

  const signIn = useCallback(async (senha: string): Promise<boolean> => {
    const token = await sha256Hex(senha.trim());
    const res = await fetch("/api/data", { headers: { "x-app-token": token } });
    if (res.status === 401) {
      addToast("error", "Senha incorreta.");
      return false;
    }
    if (!res.ok) {
      addToast("error", "Não consegui falar com o servidor. Tente de novo.");
      return false;
    }
    try { localStorage.setItem(AUTH_KEY, token); } catch { /* quota */ }
    setAuthEnabled(true);
    setNeedsAuth(false);
    await fetchDataRef.current();
    addToast("success", "Bem-vindo de volta!");
    return true;
  }, [addToast]);

  const setDeviceUser = useCallback((nome: string) => {
    setDeviceUserState(nome);
    lsSet("device_user", nome);
  }, []);

  const signOut = useCallback(() => {
    try { localStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
    setAuthEnabled(false);
    setNeedsAuth(true);
  }, []);

  // ── Photo helper ─────────────────────────────────────────────────────────────

  const readPhoto = useCallback(async (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = async () => {
        const compressed = await compressImage(reader.result as string, 300, 0.75);
        resolve(compressed);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }, []);

  // ── CRUD handlers ─────────────────────────────────────────────────────────────

  const saveExpense = useCallback((expense: Expense, isEdit: boolean, toastMsg?: string) => {
    setExpenses(prev => {
      // Upsert by id (the primary key) regardless of isEdit — appending a row
      // whose id already exists would show a duplicate the server doesn't have.
      const exists = prev.some(e => e.id === expense.id);
      const updated = exists
        ? prev.map(e => e.id === expense.id ? expense : e)
        : [...prev, expense];
      lsSet("expenses", updated);
      return updated;
    });
    // Sync only the changed row so concurrent edits by other clients aren't clobbered.
    syncWithServer({ expenses: [expense] });
    addToast("success", toastMsg ?? (isEdit ? "Despesa atualizada!" : "Despesa adicionada!"));
  }, [syncWithServer, addToast]);

  const lancarDespesas = useCallback((linhas: Expense[], recorrentes: RecurringExpense[], mensagem: string) => {
    if (!linhas.length) return;
    const ids = new Set(linhas.map(l => l.id));
    setExpenses(prev => {
      const updated = [...prev.filter(e => !ids.has(e.id)), ...linhas];
      lsSet("expenses", updated);
      return updated;
    });
    if (recorrentes.length) {
      const rids = new Set(recorrentes.map(x => x.id));
      setRecurring(prev => {
        const updated = [...prev.filter(x => !rids.has(x.id)), ...recorrentes];
        lsSet("recurring", updated);
        return updated;
      });
    }
    syncWithServer(recorrentes.length ? { expenses: linhas, recurring: recorrentes } : { expenses: linhas });
    if (mensagem) addToast("success", mensagem);
  }, [syncWithServer, addToast]);

  const lancarEntradas = useCallback((linhas: Income[], modelos: RecurringIncome[], mensagem: string) => {
    if (!linhas.length) return;
    const juntar = <T extends { id: string }>(prev: T[], novas: T[], chave: string) => {
      const ids = new Set(novas.map(l => l.id));
      const updated = [...prev.filter(x => !ids.has(x.id)), ...novas];
      lsSet(chave, updated);
      return updated;
    };
    setIncomes(prev => juntar(prev, linhas, "incomes"));
    if (modelos.length) setRecurringIncomes(prev => juntar(prev, modelos, "recurringIncomes"));
    syncWithServer(modelos.length ? { incomes: linhas, recurringIncomes: modelos } : { incomes: linhas });
    if (mensagem) addToast("success", mensagem);
  }, [syncWithServer, addToast]);

  // Uma lista por tabela do servidor: base da exclusão e da volta de qualquer item.
  const locais = useRef({
    expenses: [setExpenses, "expenses"], categories: [setCategories, "categories"], responsibles: [setResponsibles, "responsibles"],
    budgets: [setBudgets, "budgets"], recurring_expenses: [setRecurring, "recurring"], incomes: [setIncomes, "incomes"],
    income_types: [setIncomeTypes, "incomeTypes"], recurring_incomes: [setRecurringIncomes, "recurringIncomes"], notes: [setNotes, "notes"],
  } as unknown as Record<string, [React.Dispatch<React.SetStateAction<{ id: string }[]>>, PayloadTable]>).current;
  const mudarLocal = useCallback((table: string, f: (l: { id: string }[]) => { id: string }[]) => {
    const [set, chave] = locais[table];
    set(prev => { const u = f(prev); lsSet(chave, u); return u; });
  }, [locais]);
  const devolverLocal = useCallback((table: string, linhas: { id: string }[]) =>
    // `filter` antes de juntar: se alguma já voltou (outro aparelho), não entra duas vezes.
    mudarLocal(table, prev => [...prev.filter(p => !linhas.some(l => l.id === p.id)), ...linhas]), [mudarLocal]);

  const restaurarDaLixeira = useCallback(async (table: string, id: string): Promise<boolean> => {
    try {
      const res = await apiFetch("/api/lixeira/restaurar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tabela: table, id, por: deviceUser }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) { addToast("error", body.error ?? "Não conseguimos restaurar. Tente de novo."); return false; }
      for (const a of (body.avisos ?? []) as string[]) addToast("info", a);
      mutacoes++;
      await fetchDataRef.current();
      return true;
    } catch {
      addToast("error", "Sem conexão com o servidor. O item continua na Lixeira.");
      return false;
    }
  }, [addToast, deviceUser]);

  /** Tira a linha daqui e manda para a lixeira do servidor. `prevista`: só existia como previsão. */
  const apagar = useCallback(async (table: string, linha: { id: string }, prevista = false): Promise<ResultadoExclusao> => {
    mutacoes++;
    // A row still waiting to be synced must leave the queue when deleted,
    // otherwise the next flush would resurrect it.
    const chave = locais[table][1];
    const naFila = getPending().rows[chave]?.[linha.id];
    removePendingRow(chave, linha.id);
    const item: ExclusaoPendente = { table, id: linha.id, por: deviceUser, dados: naFila ?? (prevista ? linha : undefined) };

    // Apagar uma ocorrência de recorrência registra o pulo, senão ela seria
    // gerada de novo na próxima abertura do app.
    if (table === "expenses") {
      const e = linha as Expense, tpl = recurring.find(x => x.id === e.recurring_id);
      if (e.recurring_id && e.due_date) addRecurringSkip(e.recurring_id, tpl ? chaveDaLinha(e, tpl) : e.due_date.slice(0, 7));
    } else if (table === "incomes") {
      const i = linha as Income, tpl = recurringIncomes.find(x => x.id === i.recurring_income_id);
      if (i.recurring_income_id && i.date) addRecurringSkip(i.recurring_income_id, tpl ? chaveOcorrencia(tpl, i.date) : i.date.slice(0, 7));
    }
    mudarLocal(table, prev => prev.filter(l => l.id !== linha.id));

    if (!navigator.onLine) { enqueueDelete(item); return "fila"; }
    try {
      const res = await pedirExclusao(item);
      // Como no envio: um 200 com HTML é o fallback do SPA, não uma exclusão.
      const body = await res.json().catch(() => null) as { error?: string } | null;
      if (res.ok && body && !body.error) { setServerReachable(true); return "ok"; }
      if (res.status >= 500) { enqueueDelete(item); return "fila"; }
      if (body?.error) {
        // Rejeição real da aplicação (ex.: categoria em uso) → desfaz.
        setServerReachable(true);
        devolverLocal(table, [linha]);
        if (naFila) syncWithServer({ [chave]: [linha] });
        addToast("error", body.error);
        return "erro";
      }
      // Sem resposta útil da API → não há backend nesta URL (modo local).
      setServerReachable(false);
      return "local";
    } catch {
      // Network error: the request may or may not have reached the server.
      // Queue it for retry on reconnect (re-deleting is idempotent).
      enqueueDelete(item);
      return "fila";
    }
  }, [locais, deviceUser, recurring, recurringIncomes, addRecurringSkip, mudarLocal, devolverLocal, enqueueDelete, syncWithServer, addToast]);

  /** "Desfazer" do aviso: vale também sem internet, enquanto a exclusão espera na fila. */
  const desfazer = useCallback(async (table: string, linhas: { id: string }[], resultado: ResultadoExclusao[]) => {
    mutacoes++;
    devolverLocal(table, linhas);
    const regravar: { id: string }[] = [];
    let restauradas = 0;
    for (const [i, l] of linhas.entries()) {
      tirarExclusao(table, l.id);
      // Já está na lixeira do servidor: volta de lá, exatamente como era.
      const ok = resultado[i] === "ok" && navigator.onLine && await apiFetch("/api/lixeira/restaurar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tabela: table, id: l.id, por: deviceUser }),
      }).then(async res => res.ok && !!(await res.json()).success).catch(() => false);
      if (ok) restauradas++; else regravar.push(l);
    }
    mutacoes++;
    if (regravar.length) await syncWithServer({ [locais[table][1]]: regravar });
    if (restauradas) fetchDataRef.current();
    addToast("success", linhas.length === 1 ? "Exclusão desfeita." : `${linhas.length} itens de volta.`);
  }, [devolverLocal, syncWithServer, locais, deviceUser, addToast]);

  const avisarExclusao = useCallback((table: string, linhas: { id: string }[], resultado: ResultadoExclusao[], mensagem?: string) => {
    const saiu = linhas.filter((_, i) => resultado[i] !== "erro"), r = resultado.filter(x => x !== "erro");
    if (!saiu.length) return; // todas recusadas: `apagar` já avisou
    const nome = saiu.length === 1 ? `"${nomeItem(table, saiu[0] as unknown as Record<string, unknown>)}"` : `${saiu.length} itens`;
    addToast("success", mensagem ?? (r.every(x => x === "ok")
      ? `${nome} ${saiu.length === 1 ? "foi" : "foram"} para a lixeira.`
      : `${nome} ${saiu.length === 1 ? "saiu" : "saíram"} deste aparelho. A exclusão chega aos outros quando a conexão voltar.`),
      { label: "Desfazer", run: () => { desfazer(table, saiu, r); } });
  }, [addToast, desfazer]);

  const deleteItem = useCallback(async (table: string, id: string) => {
    const lista = ({ expenses, categories, responsibles, budgets, recurring_expenses: recurring, incomes, income_types: incomeTypes,
      recurring_incomes: recurringIncomes, notes } as Record<string, { id: string }[]>)[table];
    const linha = lista?.find(l => l.id === id);
    if (linha) avisarExclusao(table, [linha], [await apagar(table, linha)]);
  }, [expenses, categories, responsibles, budgets, recurring, incomes, incomeTypes, recurringIncomes, notes, apagar, avisarExclusao]);

  // Exclusão em lote: um aviso só, com um "Desfazer" para o conjunto inteiro.
  const excluirVarias = useCallback(async (contas: Conta[]) => {
    const linhas = contas.map(c => materializar(c)), resultado: ResultadoExclusao[] = [];
    for (const [i, l] of linhas.entries()) resultado.push(await apagar("expenses", l, contas[i].isVirtual));
    avisarExclusao("expenses", linhas, resultado);
  }, [apagar, avisarExclusao]);

  // Ignorar uma previsão também passa pela lixeira: volta como despesa a pagar.
  const pularOcorrencia = useCallback(async (conta: Conta) => {
    const linha = materializar(conta);
    avisarExclusao("expenses", [linha], [await apagar("expenses", linha, true)],
      `"${nomeItem("expenses", linha as unknown as Record<string, unknown>)}" foi ignorada só nesta data. As próximas continuam.`);
  }, [apagar, avisarExclusao]);

  /** Manda o que está parado na fila. false = ainda há algo por enviar. */
  const esvaziarFila = useCallback(async () => {
    if (!navigator.onLine) return false;
    await flushPendingDeletes();
    await flushPending();
    return countPendingChanges() === 0;
  }, [flushPendingDeletes, flushPending]);

  const excluirTransferindo = useCallback(async (table: string, id: string, destino: string): Promise<boolean> => {
    if (!(await esvaziarFila())) {
      addToast("error", "Para transferir, é preciso estar com internet e sem alterações a enviar. Nada foi excluído.");
      return false;
    }
    try {
      const res = await pedirExclusao({ table, id, por: deviceUser, transferir_para: destino });
      const body = await res.json();
      if (!res.ok || body.error) { addToast("error", body.error ?? "Não conseguimos excluir. Tente de novo."); return false; }
      mutacoes++;
      await fetchDataRef.current();
      addToast("success", "Lançamentos transferidos. O cadastro foi para a lixeira.",
        { label: "Desfazer", run: () => { restaurarDaLixeira(table, id).then(ok => { if (ok) addToast("success", "Tudo voltou como estava."); }); } });
      return true;
    } catch {
      addToast("error", "A conexão caiu. Confira em Configurações se o cadastro ainda está lá antes de tentar de novo.");
      return false;
    }
  }, [esvaziarFila, deviceUser, restaurarDaLixeira, addToast]);

  const togglePaid = useCallback((id: string) => {
    // Compute the toggled row outside the updater: side effects inside a state
    // updater run twice under StrictMode and are unsafe with concurrent React.
    const target = expenses.find(e => e.id === id);
    if (!target) return;
    const changed: Expense = { ...target, paid: target.paid ? 0 : 1 };
    setExpenses(prev => {
      const updated = prev.map(e => e.id === id ? changed : e);
      lsSet("expenses", updated);
      return updated;
    });
    syncWithServer({ expenses: [changed] });
    addToast("success", changed.paid ? "Pagamento registrado!" : "Despesa marcada como pendente.");
  }, [expenses, syncWithServer, addToast]);

  // Marcar várias de uma vez manda um único envio, em vez de um POST por linha
  // (a fila continua sendo por linha, mas o flush sai junto).
  const marcarPagas = useCallback((ids: string[], mensagem: string) => {
    const alvo = new Set(ids);
    const alterados = expenses.filter(e => alvo.has(e.id) && e.paid !== 1)
      .map(e => ({ ...e, paid: 1 }));
    if (!alterados.length) return;
    const porId = new Map(alterados.map(e => [e.id, e]));
    setExpenses(prev => {
      const updated = prev.map(e => porId.get(e.id) ?? e);
      lsSet("expenses", updated);
      return updated;
    });
    syncWithServer({ expenses: alterados });
    if (mensagem) addToast("success", mensagem);
  }, [expenses, syncWithServer, addToast]);

  const saveProfile = useCallback(async (p: UserProfile) => {
    setProfile(p);
    lsSet("profile", p);
    await syncWithServer({ profile: p });
    addToast("success", "Perfil atualizado!");
  }, [syncWithServer, addToast]);

  const saveCategory = useCallback((cat: Category, isEdit: boolean) => {
    setCategories(prev => {
      const updated = isEdit
        ? prev.map(c => c.id === cat.id ? cat : c)
        : [...prev, cat];
      lsSet("categories", updated);
      return updated;
    });
    syncWithServer({ categories: [cat] });
    addToast("success", isEdit ? "Categoria atualizada!" : "Categoria adicionada!");
  }, [syncWithServer, addToast]);

  const saveResponsible = useCallback((resp: Responsible, isEdit: boolean) => {
    setResponsibles(prev => {
      const updated = isEdit
        ? prev.map(r => r.id === resp.id ? resp : r)
        : [...prev, resp];
      lsSet("responsibles", updated);
      return updated;
    });
    syncWithServer({ responsibles: [resp] });
    addToast("success", isEdit ? "Responsável atualizado!" : "Responsável adicionado!");
  }, [syncWithServer, addToast]);

  const saveBudget = useCallback((budget: Budget) => {
    setBudgets(prev => {
      const exists = prev.some(b => b.id === budget.id);
      const updated = exists ? prev.map(b => b.id === budget.id ? budget : b) : [...prev, budget];
      lsSet("budgets", updated);
      return updated;
    });
    syncWithServer({ budgets: [budget] });
    addToast("success", "Orçamento salvo!");
  }, [syncWithServer, addToast]);

  const saveRecurring = useCallback((rec: RecurringExpense, isEdit: boolean, jaLancada?: string) => {
    // Desligar a repetição não perdoa o que já venceu: as ocorrências em aberto
    // que só existiam como previsão viram despesas reais antes de ela parar.
    const antes = recurring.find(r => r.id === rec.id);
    if (antes?.active && !rec.active) {
      const hoje = format(new Date(), "yyyy-MM-dd");
      const devidas = ocorrenciasPrevistas(expenses, [antes], buildSkipSet(recurringSkips), hoje, hoje)
        .filter(c => c.id !== jaLancada).map(c => materializar(c));
      if (devidas.length) lancarDespesas(devidas, [], "");
    }
    setRecurring(prev => {
      const updated = isEdit
        ? prev.map(r => r.id === rec.id ? rec : r)
        : [...prev, rec];
      lsSet("recurring", updated);
      return updated;
    });
    syncWithServer({ recurring: [rec] });
    addToast("success", isEdit ? "Recorrente atualizado!" : "Recorrente adicionado!");
  }, [syncWithServer, addToast, recurring, expenses, recurringSkips, lancarDespesas]);

  const saveIncome = useCallback((inc: Income, isEdit: boolean) => {
    setIncomes(prev => {
      const updated = isEdit
        ? prev.map(i => i.id === inc.id ? inc : i)
        : [...prev, inc];
      lsSet("incomes", updated);
      return updated;
    });
    syncWithServer({ incomes: [inc] });
    const futura = inc.date > format(new Date(), "yyyy-MM-dd");
    addToast("success", futura ? `Entrada programada para ${inc.date.split("-").reverse().join("/")}.`
      : isEdit ? "Entrada atualizada!" : "Entrada adicionada!");
  }, [syncWithServer, addToast]);

  const saveIncomeType = useCallback((it: IncomeType, isEdit: boolean) => {
    setIncomeTypes(prev => {
      const updated = isEdit
        ? prev.map(t => t.id === it.id ? it : t)
        : [...prev, it];
      lsSet("incomeTypes", updated);
      return updated;
    });
    syncWithServer({ incomeTypes: [it] });
    addToast("success", isEdit ? "Tipo atualizado!" : "Tipo adicionado!");
  }, [syncWithServer, addToast]);

  const saveRecurringIncome = useCallback((rec: RecurringIncome, isEdit: boolean) => {
    setRecurringIncomes(prev => {
      const updated = isEdit
        ? prev.map(r => r.id === rec.id ? rec : r)
        : [...prev, rec];
      lsSet("recurringIncomes", updated);
      return updated;
    });
    syncWithServer({ recurringIncomes: [rec] });
    addToast("success", isEdit ? "Entrada recorrente atualizada!" : "Entrada recorrente adicionada!");
  }, [syncWithServer, addToast]);

  // ── Backup restore ────────────────────────────────────────────────────────────
  // Quem aplica é o servidor, numa transação: ou entra tudo, ou nada muda. Antes
  // ele guarda o estado atual, que pode ser devolvido por este mesmo caminho.
  const dadosParaBackup = useCallback(async (): Promise<Partial<Backup>> => {
    // Direto do servidor: o que outro aparelho lançou há segundos também entra.
    if (await esvaziarFila()) {
      try {
        const res = await apiFetch("/api/data");
        const d = await res.json();
        if (res.ok && Array.isArray(d.expenses)) return Object.fromEntries([...CHAVES, "profile"].map(k => [k, d[k]]));
      } catch { /* sem servidor agora: segue com o que está no aparelho */ }
    }
    return { profile, expenses, categories, responsibles, budgets, recurring, incomes, incomeTypes, recurringIncomes, recurringSkips, notes } as unknown as Partial<Backup>;
  }, [esvaziarFila, profile, expenses, categories, responsibles, budgets, recurring, incomes, incomeTypes, recurringIncomes, recurringSkips, notes]);

  const restaurarBackup = useCallback(async (backup: Backup, modo: Modo): Promise<string | null> => {
    if (!navigator.onLine) return "Você está sem internet. Nada foi alterado.";
    if (!(await esvaziarFila())) return "Há alterações deste aparelho ainda por enviar. Espere o aviso \"a enviar\" sumir e tente de novo. Nada foi alterado.";
    try {
      const res = await apiFetch("/api/restaurar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ backup, modo, por: deviceUser }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) return body.error ?? "Não conseguimos restaurar. Nada foi alterado.";
      mutacoes++;
      await fetchDataRef.current();
      return null;
    } catch {
      return "A conexão caiu antes da resposta. A restauração entra inteira ou não entra: confira os números antes de tentar de novo.";
    }
  }, [esvaziarFila, deviceUser]);

  const saveNote = useCallback((note: Note) => {
    setNotes(prev => {
      const exists = prev.some(n => n.id === note.id);
      const updated = exists ? prev.map(n => n.id === note.id ? note : n) : [note, ...prev];
      lsSet("notes", updated);
      return updated;
    });
    syncWithServer({ notes: [note] });
  }, [syncWithServer]);

  const alternarValores = useCallback(() => {
    setValoresOcultos(v => { lsSet("ocultar_valores", !v); return !v; });
  }, []);

  const moeda = useCallback(
    (valor: number) => valoresOcultos ? "••••" : formatCurrency(valor),
    [valoresOcultos],
  );

  const reais = useCallback(
    (valor: number, sinal = false) => (valoresOcultos ? "R$ ••••" : formatarReais(valor, sinal)).replace("R$ ", "R$\u00A0"),
    [valoresOcultos],
  );

  // Lançou algo depois de uma falha: esse item já pode ser mostrado, com o aviso.
  const estadoDados: EstadoDados = fase === "erro" && (expenses.length || incomes.length) ? "salvos" : fase;

  const value: DataContextValue = {
    expenses, categories, responsibles, profile, budgets, recurring,
    incomes, incomeTypes, recurringIncomes, recurringSkips, notes,
    isOnline, isConnected, realtime, serverReachable, needsAuth, authEnabled,
    deviceUser, setDeviceUser,
    pendingCount, toasts,
    valoresOcultos, alternarValores, moeda, reais,
    estadoDados, demorando, atualizadoEm, recarregar,
    saveExpense, lancarDespesas, lancarEntradas, pularOcorrencia, deleteItem, excluirVarias, excluirTransferindo, restaurarDaLixeira, togglePaid, marcarPagas, forceSync, signIn, signOut, saveProfile,
    saveCategory, saveResponsible, saveBudget, saveRecurring,
    saveIncome, saveIncomeType, saveRecurringIncome, saveNote, dadosParaBackup, restaurarBackup,
    readPhoto, addToast, dismissToast,
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
