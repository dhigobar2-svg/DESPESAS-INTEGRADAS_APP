// Exercita a API da Netlify contra um Postgres de verdade (PGlite, em memória).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { handleRequest, type DbPool } from "../../netlify/functions/api.mts";
import { enviarAvisos, hojeEmBrasilia, horaEmBrasilia, type Inscricao } from "./push.ts";
import { repoPostgres } from "./push-postgres.ts";

const pg = new PGlite();
const query = (t: string, p?: unknown[]) => pg.query(t, p as never) as never;
const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as DbPool;
const chamar = async (metodo: string, caminho: string, corpo?: unknown) => {
  const r = await handleRequest(pool, new Request(`https://x.test/api${caminho}`,
    { method: metodo, body: corpo ? JSON.stringify(corpo) : undefined }));
  return { status: r.status, corpo: await r.json() as Record<string, unknown> };
};
const FCM = "https://fcm.googleapis.com/fcm/send/abc";

test("inscrição, envio diário detalhado e limpeza de aparelho morto", async () => {
  const c1 = await chamar("GET", "/push/chave");
  assert.equal(c1.status, 200);
  assert.deepEqual(await chamar("GET", "/push/chave"), c1); // a chave é estável
  assert.equal((await chamar("POST", "/push/inscrever", { endpoint: "https://interno.local/x", p256dh: "a", auth: "b" })).status, 400);
  assert.equal((await chamar("POST", "/push/inscrever", { endpoint: FCM, p256dh: "a", auth: "b", usuario: "Ana", dias: 3 })).status, 200);

  await chamar("POST", "/sync", {
    responsibles: [{ id: "r1", name: "Ana" }],
    expenses: [{ id: "e1", category_id: "1", description: "Luz", date: "2026-12-01", due_date: "2026-12-23", value: 180.5, responsible_id: "r1", paid: 0 }],
  });
  const enviados: { i: Inscricao; corpo: string }[] = [];
  const repo = repoPostgres(pool);
  const enviar = async (i: Inscricao, corpo: string) => { enviados.push({ i, corpo }); };
  assert.equal(await enviarAvisos(repo, "2026-12-22", enviar), 1);
  assert.match(enviados[0].corpo, /Luz — R\$ 180,50, vence amanhã/);
  assert.equal(await enviarAvisos(repo, "2026-12-22", enviar), 0); // uma vez por dia

  // Falha passageira não consome o dia; 410 remove o aparelho.
  const falha = (statusCode: number) => async () => { throw Object.assign(new Error("x"), { statusCode }); };
  assert.equal(await enviarAvisos(repo, "2026-12-23", falha(500)), 0);
  assert.equal(await enviarAvisos(repo, "2026-12-23", enviar), 1);
  assert.equal(await enviarAvisos(repo, "2026-12-24", falha(410)), 0);
  assert.equal((await repo.listar()).length, 0);
});
test("renomear categoria mantém o vínculo das despesas", async () => {
  await chamar("POST", "/sync", { categories: [{ id: "1", name: "Comida", color: "#000" }] });
  const d = (await chamar("GET", "/data")).corpo as { expenses: { category_id: string }[] };
  assert.equal(d.expenses[0].category_id, "1");
});
test("fuso de Brasília", () => {
  assert.equal(hojeEmBrasilia(new Date("2026-12-23T01:00:00Z")), "2026-12-22");
  assert.equal(horaEmBrasilia(new Date("2026-12-22T11:00:00Z")), 8);
});
