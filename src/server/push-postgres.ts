// Acesso ao Postgres (Netlify DB) para as notificações.
import type { RepoPush } from "./push.ts";

interface Pool { query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

export function repoPostgres(p: Pool): RepoPush {
  const q = async (sql: string, params?: unknown[]) => (await p.query(sql, params)).rows as never;
  return {
    async lerConfig(k) { return (await p.query("SELECT value FROM app_config WHERE key = $1", [k])).rows[0]?.value as string | undefined; },
    async criarConfig(k, v) { await p.query("INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [k, v]); },
    listar: () => q("SELECT * FROM push_subscriptions"),
    async salvar(i) {
      await p.query(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, usuario, escopo, dias) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
           usuario = EXCLUDED.usuario, escopo = EXCLUDED.escopo, dias = EXCLUDED.dias`,
        [i.endpoint, i.p256dh, i.auth, i.usuario ?? null, i.escopo, i.dias]);
    },
    async remover(e) { await p.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [e]); },
    async reservarEnvio(e, dia) {
      const r = await p.query(
        `UPDATE push_subscriptions SET ultimo_envio = $2
         WHERE endpoint = $1 AND (ultimo_envio IS NULL OR ultimo_envio < $2) RETURNING endpoint`, [e, dia]);
      return r.rows.length > 0;
    },
    async liberarEnvio(e) { await p.query("UPDATE push_subscriptions SET ultimo_envio = NULL WHERE endpoint = $1", [e]); },
    async dados() {
      const [expenses, recurring, recurringSkips, responsibles] = await Promise.all([
        q("SELECT * FROM expenses WHERE paid = 0 OR recurring_id IS NOT NULL"),
        q("SELECT * FROM recurring_expenses"),
        q("SELECT * FROM recurring_skips"),
        q("SELECT id, name FROM responsibles"),
      ]);
      return { expenses, recurring, recurringSkips, responsibles };
    },
  };
}
