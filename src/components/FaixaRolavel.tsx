import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";

/** Diz se ainda há conteúdo antes e depois do que aparece numa área que rola. */
export function useSobra<T extends HTMLElement>(eixo: "x" | "y") {
  const ref = useRef<T>(null);
  const [sobra, setSobra] = useState({ antes: false, depois: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => {
      const [pos, janela, total] = eixo === "x" ? [el.scrollLeft, el.clientWidth, el.scrollWidth] : [el.scrollTop, el.clientHeight, el.scrollHeight];
      const n = { antes: pos > 4, depois: pos + janela < total - 4 };
      setSobra(s => s.antes === n.antes && s.depois === n.depois ? s : n);
    };
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    for (const f of Array.from(el.children)) obs.observe(f);
    return () => { el.removeEventListener("scroll", medir); obs.disconnect(); };
  }, [eixo]);
  return { ref, ...sobra };
}

/** Fila de filtros que rola para o lado. A seta na borda mostra que há mais. */
export default function FaixaRolavel({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  const { ref, antes, depois } = useSobra<HTMLDivElement>("x");
  const seta = "absolute inset-y-0 w-14 flex items-center pointer-events-none text-slate-700 from-slate-50 via-slate-50/90 to-transparent";
  return (
    <div className="relative">
      <div ref={ref} role="group" aria-label={rotulo} className="flex gap-2 overflow-x-auto p-1 -m-1 scroll-px-14">{children}</div>
      {antes && <span aria-hidden="true" className={cn(seta, "-left-1 justify-start bg-gradient-to-r")}><ChevronLeft size={20} /></span>}
      {depois && <span aria-hidden="true" data-ha-mais className={cn(seta, "-right-1 justify-end bg-gradient-to-l")}><ChevronRight size={20} /></span>}
    </div>
  );
}

/** Rodapé de lista que rola para baixo; some no fim. */
export const HaMais = ({ visivel }: { visivel: boolean }) => visivel ? (
  <span aria-hidden="true" data-ha-mais className="absolute inset-x-0 bottom-0 h-11 rounded-b-xl flex items-end justify-center gap-1 pb-1.5 text-xs font-bold text-slate-700 pointer-events-none bg-gradient-to-t from-white via-white/90 to-transparent">
    <ChevronDown size={14} /> Há mais opções
  </span>
) : null;
