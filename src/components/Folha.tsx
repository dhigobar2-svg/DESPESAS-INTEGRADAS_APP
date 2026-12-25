import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/** Painel que sobe da base da tela: Esc fecha e o foco volta para onde estava. */
export default function Folha({ titulo, onFechar, rodape, travada, children }: {
  titulo: string; onFechar: () => void; rodape?: React.ReactNode; travada?: boolean; children: React.ReactNode;
}) {
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const sair = useRef(onFechar); sair.current = travada ? () => {} : onFechar;
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    caixa.current?.focus();
    const tecla = (ev: KeyboardEvent) => { if (ev.key === "Escape") sair.current(); };
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("keydown", tecla); antes?.focus(); };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 bg-slate-900/60" onClick={() => sair.current()} />
      <div ref={caixa} tabIndex={-1} className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col outline-none">
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 id={id} className="text-lg font-black tracking-tight">{titulo}</h2>
          <button type="button" onClick={onFechar} disabled={travada} aria-label="Fechar" className="w-11 h-11 -mr-2 flex items-center justify-center text-slate-500 disabled:opacity-30"><X size={20} /></button>
        </div>
        <div className="px-5 pb-5 overflow-y-auto space-y-4">{children}</div>
        {rodape && <div className="p-4 border-t border-slate-100 flex gap-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}>{rodape}</div>}
      </div>
    </div>, document.body);
}
