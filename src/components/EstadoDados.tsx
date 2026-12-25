import React from "react";
import { CloudOff, Loader2, RotateCw, WifiOff } from "lucide-react";
import { useData } from "../context/DataContext";
import { cn } from "../lib/utils";

const Barra = ({ className }: { className: string }) => <span aria-hidden className={cn("block rounded-lg bg-slate-200 animate-pulse", className)} />;

/** "Carregando suas finanças": o texto lido em voz alta e, se demorar, o motivo. */
export function AvisoCarregando({ claro = false }: { claro?: boolean }) {
  const { demorando, recarregar } = useData();
  return (
    <div className={cn("text-center", claro ? "text-white" : "text-slate-700")}>
      <p role="status" className="flex items-center justify-center gap-2 text-sm font-bold">
        <Loader2 size={18} className="animate-spin shrink-0" /> Carregando suas finanças
      </p>
      {demorando && (
        <div className="mt-2 text-xs font-medium">
          <p>Está demorando mais que o normal. Confira a sua internet.</p>
          <button onClick={recarregar} className="mt-1 min-h-11 px-4 font-black underline">Tentar de novo</button>
        </div>
      )}
    </div>
  );
}

/** Estrutura de espera do resumo do início, no formato dos números que virão. */
export function EsqueletoResumo() {
  return (
    <div>
      <div className="py-4"><AvisoCarregando claro /></div>
      <div className="bg-white rounded-2xl grid grid-cols-2 gap-x-3 gap-y-5 p-4">
        {[0, 1, 2, 3].map(i => <div key={i} className="space-y-2"><Barra className="w-11 h-11 rounded-full" /><Barra className="w-16 h-3" /><Barra className="w-24 h-5" /></div>)}
      </div>
    </div>
  );
}

/** Estrutura de espera das telas internas. */
export function EsqueletoTela() {
  return (
    <div className="space-y-4">
      <div className="card p-5"><AvisoCarregando /></div>
      <div className="grid grid-cols-2 gap-3">
        {[0, 1, 2, 3].map(i => <div key={i} className="card p-4 space-y-2"><Barra className="w-16 h-3" /><Barra className="w-24 h-6" /></div>)}
      </div>
      <div className="card p-4 space-y-4">{[0, 1, 2].map(i => <Barra key={i} className="w-full h-9" />)}</div>
    </div>
  );
}

/** Não veio nada e este aparelho não tem cópia: nunca mostrar zeros no lugar. */
export function FalhaAoCarregar() {
  const { isOnline, recarregar } = useData();
  const Icone = isOnline ? CloudOff : WifiOff;
  return (
    <div role="alert" className="card p-6 text-center">
      <Icone size={36} className={cn("mx-auto mb-3", isOnline ? "text-red-500" : "text-amber-500")} />
      <p className="text-base font-black text-slate-800">{isOnline ? "Não conseguimos carregar suas finanças" : "Você está sem internet"}</p>
      <p className="text-sm text-slate-600 mt-1">
        {isOnline
          ? "O servidor não respondeu. Seus dados não foram apagados, só não chegaram até aqui."
          : "Este aparelho ainda não tem uma cópia dos seus dados. Eles aparecem quando a conexão voltar."}
      </p>
      <button onClick={recarregar} className="btn-primary mt-4 inline-flex items-center gap-2 min-h-11"><RotateCw size={14} /> Tentar de novo</button>
    </div>
  );
}

/** Faixa abaixo do cabeçalho quando os números na tela não são os do servidor. */
export function FaixaDados() {
  const { isOnline, estadoDados, serverReachable, atualizadoEm, recarregar } = useData();
  if (estadoDados === "carregando" || estadoDados === "erro" || (isOnline && serverReachable && estadoDados === "pronto")) return null;
  const quando = atualizadoEm
    ? ` Última atualização: ${new Date(atualizadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às")}.` : "";
  const erro = isOnline && !serverReachable;
  return (
    <div role="status" className={cn("border-b px-4 py-2 relative z-10", erro ? "bg-red-50 border-red-200 text-red-800" : "bg-amber-50 border-amber-200 text-amber-900")}>
      <div className="mx-auto max-w-4xl flex items-center gap-3">
        {isOnline ? <CloudOff size={18} className="shrink-0" /> : <WifiOff size={18} className="shrink-0" />}
        <p className="flex-1 text-xs font-medium leading-snug">
          <strong>{!isOnline ? "Sem internet." : erro ? "O servidor não respondeu." : "Conexão lenta."}</strong>{" "}
          Mostrando os dados salvos neste aparelho.{quando} O que você lançar será enviado quando a conexão voltar.
        </p>
        {isOnline && <button onClick={recarregar} className="shrink-0 min-h-11 px-2 text-xs font-black underline">Tentar de novo</button>}
      </div>
    </div>
  );
}
