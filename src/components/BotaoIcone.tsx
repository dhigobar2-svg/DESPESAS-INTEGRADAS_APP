import React from "react";
import { cn } from "../lib/utils";

/**
 * Botão só com ícone. `rotulo` é obrigatório: é o que o leitor de tela diz, então
 * inclui o alvo ("Excluir Mercado"). A área tem 44 px mesmo com desenho pequeno.
 */
export default function BotaoIcone({ rotulo, icone: Icone, onClick, tom = "neutro", tamanho = 18, className }: {
  rotulo: string; icone: React.ElementType; onClick: (e: React.MouseEvent) => void;
  tom?: "neutro" | "perigo" | "certo"; tamanho?: number; className?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={rotulo} title={rotulo}
      className={cn("w-11 h-11 shrink-0 flex items-center justify-center rounded-xl active:scale-95 transition",
        tom === "perigo" ? "text-slate-600 bg-slate-100 hover:text-red-700 hover:bg-red-50"
          : tom === "certo" ? "text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
          : "text-slate-600 bg-slate-100 hover:text-blue-700 hover:bg-blue-50", className)}>
      <Icone size={tamanho} aria-hidden="true" />
    </button>
  );
}
