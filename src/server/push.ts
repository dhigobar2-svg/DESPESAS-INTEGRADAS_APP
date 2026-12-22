// Notificações com o app fechado (Web Push). Regras comuns aos dois backends;
// cada um só fornece o acesso ao seu banco (RepoPush).
import * as webpush from "web-push";
import type { Expense, RecurringExpense, RecurringSkip, Responsible } from "../types";
import { montarAviso } from "../lib/avisos.ts";

export interface Inscricao {
  endpoint: string; p256dh: string; auth: string;
  usuario?: string | null; escopo: "todas" | "minhas"; dias: number;
  ultimo_envio?: string | null;
}

export interface RepoPush {
  lerConfig(chave: string): Promise<string | undefined>;
  /** Grava só se ainda não existir (duas instâncias podem gerar ao mesmo tempo). */
  criarConfig(chave: string, valor: string): Promise<void>;
  listar(): Promise<Inscricao[]>;
  salvar(i: Inscricao): Promise<void>;
  remover(endpoint: string): Promise<void>;
  /** Marca o dia como enviado; false = já tinha sido. */
  reservarEnvio(endpoint: string, dia: string): Promise<boolean>;
  liberarEnvio(endpoint: string): Promise<void>;
  dados(): Promise<{
    expenses: Expense[]; recurring: RecurringExpense[];
    recurringSkips: RecurringSkip[]; responsibles: Responsible[];
  }>;
}

export type Enviar = (i: Inscricao, corpo: string, vapid: { publicKey: string; privateKey: string }) => Promise<unknown>;

const FUSO = "America/Sao_Paulo";
export const hojeEmBrasilia = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(d);
export const horaEmBrasilia = (d = new Date()) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: FUSO, hour: "2-digit", hourCycle: "h23" }).format(d));

/** Par de chaves do servidor, gerado uma única vez e guardado no banco. */
async function chaves(repo: RepoPush): Promise<{ publicKey: string; privateKey: string }> {
  let v = await repo.lerConfig("vapid");
  if (!v) {
    await repo.criarConfig("vapid", JSON.stringify(webpush.generateVAPIDKeys()));
    v = await repo.lerConfig("vapid");
  }
  return JSON.parse(v!);
}

const enviarReal: Enviar = (i, corpo, vapid) => webpush.sendNotification(
  { endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, corpo,
  {
    vapidDetails: { subject: contato(), ...vapid },
    TTL: 12 * 3600, urgency: "high", timeout: 10_000,
  });

// O padrão exige um contato (URL https ou mailto). Usa o endereço do site.
const contato = () => {
  const u = process.env.URL ?? "";
  return u.startsWith("http") && !u.includes("localhost") ? u.replace(/^http:/, "https:") : "https://www.netlify.com";
};

// O endereço de entrega vem do aparelho: só aceita os serviços de push dos
// navegadores, para o servidor não ser usado para chamar endereços quaisquer.
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
function endpointValido(e: unknown): e is string {
  if (typeof e !== "string" || e.length > 2000) return false;
  try { const u = new URL(e); return u.protocol === "https:" && !u.port && HOSTS.some(h => h.test(u.hostname)); }
  catch { return false; }
}

async function entregar(repo: RepoPush, i: Inscricao, corpo: string, enviar: Enviar): Promise<boolean> {
  try {
    await enviar(i, corpo, await chaves(repo));
    return true;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    // 404/410: o aparelho desinstalou o app ou revogou a permissão.
    if (status === 404 || status === 410) await repo.remover(i.endpoint);
    else console.warn("[avisos] entrega falhou:", status ?? (err as Error).message);
    return false;
  }
}

const carga = (a: { titulo: string; corpo: string }) =>
  JSON.stringify({ ...a, url: "/?tela=expenses&ver=vencimentos" });

/** Envio diário: um aviso por aparelho, com o nome e o valor de cada conta. */
export async function enviarAvisos(repo: RepoPush, hoje: string, enviar: Enviar = enviarReal): Promise<number> {
  const pendentes = (await repo.listar()).filter(i => !i.ultimo_envio || i.ultimo_envio < hoje);
  if (!pendentes.length) return 0;
  const dados = await repo.dados();
  const r = await Promise.all(pendentes.map(async i => {
    const aviso = montarAviso(dados, hoje, { dias: i.dias, escopo: i.escopo, usuario: i.usuario ?? undefined });
    if (!aviso || !(await repo.reservarEnvio(i.endpoint, hoje))) return false;
    const ok = await entregar(repo, i, carga(aviso), enviar);
    if (!ok) await repo.liberarEnvio(i.endpoint);
    return ok;
  }));
  return r.filter(Boolean).length;
}

type Resposta = { status: number; corpo: unknown };
const ok = (corpo: unknown): Resposta => ({ status: 200, corpo });
const erro = (status: number, error: string): Resposta => ({ status, corpo: { error } });

/** Rotas /api/push/* — já depois da checagem de senha de cada backend. */
export async function rotaPush(
  repo: RepoPush, metodo: string, acao: string, corpo: Record<string, unknown>, enviar: Enviar = enviarReal,
): Promise<Resposta> {
  if (metodo === "GET" && acao === "chave") return ok({ chave: (await chaves(repo)).publicKey });
  if (metodo !== "POST") return erro(404, "Rota não encontrada.");
  if (!endpointValido(corpo.endpoint)) return erro(400, "Inscrição inválida.");
  const endpoint = corpo.endpoint;

  if (acao === "cancelar") { await repo.remover(endpoint); return ok({ success: true }); }

  if (acao === "inscrever") {
    const { p256dh, auth } = corpo;
    if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
      return erro(400, "Inscrição inválida.");
    }
    await repo.salvar({
      endpoint, p256dh, auth,
      usuario: typeof corpo.usuario === "string" && corpo.usuario ? corpo.usuario.slice(0, 100) : null,
      escopo:  corpo.escopo === "minhas" ? "minhas" : "todas",
      dias:    Math.min(30, Math.max(0, Math.trunc(Number(corpo.dias ?? 3)) || 0)),
    });
    return ok({ success: true });
  }

  if (acao === "teste") {
    const i = (await repo.listar()).find(x => x.endpoint === endpoint);
    if (!i) return erro(404, "Este aparelho não está inscrito.");
    const aviso = montarAviso(await repo.dados(), hojeEmBrasilia(),
      { dias: i.dias, escopo: i.escopo, usuario: i.usuario ?? undefined })
      ?? { titulo: "Tudo em dia!", corpo: `Nenhuma conta vencida ou vencendo em ${i.dias} dia(s).` };
    return await entregar(repo, i, carga(aviso), enviar)
      ? ok({ success: true }) : erro(502, "O serviço de notificações recusou o envio. Desative e ative de novo.");
  }
  return erro(404, "Rota não encontrada.");
}
