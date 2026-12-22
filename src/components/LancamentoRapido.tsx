import React, { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { motion } from "motion/react";
import { flushSync } from "react-dom";
import { AlertTriangle, Camera, Check, Loader2, Mic, Plus, Square, Trash2, X } from "lucide-react";
import { useData } from "../context/DataContext";
import type { Expense, Income, RecurringExpense, RecurringIncome } from "../types";
import { ditar, reconhecimentoDoNavegador, type Ditado, type MotivoFim } from "../lib/ditado";
import { escutar } from "../lib/escuta";
import { prepararVoz, transcrever } from "../lib/leitorVoz";
import { interpretarFala, interpretarRecibo, type Rascunho } from "../lib/interpretar";
import { aquecer, lerFotos } from "../lib/leitorFoto";
import { cn, formatCurrency, generateId, gerarParcelas } from "../lib/utils";
import CurrencyInput from "./CurrencyInput";
import { FREQUENCIAS, partesFrequencia } from "./ExpenseModal";

export type EntradaRapida =
  | { tipo: "voz" }
  | { tipo: "arquivos"; arquivos: Blob[]; texto?: string }
  | { tipo: "texto"; texto: string };

// ─── Botões de entrada ────────────────────────────────────────────────────────

/** Aparência única de todo botão de inclusão do app. */
export const CARTAO_INCLUIR = "card flex items-center justify-center text-xs font-bold text-slate-700 cursor-pointer hover:bg-slate-50 active:scale-95 transition-all focus-within:ring-2 focus-within:ring-emerald-400";
export const ICONE_INCLUIR  = "w-11 h-11 rounded-full flex items-center justify-center text-white shrink-0";

/**
 * Falar · Foto · Digitar — a barra de inclusão padrão, igual em todas as abas.
 * "Foto" não usa `capture`: assim o próprio celular oferece Fototeca, Tirar
 * Foto e Escolher Arquivos num botão só.
 */
export function BotoesRapidos({ onRapido, onManual }: {
  onRapido: (e: EntradaRapida) => void; onManual: () => void;
}) {
  const estilo = cn(CARTAO_INCLUIR, "flex-col gap-1.5 py-3");
  return (
    <div className="grid grid-cols-3 gap-2.5">
      <button className={estilo} onClick={() => onRapido({ tipo: "voz" })}>
        <span className={cn(ICONE_INCLUIR, "bg-emerald-600")}><Mic size={20} /></span> Falar
      </button>
      {/* O leitor carrega enquanto a pessoa ainda enquadra a foto. */}
      <label className={estilo} onClick={aquecer}>
        <span className={cn(ICONE_INCLUIR, "bg-blue-600")}><Camera size={20} /></span> Foto
        <input type="file" accept="image/*" multiple className="sr-only" aria-label="Foto ou print"
          onChange={e => {
            const arquivos = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (arquivos.length) onRapido({ tipo: "arquivos", arquivos });
          }} />
      </label>
      <button className={estilo} onClick={onManual}>
        <span className={cn(ICONE_INCLUIR, "bg-slate-600")}><Plus size={20} /></span> Digitar
      </button>
    </div>
  );
}

/** Mesma aparência, para cadastros simples (categoria, responsável, tipo). */
export function BotaoIncluir({ rotulo, onClick }: { rotulo: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(CARTAO_INCLUIR, "w-full gap-3 py-2.5")}>
      <span className={cn(ICONE_INCLUIR, "bg-slate-600")}><Plus size={20} /></span> {rotulo}
    </button>
  );
}

// ─── Ditado ───────────────────────────────────────────────────────────────────

const AVISO_FALA: Partial<Record<MotivoFim, string>> = {
  "bloqueado":     "O microfone está bloqueado para este app. Libere a permissão nos Ajustes ou use o microfone do teclado no campo abaixo.",
  "indisponivel":  "O ditado não está disponível aqui. Toque no campo abaixo e use o microfone do teclado.",
  "sem-microfone": "Outro app está usando o microfone. Feche-o e toque para falar de novo.",
  "sem-internet":  "O ditado precisa de internet. Escreva no campo abaixo ou tente de novo.",
  "nada-ouvido":   "Não ouvi nada. Aproxime o celular e toque para falar de novo, ou use o microfone do teclado no campo abaixo.",
  "travou":        "O microfone não respondeu. Toque para falar de novo, ou use o microfone do teclado no campo abaixo.",
};

/**
 * No iPhone o reconhecimento de fala do sistema só funciona na primeira vez (iOS
 * 27, WebKit 326069), então lá o app usa sempre a escuta própria. Nos outros, só
 * se o do navegador não existir ou travar.
 */
const EH_IPHONE = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let escutaPropria = EH_IPHONE || !reconhecimentoDoNavegador();

// ─── Tela ─────────────────────────────────────────────────────────────────────

type Item = Rascunho & { id: string };
type Fase = "captura" | "lendo" | "revisao";

const TEXTOS = {
  despesa: { fale: "Fale a despesa",  um: "despesa",  varios: "despesas", exemplo: "Mercado 52 reais e farmácia 30 reais",
    dica: "Pode dizer várias de uma vez, com data, parcelas e quem gastou: “conta de luz 180 reais vence dia 10”, “sofá 1.500 reais em 10 vezes”, “academia 120 reais todo dia 5”." },
  entrada: { fale: "Fale a entrada",  um: "entrada",  varios: "entradas", exemplo: "Recebi 900 reais de aluguel",
    dica: "Pode dizer várias de uma vez, com data e repetição: “salário 5 mil reais todo dia 5”, “vou receber 800 reais dia 15”. Com data futura, só entra no saldo no dia." },
  nota:    { fale: "Fale a nota",     um: "nota",     varios: "notas",    exemplo: "Comprar o presente no sábado",
    dica: "O que você disser vira o texto de uma nova nota." },
};

const Confira = ({ texto = "Leitura incerta: confira" }: { texto?: string }) =>
  <span className="text-[11px] font-bold text-amber-700">{texto}</span>;

const FALTA_VALOR = "Faltou o valor. Toque no microfone e diga só quanto foi, ou complete no campo abaixo.";

export default function LancamentoRapido({ entrada, onClose, destino = "despesa", onTexto }: {
  entrada: EntradaRapida; onClose: () => void;
  destino?: "despesa" | "entrada" | "nota";
  /** Só para `nota`: recebe o texto falado ou lido da imagem. */
  onTexto?: (texto: string) => void;
}) {
  const { categories, responsibles, expenses, incomes, incomeTypes, deviceUser, lancarDespesas, lancarEntradas, addToast } = useData();
  const T = TEXTOS[destino], ehEntrada = destino === "entrada";
  const [fase,      setFase]      = useState<Fase>(entrada.tipo === "arquivos" ? "lendo" : "captura");
  const [texto,     setTexto]     = useState(entrada.tipo === "texto" ? entrada.texto : "");
  const [ouvindo,   setOuvindo]   = useState(false);
  const [aviso,     setAviso]     = useState("");
  const [progresso, setProgresso] = useState(0);
  const [itens,     setItens]     = useState<Item[]>([]);
  const [tentou,    setTentou]    = useState(false);
  const [baixando,  setBaixando]  = useState(false);
  const [ouvido,    setOuvido]    = useState("");
  // Vale só para esta vez: guardada, a escolha parecia microfone quebrado depois.
  const [teclado,   setTeclado]   = useState(false);
  const [carga,     setCarga]     = useState<number | null>(null);
  const [fechando,  setFechando]  = useState(false);
  const nivel   = useRef<HTMLDivElement>(null);
  const campo   = useRef<HTMLTextAreaElement>(null);
  const ditado  = useRef<Ditado | null>(null);
  const textoRef = useRef(texto);
  textoRef.current = texto;

  const hoje = format(new Date(), "yyyy-MM-dd");
  const opcoes = ehEntrada ? incomeTypes : categories;
  const ctx  = {
    hoje, responsibles, deviceUser, entrada: ehEntrada, categories: opcoes,
    // As entradas anteriores ensinam tipo e responsável, como as despesas fazem.
    expenses: ehEntrada ? incomes.map(i => ({
      id: i.id, category_id: i.type, description: i.description, date: i.date, due_date: i.date,
      value: i.value, responsible_id: i.responsible_id ?? "", paid: 1,
    })) : expenses,
  };
  const comId = (r: Rascunho): Item => ({ ...r, id: generateId() });

  const revisar = (t: string) => {
    if (destino === "nota") { onTexto?.(t.trim()); onClose(); return; }
    const novos = interpretarFala(t, ctx).map(comId);
    if (!novos.length) { setAviso(FALTA_VALOR); return; }
    setItens(prev => [...prev, ...novos]);
    setOuvido(t.trim());
    setTexto("");
    setAviso("");
    setFase("revisao");
  };

  const trocarModo = () => {
    const novo = !teclado;
    setTeclado(novo);
    setAviso("");
    if (novo) campo.current?.focus(); else ouvir();
  };

  const ouvir = () => {
    ditado.current?.cancelar();
    setAviso("");
    setOuvindo(true);
    setFechando(false);
    const comum = {
      inicial: textoRef.current,
      // Nota aceita qualquer texto; lançamento precisa ter valor e descrição.
      basta: t => destino === "nota" ? !!t
        : interpretarFala(t, ctx).some(r => r.value !== undefined && !!r.description),
      aoOuvir: (t: string) => { setTexto(t); localStorage.setItem("ditado_ok", "1"); },
      aoTerminar: (t: string, motivo: MotivoFim) => {
        ditado.current = null;
        setOuvindo(false);
        setCarga(null);
        // O do navegador falhou sem ouvir nada: passa para o nosso, já ouvindo.
        if (!escutaPropria && !t && /^(travou|indisponivel|nada-ouvido)$/.test(motivo)) {
          escutaPropria = true;
          if (motivo !== "nada-ouvido") { ouvir(); return; }
        }
        if (motivo === "completo") { revisar(t); return; }
        setAviso(AVISO_FALA[motivo] ?? (!t ? AVISO_FALA["nada-ouvido"]!
          : interpretarFala(t, ctx).some(r => r.value !== undefined) ? "Faltou dizer o que foi. Toque no microfone e complete."
          : FALTA_VALOR));
      },
    };
    const Classe = reconhecimentoDoNavegador();
    if (!escutaPropria && Classe) {
      ditado.current = ditar({ ...comum, Classe, primeiraVez: !localStorage.getItem("ditado_ok") });
      return;
    }
    const casa = new Set([...responsibles, ...opcoes].map(x => x.name));
    for (const e of ctx.expenses.slice(-400)) if (e.description) casa.add(e.description);
    const pronto = prepararVoz([...casa], p => setCarga(p)).then(() => setCarga(null));
    ditado.current = escutar({
      ...comum, pronto, transcrever,
      aoNivel: n => { if (nivel.current) nivel.current.style.transform = `scaleX(${n})`; },
    });
  };
  const encerrarFala = () => { setFechando(true); ditado.current?.parar(); };

  // Uma vez por abertura; a referência evita repetir no StrictMode.
  const iniciado = useRef(false);
  useEffect(() => {
    if (!iniciado.current) {
      iniciado.current = true;
      if (entrada.tipo === "voz") ouvir();
      if (entrada.tipo === "texto") { setItens([comId(interpretarRecibo(entrada.texto, ctx))]); setFase("revisao"); }
      if (entrada.tipo === "arquivos") {
        lerFotos(entrada.arquivos, (p, b) => { setProgresso(p); setBaixando(!!b); }).then(textos => {
          if (destino === "nota") {
            const t = textos.map(ls => ls.map(l => l.texto).join("\n")).filter(Boolean).join("\n\n");
            if (!t) addToast("info", "Não encontrei texto nessa imagem.");
            onTexto?.(t); onClose(); return;
          }
          const lidos = textos.map((t, i) => comId(interpretarRecibo(i === 0 && entrada.texto ? [{ texto: entrada.texto }, ...t] : t, ctx)));
          if (lidos.some(x => x.value === undefined)) setAviso("Não consegui ler o valor nessa imagem. Complete o que faltou ou tire outra foto, com o cupom inteiro e bem iluminado.");
          setItens(lidos);
          setFase("revisao");
        }).catch(err => {
          console.error("Leitura da imagem falhou", err);
          if (destino === "nota") { addToast("error", "Não consegui ler essa imagem."); onClose(); return; }
          setAviso(navigator.onLine
            ? "Não consegui abrir essa imagem. Preencha os dados abaixo ou tente outra."
            : "O leitor de fotos precisa de internet na primeira vez. Preencha os dados abaixo.");
          setItens([comId(interpretarRecibo(entrada.texto ?? "", ctx))]);
          setFase("revisao");
        });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Solta o microfone ao fechar e quando o app vai para o segundo plano: o
  // iPhone derruba a sessão calado, e a próxima tentativa nasceria travada.
  useEffect(() => {
    const largar = () => {
      if (document.visibilityState !== "hidden" || !ditado.current) return;
      ditado.current.cancelar(); ditado.current = null; setOuvindo(false); setCarga(null);
    };
    document.addEventListener("visibilitychange", largar);
    return () => {
      document.removeEventListener("visibilitychange", largar);
      ditado.current?.cancelar(); ditado.current = null;
    };
  }, []);

  const mudar = (id: string, p: Partial<Item>) => setItens(prev => prev.map(i => i.id === id ? { ...i, ...p } : i));
  const falta = (i: Item) => !i.description.trim() || !i.value || i.value <= 0 || !i.due_date;
  const repetida = (i: Item) => ctx.expenses.some(e => e.due_date === i.due_date &&
    Math.abs(e.value - (i.value ?? 0)) < 0.01 && (e.description ?? "").toLowerCase() === i.description.trim().toLowerCase());

  const salvarEntradas = () => {
    const linhas: Income[] = [], modelos: RecurringIncome[] = [];
    for (const i of itens) {
      const base: Income = {
        id: i.id, description: i.description.trim(), value: i.value!, date: i.due_date, type: i.category_id || "outro",
        responsible_id: i.responsible_id || undefined, notes: i.notes || undefined, recurring: 0,
        created_by: deviceUser || undefined,
      };
      if (i.repetir) {
        base.recurring_income_id = generateId();
        modelos.push({
          id: base.recurring_income_id, description: base.description, value: base.value, type: base.type,
          responsible_id: base.responsible_id, day_of_month: Number(base.date.slice(8, 10)), active: 1,
          ...partesFrequencia(i.repetir), start_date: base.date,
        });
      }
      linhas.push(base);
    }
    const [l] = linhas;
    lancarEntradas(linhas, modelos, linhas.length > 1 ? `${linhas.length} entradas lançadas!`
      : l.date > hoje ? `Entrada programada para ${l.date.split("-").reverse().join("/")}: R$ ${formatCurrency(l.value)}`
      : `Entrada lançada: ${l.description}, R$ ${formatCurrency(l.value)}`);
    onClose();
  };

  const salvar = () => {
    setTentou(true);
    if (itens.some(falta)) { setAviso("Complete a descrição e o valor destacados."); return; }
    if (ehEntrada) { salvarEntradas(); return; }
    const linhas: Expense[] = [], recorrentes: RecurringExpense[] = [];
    for (const i of itens) {
      const base: Expense = {
        id: i.id, category_id: i.category_id, description: i.description.trim(), date: i.date, due_date: i.due_date,
        value: i.value!, responsible_id: i.responsible_id, paid: i.paid, notes: i.notes || undefined,
        created_by: deviceUser || undefined,
      };
      if (i.parcelas > 1) { linhas.push(...gerarParcelas(base, i.parcelas, i.valorEhTotal)); continue; }
      if (i.repetir) {
        const recId = generateId();
        recorrentes.push({
          id: recId, category_id: base.category_id, description: base.description, value: base.value,
          responsible_id: base.responsible_id, day_of_month: Number(base.due_date.slice(8, 10)), active: 1,
          ...partesFrequencia(i.repetir), start_date: base.due_date,
        });
        base.recurring_id = recId;
      }
      linhas.push(base);
    }
    lancarDespesas(linhas, recorrentes, itens.length === 1
      ? `Despesa lançada: ${itens[0].description.trim()}, R$ ${formatCurrency(itens[0].value!)}`
      : `${itens.length} despesas lançadas!`);
    if (!responsibles.length) addToast("info", "Cadastre os responsáveis em Configurações para separar quem gastou.");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Lançamento rápido">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
        onClick={fase === "revisao" ? undefined : onClose} />
      <motion.div initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 className="text-lg font-black tracking-tight">
            {fase === "revisao" ? "Confira e lance" : fase === "lendo" ? "Lendo a imagem…" : T.fale}
          </h2>
          <button onClick={onClose} aria-label="Fechar" className="p-2 -mr-2 text-slate-400 hover:text-slate-700"><X size={20} /></button>
        </div>

        <div className="px-5 pb-4 overflow-y-auto space-y-4">
          {aviso && (
            <p className="text-[13px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl p-3" role="status">{aviso}</p>
          )}

          {fase === "lendo" && (
            <div className="py-8 text-center space-y-4">
              <Loader2 size={32} className="animate-spin text-emerald-600 mx-auto" />
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.max(5, progresso * 100)}%` }} />
              </div>
              <p className="text-sm font-bold text-slate-600">{baixando ? "Preparando o leitor (só na primeira vez)…" : "Lendo os dados…"}</p>
              <p className="text-xs text-slate-500">A leitura é feita no próprio celular; a imagem não é enviada nem guardada.</p>
            </div>
          )}

          {fase === "captura" && (
            <>
              <button onClick={() => ouvindo ? encerrarFala() : ouvir()}
                hidden={teclado}
                aria-label={ouvindo ? "Parar de ouvir" : "Começar a falar"}
                className={cn("mx-auto w-24 h-24 rounded-full text-white flex items-center justify-center shadow-xl transition-all active:scale-95",
                  ouvindo ? "bg-red-500 animate-pulse" : "bg-emerald-600")}>
                {ouvindo ? <Square size={32} /> : <Mic size={38} />}
              </button>
              <p className="text-center text-sm font-bold text-slate-600">{teclado ? "Toque no microfone do teclado e fale" : fechando && ouvindo ? "Escrevendo o que você disse…"
                : ouvindo ? (texto ? "Ouvindo… toque em Pronto quando acabar" : "Ouvindo… pode falar") : "Toque para falar"}</p>
              {ouvindo && escutaPropria && (
                <div className="mx-auto w-40 h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
                  <div ref={nivel} className="h-full bg-emerald-500 rounded-full origin-center transition-transform duration-100" style={{ transform: "scaleX(0)" }} />
                </div>
              )}
              {ouvindo && carga !== null && (
                <p className="text-center text-xs font-medium text-slate-500" role="status">
                  Preparando a voz: {Math.round(carga * 100)}%. Pode falar, já estou gravando.
                </p>
              )}
              <textarea ref={campo} value={texto} onChange={e => setTexto(e.target.value)}
                onFocus={() => { ditado.current?.cancelar(); ditado.current = null; setOuvindo(false); setCarga(null); }} rows={3} className="input resize-none"
                aria-label="O que foi dito" placeholder={T.exemplo} />
              <p className="text-xs text-slate-500 leading-relaxed">
                {T.dica}
              </p>
              <button type="button" onClick={trocarModo} className="w-full text-left text-xs font-bold text-emerald-700 py-1">
                {teclado ? "Usar o microfone do app" : "Usar o microfone do teclado"}
              </button>
            </>
          )}

          {fase === "revisao" && ouvido && (
            <p className="text-[12px] text-slate-500">Ouvi: “{ouvido}”</p>
          )}
          {fase === "revisao" && itens.map((i, idx) => (
            <div key={i.id} className="rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  <label className="label" htmlFor={`d-${i.id}`}>Descrição</label>
                  <input id={`d-${i.id}`} className={cn("input", tentou && !i.description.trim() && "border-red-400")}
                    value={i.description} placeholder="O que foi?"
                    onChange={e => mudar(i.id, { description: e.target.value, conferir: i.conferir?.filter(c => c !== "descricao") })} />
                  {i.conferir?.includes("descricao") && <Confira />}
                </div>
                {itens.length > 1 && (
                  <button onClick={() => setItens(p => p.filter(x => x.id !== i.id))} aria-label={`Remover item ${idx + 1}`}
                    className="self-end p-3 text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <span className="label">{i.parcelas > 1 ? (i.valorEhTotal ? "Valor total" : "Valor da parcela") : "Valor (R$)"}</span>
                  <CurrencyInput value={i.value} onChange={v => mudar(i.id, { value: v, conferir: i.conferir?.filter(c => c !== "valor") })}
                    className={cn("font-black", (!i.value || i.value <= 0) && "border-amber-400")} />
                  {i.conferir?.includes("valor") && <Confira />}
                </div>
                <div className="min-w-0">
                  <label className="label" htmlFor={`v-${i.id}`}>{ehEntrada || i.paid ? "Data" : "Vencimento"}</label>
                  <input id={`v-${i.id}`} type="date" className="input" value={i.due_date}
                    onChange={e => mudar(i.id, { due_date: e.target.value, ...(i.paid ? { date: e.target.value } : {}) })} />
                </div>
                <div className="min-w-0">
                  <label className="label" htmlFor={`c-${i.id}`}>{ehEntrada ? "Tipo" : "Categoria"}</label>
                  <select id={`c-${i.id}`} className="input" value={i.category_id}
                    onChange={e => mudar(i.id, { category_id: e.target.value, conferir: i.conferir?.filter(c => c !== "categoria") })}>
                    {!opcoes.length && <option value="">Outro</option>}
                    {opcoes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {i.conferir?.includes("categoria") && <Confira texto="Escolha a mais adequada" />}
                </div>
                <div className="min-w-0">
                  <label className="label" htmlFor={`r-${i.id}`}>Responsável</label>
                  <select id={`r-${i.id}`} className="input" value={i.responsible_id} onChange={e => mudar(i.id, { responsible_id: e.target.value })}>
                    {responsibles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    {!responsibles.length && <option value="">Nenhum</option>}
                  </select>
                </div>
                {!ehEntrada && <div className="min-w-0">
                  <label className="label" htmlFor={`p-${i.id}`}>Parcelas</label>
                  <select id={`p-${i.id}`} className="input" value={i.parcelas}
                    onChange={e => mudar(i.id, { parcelas: Number(e.target.value), repetir: "" })}>
                    <option value={1}>À vista</option>
                    {Array.from({ length: 59 }, (_, k) => k + 2).map(n => <option key={n} value={n}>{n}×</option>)}
                  </select>
                </div>}
                <div className={cn("min-w-0", ehEntrada && "col-span-2")}>
                  <label className="label" htmlFor={`f-${i.id}`}>Repetir</label>
                  <select id={`f-${i.id}`} className="input" value={i.repetir}
                    onChange={e => mudar(i.id, { repetir: e.target.value, parcelas: 1 })}>
                    <option value="">Não repete</option>
                    {FREQUENCIAS.map(f => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}
                  </select>
                </div>
              </div>
              {entrada.tipo !== "voz" && (
                <div>
                  <label className="label" htmlFor={`n-${i.id}`}>Detalhes</label>
                  <textarea id={`n-${i.id}`} rows={2} className="input resize-none text-sm" value={i.notes ?? ""}
                    placeholder="Itens, forma de pagamento…" onChange={e => mudar(i.id, { notes: e.target.value })} />
                </div>
              )}
              {ehEntrada ? i.due_date > hoje && (
                <p className="text-[12px] font-bold text-violet-700 bg-violet-50 rounded-xl px-3 py-2">
                  A receber: só entra no saldo em {i.due_date.split("-").reverse().join("/")}.
                </p>
              ) : <label className="flex items-center gap-3 text-sm font-bold text-slate-700">
                <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={!!i.paid}
                  onChange={e => mudar(i.id, { paid: e.target.checked ? 1 : 0 })} />
                Já está pago
              </label>}
              {repetida(i) && (
                <p className="text-[12px] font-bold text-amber-700 flex items-center gap-1.5">
                  <AlertTriangle size={14} /> Já existe uma igual nessa data.
                </p>
              )}
            </div>
          ))}
          {fase === "revisao" && entrada.tipo === "voz" && (
            <button onClick={() => { flushSync(() => setFase("captura")); ouvir(); }}
              className="w-full flex items-center justify-center gap-2 text-sm font-bold text-emerald-700 py-2">
              <Mic size={16} /> Falar mais uma
            </button>
          )}
        </div>

        <div className="p-5 pt-3 border-t border-slate-100" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)" }}>
          {fase === "captura" && (
            <button disabled={fechando && ouvindo || !ouvindo && !texto.trim()} onClick={() => ouvindo ? encerrarFala() : revisar(texto)} className="btn-primary w-full py-4 disabled:opacity-40">{ouvindo ? "Pronto" : destino === "nota" ? "Criar nota" : "Continuar"}</button>
          )}
          {fase === "revisao" && (
            <button onClick={salvar} className="btn-primary w-full py-4 flex items-center justify-center gap-2">
              <Check size={18} /> {itens.length > 1 ? `Lançar ${itens.length} ${T.varios}` : `Lançar ${T.um}`}
            </button>
          )}
          {fase === "lendo" && <button onClick={onClose} className="btn-secondary w-full py-4">Cancelar</button>}
        </div>
      </motion.div>
    </div>
  );
}
