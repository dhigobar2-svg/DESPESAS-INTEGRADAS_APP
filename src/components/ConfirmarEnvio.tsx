import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, ShieldAlert, X } from "lucide-react";
import { useData } from "../context/DataContext";
import { formatarReais } from "../lib/utils";
import { situacao } from "../lib/exportar";
import { soma } from "../lib/indicadores";
import type { Conta } from "../lib/vencimentos";

export type Formato = "pdf" | "csv" | "whatsapp";
const ACAO: Record<Formato, { titulo: string; botao: string; destino: string }> = {
  pdf:      { titulo: "Gerar relatório em PDF", botao: "Gerar PDF",      destino: "O arquivo fica no seu aparelho e pode ser aberto por quem tiver acesso a ele." },
  csv:      { titulo: "Baixar planilha CSV",    botao: "Baixar CSV",     destino: "O arquivo fica no seu aparelho e pode ser aberto por quem tiver acesso a ele." },
  whatsapp: { titulo: "Enviar pelo WhatsApp",   botao: "Abrir WhatsApp", destino: "Você escolhe a conversa no WhatsApp. Confira o contato antes de enviar." },
};

/** Última parada antes de um dado da família sair do app: mostra tudo o que vai. */
export default function ConfirmarEnvio({ formato, itens, periodo, filtros, antigas = [], entradas, texto, arquivo, onConfirmar, onFechar }: {
  formato: Formato; itens: Conta[]; periodo: string; filtros: string[]; antigas?: Conta[];
  entradas?: { qtd: number; total: number }; texto?: string; arquivo?: string;
  onConfirmar: () => void; onFechar: () => void;
}) {
  const { valoresOcultos } = useData();
  // Com "ocultar valores" ligado, a pessoa revela de propósito antes de enviar.
  const [visivel, setVisivel] = useState(!valoresOcultos);
  const caixa = useRef<HTMLDivElement>(null);
  const sair = useRef(onFechar); sair.current = onFechar;
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    caixa.current?.focus();
    const tecla = (ev: KeyboardEvent) => { if (ev.key === "Escape") sair.current(); };
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("keydown", tecla); antes?.focus(); };
  }, []);
  const a = ACAO[formato];
  const R = (v: number) => visivel ? formatarReais(v) : "R$ ••••";
  const linhas: [string, string][] = [
    ["Período", periodo], ["Despesas", `${itens.length} ${itens.length === 1 ? "item" : "itens"}`], ["Total das despesas", R(soma(itens))],
    ...(antigas.length ? [["De meses anteriores", `${antigas.length} ${antigas.length === 1 ? "atrasada" : "atrasadas"}, somando ${R(soma(antigas))}`] as [string, string]] : []),
    ...(entradas?.qtd ? [["Entradas incluídas", `${entradas.qtd}, somando ${R(entradas.total)}`] as [string, string]] : []),
    ...(filtros.length ? [["Filtros ligados", filtros.join(", ")] as [string, string]] : []),
    ...(arquivo ? [["Nome do arquivo", arquivo] as [string, string]] : []),
  ];
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="envio-titulo">
      <div className="absolute inset-0 bg-slate-900/60" onClick={onFechar} />
      <div ref={caixa} tabIndex={-1} className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col outline-none">
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 id="envio-titulo" className="text-lg font-black tracking-tight">{a.titulo}</h2>
          <button onClick={onFechar} aria-label="Fechar" className="w-11 h-11 -mr-2 flex items-center justify-center text-slate-500"><X size={20} /></button>
        </div>
        <div className="px-5 pb-3 overflow-y-auto space-y-3">
          <p className="flex gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-medium text-amber-900 leading-snug">
            <ShieldAlert size={18} className="shrink-0" />
            <span><strong>Contém informações financeiras da família.</strong> {a.destino}</span>
          </p>
          <dl className="space-y-1.5 text-sm">
            {linhas.map(([t, v]) => (
              <div key={t} className="flex justify-between gap-4"><dt className="text-slate-600 shrink-0">{t}</dt><dd className="font-bold text-right break-words min-w-0">{v}</dd></div>
            ))}
          </dl>
          <div>
            <p className="text-xs font-black text-slate-600 mb-1">{formato === "whatsapp" ? "Texto que será enviado" : "Despesas que vão no arquivo"}</p>
            {!visivel ? (
              <button onClick={() => setVisivel(true)} className="btn-secondary w-full min-h-11 flex items-center justify-center gap-2"><Eye size={16} /> Mostrar valores para conferir</button>
            ) : texto ? (
              <pre tabIndex={0} className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-sans whitespace-pre-wrap break-words">{texto}</pre>
            ) : (
              <ul tabIndex={0} aria-label="Despesas incluídas" className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
                {itens.map(e => (
                  <li key={e.id} className="flex justify-between gap-3 px-3 py-2">
                    <span className="min-w-0"><span className="block font-bold break-words">{e.description || "Sem descrição"}</span>
                      <span className="text-slate-600">{e.due_date.split("-").reverse().join("/")} · {situacao(e)}</span></span>
                    <span className="font-black whitespace-nowrap">{R(e.value)}</span>
                  </li>
                ))}
              </ul>
            )}
            {formato !== "whatsapp" && <p className="text-xs text-slate-600 mt-1.5">
              {formato === "pdf" ? "O PDF também leva categoria, responsável, observações e o resumo de saldo." : "A planilha também leva categoria, responsável e observações."}</p>}
          </div>
        </div>
        <div className="p-4 border-t border-slate-100 flex gap-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}>
          <button onClick={onFechar} className="btn-secondary flex-1 min-h-11">Cancelar</button>
          <button onClick={onConfirmar} disabled={!visivel} className="btn-primary flex-1 min-h-11 disabled:opacity-40">{a.botao}</button>
        </div>
      </div>
    </div>, document.body);
}
