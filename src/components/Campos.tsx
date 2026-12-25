// Peças dos formulários de lançamento: erro ao lado do campo, resumo no topo,
// responsável em destaque, categoria só com escolha consciente.
import React, { useEffect, useRef } from "react";
import { AlertTriangle, Check, CircleAlert, Smartphone, UserCheck } from "lucide-react";
import { cn } from "../lib/utils";
import { CAMPOS, type Campo as NomeCampo, type Erros } from "../lib/validar";

interface Aria { id: string; "aria-invalid"?: true; "aria-required"?: true; "aria-describedby"?: string }

export function Campo({ id, rotulo, obrigatorio, erro, nota, className, children }: {
  id: string; rotulo: string; obrigatorio?: boolean; erro?: string; nota?: string; className?: string;
  children: (a: Aria) => React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label className="label" htmlFor={id}>{rotulo}{obrigatorio && <Obrigatorio />}</label>
      {children({ id, "aria-invalid": erro ? true : undefined, "aria-required": obrigatorio || undefined,
        "aria-describedby": [erro && `${id}-erro`, nota && `${id}-nota`].filter(Boolean).join(" ") || undefined })}
      {nota && <p id={`${id}-nota`} className="text-xs text-slate-600 mt-1">{nota}</p>}
      <Erro id={id} erro={erro} />
    </div>
  );
}
const Obrigatorio = () => <><span aria-hidden="true" className="text-red-600"> *</span><span className="sr-only"> (obrigatório)</span></>;
const Erro = ({ id, erro }: { id: string; erro?: string }) => erro
  ? <p id={`${id}-erro`} className="flex items-start gap-1 text-xs font-bold text-red-700 mt-1"><CircleAlert size={14} className="shrink-0 mt-px" /> {erro}</p> : null;

export const LegendaObrigatorio = () =>
  <p className="text-xs text-slate-600"><span aria-hidden="true" className="text-red-600 font-bold">*</span> Campos obrigatórios.</p>;

export const idCampo = (prefixo: string, c: NomeCampo) => `${prefixo}-${c}`;

/** Leva a pessoa até o campo, já com o foco nele. */
export function irParaCampo(id: string) {
  const el = document.getElementById(id);
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
  el?.focus({ preventScroll: true });
}

/** Resumo no topo. `vez` muda a cada tentativa, para o foco voltar para cá. */
export function ResumoErros({ itens, vez }: { itens: { id: string; texto: string }[]; vez: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!vez) return;
    ref.current?.scrollIntoView({ block: "center" });
    ref.current?.focus({ preventScroll: true });
  }, [vez]);
  if (!vez || !itens.length) return null;
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-4 outline-none">
      <p className="text-sm font-black text-red-800">Ainda não salvamos. {itens.length === 1 ? "Falta acertar 1 ponto:" : `Falta acertar ${itens.length} pontos:`}</p>
      <ul className="mt-1">
        {itens.map(i => (
          <li key={i.id + i.texto}>
            <button type="button" onClick={() => irParaCampo(i.id)} className="min-h-11 w-full text-left text-sm font-medium text-red-800 underline underline-offset-2">{i.texto}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
export const listarErros = (prefixo: string, erros: Erros, nomes: Partial<Record<NomeCampo, string>> = {}) =>
  (Object.keys(CAMPOS) as NomeCampo[]).filter(c => erros[c]).map(c => ({ id: idCampo(prefixo, c), texto: `${nomes[c] ?? CAMPOS[c]}: ${erros[c]}` }));

// ─── Responsável ──────────────────────────────────────────────────────────────

export function EscolhaResponsavel({ id, rotulo = "Responsável", pessoas, valor, origem, onChange, erro, semNinguem }: {
  id: string; rotulo?: string; pessoas: { id: string; name: string; photo?: string }[]; valor: string;
  /** De onde veio o que está marcado; undefined = a própria pessoa escolheu. */
  origem?: "aparelho" | "citado"; onChange: (id: string) => void; erro?: string;
  /** Texto da opção "sem responsável", só nas entradas. */
  semNinguem?: string;
}) {
  const atual = pessoas.find(p => p.id === valor);
  const opcoes = [...pessoas, ...(semNinguem ? [{ id: "", name: semNinguem, photo: undefined }] : [])];
  if (!pessoas.length) return <p className="text-xs text-slate-600">Nenhum responsável cadastrado. Você pode cadastrar em Configurações.</p>;
  return (
    <div role="radiogroup" aria-labelledby={`${id}-rotulo`} aria-describedby={`${id}-nota${erro ? ` ${id}-erro` : ""}`} aria-invalid={erro ? true : undefined}
      className={cn("rounded-2xl border-2 p-3", erro ? "border-red-400 bg-red-50/50" : atual ? "border-emerald-600 bg-emerald-50" : "border-slate-300 bg-slate-50")}>
      <p id={`${id}-rotulo`} className="label">{rotulo}{!semNinguem && <Obrigatorio />}</p>
      <div className="flex flex-wrap gap-2">
        {opcoes.map((p, i) => {
          const marcado = p.id === valor && (!!p.id || !!semNinguem);
          return (
            // O 1º botão leva o id do campo: é para ele que o resumo de erros aponta.
            <button key={p.id || "ninguem"} id={i === 0 ? id : undefined} type="button" role="radio" aria-checked={marcado} onClick={() => onChange(p.id)}
              className={cn("min-h-11 max-w-full px-4 rounded-full border-2 text-sm font-bold flex items-center gap-2 text-left transition-colors",
                marcado ? "bg-emerald-700 border-emerald-700 text-white" : "bg-white border-slate-300 text-slate-700")}>
              {marcado && <Check size={16} className="shrink-0" />}
              {p.photo && <img src={p.photo} alt="" className="w-6 h-6 rounded-full object-cover -ml-1" />}
              <span className="min-w-0 break-words">{p.name}</span>
            </button>
          );
        })}
      </div>
      <p id={`${id}-nota`} aria-live="polite" className="mt-2 text-sm text-slate-700 flex items-start gap-1.5">
        {atual && origem === "aparelho" ? <><Smartphone size={16} className="shrink-0 mt-0.5 text-emerald-700" />
          <span>Sugerimos <strong>{atual.name}</strong> porque é quem usa este aparelho.{pessoas.length > 1 && " Se for de outra pessoa, toque no nome dela."}</span></>
          : atual && origem === "citado" ? <><UserCheck size={16} className="shrink-0 mt-0.5 text-emerald-700" /><span>Você citou <strong>{atual.name}</strong>.</span></>
          : atual ? <span>Vai ficar no nome de <strong>{atual.name}</strong>.</span>
          : semNinguem ? <span>Vai ficar sem responsável.</span> : <span>Toque em quem é o responsável.</span>}
      </p>
      <Erro id={id} erro={erro} />
    </div>
  );
}

// ─── Categoria ────────────────────────────────────────────────────────────────

/** Começa vazia. A sugestão é só um botão: sem toque, não vale. */
export function EscolhaCategoria({ id, rotulo = "Categoria", opcoes, valor, sugestao, onChange, erro, className }: {
  id: string; rotulo?: string; opcoes: { id: string; name: string; color: string }[]; valor: string;
  sugestao?: string; onChange: (id: string) => void; erro?: string; className?: string;
}) {
  const dica = !valor ? opcoes.find(o => o.id === sugestao) : undefined;
  if (!opcoes.length) return (
    <Campo id={id} rotulo={rotulo} className={className} nota="Cadastre em Configurações para separar seus lançamentos.">
      {a => <select {...a} className="input" value="" disabled><option value="">Nada cadastrado</option></select>}
    </Campo>
  );
  return (
    <div className={className}>
      <Campo id={id} rotulo={rotulo} obrigatorio erro={erro}>
        {a => (
          <select {...a} value={valor} onChange={e => onChange(e.target.value)}
            className={cn("input", !valor && "text-slate-600 border-dashed border-slate-400", erro && "border-red-500")}>
            <option value="">Toque para escolher</option>
            {valor && !opcoes.some(o => o.id === valor) && <option value={valor}>Cadastro antigo</option>}
            {opcoes.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </Campo>
      {dica && (
        <button type="button" onClick={() => onChange(dica.id)}
          className="mt-2 w-full min-h-11 px-3 py-2 rounded-xl border-2 border-dashed border-emerald-600 bg-white text-left text-sm text-slate-700 flex items-center gap-2">
          <span aria-hidden="true" className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: dica.color }} />
          <span className="flex-1 min-w-0 break-words">Seria <strong>{dica.name}</strong>?</span>
          <span className="font-bold text-emerald-700 shrink-0">Usar</span>
        </button>
      )}
    </div>
  );
}

// ─── Avisos ───────────────────────────────────────────────────────────────────

/** O que não impede de salvar, mas pede um "sim" consciente. */
export function ConfirmarAvisos({ avisos, onVoltar, onSalvar }: { avisos: string[]; onVoltar: () => void; onSalvar: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={ref} tabIndex={-1} role="alertdialog" aria-label="Confira antes de salvar" className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-3 outline-none">
      <p className="flex items-center gap-2 text-sm font-black text-amber-900"><AlertTriangle size={18} className="shrink-0" /> Confira antes de salvar</p>
      <ul className="space-y-1.5 text-sm text-amber-900">{avisos.map(a => <li key={a}>{a}</li>)}</ul>
      <div className="flex gap-2">
        <button type="button" onClick={onVoltar} className="btn-secondary flex-1 min-h-11 bg-white border border-slate-300">Corrigir</button>
        <button type="button" onClick={onSalvar} className="flex-1 min-h-11 px-2 rounded-2xl bg-amber-700 text-white font-bold text-xs uppercase tracking-wide whitespace-nowrap">Salvar assim</button>
      </div>
    </div>
  );
}
