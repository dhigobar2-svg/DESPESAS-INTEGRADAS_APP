import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { format } from "date-fns";
import { RefreshCw, X, Check } from "lucide-react";
import { Income } from "../types";
import { useJanela } from "../lib/janela";
import { useData } from "../context/DataContext";
import { generateId, cn, formatCurrency } from "../lib/utils";
import { avisosDoFormulario, dataBR, errosDoFormulario, FREQUENCIAS, partesFrequencia, provavelDuplicada, type Formulario } from "../lib/validar";
import { sugerirCategoria } from "../lib/interpretar";
import { Campo, ConfirmarAvisos, EscolhaCategoria, EscolhaResponsavel, idCampo, LegendaObrigatorio, listarErros, ResumoErros } from "./Campos";
import CurrencyInput from "./CurrencyInput";

interface Props {
  open:    boolean;
  editing: Income | null;
  onClose: () => void;
}

/** As entradas já lançadas ensinam o tipo, no formato que o interpretador lê. */
export const comoDespesas = (incomes: Income[]) => incomes.map(i => ({
  id: i.id, category_id: i.type, description: i.description, date: i.date, due_date: i.date,
  value: i.value, responsible_id: i.responsible_id ?? "", paid: 1,
}));

const emptyForm = (): Partial<Income> => ({
  description: "",
  value: undefined,
  date: format(new Date(), "yyyy-MM-dd"),
  type: "",
  responsible_id: "",
  notes: "",
  recurring: 0,
});

export default function IncomeModal({ open, editing, onClose }: Props) {
  const {
    incomes, responsibles, incomeTypes, recurringIncomes,
    saveIncome, saveRecurringIncome, deviceUser,
  } = useData();

  const [form,          setForm]          = useState<Partial<Income>>(emptyForm());
  const caixa = useJanela(open);
  const [avisos,        setAvisos]        = useState<string[]>([]);
  const [doAparelho,    setDoAparelho]    = useState(false);
  const [vez,           setVez]           = useState(0);
  const mudar = (p: Partial<Income>) => { setForm(f => ({ ...f, ...p })); setAvisos([]); };
  const [freqEscolhida, setFreqEscolhida] = useState("monthly-1");
  const rotuloEscolhido = FREQUENCIAS.find(f => f.valor === freqEscolhida)?.rotulo ?? "todo mês";

  // Initialise form whenever the modal (re)opens.
  useEffect(() => {
    if (!open) return;
    const dono = editing ? undefined : responsibles.find(r => deviceUser && r.name === deviceUser)?.id;
    if (editing) {
      const tpl = editing.recurring_income_id
        ? recurringIncomes.find(r => r.id === editing.recurring_income_id)
        : undefined;
      setForm({ ...editing, recurring: tpl && tpl.active ? 1 : 0 });
      setFreqEscolhida(tpl ? `${tpl.frequency ?? "monthly"}-${tpl.interval_n ?? 1}` : "monthly-1");
    } else {
      setForm({ ...emptyForm(), responsible_id: dono ?? "" });
      setFreqEscolhida("monthly-1");
    }
    setDoAparelho(!!dono);
    setAvisos([]);
    setVez(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  // Recurrence is a property of the entry: the toggle creates, keeps or stops
  // the underlying template — no separate screen.
  const doSaveIncome = (income: Income) => {
    const day = parseInt(income.date.slice(8, 10) || "1", 10) || 1;
    const linked = income.recurring_income_id
      ? recurringIncomes.find(r => r.id === income.recurring_income_id)
      : undefined;

    if (income.recurring) {
      if (linked) {
        saveIncome({ ...income, recurring: 0 }, !!editing);
        saveRecurringIncome({
          ...linked,
          description: income.description, value: income.value, type: income.type,
          responsible_id: income.responsible_id, day_of_month: day, active: 1,
          ...partesFrequencia(freqEscolhida),
          start_date: linked.start_date ?? income.date,
        }, true);
      } else {
        const tplId = generateId();
        saveIncome({ ...income, recurring: 0, recurring_income_id: tplId }, !!editing);
        saveRecurringIncome({
          id: tplId, description: income.description, value: income.value, type: income.type,
          responsible_id: income.responsible_id, day_of_month: day, active: 1,
          ...partesFrequencia(freqEscolhida),
          start_date: income.date,
        }, false);
      }
    } else {
      saveIncome({ ...income, recurring: 0 }, !!editing);
      if (linked && linked.active) saveRecurringIncome({ ...linked, active: 0 }, true);
    }
    onClose();
  };

  const completo: Formulario = {
    description: form.description ?? "", value: form.value, date: form.date ?? "", due_date: form.date ?? "",
    category_id: form.type || (incomeTypes.length ? "" : "outro"), responsible_id: form.responsible_id ?? "",
    parcelas: 1, valorEhTotal: true, repetir: form.recurring ? freqEscolhida : "",
  };
  const erros = errosDoFormulario(completo, { temCategorias: incomeTypes.length > 0, temResponsaveis: false }, true);
  const visto = vez ? erros : {};
  const id = (c: Parameters<typeof idCampo>[1]) => idCampo("ent", c);

  const montar = (): Income => ({
    id:                  editing?.id ?? generateId(),
    description:         completo.description.trim(),
    value:               form.value!,
    date:                completo.date,
    type:                completo.category_id,
    responsible_id:      form.responsible_id || undefined,
    notes:               form.notes?.trim() || undefined,
    recurring:           form.recurring ?? 0,
    recurring_income_id: form.recurring_income_id,
    created_by:          editing?.created_by ?? (deviceUser || undefined),
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (Object.keys(erros).length) { setVez(v => v + 1); return; }
    const income = montar();
    const mexeu = !editing || (["description", "value", "date"] as const).some(c => editing[c] !== income[c]);
    const igual = mexeu ? provavelDuplicada(income, incomes) : undefined;
    const lista = [
      ...avisosDoFormulario(completo, format(new Date(), "yyyy-MM-dd"), !income.recurring_income_id),
      ...(igual ? [`Já existe "${igual.description}" de R$ ${formatCurrency(igual.value)} em ${dataBR(igual.date)}. Pode ser a mesma entrada.`] : []),
    ];
    if (lista.length) { setAvisos(lista); return; }
    doSaveIncome(income);
  };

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
            ref={caixa} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ent-titulo"
            className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-y-auto max-h-[90vh]"
          >
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 id="ent-titulo" className="text-xl font-black tracking-tighter uppercase">
                  {editing ? "Editar Entrada" : "Nova Entrada"}
                </h2>
                <button type="button" onClick={onClose} aria-label="Fechar" className="w-11 h-11 -mr-2 shrink-0 flex items-center justify-center text-slate-500 hover:text-slate-700 transition-colors">
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <ResumoErros itens={listarErros("ent", visto, { categoria: "Tipo", data: "Data" })} vez={vez} />
                <LegendaObrigatorio />

                <Campo id={id("descricao")} rotulo="Descrição" obrigatorio erro={visto.descricao}>
                  {a => <input {...a} type="text" placeholder="Ex: Salário março, Freela…" value={form.description ?? ""}
                    onChange={e => mudar({ description: e.target.value })} className={cn("input", visto.descricao && "border-red-500")} />}
                </Campo>

                {/* Data e Valor — duas colunas iguais cobrindo exatamente a
                    largura do campo Descrição. */}
                <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-4">
                  <Campo id={id("data")} rotulo="Data" obrigatorio erro={visto.data}>
                    {a => <input {...a} type="date" value={form.date ?? ""} onChange={e => mudar({ date: e.target.value })}
                      className={cn("input", visto.data && "border-red-500")} />}
                  </Campo>
                  <Campo id={id("valor")} rotulo="Valor" obrigatorio erro={visto.valor}>
                    {a => <CurrencyInput {...a} value={form.value} onChange={value => mudar({ value })}
                      className={cn("font-black", visto.valor && "border-red-500")} />}
                  </Campo>
                </div>

                {!!form.date && form.date > format(new Date(), "yyyy-MM-dd") && (
                  <p className="text-[12px] font-bold text-violet-700 bg-violet-50 rounded-xl px-3 py-2">
                    A receber: só entra no saldo em {form.date.split("-").reverse().join("/")}.
                  </p>
                )}

                <EscolhaCategoria id={id("categoria")} rotulo="Tipo" opcoes={incomeTypes} valor={form.type ?? ""} erro={visto.categoria}
                  sugestao={form.type ? undefined : sugerirCategoria(completo.description, { entrada: true, categories: incomeTypes, expenses: comoDespesas(incomes) })}
                  onChange={type => mudar({ type })} />

                <EscolhaResponsavel id={id("responsavel")} rotulo="Quem recebe" pessoas={responsibles} valor={form.responsible_id ?? ""}
                  semNinguem="Sem responsável" origem={doAparelho ? "aparelho" : undefined}
                  onChange={responsible_id => { mudar({ responsible_id }); setDoAparelho(false); }} />

                <Campo id="ent-obs" rotulo="Observações (opcional)">
                  {a => <input {...a} type="text" placeholder="Notas adicionais…" value={form.notes ?? ""}
                    onChange={e => mudar({ notes: e.target.value })} className="input" />}
                </Campo>

                {/* Repetir todo mês */}
                <button
                  type="button" role="switch" aria-checked={!!form.recurring}
                  onClick={() => mudar({ recurring: form.recurring ? 0 : 1 })}
                  className={cn(
                    "w-full text-left flex items-center gap-3 py-3 px-4 rounded-2xl border-2 cursor-pointer transition-all",
                    form.recurring ? "border-teal-400 bg-teal-50" : "border-slate-200 bg-slate-50 hover:border-slate-300",
                  )}
                >
                  <RefreshCw size={18} className={form.recurring ? "text-teal-500" : "text-slate-600"} />
                  <div className="flex-1">
                    <p className={cn("text-sm font-bold", form.recurring ? "text-teal-700" : "text-slate-600")}>
                      Repetir automaticamente
                    </p>
                    <p className={cn("text-[11px] mt-0.5", form.recurring ? "text-teal-500" : "text-slate-600")}>
                      {form.recurring
                        ? `Lançada automaticamente ${rotuloEscolhido.toLowerCase()}, no mesmo dia. Desligue para parar.`
                        : "Marque para que esta entrada se repita automaticamente."}
                    </p>
                  </div>
                  <div className={cn(
                    "w-5 h-5 rounded border-2 flex items-center justify-center transition-all",
                    form.recurring ? "bg-teal-500 border-teal-500" : "border-slate-300",
                  )}>
                    {!!form.recurring && (
                      <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                </button>

                {/* Frequência — só aparece com a repetição ligada. */}
                {!!form.recurring && (
                  <div className="rounded-2xl border-2 border-teal-200 bg-teal-50/50 py-3 px-4">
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
                  </div>
                )}

                {avisos.length > 0 ? <ConfirmarAvisos avisos={avisos} onVoltar={() => setAvisos([])} onSalvar={() => doSaveIncome(montar())} /> : (
                  <div className="flex gap-3 pt-2">
                    <button type="button" onClick={onClose}
                      className="flex-1 bg-slate-100 text-slate-600 py-4 rounded-2xl font-bold text-xs uppercase tracking-widest hover:bg-slate-200 transition-colors">
                      Cancelar
                    </button>
                    <button type="submit"
                      className="flex-1 bg-emerald-600 text-white py-4 rounded-2xl font-bold text-xs uppercase tracking-widest shadow-lg shadow-emerald-500/20 hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2">
                      <Check size={14} /> Salvar
                    </button>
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
