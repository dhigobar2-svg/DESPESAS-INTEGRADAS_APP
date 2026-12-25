import { test } from "node:test";
import assert from "node:assert/strict";
import { abrir, comparar, lerArquivo, proteger, validarBackup, type Backup } from "./backup";

const b: Backup = { app: "despesas-integradas", version: 1, exported_at: "2026-12-20T10:00:00.000Z",
  expenses: [{ id: "a", description: "Pão de açúcar 🍞", date: "2026-12-01", due_date: "2026-12-01", value: 10, notes: null }, { id: "b", date: "2026-12-01", due_date: "2026-12-01", value: 5 }],
  categories: [{ id: "1", name: "Casa", color: "#111111" }] };

test("backup protegido: só abre com a senha, e alteração no arquivo é percebida", async () => {
  const texto = await proteger(b, "senha fictícia");
  assert.doesNotMatch(texto, /açúcar|Casa|expenses|2026/); // nada legível no arquivo
  const arq = lerArquivo(texto);
  assert.ok(arq.tipo === "protegido");
  assert.deepEqual(await abrir(arq.conteudo, "senha fictícia"), b);
  assert.equal(await abrir(arq.conteudo, "senha errada"), null);
  const dados = String(arq.conteudo.dados);
  assert.equal(await abrir({ ...arq.conteudo, dados: (dados[0] === "A" ? "B" : "A") + dados.slice(1) }, "senha fictícia"), null);
  assert.notEqual(texto, await proteger(b, "senha fictícia")); // sal novo a cada vez
});

test("arquivo errado é recusado com explicação; backup antigo sem senha continua aceito", () => {
  for (const t of ["", "oi", "[]", "{\"a\":1}", "null"]) assert.equal(lerArquivo(t).tipo, "invalido");
  assert.equal(lerArquivo(JSON.stringify(b)).tipo, "aberto");
  assert.ok(validarBackup(b).ok);
  const r = validarBackup({ ...b, expenses: [{ ...b.expenses![0], value: null }] });
  assert.ok(r.ok === false && /Despesa 1 \("Pão de açúcar 🍞"\): valor inválido/.test(r.erro));
});

test("prévia: conta o que volta, o que muda e o que sai", () => {
  const atual = { expenses: [{ id: "a", description: "Pão de açúcar 🍞", date: "2026-12-01", due_date: "2026-12-01", value: 10, updated_at: "x" }, { id: "b", date: "2026-12-01", due_date: "2026-12-01", value: 6 }, { id: "c" }], notes: [{ id: "n" }] };
  const c = Object.fromEntries(comparar(atual, b).map(x => [x.chave, x]));
  assert.deepEqual([c.expenses.backup, c.expenses.atual, c.expenses.voltam, c.expenses.mudam, c.expenses.saem], [2, 3, 0, 1, 1]);
  assert.equal(c.categories.voltam, 1);
  assert.deepEqual([c.notes.backup, c.notes.saem], [null, 0]); // lista ausente do arquivo
});
