import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { cn } from "../lib/utils";
import type { Explicacao } from "../lib/indicadores";

/** Botão "i" de um indicador: abre de onde veio o número. */
export default function BotaoExplicar({ explica, valor, className }: {
  explica: Explicacao; valor?: string; className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const fechar = () => { setAberto(false); botao.current?.focus(); };
  return (
    <>
      <button ref={botao} type="button" onClick={() => setAberto(true)} aria-haspopup="dialog"
        aria-label={`Entenda: ${explica.titulo}`}
        className={cn("w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-slate-500 active:scale-95 transition-transform", className)}>
        <Info size={18} />
      </button>
      {/* No body: dentro de um cartão animado a janela ficaria presa a ele. */}
      {aberto && createPortal(<Folha explica={explica} valor={valor} onFechar={fechar} />, document.body)}
    </>
  );
}

function Folha({ explica, valor, onFechar }: { explica: Explicacao; valor?: string; onFechar: () => void }) {
  const fechar = useRef<HTMLButtonElement>(null);
  const sair = useRef(onFechar); sair.current = onFechar;
  useEffect(() => {
    fechar.current?.focus();
    const tecla = (ev: KeyboardEvent) => { if (ev.key === "Escape") sair.current(); };
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, []);
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog" aria-modal="true" aria-label={`De onde vem: ${explica.titulo}`}>
      <div className="absolute inset-0 bg-slate-900/60" onClick={onFechar} />
      <div className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 max-h-[85vh] overflow-y-auto"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)" }}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-black tracking-tight text-slate-900">{explica.titulo}</h2>
            {valor && <p className="text-xl font-black text-emerald-700">{valor}</p>}
          </div>
          <button ref={fechar} type="button" onClick={onFechar} aria-label="Fechar explicação"
            className="w-11 h-11 -mr-2 -mt-1 shrink-0 flex items-center justify-center text-slate-500"><X size={20} /></button>
        </div>
        <dl className="mt-3 space-y-3 text-sm text-slate-700">
          {[["Período", explica.periodo], ["O que entra", explica.inclui], ["Como é calculado", explica.conta]].map(([t, v]) => (
            <div key={t}><dt className="text-xs font-black text-slate-500">{t}</dt><dd className="mt-0.5 leading-snug">{v}</dd></div>
          ))}
        </dl>
      </div>
    </div>
  );
}
