import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn, formatCurrency, mascararMoeda, parseCurrency } from "../lib/utils";

interface Props extends Pick<React.AriaAttributes, "aria-label" | "aria-invalid" | "aria-required" | "aria-describedby"> {
  id?:         string;
  value:       number | undefined;
  onChange?:   (v: number | undefined) => void;
  placeholder?: string;
  className?:  string;
  required?:   boolean;
  autoFocus?:  boolean;
}

/**
 * Campo de dinheiro em pt-BR, pontuado enquanto se digita (`mascararMoeda`).
 *
 * É `type="text"` de propósito: o `type="number"` do navegador descarta a
 * vírgula, e quem digitava "1234,56" acabava gravando R$ 123.456,00.
 * `inputMode="decimal"` mantém o teclado numérico do celular.
 */
export default function CurrencyInput({ value, onChange, placeholder = "0,00", className, ...resto }: Props) {
  const [text, setText]        = useState(value === undefined ? "" : formatCurrency(value));
  const [focused, setFocused]  = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  // Quantos algarismos ficam à direita do cursor: a máscara muda o texto, e sem
  // isto o cursor pularia para o fim ao corrigir um número no meio.
  const aDireita = useRef<number | null>(null);

  // Reflete mudanças vindas de fora (abrir o modal para editar, por exemplo),
  // sem atrapalhar quem está digitando.
  useEffect(() => {
    if (focused) return;
    setText(value === undefined || Number.isNaN(value) ? "" : formatCurrency(value));
  }, [value, focused]);

  useLayoutEffect(() => {
    const el = campo.current, n = aDireita.current;
    aDireita.current = null;
    if (!el || n === null || document.activeElement !== el) return;
    let p = text.length;
    for (let vistos = 0; p > 0 && vistos < n; p--) if (text[p - 1] !== ".") vistos++;
    el.setSelectionRange(p, p);
  }, [text]);

  return (
    <div className="relative">
      <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-600">R$</span>
      <input
        {...resto}
        ref={campo}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        placeholder={placeholder}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={e => {
          const el = e.target, novo = mascararMoeda(el.value, text);
          aDireita.current = el.value.slice(el.selectionStart ?? el.value.length).replace(/[^\d,]/g, "").length;
          setText(novo);
          onChange?.(parseCurrency(novo));
        }}
        onBlur={() => {
          setFocused(false);
          const v = parseCurrency(text);
          setText(v === undefined ? "" : formatCurrency(v));
          onChange?.(v);
        }}
        className={cn("input", className)}
        style={{ paddingLeft: "2.5rem" }}
      />
    </div>
  );
}
