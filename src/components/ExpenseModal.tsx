import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { format } from "date-fns";
import { RefreshCw, AlertTriangle } from "lucide-react";
import { Expense } from "../types";
import {
  avisosDoFormulario, dataBR, errosDoFormulario, FREQUENCIAS, MAX_PARCELAS, partesFrequencia, provavelDuplicada, type Formulario,
} from "../lib/validar";
import { sugerirCategoria } from "../lib/interpretar";
import { Campo, ConfirmarAvisos, EscolhaCategoria, EscolhaResponsavel, idCampo, LegendaObrigatorio, listarErros, ResumoErros } from "./Campos";
import { useJanela } from "../lib/janela";
import { useData } from "../context/DataContext";
import CurrencyInput from "./CurrencyInput";
import {
  generateId, dividirParcelas, gerarParcelas, formatCurrency, cn, rotuloMes,
} from "../lib/utils";

const VAZIO: Formulario = { description: "", date: "", due_date: "", category_id: "", responsible_id: "", parcelas: 1, valorEhTotal: true, repetir: "" };

interface Props {
  open:          boolean;
  editing:       Expense | null;
  /** Ocorrência prevista de uma recorrência: `id` é o determinístico dela. */
  defaultValues?: Partial<Expense>;
  onClose:       () => void;
}

export default function ExpenseModal({ open, editing, defaultValues, onClose }: Props) {
  const {
    categories, responsibles, expenses, recurring, budgets,
    saveExpense, lancarDespesas, saveRecurring, addToast, deviceUser,
  } = useData();

  // The template this expense is currently linked to (if any).
  // Vale também para a ocorrência prevista: sem isso a tela abria com "Repetir"
  // desligado, e salvar DESATIVAVA a recorrência — sumindo com as próximas.
  const recurringId = editing?.recurring_id ?? defaultValues?.recurring_id;
  const linkedTemplate = recurringId ? recurring.find(r => r.id === recurringId) : undefined;

  const [isRecurring,     setIsRecurring]     = useState(false);
  const [freqEscolhida,   setFreqEscolhida]   = useState("monthly-1");
  const rotuloEscolhido = FREQUENCIAS.find(f => f.valor === freqEscolhida)?.rotulo ?? "todo mês";
  const caixa = useJanela(open);
  const [avisos,  setAvisos]  = useState<string[]>([]);      // esperando um "sim" consciente
  const [form,    setForm]    = useState<Formulario>(VAZIO);
  const [notes,   setNotes]   = useState("");
  const [paid,    setPaid]    = useState(false);
  // De onde veio o responsável marcado; some quando a pessoa escolhe.
  const [doAparelho, setDoAparelho] = useState(false);
  const [vez,     setVez]     = useState(0);                 // tentativas de salvar
  const mudar = (p: Partial<Formulario>) => { setForm(f => ({ ...f, ...p })); setAvisos([]); };

  // Reflect the entry's current recurrence state whenever the modal (re)opens.
  useEffect(() => {
    if (!open) return;
    const base = editing ?? defaultValues, hojeISO = format(new Date(), "yyyy-MM-dd");
    const dono = base ? undefined : responsibles.find(r => deviceUser && r.name === deviceUser)?.id;
    setIsRecurring(!!(linkedTemplate && linkedTemplate.active));
    setFreqEscolhida(linkedTemplate
      ? `${linkedTemplate.frequency ?? "monthly"}-${linkedTemplate.interval_n ?? 1}`
      : "monthly-1");
    setForm({
      description: base?.description ?? "", value: base?.value, date: base?.date ?? hojeISO, due_date: base?.due_date ?? hojeISO,
      // Em lançamento novo a categoria começa vazia: a pessoa escolhe.
      category_id: base?.category_id ?? "", responsible_id: base?.responsible_id ?? dono ?? "",
      parcelas: 1, valorEhTotal: true, repetir: "",
    });
    setDoAparelho(!!dono);
    setNotes(base?.notes ?? "");
    setPaid(base?.paid === 1);
    setAvisos([]);
    setVez(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, defaultValues?.id]);

  // ── Centralised save (called both on first submit and after the warnings are confirmed) ──
  const doSave = (expense: Expense) => {
    const dayOfMonth = expense.due_date ? parseInt(expense.due_date.slice(8, 10), 10) : 1;
    const linked = expense.recurring_id ? recurring.find(r => r.id === expense.recurring_id) : undefined;

    if (isRecurring && expense.due_date) {
      if (linked) {
        // Already recurring: keep the link and update the template so future
        // months reflect any edits to value/description/day.
        saveExpense(expense, !!editing);
        saveRecurring({
          ...linked,
          category_id:    expense.category_id,
          description:    expense.description,
          value:          expense.value,
          responsible_id: expense.responsible_id,
          day_of_month:   dayOfMonth,
          active:         1,
          ...partesFrequencia(freqEscolhida),
          start_date:     linked.start_date ?? expense.due_date,
        }, true);
      } else {
        // Becoming recurring: reuse a matching active template or create one.
        const existingRec = recurring.find(r =>
          r.active &&
          r.description.toLowerCase() === expense.description.toLowerCase() &&
          r.day_of_month === dayOfMonth &&
          Math.abs(r.value - expense.value) < 0.01,
        );
        const recId = existingRec?.id ?? generateId();
        saveExpense({ ...expense, recurring_id: recId }, !!editing);
        if (existingRec) {
          addToast("info", "Vinculada a uma recorrência já existente.");
        } else {
          saveRecurring({
            id:             recId,
            category_id:    expense.category_id,
            description:    expense.description,
            value:          expense.value,
            responsible_id: expense.responsible_id,
            day_of_month:   dayOfMonth,
            active:         1,
            ...partesFrequencia(freqEscolhida),
            // Âncora do ciclo: a partir daqui o app conta as semanas/meses/anos.
            start_date:     expense.due_date,
          }, false);
        }
      }
    } else {
      saveExpense(expense, !!editing);
      // Turned off: stop the recurrence (past entries are kept).
      if (linked && linked.active) {
        saveRecurring({ ...linked, active: 0 }, true, expense.id);
        addToast("info", "Recorrência desativada. Não será mais lançada nos próximos meses.");
      }
    }

    onClose();
  };

  // Compra parcelada: uma despesa por mês, todas ligadas pelo mesmo
  // installment_id. O valor digitado pode ser o total ou o de cada parcela.
  const salvarParcelado = (base: Expense, n: number) => {
    const linhas = gerarParcelas(base, n, valorEhTotal);
    lancarDespesas(linhas, [], `${n} parcelas de R$ ${formatCurrency(linhas[0].value)} lançadas!`);
    onClose();
  };

  const completo: Formulario = { ...form, repetir: isRecurring ? freqEscolhida : "" };
  const erros = errosDoFormulario(completo, { temCategorias: categories.length > 0, temResponsaveis: responsibles.length > 0 });
  const visto = vez ? erros : {};

  const montar = (): Expense => ({
    // Parte da linha original: o sync troca a linha inteira, e os campos que o
    // formulário não mostra (nº da parcela, grupo) se perdiam ao editar.
    ...editing,
    id:             editing?.id ?? defaultValues?.id ?? generateId(),
    category_id:    form.category_id,
    description:    form.description.trim(),
    date:           form.date,
    due_date:       form.due_date,
    value:          form.value!,
    responsible_id: form.responsible_id,
    paid:           paid ? 1 : 0,
    notes:          notes || undefined,
    // Quem lançou: preservado na edição, carimbado na criação.
    created_by:     editing?.created_by ?? (deviceUser || undefined),
    recurring_id:   editing?.recurring_id ?? defaultValues?.recurring_id,
  });

  const gravar = () => {
    const expense = montar();
    if (!editing && form.parcelas > 1) salvarParcelado(expense, form.parcelas); else doSave(expense);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (Object.keys(erros).length) { setVez(v => v + 1); return; }

    const expense = montar();
    const linha = !editing && form.parcelas > 1 ? gerarParcelas(expense, form.parcelas, form.valorEhTotal)[0] : expense;
    const mexeu = !editing || (["description", "value", "date", "due_date"] as const).some(c => editing[c] !== expense[c]);
    const igual = mexeu ? provavelDuplicada(linha, expenses) : undefined;
    const de = igual && responsibles.find(r => r.id === igual.responsible_id)?.name;
    const lista = [
      ...avisosDoFormulario(completo, hoje, !linkedTemplate),
      ...(igual ? [`Já existe "${igual.description}" de R$ ${formatCurrency(igual.value)}, com vencimento em ${dataBR(igual.due_date)}${de ? `, no nome de ${de}` : ""}. Pode ser a mesma despesa.`] : []),
    ];
    if (lista.length) { setAvisos(lista); return; }
    gravar();
  };

  const hoje = format(new Date(), "yyyy-MM-dd");
  const { value: valorForm, category_id: categoriaId, due_date: dataVenc, parcelas, valorEhTotal } = form;
  const sugestao = categoriaId ? undefined : sugerirCategoria(form.description, { categories, expenses });
  const id = (c: Parameters<typeof idCampo>[1]) => idCampo("desp", c);
  const nomeCat = categories.find(c => c.id === categoriaId)?.name, nomeResp = responsibles.find(r => r.id === form.responsible_id)?.name;
  const vencAntes = !!form.date && !!dataVenc && dataVenc < form.date;

  // Aviso de orçamento: compara o que já está lançado na categoria naquele mês
  // (fora este lançamento) com o limite definido em Configurações.
  const mesLancamento = dataVenc.slice(0, 7);
  const orcamento = budgets.find(b => b.category_id === categoriaId && b.month === mesLancamento);
  const jaGasto = orcamento
    ? expenses
        .filter(e => e.category_id === categoriaId && e.due_date?.startsWith(mesLancamento) && e.id !== editing?.id)
        .reduce((s, e) => s + e.value, 0)
    : 0;
  const totalComEste = jaGasto + (valorForm ?? 0);
  const estouraOrcamento = !!orcamento && orcamento.limit_value > 0 && totalComEste > orcamento.limit_value;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1,   y: 0  }}
            exit={{   opacity: 0, scale: 0.9,  y: 20 }}
            ref={caixa} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="desp-titulo"
            className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-y-auto max-h-[90vh]"
          >
            <div className="p-6">
              <h2 id="desp-titulo" className="text-xl font-black tracking-tighter uppercase mb-4">
                {editing ? "Editar Despesa" : defaultValues ? "Lançar Despesa" : "Nova Despesa"}
              </h2>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <ResumoErros itens={listarErros("desp", visto)} vez={vez} />
                <LegendaObrigatorio />

                <Campo id={id("descricao")} rotulo="Descrição" obrigatorio erro={visto.descricao}>
                  {a => <input {...a} type="text" name="description" value={form.description} onChange={e => mudar({ description: e.target.value })}
                    placeholder="Ex: Aluguel, Supermercado…" className={cn("input", visto.descricao && "border-red-500")} />}
                </Campo>

                <Campo id={id("valor")} rotulo="Valor" obrigatorio erro={visto.valor}>
                  {a => <CurrencyInput {...a} value={valorForm} onChange={value => mudar({ value })} className={cn("font-black", visto.valor && "border-red-500")} />}
                </Campo>

                <EscolhaCategoria id={id("categoria")} opcoes={categories} valor={categoriaId} sugestao={sugestao}
                  onChange={category_id => mudar({ category_id })} erro={visto.categoria} />

                <EscolhaResponsavel id={id("responsavel")} pessoas={responsibles} valor={form.responsible_id} erro={visto.responsavel}
                  origem={doAparelho ? "aparelho" : undefined}
                  onChange={responsible_id => { mudar({ responsible_id }); setDoAparelho(false); }} />

                {/* Datas — duas colunas iguais ocupando exatamente a largura do
                    campo Descrição. `min-w-0` é obrigatório: sem ele a célula do
                    grid assume a largura mínima do input de data e a dupla fica
                    mais larga que os demais campos. */}
                <div>
                  <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-4">
                    <Campo id={id("data")} rotulo="Data da compra" obrigatorio erro={visto.data}>
                      {a => <input {...a} type="date" name="date" className={cn("input", visto.data && "border-red-500")}
                        value={form.date} onChange={e => mudar({ date: e.target.value })} />}
                    </Campo>
                    <Campo id={id("vencimento")} rotulo="Vencimento" obrigatorio erro={visto.vencimento}>
                      {a => <input {...a} type="date" name="due_date" className={cn("input", visto.vencimento ? "border-red-500" : vencAntes && "border-amber-500")}
                        value={dataVenc} onChange={e => mudar({ due_date: e.target.value })} />}
                    </Campo>
                  </div>
                  {vencAntes && (
                    <p role="status" className="flex items-start gap-1.5 text-xs font-bold text-amber-800 mt-1.5">
                      <AlertTriangle size={14} className="shrink-0 mt-px" /> O vencimento está antes da data da compra. Confira se é isso mesmo.
                    </p>
                  )}
                </div>

                {/* Aviso de orçamento — informativo, nunca bloqueia o salvamento.
                    Aparece enquanto o valor é digitado, que é quando ainda dá
                    para decidir alguma coisa a respeito. */}
                {estouraOrcamento && orcamento && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5">
                    <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                    <p className="text-[12px] font-medium text-amber-800 leading-snug">
                      Com este lançamento, <span className="font-black">
                        {categories.find(c => c.id === categoriaId)?.name}
                      </span>{" "}
                      chega a R$ {formatCurrency(totalComEste)} em {rotuloMes(mesLancamento)},
                      acima do orçamento de R$ {formatCurrency(orcamento.limit_value)}.
                    </p>
                  </div>
                )}

                <Campo id="desp-obs" rotulo="Observações (opcional)">
                  {a => <textarea {...a} name="notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)}
                    placeholder="Notas adicionais, número de nota fiscal, etc." className="input resize-none" />}
                </Campo>

                {/* Parcelamento — só faz sentido em lançamento novo */}
                {!editing && !defaultValues && !isRecurring && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Compra parcelada</p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Gera uma despesa por mês, já com a numeração das parcelas.
                        </p>
                      </div>
                      <select
                        value={parcelas}
                        onChange={e => mudar({ parcelas: Number(e.target.value) })}
                        id={id("parcelas")} aria-invalid={visto.parcelas ? true : undefined} aria-describedby={visto.parcelas ? "desp-parcelas-erro" : undefined}
                        className="input py-2 w-28 shrink-0 text-sm"
                        aria-label="Número de parcelas"
                      >
                        <option value={1}>À vista</option>
                        {Array.from({ length: MAX_PARCELAS - 1 }, (_, i) => i + 2).map(n => (
                          <option key={n} value={n}>{n}×</option>
                        ))}
                      </select>
                    </div>

                    {visto.parcelas && <p id="desp-parcelas-erro" className="text-xs font-bold text-red-700">{visto.parcelas}</p>}
                    {parcelas > 1 && (
                      <>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => mudar({ valorEhTotal: true })} aria-pressed={valorEhTotal}
                            className={cn("flex-1 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-colors",
                              valorEhTotal ? "bg-emerald-700 text-white" : "bg-white text-slate-500 border border-slate-200")}>
                            Valor total
                          </button>
                          <button type="button" onClick={() => mudar({ valorEhTotal: false })} aria-pressed={!valorEhTotal}
                            className={cn("flex-1 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-colors",
                              !valorEhTotal ? "bg-emerald-700 text-white" : "bg-white text-slate-500 border border-slate-200")}>
                            Valor da parcela
                          </button>
                        </div>
                        {!!valorForm && (
                          <p className="text-xs font-bold text-emerald-700 text-center">
                            {parcelas}× de R$ {formatCurrency(
                              dividirParcelas(valorEhTotal ? valorForm : valorForm * parcelas, parcelas)[0],
                            )}
                            <span className="text-slate-600 font-medium">
                              {"  ·  total R$ "}
                              {formatCurrency(valorEhTotal ? valorForm : valorForm * parcelas)}
                            </span>
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Pago */}
                <label className="flex items-center gap-3 min-h-11 text-sm font-bold text-slate-700 cursor-pointer">
                  <input type="checkbox" name="paid" id="paid"
                    checked={paid} onChange={e => setPaid(e.target.checked)}
                    className="w-5 h-5 rounded accent-emerald-600" />
                  Já está pago?
                </label>

                {/* Repetir todo mês — disponível ao criar e ao editar */}
                {parcelas === 1 && !editing?.installment_id && <button
                  type="button" role="switch" aria-checked={isRecurring}
                  onClick={() => { setIsRecurring(v => !v); setAvisos([]); }}
                  className={`w-full text-left flex items-center gap-3 py-3 px-4 rounded-2xl border-2 cursor-pointer transition-all ${
                    isRecurring
                      ? "border-orange-400 bg-orange-50"
                      : "border-slate-200 bg-slate-50 hover:border-slate-300"
                  }`}
                >
                  <RefreshCw size={18} className={isRecurring ? "text-orange-700" : "text-slate-600"} />
                  <div className="flex-1">
                    <p className={`text-sm font-bold ${isRecurring ? "text-orange-700" : "text-slate-600"}`}>
                      Repetir automaticamente
                    </p>
                    <p className={`text-[11px] mt-0.5 ${isRecurring ? "text-orange-700" : "text-slate-600"}`}>
                      {isRecurring
                        ? `Lançada automaticamente ${rotuloEscolhido.toLowerCase()}, no mesmo dia do vencimento. Desligue para parar.`
                        : editing && linkedTemplate
                        ? "Religue para voltar a lançar automaticamente."
                        : "Marque para que ela se repita automaticamente."}
                    </p>
                  </div>
                  <div className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${
                    isRecurring ? "bg-orange-500 border-orange-500" : "border-slate-300"
                  }`}>
                    {isRecurring && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                  </div>
                </button>}

                {/* Frequência — só aparece com a repetição ligada. Uma escolha
                    só, em vez de expor "tipo" e "a cada N" separadamente. */}
                {isRecurring && (
                  <div className="rounded-2xl border-2 border-orange-200 bg-orange-50/50 py-3 px-4">
                    <label className="label" htmlFor={id("repetir")}>Com que frequência?</label>
                    <select
                      id={id("repetir")}
                      value={freqEscolhida}
                      onChange={e => setFreqEscolhida(e.target.value)}
                      className="input py-2 text-sm"
                    >
                      {FREQUENCIAS.map(f => (
                        <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                      ))}
                    </select>
                    {Number(dataVenc.slice(8, 10)) > 28 && !freqEscolhida.startsWith("weekly") && (
                      <p className="text-xs text-slate-700 mt-2">Nos meses sem dia {Number(dataVenc.slice(8, 10))}, vence no último dia do mês.</p>
                    )}
                  </div>
                )}

                {avisos.length > 0 ? <ConfirmarAvisos avisos={avisos} onVoltar={() => setAvisos([])} onSalvar={gravar} /> : (
                  <div className="pt-2 space-y-3">
                    {!Object.keys(erros).length && (nomeCat || nomeResp) && (
                      <p className="text-sm text-slate-700 text-center break-words">
                        <strong>R$ {formatCurrency(valorForm ?? 0)}</strong>{nomeCat && <> em <strong>{nomeCat}</strong></>}{nomeResp && <>, no nome de <strong>{nomeResp}</strong></>}.
                      </p>
                    )}
                    <div className="flex gap-3">
                      <button type="button" onClick={onClose}
                        className="flex-1 bg-slate-100 text-slate-600 py-4 rounded-2xl font-bold text-xs uppercase tracking-widest hover:bg-slate-200 transition-colors">
                        Cancelar
                      </button>
                      <button type="submit"
                        className="flex-1 bg-emerald-700 text-white py-4 rounded-2xl font-bold text-xs uppercase tracking-widest shadow-lg shadow-emerald-500/20 hover:bg-emerald-800 transition-colors">
                        Salvar
                      </button>
                    </div>
                  </div>
                )}
              </form>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
