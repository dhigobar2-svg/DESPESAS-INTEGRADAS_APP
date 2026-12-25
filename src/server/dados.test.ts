// Lixeira, transferência e restauração de backup, com dados fictícios, nos dois
// servidores: a função da Netlify sobre Postgres (PGlite) e o server.ts (SQLite).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { handleRequest, type DbPool } from "../../netlify/functions/api.mts";
import { SCHEMA } from "../../netlify/database/schema.mjs";

type Corpo = Record<string, any>;
type Chamar = (metodo: string, caminho: string, corpo?: unknown) => Promise<{ status: number; corpo: Corpo }>;
const HOJE = "2026-12-22";
const desp = (id: string, p: Corpo = {}) => ({ id, category_id: "1", description: id, date: HOJE, due_date: HOJE, value: 10.5, responsible_id: "r1", paid: 0, updated_at: "2026-12-01T10:00:00.000Z", ...p });

const pg = new PGlite();
const query = (t: string, p?: unknown[]) => pg.query(t, p as never) as never;
const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as DbPool;
const noPostgres: Chamar = async (method, caminho, corpo) => {
  const r = await handleRequest(pool, new Request(`https://x.test/api${caminho}`, { method, body: corpo ? JSON.stringify(corpo) : undefined }));
  return { status: r.status, corpo: await r.json() as Corpo };
};

const pasta = mkdtempSync(join(tmpdir(), "despesas-teste-"));
const PORTA = 4900 + Math.floor(Math.random() * 90);
const servidor = spawn("node_modules/.bin/tsx", ["server.ts"], { env: { ...process.env, APP_PASSWORD: "", NODE_ENV: "production", PORT: String(PORTA), DATABASE_PATH: join(pasta, "t.db") }, stdio: "ignore", detached: true });
after(() => { try { process.kill(-servidor.pid!); } catch { /* já saiu */ } rmSync(pasta, { recursive: true, force: true }); });
const noSqlite: Chamar = async (method, caminho, corpo) => {
  const r = await fetch(`http://localhost:${PORTA}/api${caminho}`, { method, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: await r.json() as Corpo };
};
const subiu = (async () => {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`http://localhost:${PORTA}/health`)).ok) return; } catch { /* ainda subindo */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error("server.ts não subiu");
})();

const ordenar = (d: Corpo) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== "meta")
  .map(([k, v]) => [k, Array.isArray(v) ? [...v].sort((a, b) => a.id.localeCompare(b.id)) : v]));

for (const [nome, chamar, pronto] of [["Postgres", noPostgres, Promise.resolve()], ["SQLite", noSqlite, subiu]] as const) {
  const dados = async () => (await chamar("GET", "/data")).corpo;
  const lixeira = async () => (await chamar("GET", "/lixeira")).corpo.itens as Corpo[];
  const excluir = (t: string, id: string, c: Corpo = {}) => chamar("POST", `/delete/${t}/${id}`, { por: "Ana", ...c });

  test(`${nome}: excluir manda para a lixeira e restaurar devolve igual`, async () => {
    await pronto;
    await chamar("POST", "/sync", {
      responsibles: [{ id: "r1", name: "Ana" }, { id: "r2", name: "Bruno" }],
      expenses: [desp("luz", { value: 180.5, notes: "conta de casa" }), desp("agua"), desp("tv", { responsible_id: "r2" })],
      incomes: [{ id: "sal", description: "Salário", value: 5000, date: HOJE, type: "salario", responsible_id: "r1", recurring: 0 }],
      notes: [{ id: "n1", title: "Lista", content: "arroz", updated_at: "2026-12-01T10:00:00.000Z" }],
    });
    const antes = ordenar(await dados());
    for (const [t, id] of [["expenses", "luz"], ["incomes", "sal"], ["notes", "n1"]]) assert.equal((await excluir(t, id)).status, 200);
    let d = await dados();
    assert.deepEqual([d.expenses.length, d.incomes.length, d.notes.length], [2, 0, 0]);
    const itens = await lixeira();
    assert.deepEqual(itens.map(i => i.id).sort(), ["luz", "n1", "sal"]);
    assert.ok(itens.every(i => i.excluido_por === "Ana" && !i.restaurado_em));

    for (const i of itens) assert.equal((await chamar("POST", "/lixeira/restaurar", { tabela: i.tabela, id: i.id, por: "Bruno" })).status, 200);
    d = await dados();
    assert.deepEqual(ordenar(d), antes); // idêntico, inclusive data de criação
    assert.ok((await lixeira()).every(i => i.restaurado_em && i.restaurado_por === "Bruno")); // fica registrado
    assert.equal((await chamar("POST", "/lixeira/restaurar", { tabela: "expenses", id: "luz" })).status, 409);
  });

  test(`${nome}: desfazer pelo sync, linha que só existia no aparelho e repetição do pedido`, async () => {
    await excluir("expenses", "agua");
    await chamar("POST", "/sync", { expenses: [desp("agua", { updated_at: new Date().toISOString() })] });
    assert.ok((await lixeira()).find(i => i.id === "agua")!.restaurado_em);
    await excluir("expenses", "offline", { dados: { ...desp("offline"), intruso: 1 } });
    await excluir("expenses", "offline"); // o mesmo pedido de novo não apaga a cópia
    assert.equal((await lixeira()).find(i => i.id === "offline")!.dados.description, "offline");
    assert.equal((await chamar("POST", "/lixeira/restaurar", { tabela: "expenses", id: "offline" })).status, 200);
    assert.equal((await dados()).expenses.find((e: Corpo) => e.id === "offline").value, 10.5);
  });

  test(`${nome}: cadastro em uso exige transferência, e restaurar desfaz a transferência`, async () => {
    await chamar("POST", "/sync", {
      categories: [{ id: "c1", name: "Pets", color: "#111111" }, { id: "c2", name: "Casa", color: "#222222" }],
      expenses: [desp("racao", { category_id: "c1" }), desp("sofa", { category_id: "c2" })],
      recurring: [{ id: "rec", category_id: "c1", description: "Banho", value: 80, responsible_id: "r2", day_of_month: 5, active: 1 }],
      budgets: [{ id: "b1", category_id: "c1", month: "2026-12", limit_value: 100 }, { id: "b2", category_id: "c2", month: "2026-12", limit_value: 900 }, { id: "b3", category_id: "c1", month: "2027-01", limit_value: 100 }],
      recurringIncomes: [{ id: "ri", description: "Aluguel", value: 900, type: "outro", responsible_id: "r2", day_of_month: 5, active: 1 }],
    });
    const r = await excluir("categories", "c1");
    assert.equal(r.status, 409);
    assert.deepEqual(r.corpo.usos, { expenses: 1, recurring_expenses: 1, budgets: 2 });
    assert.ok((await dados()).categories.some((c: Corpo) => c.id === "c1"));
    for (const destino of ["c1", "nao-existe"]) assert.equal((await excluir("categories", "c1", { transferir_para: destino })).status, 400);

    assert.equal((await excluir("categories", "c1", { transferir_para: "c2" })).status, 200);
    let d = await dados();
    assert.ok(!d.categories.some((c: Corpo) => c.id === "c1"));
    for (const t of ["expenses", "recurring", "budgets"]) assert.ok(d[t].every((l: Corpo) => l.category_id && l.category_id !== "c1"), t); // nenhum órfão
    assert.deepEqual(d.budgets.map((b: Corpo) => [b.id, b.category_id, b.limit_value]).sort(), [["b2", "c2", 900], ["b3", "c2", 100]]);

    await chamar("POST", "/lixeira/restaurar", { tabela: "categories", id: "c1" });
    d = await dados();
    const cat = (l: Corpo[], id: string) => l.find(x => x.id === id)!.category_id;
    assert.deepEqual([cat(d.expenses, "racao"), cat(d.expenses, "sofa"), cat(d.recurring, "rec"), cat(d.budgets, "b3")], ["c1", "c2", "c1", "c1"]);

    // Responsável usado só em recorrência também é protegido.
    await chamar("POST", "/sync", { expenses: [desp("tv", { updated_at: new Date().toISOString() })] });
    assert.deepEqual((await excluir("responsibles", "r2")).corpo.usos, { recurring_expenses: 1, recurring_incomes: 1 });
    assert.equal((await excluir("income_types", "salario")).status, 409);
  });

  test(`${nome}: despesa restaurada depois que a categoria saiu não fica órfã`, async () => {
    await excluir("expenses", "racao");
    await excluir("categories", "c1", { transferir_para: "c2" });
    await chamar("POST", "/lixeira/restaurar", { tabela: "expenses", id: "racao" });
    assert.equal((await dados()).expenses.find((e: Corpo) => e.id === "racao").category_id, "c2"); // segue a transferência
    await chamar("POST", "/sync", { categories: [{ id: "c9", name: "Curso", color: "#333333" }], expenses: [desp("aula", { category_id: "c9" })] });
    await excluir("expenses", "aula");
    await excluir("categories", "c9");
    await chamar("POST", "/lixeira/restaurar", { tabela: "expenses", id: "aula" });
    const d = await dados();
    assert.equal(d.expenses.find((e: Corpo) => e.id === "aula").category_id, "c9"); // a categoria volta junto
    assert.ok(d.categories.some((c: Corpo) => c.id === "c9"));
  });

  test(`${nome}: backup inválido ou com falha no meio não altera nada`, async () => {
    const antes = ordenar(await dados());
    const { meta: _m, ...listas } = await dados();
    const bom = { app: "despesas-integradas", version: 1, exported_at: "2026-12-20T10:00:00.000Z", ...listas };
    const ruins: [Corpo, number][] = [
      [{ ...bom, app: "outro" }, 400], [{ ...bom, expenses: undefined }, 400], [{ ...bom, exported_at: "ontem" }, 400],
      [{ ...bom, expenses: [desp("x", { value: "dez" })] }, 400], [{ ...bom, expenses: [desp("x"), desp("x")] }, 400], [{ ...bom, version: 99 }, 400],
      // Passa na conferência e quebra no banco, depois de tudo já ter sido apagado na transação.
      [{ ...bom, expenses: [desp("novo")], recurringIncomes: [{ id: "z", description: "z", value: 1, day_of_month: 1, interval_n: { a: 1 } }] }, 500],
    ];
    for (const [backup, status] of ruins) {
      const r = await chamar("POST", "/restaurar", { backup, modo: "substituir" });
      assert.equal(r.status, status, r.corpo.error);
      assert.ok(r.corpo.error);
    }
    assert.equal((await chamar("POST", "/restaurar", { backup: bom, modo: "apagar" })).status, 400);
    assert.deepEqual(ordenar(await dados()), antes);
    assert.equal((await chamar("GET", "/copias")).corpo.copias.length, 0);
  });

  test(`${nome}: restaurar substitui, guarda o estado anterior e a volta é exata`, async () => {
    const antes = ordenar(await dados());
    const backup = { app: "despesas-integradas", version: 1, exported_at: "2026-12-20T10:00:00.000Z", profile: { name: "Família Teste" },
      categories: [{ id: "k", name: "Única", color: "#000000" }], responsibles: [{ id: "r1", name: "Ana" }],
      expenses: [desp("antiga", { category_id: "k" }), desp("solta", { category_id: "sumiu", responsible_id: "" })], incomes: [], budgets: [] };
    assert.equal((await chamar("POST", "/restaurar", { backup, modo: "substituir", por: "Ana" })).status, 200);
    let d = await dados();
    assert.deepEqual(d.expenses.map((e: Corpo) => [e.id, e.category_id]).sort(), [["antiga", "k"], ["solta", null]]);
    assert.deepEqual([d.categories.length, d.incomes.length, d.profile.name], [1, 0, "Família Teste"]);
    assert.deepEqual(ordenar(d).notes, antes.notes); // lista ausente do arquivo não é mexida

    const { copias } = (await chamar("GET", "/copias")).corpo;
    assert.deepEqual([copias.length, copias[0].por, copias[0].backup_de], [1, "Ana", backup.exported_at]);
    const anterior = (await chamar("GET", `/copias/${copias[0].id}`)).corpo;
    assert.equal((await chamar("POST", "/restaurar", { backup: anterior, modo: "substituir" })).status, 200);
    assert.deepEqual(ordenar(await dados()), antes);

    // Juntar traz o que falta e não tira nada.
    assert.equal((await chamar("POST", "/restaurar", { backup, modo: "juntar" })).status, 200);
    d = await dados();
    assert.equal(d.expenses.length, (antes.expenses as unknown[]).length + 2);
    for (let i = 0; i < 6; i++) await chamar("POST", "/restaurar", { backup, modo: "juntar" });
    assert.equal((await chamar("GET", "/copias")).corpo.copias.length, 5);
  });

  test(`${nome}: sync recusa o inválido, grava o resto e respeita dado antigo`, async () => {
    const ok = desp("valida", { value: 20 });
    const r = await chamar("POST", "/sync", { expenses: [ok, desp("zero", { value: 0 }), desp("semcat", { category_id: "" }),
      desp("semresp", { responsible_id: null }), desp("dataruim", { due_date: "2026-02-31" }), desp("semnome", { description: " " }),
      desp("parc", { installment_id: "g", installment_no: 5, installment_total: 3 })],
      incomes: [{ id: "ruim", description: "x", value: -1, date: HOJE, type: "salario" }, { id: "boa", description: "x", value: 1, date: HOJE, type: "salario" }],
      recurring: [{ id: "recruim", category_id: "1", responsible_id: "r1", description: "x", value: 5, day_of_month: 40, active: 1, frequency: "daily", interval_n: 1 }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.recusadas.map((x: Corpo) => x.id).sort(), ["dataruim", "parc", "recruim", "ruim", "semcat", "semnome", "semresp", "zero"]);
    assert.equal(r.corpo.recusadas.find((x: Corpo) => x.id === "recruim").motivos.length, 2);
    let d = await dados();
    const tem = (id: string) => [...d.expenses, ...d.incomes, ...d.recurring].some((e: Corpo) => e.id === id);
    assert.ok(tem("valida") && tem("boa"));
    assert.ok(!["zero", "semcat", "semresp", "dataruim", "semnome", "parc", "ruim", "recruim"].some(tem));

    // Dado de antes desta regra, incompleto: marcar como paga e desfazer uma exclusão seguem funcionando.
    const { meta: _m, ...tudo } = d;
    const antigas = { ...tudo, expenses: [...d.expenses, desp("legada", { category_id: null, responsible_id: null })],
      recurring: [...d.recurring, { id: "RV", category_id: null, responsible_id: "r1", description: "Velha", value: 5, day_of_month: 3, active: 1 }] };
    const voltou = await chamar("POST", "/restaurar", { modo: "substituir", por: "Ana", backup: { app: "despesas-integradas", version: 1, exported_at: new Date().toISOString(), ...antigas } });
    assert.deepEqual([voltou.status, voltou.corpo.error], [200, undefined]);
    const agora = () => new Date(Date.now() + 1000).toISOString();
    const envia = async (e: Corpo) => (await chamar("POST", "/sync", { expenses: [e] })).corpo.recusadas.length;
    assert.equal(await envia(desp("legada", { category_id: null, responsible_id: "", paid: 1, updated_at: agora() })), 0);
    assert.equal(await envia(desp("legada", { category_id: null, responsible_id: null, value: 0, updated_at: agora() })), 1);
    assert.equal(await envia(desp("rec_RV_2026-12", { category_id: null, recurring_id: "RV", description: "Velha" })), 0);
    await excluir("expenses", "legada");
    assert.equal(await envia(desp("legada", { category_id: null, responsible_id: null, updated_at: agora() })), 0);
    d = await dados();
    assert.equal(d.expenses.find((e: Corpo) => e.id === "legada").value, 10.5);
  });

  test(`${nome}: lançada sem internet em categoria que outro aparelho excluiu`, async () => {
    await chamar("POST", "/sync", { categories: [{ id: "va", name: "Vai", color: "#111111" }, { id: "so", name: "Sozinha", color: "#111111" }], expenses: [desp("naVai", { category_id: "va" })] });
    await excluir("categories", "va", { transferir_para: "1" });
    await excluir("categories", "so");
    const r = await chamar("POST", "/sync", { expenses: [desp("tarde1", { category_id: "va" }), desp("tarde2", { category_id: "so" })] });
    assert.deepEqual([r.status, r.corpo.recusadas], [200, []]);
    const d = await dados(), cat = (id: string) => d.expenses.find((e: Corpo) => e.id === id).category_id;
    assert.deepEqual([cat("tarde1"), cat("tarde2")], ["1", "so"]); // segue a transferência; traz o cadastro de volta
  });
}

test("Postgres: categoria padrão excluída não volta quando a função reinicia; prazo da lixeira vale", async () => {
  await noPostgres("POST", "/delete/categories/3");
  for (const s of SCHEMA) await pg.query(s);
  assert.ok(!(await noPostgres("GET", "/data")).corpo.categories.some((c: Corpo) => c.id === "3"));
  await pg.query("UPDATE lixeira SET excluido_em = '2020-01-01T00:00:00.000Z' WHERE item_id = '3'");
  assert.ok(!(await noPostgres("GET", "/lixeira")).corpo.itens.some((i: Corpo) => i.id === "3"));
});
