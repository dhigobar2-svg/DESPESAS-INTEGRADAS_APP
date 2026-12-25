import React from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { motion } from "motion/react";
import { useJanela } from "../lib/janela";
import { cn } from "../lib/utils";
import { CARTOES, SECOES, painelPadrao, type Item, type Painel } from "../lib/painel";

/** Liga, desliga e reordena os indicadores da Visão Geral. */
export default function PersonalizarPainel({ painel, onMudar, onClose, hoje }: {
  painel: Painel; onMudar: (p: Painel) => void; onClose: () => void; hoje: string;
}) {
  const caixa = useJanela(true, onClose);
  const lista = <T extends string>(itens: Item<T>[], nomes: Record<T, string>, gravar: (i: Item<T>[]) => void) => (
    <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
      {itens.map((it, i) => {
        const mover = (d: number) => {
          const n = [...itens]; [n[i], n[i + d]] = [n[i + d], n[i]]; gravar(n);
        };
        return (
          <li key={it.id} className="flex items-center gap-2 pl-4 pr-1.5 py-1.5">
            <label className={cn("flex-1 flex items-center gap-3 min-h-11 text-sm font-bold cursor-pointer", it.on ? "text-slate-800" : "text-slate-600")}>
              <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={it.on}
                onChange={() => gravar(itens.map(x => x.id === it.id ? { ...x, on: !x.on } : x))} />
              {nomes[it.id]}
            </label>
            <button disabled={i === 0} onClick={() => mover(-1)} aria-label={`Subir ${nomes[it.id]}`}
              className="w-11 h-11 shrink-0 flex items-center justify-center text-slate-600 disabled:opacity-20"><ArrowUp size={16} /></button>
            <button disabled={i === itens.length - 1} onClick={() => mover(1)} aria-label={`Descer ${nomes[it.id]}`}
              className="w-11 h-11 shrink-0 flex items-center justify-center text-slate-600 disabled:opacity-20"><ArrowDown size={16} /></button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Personalizar indicadores">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onClose} />
      <motion.div ref={caixa} tabIndex={-1} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 className="text-lg font-black tracking-tight">Personalizar indicadores</h2>
          <button onClick={onClose} aria-label="Fechar" className="w-11 h-11 -mr-2 shrink-0 flex items-center justify-center text-slate-600"><X size={20} /></button>
        </div>
        <div className="px-5 pb-4 overflow-y-auto space-y-4">
          <p className="text-xs text-slate-500">Marque o que quer ver e use as setas para ordenar. Vale para este aparelho.</p>
          <div><p className="label">Números em destaque</p>{lista(painel.cartoes, CARTOES, cartoes => onMudar({ ...painel, cartoes }))}</div>
          <div><p className="label">Gráficos e listas</p>{lista(painel.secoes, SECOES, secoes => onMudar({ ...painel, secoes }))}</div>
        </div>
        <div className="p-5 pt-3 border-t border-slate-100 flex gap-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)" }}>
          <button className="btn-secondary" onClick={() => {
            const { cartoes, secoes } = painelPadrao(hoje); onMudar({ ...painel, cartoes, secoes });
          }}>Padrão</button>
          <button className="btn-primary flex-1" onClick={onClose}>Pronto</button>
        </div>
      </motion.div>
    </div>
  );
}
