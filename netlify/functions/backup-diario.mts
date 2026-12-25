// Backup automático diário do banco.
//
// Gera o mesmo JSON do "Exportar backup" das Configurações e guarda no Netlify
// Blobs, com retenção. O formato idêntico é de propósito: restaurar passa
// pela mesma prévia e pela mesma rota do backup manual.
//
// O Netlify DB já tira snapshots próprios a cada publicação; isto aqui é o
// backup que VOCÊ controla — dá para listar, baixar e restaurar pelo app.
import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { getDatabase } from "@netlify/database";
import { montarBackup } from "../../src/server/dados.ts";

export const STORE_BACKUPS = "backups-despesas";
const MANTER_DIAS = 30;

export default async () => {
  const db = getDatabase();
  const pool = db.pool as unknown as { query(text: string): Promise<{ rows: Record<string, unknown>[] }> };
  const store = getStore(STORE_BACKUPS);

  const backup = await montarBackup(async (sql) => (await pool.query(sql)).rows, "backup-automatico");
  const chave = `backup-${new Date().toISOString().slice(0, 10)}.json`;
  await store.setJSON(chave, backup);

  // Retenção: mantém os últimos MANTER_DIAS e descarta o resto.
  const { blobs } = await store.list();
  const antigos = blobs
    .map(b => b.key)
    .filter(k => k.startsWith("backup-"))
    .sort()
    .slice(0, -MANTER_DIAS);
  for (const k of antigos) await store.delete(k);

  console.log(
    `[backup] ${chave} gravado — ${backup.expenses?.length} despesas, ` +
    `${backup.incomes?.length} entradas. ${antigos.length} antigo(s) removido(s).`,
  );
};

export const config: Config = {
  schedule: "@daily",
};
