// Instalação do app no celular. Guarda o convite do navegador (Android/desktop)
// em vez de deixar a faixa "Instalar app" dele aparecer sozinha por cima da tela
// inicial na primeira visita e sumir na seguinte. A opção vive em Configurações.
import { useSyncExternalStore } from "react";

interface Convite extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
export type Instalacao = "instalado" | "disponivel" | "manual-ios" | "indisponivel";

let convite: Convite | null = null;
let concluida = false;
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach(f => f());

const emTela = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const ehIOS  = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function vigiarInstalacao() {
  window.addEventListener("beforeinstallprompt", ev => { ev.preventDefault(); convite = ev as Convite; avisar(); });
  window.addEventListener("appinstalled", () => { convite = null; concluida = true; avisar(); });
}

export const instalacao = (): Instalacao =>
  emTela() || concluida ? "instalado" : convite ? "disponivel" : ehIOS() ? "manual-ios" : "indisponivel";

export const useInstalacao = () => useSyncExternalStore(f => { ouvintes.add(f); return () => ouvintes.delete(f); }, instalacao);

/** O convite do navegador só pode ser usado uma vez; depois some até ele oferecer outro. */
export async function instalar(): Promise<void> {
  const c = convite;
  if (!c) return;
  convite = null;
  await c.prompt();
  await c.userChoice.catch(() => null);
  avisar();
}
