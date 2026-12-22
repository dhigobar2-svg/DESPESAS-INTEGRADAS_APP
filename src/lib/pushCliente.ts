// Inscrição deste aparelho nas notificações com o app fechado (Web Push).
import { format } from "date-fns";
import { montarAviso, type PreferenciasAviso } from "./avisos";

type Buscar = (url: string, init?: RequestInit) => Promise<Response>;
export type PrefAparelho = Omit<PreferenciasAviso, "usuario"> & { ativo: boolean };

const CHAVE = "avisos_pref";
const PADRAO: PrefAparelho = { ativo: true, dias: 3, escopo: "todas" };

export function lerPref(): PrefAparelho {
  try { return { ...PADRAO, ...JSON.parse(localStorage.getItem(CHAVE) ?? "{}") }; } catch { return PADRAO; }
}
const gravarPref = (p: PrefAparelho) => { try { localStorage.setItem(CHAVE, JSON.stringify(p)); } catch { /* quota */ } };

const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalado = () => matchMedia("(display-mode: standalone)").matches
  || (navigator as { standalone?: boolean }).standalone === true;

export type Situacao = "ok" | "instalar-ios" | "sem-suporte" | "bloqueado";
export function situacao(): Situacao {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return ehIOS() && !instalado() ? "instalar-ios" : "sem-suporte";
  }
  return Notification.permission === "denied" ? "bloqueado" : "ok";
}

const paraBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return Uint8Array.from(s, c => c.charCodeAt(0));
};

const post = async (buscar: Buscar, acao: string, corpo: unknown) => {
  const r = await buscar(`/api/push/${acao}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => null) as { error?: string; success?: boolean } | null;
  if (!r.ok || !j?.success) throw new Error(j?.error ?? "O servidor de notificações não respondeu.");
};

/** Cria (ou reaproveita) a inscrição e grava as preferências no servidor. */
async function inscrever(pref: PrefAparelho, usuario: string, buscar: Buscar) {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error("Feche e abra o app uma vez e tente de novo.");
  await navigator.serviceWorker.ready;
  const r = await buscar("/api/push/chave");
  const { chave } = await r.json() as { chave?: string };
  if (!chave) throw new Error("O servidor de notificações não respondeu.");
  const bytes = paraBytes(chave);
  let sub = await reg.pushManager.getSubscription();
  const atual = sub?.options.applicationServerKey;
  if (sub && atual && String(new Uint8Array(atual)) !== String(bytes)) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  const { endpoint, keys } = sub.toJSON();
  await post(buscar, "inscrever", {
    endpoint, p256dh: keys?.p256dh, auth: keys?.auth, usuario, dias: pref.dias, escopo: pref.escopo,
  });
}

/** Chamado por um toque do usuário (exigência dos navegadores). */
export async function ativarAvisos(pref: PrefAparelho, usuario: string, buscar: Buscar) {
  if (Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission !== "granted") throw new Error("Permissão de notificações não concedida.");
  await inscrever({ ...pref, ativo: true }, usuario, buscar);
  gravarPref({ ...pref, ativo: true });
}

export async function desativarAvisos(buscar: Buscar) {
  gravarPref({ ...lerPref(), ativo: false });
  const reg = await navigator.serviceWorker?.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await post(buscar, "cancelar", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

export async function testarAvisos(buscar: Buscar) {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) throw new Error("Este aparelho não está inscrito.");
  await post(buscar, "teste", { endpoint: sub.endpoint });
}

export async function estaInscrito(): Promise<boolean> {
  if (situacao() !== "ok" || Notification.permission !== "granted" || !lerPref().ativo) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

/**
 * Na abertura: quem já tinha dado a permissão passa a receber os avisos do
 * servidor sem precisar ativar de novo, e uma inscrição trocada pelo navegador
 * volta a ser conhecida. Devolve se este aparelho recebe avisos do servidor.
 */
export async function renovarInscricao(usuario: string, buscar: Buscar): Promise<boolean> {
  try {
    if (situacao() !== "ok" || Notification.permission !== "granted") return false;
    const pref = lerPref();
    if (!pref.ativo) return true; // desativado por escolha: não avisar de outro jeito
    await inscrever(pref, usuario, buscar);
    return true;
  } catch { return false; }
}

/** Sem push do servidor: aviso detalhado ao abrir o app, uma vez por dia. */
export async function avisarNoAparelho(dados: Parameters<typeof montarAviso>[0], usuario: string) {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const hoje = format(new Date(), "yyyy-MM-dd");
    if (localStorage.getItem("aviso_local") === hoje) return;
    const aviso = montarAviso(dados, hoje, { ...lerPref(), usuario });
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!aviso || !reg) return;
    localStorage.setItem("aviso_local", hoje);
    // `new Notification()` não funciona no Android; pelo service worker, sim.
    await reg.showNotification(aviso.titulo, { body: aviso.corpo, icon: "/icons/icon-192.png", tag: "vencimentos" });
  } catch { /* aviso é acessório */ }
}
