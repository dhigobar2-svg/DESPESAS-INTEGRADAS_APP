import { useEffect, useRef } from "react";

const FOCAVEIS = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]';
const pilha: HTMLElement[] = [];

/**
 * Janela por cima da tela: recebe o foco ao abrir, prende o Tab dentro dela (o que
 * está atrás não dá para ver) e devolve o foco ao fechar. `onEsc` é opcional: em
 * formulário, Esc jogaria fora o que foi digitado.
 */
export function useJanela<T extends HTMLElement = HTMLDivElement>(aberta: boolean, onEsc?: () => void) {
  const ref = useRef<T>(null);
  const esc = useRef(onEsc); esc.current = onEsc;
  useEffect(() => {
    const caixa = ref.current;
    if (!aberta || !caixa) return;
    const ativo = document.activeElement as HTMLElement | null, antes = caixa.contains(ativo) ? null : ativo;
    pilha.push(caixa);
    if (!caixa.contains(ativo)) caixa.focus({ preventScroll: true });
    const tecla = (ev: KeyboardEvent) => {
      if (pilha.at(-1) !== caixa) return;
      if (ev.key === "Escape") { esc.current?.(); return; }
      if (ev.key !== "Tab") return;
      const itens = Array.from(caixa.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(e => e.offsetWidth > 0);
      const atual = document.activeElement, fora = !caixa.contains(atual) || atual === caixa;
      const alvo = ev.shiftKey ? (fora || atual === itens[0] ? itens.at(-1) : null) : (fora || atual === itens.at(-1) ? itens[0] : null);
      if (alvo) { ev.preventDefault(); alvo.focus(); }
    };
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("keydown", tecla);
      pilha.splice(pilha.indexOf(caixa), 1);
      antes?.focus({ preventScroll: true });
    };
  }, [aberta]);
  return ref;
}

/** Marca se a última ação foi toque: o contorno de foco só aparece para quem usa teclado. */
export function observarTeclado() {
  const raiz = document.documentElement;
  document.addEventListener("pointerdown", () => { raiz.dataset.toque = ""; }, { capture: true, passive: true });
  document.addEventListener("keydown", e => { if (e.key === "Tab" || e.key.startsWith("Arrow")) delete raiz.dataset.toque; }, true);
}
