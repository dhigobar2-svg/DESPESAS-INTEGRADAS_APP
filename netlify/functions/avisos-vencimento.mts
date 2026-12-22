// Aviso diário de contas vencidas e a vencer, para os aparelhos inscritos em
// Configurações → Notificações. Cada aviso leva o nome e o valor das contas.
import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { ensureSchema, type DbPool } from "./api.mts";
import { enviarAvisos, hojeEmBrasilia } from "../../src/server/push.ts";
import { repoPostgres } from "../../src/server/push-postgres.ts";

export default async () => {
  const pool = getDatabase().pool as unknown as DbPool;
  await ensureSchema(pool);
  const n = await enviarAvisos(repoPostgres(pool), hojeEmBrasilia());
  console.log(`[avisos] ${n} aparelho(s) avisado(s).`);
};

export const config: Config = {
  // 11h UTC = 8h em Brasília (sem horário de verão); 14h UTC é a segunda
  // tentativa — quem já recebeu no dia não recebe de novo.
  schedule: "0 11,14 * * *",
};
