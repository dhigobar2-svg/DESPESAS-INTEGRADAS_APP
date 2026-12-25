import React from "react";
import { Search } from "lucide-react";
import { Category, Responsible } from "../types";
import MultiSelect from "./MultiSelect";

interface Props {
  categories:   Category[];
  responsibles: Responsible[];

  // Filtros de múltipla escolha: lista vazia = sem filtro (todos).
  category:      string[];
  onCategory:    (v: string[]) => void;
  responsible:   string[];
  onResponsible: (v: string[]) => void;

  // Optional controls — only rendered when the matching handler is provided.
  search?:     string;    onSearch?:     (v: string) => void;
  dateFrom?:   string;    onDateFrom?:   (v: string) => void;
  dateTo?:     string;    onDateTo?:     (v: string) => void;
  status?:     string[];  onStatus?:     (v: string[]) => void;  // "1" pago | "0" pendente

  resultSummary?: React.ReactNode;
}

const STATUS_OPTIONS = [
  { id: "1", name: "Pago" },
  { id: "0", name: "Pendente" },
];

/** Reusable, standardised filter controls shared across screens. */
export default function FilterBar({
  categories, responsibles,
  category, onCategory, responsible, onResponsible,
  search, onSearch, dateFrom, onDateFrom, dateTo, onDateTo, status, onStatus,
  resultSummary,
}: Props) {
  const hasFilter = !!(
    search || dateFrom || dateTo ||
    category.length || responsible.length || status?.length
  );

  const clearAll = () => {
    onSearch?.(""); onDateFrom?.(""); onDateTo?.("");
    onCategory([]); onResponsible([]); onStatus?.([]);
  };

  return (
    <div className="card p-4 space-y-3">
      {onSearch && (
        <div className="relative">
          <Search aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" />
          <input
            type="text" aria-label="Buscar despesas" placeholder="Buscar por descrição, categoria ou notas…"
            value={search ?? ""} onChange={e => onSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
          />
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {onDateFrom && (
          // Uma data por linha no celular: o iPhone escreve "25 de dez. de 2026",
          // que não cabe em meia largura.
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-2 col-span-2">
            {([["De", "Vencimento a partir de", dateFrom, onDateFrom], ["Até", "Vencimento até", dateTo, onDateTo]] as const).map(([r, nome, v, mudar]) => (
              <label key={r} className="flex items-center gap-2 text-sm font-medium text-slate-600">
                <span className="w-8 shrink-0">{r}</span>
                <input type="date" aria-label={nome} value={v ?? ""} onChange={e => mudar?.(e.target.value)} className="input flex-1" />
              </label>
            ))}
          </div>
        )}

        <MultiSelect
          allLabel="Todas categorias"
          countLabel="categorias"
          emptyMessage="Nenhuma categoria cadastrada"
          options={categories}
          selected={category}
          onChange={onCategory}
        />

        <MultiSelect
          allLabel="Todos responsáveis"
          countLabel="responsáveis"
          emptyMessage="Nenhum responsável cadastrado"
          options={responsibles}
          selected={responsible}
          onChange={onResponsible}
        />

        {onStatus && (
          <MultiSelect
            allLabel="Todos status"
            countLabel="status"
            options={STATUS_OPTIONS}
            selected={status ?? []}
            onChange={onStatus}
          />
        )}
      </div>

      {(resultSummary || hasFilter) && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 font-medium">{resultSummary}</span>
          {hasFilter && (
            <button onClick={clearAll} className="text-xs text-emerald-700 font-bold underline shrink-0 px-2">
              Limpar filtros
            </button>
          )}
        </div>
      )}
    </div>
  );
}
