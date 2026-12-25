// Contas dos indicadores, exportação e menu, com dados fictícios e data fixa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { Budget, Expense, Income, RecurringExpense, RecurringIncome } from "../types";
import { centavos, formatarReais, formatCurrency } from "./utils";
import { calcularPainel, explicarCartao, explicarInicio, explicarSecao, resumoDoMes, resumoInicio, type Dados, type InicioId } from "./indicadores";
import { CARTOES, SECOES, periodo, periodoAnterior, type CartaoId, type SecaoId } from "./painel";
import { gerarCSV, nomeArquivo, rotuloPeriodo, textoWhatsApp } from "./exportar";
import { TELAS, ehTela, tituloTela } from "./menu";

const HOJE = "2026-12-22";
const desp = (p: Partial<Expense>): Expense => ({ id: "x", category_id: "c1", description: "Conta", date: HOJE, due_date: HOJE, value: 10, responsible_id: "r1", paid: 0, ...p });
const ent  = (p: Partial<Income>): Income => ({ id: "e", description: "Salário", value: 100, date: HOJE, type: "t", responsible_id: "r1", ...p } as Income);
const recor = (p: Partial<RecurringExpense>): RecurringExpense => ({ id: "t", category_id: "c1", description: "Aluguel", value: 1500, responsible_id: "r1", day_of_month: 5, active: 1, start_date: "2026-12-05", ...p });

const DADOS: Dados = {
  expenses: [
    desp({ id: "a", value: 812.3, due_date: "2026-12-12", paid: 1 }),
    desp({ id: "b", value: 180.5, due_date: "2026-12-24", description: "Luz", category_id: "c2" }),
    desp({ id: "velha", value: 450, due_date: "2026-08-10", description: "Condomínio" }),
    desp({ id: "rec_t_2026-12", value: 1500, due_date: "2026-12-05", paid: 1, recurring_id: "t", description: "Aluguel" }),
    desp({ id: "p1", value: 250, due_date: "2026-12-15", paid: 1, installment_id: "g", installment_no: 1, installment_total: 3, description: "TV" }),
    desp({ id: "p2", value: 250, due_date: "2027-01-15", installment_id: "g", installment_no: 2, installment_total: 3, description: "TV" }),
    desp({ id: "p3", value: 250, due_date: "2027-02-15", installment_id: "g", installment_no: 3, installment_total: 3, description: "TV" }),
  ],
  recurring: [recor({}), recor({ id: "ipva", description: "IPVA", value: 1200, frequency: "yearly", interval_n: 1, day_of_month: 20, start_date: "2027-03-20" })],
  recurringSkips: [],
  incomes: [ent({ id: "i1", value: 5600, date: "2026-12-02" }), ent({ id: "i2", value: 3000, date: "2026-12-30", description: "Bônus" })],
  recurringIncomes: [{ id: "ri", description: "Aluguel sala", value: 900, type: "t", responsible_id: "r1", day_of_month: 28, active: 1, start_date: "2026-12-28" } as RecurringIncome],
};
const BUDGETS: Budget[] = [{ id: "o1", category_id: "c1", month: "2026-12", limit_value: 3000 }, { id: "o2", category_id: "c3", month: "2026-12", limit_value: 500 }];
const cats = [{ id: "c1", name: "Casa", color: "#111111" }, { id: "c2", name: "Contas", color: "#222222" }, { id: "c3", name: "Lazer", color: "#333333" }];
const resps = [{ id: "r1", name: "Ana" }];
const painel = (extra: Partial<Parameters<typeof calcularPainel>[0]> = {}) => {
  const ancora = new Date(2026, 11, 1), p = periodo("month", ancora, "", "");
  return calcularPainel({ ...DADOS, categories: cats, responsibles: resps, budgets: BUDGETS, modo: "month", ancora, p,
    anterior: periodoAnterior("month", ancora, p), filtros: { categorias: [], responsaveis: [] }, hoje: HOJE, ...extra });
};

test("moeda: nunca existe zero negativo e o sinal tem um padrão só", () => {
  for (const v of [-0, 0.3 - (0.1 + 0.2), -0.004, 0, NaN, undefined as unknown as number]) {
    assert.equal(formatCurrency(v), "0,00");
    assert.equal(formatarReais(v), "R$ 0,00");
    assert.equal(formatarReais(v, true), "R$ 0,00");
    assert.ok(Object.is(centavos(v), 0));
  }
  assert.equal(formatarReais(-1234.5), "-R$ 1.234,50");
  assert.equal(formatarReais(10, true), "+R$ 10,00");
});

test("início: total, pendente, saldo atual e previsto", () => {
  const r = resumoInicio(DADOS, HOJE);
  assert.equal(r.total, 2742.8);           // 812,30 + 180,50 + 1500 + 250
  assert.equal(r.pago, 2562.3);
  assert.equal(r.pendente, 630.5);         // Luz + Condomínio atrasado de agosto
  assert.equal(r.recebido, 5600);
  assert.equal(r.aReceber, 3900);          // Bônus + aluguel da sala, que se repete
  assert.equal(r.saldoAtual, 3037.7);
  assert.equal(r.previsto, 6757.2);
  assert.deepEqual(r.vencidas.map(e => e.id), ["velha"]);
  assert.equal(r.totalVencidas, 450);
  assert.equal(r.em7dias, 1);
  assert.equal(r.aVencer, 3);              // Luz, TV de janeiro e aluguel de janeiro
  assert.equal(r.recorrenteMes, 1600);     // 1500 + 1200/12
});

test("início, Entradas e Visão Geral mostram o mesmo número", () => {
  const r = resumoInicio(DADOS, HOJE), m = resumoDoMes(DADOS, "2026-12", HOJE), v = painel();
  assert.deepEqual([v.saidas, v.pago, v.aberto, v.recebido, v.aReceber, v.saldoAtual, v.saldo],
    [r.total, r.pago, r.aberto, r.recebido, r.aReceber, r.saldoAtual, r.previsto]);
  assert.deepEqual([m.total, m.saldoAtual, m.previsto], [r.total, r.saldoAtual, r.previsto]);
  const jan = resumoDoMes(DADOS, "2027-01", HOJE); // mês futuro: parcela + aluguel previstos
  assert.deepEqual([jan.total, jan.entradas, jan.previsto], [1750, 900, -850]);
});

test("visão geral: partes fecham com o total", () => {
  const v = painel();
  assert.equal(centavos(v.pago + v.vencidasP + v.aVencer), v.saidas);
  assert.equal(centavos(v.porCat.reduce((s, c) => s + c.value, 0)), v.saidas);
  assert.equal(centavos(v.porResp.reduce((s, c) => s + c.value, 0)), v.saidas);
  assert.equal(v.fixas, 1500);
  assert.equal(v.maior[0].description, "Aluguel");
  assert.equal(v.diasMedia, 22);
  assert.equal(v.media, 116.47);           // 2562,30 / 22 dias
  assert.equal(v.totalParcelas, 500);
  assert.deepEqual(v.parceladas.map(g => [g.pagas, g.total, g.fim]), [[1, 3, "2027-02-15"]]);
});

test("orçamento sem gasto mostra zero, e não menos zero", () => {
  const [casa, lazer] = painel().orcamentos;
  assert.deepEqual([casa.gasto, casa.resta], [2562.3, 437.7]);
  assert.equal(formatarReais(lazer.gasto), "R$ 0,00");
  // Gasto igual ao limite, com valores que sobram no ponto flutuante.
  const quebrado = painel({ expenses: [0.1, 0.2].map((value, i) => desp({ id: `q${i}`, value })), budgets: [{ id: "o", category_id: "c1", month: "2026-12", limit_value: 0.3 }] });
  assert.equal(formatarReais(quebrado.orcamentos[0].resta), "R$ 0,00");
  const pagoTudo = painel({ expenses: [0.1, 0.2, 0.3].map((value, i) => desp({ id: `q${i}`, value, paid: 1 })), recurring: [], incomes: [ent({ value: 0.6, date: "2026-12-01" })], recurringIncomes: [] });
  for (const v of [pagoTudo.aberto, pagoTudo.aVencer, pagoTudo.saldoAtual, pagoTudo.saldo]) assert.equal(formatarReais(v), "R$ 0,00");
});

test("projeção: começa no mês que vem e soma recorrentes, parcelas e avulsas", () => {
  const p = painel().projecao;
  assert.deepEqual(p.map(m => m.mes), ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
  assert.deepEqual(p.slice(0, 3).map(m => [m.value, m.parcelas, m.recorrentes, m.avulsas]),
    [[1750, 250, 1500, 0], [1750, 250, 1500, 0], [2700, 0, 2700, 0]]); // março: aluguel + IPVA
});

test("todo indicador tem período, itens incluídos e critério, sem travessão", () => {
  const p = periodo("month", new Date(2026, 11, 1), "", "");
  const inicio: InicioId[] = ["total", "pendente", "entradas", "saldo", "breve", "recorrente", "vencidas"];
  const todas = [...inicio.map(i => explicarInicio(i, HOJE)), ...(Object.keys(CARTOES) as CartaoId[]).map(i => explicarCartao(i, p, HOJE)),
    ...(Object.keys(SECOES) as SecaoId[]).map(i => explicarSecao(i, p, HOJE, "2026-12"))];
  for (const e of todas) for (const t of [e.titulo, e.periodo, e.inclui, e.conta]) {
    assert.ok(t.length > 3, e.titulo);
    assert.doesNotMatch(t, /[—–−]|undefined|NaN/, e.titulo);
  }
  assert.match(explicarInicio("breve", HOJE).periodo, /29\/12\/2026.*31\/01\/2027/);
  assert.match(explicarSecao("projecao", p, HOJE, "2026-12").periodo, /jan\/2027 a jun\/2027/);
});

test("exportação: nome do arquivo e período", () => {
  const mesAtual = "2026-12";
  assert.equal(nomeArquivo("relatorio", { mes: "2027-03", mesAtual }, "pdf"), "relatorio-marco-2027.pdf");
  assert.equal(nomeArquivo("despesas", { de: "2026-12-01", ate: "2026-12-15", mesAtual }, "csv"), "despesas-01-12-2026-a-15-12-2026.csv");
  assert.equal(nomeArquivo("despesas", { mesAtual }, "csv"), "despesas-todas-as-datas.csv");
  assert.equal(rotuloPeriodo({ mes: "2026-12", mesAtual }), "dezembro de 2026, com atrasadas de meses anteriores");
  assert.equal(rotuloPeriodo({ de: "2026-12-01", mesAtual }), "A partir de 01/12/2026");
});

test("exportação: planilha segura e texto igual ao da prévia", () => {
  const lista = [desp({ description: "Mercado; feira \"boa\"", value: 1234.5, paid: 1 }), desp({ id: "y", description: "=SOMA(A1)", notes: "duas\nlinhas", category_id: "" })];
  const [, l1, l2, l3] = gerarCSV(lista, cats, resps).split("\n");
  assert.equal(l1, "22/12/2026;\"Mercado; feira \"\"boa\"\"\";Casa;1234,50;Ana;Pago;");
  assert.equal(`${l2}\n${l3}`, "22/12/2026;'=SOMA(A1);;10,00;Ana;Pendente;\"duas\nlinhas\"");
  const t = textoWhatsApp(lista, cats, "dezembro de 2026");
  assert.match(t, /Período: dezembro de 2026/);
  assert.match(t, /\*Total: R\$ 1\.244,50\* em 2 itens$/);
});

test("menu: sempre os mesmos cinco itens, cada um com a sua tela", () => {
  assert.deepEqual(TELAS.map(t => t.titulo), ["Visão Geral", "Minhas Despesas", "Entradas / Receitas", "Bloco de Notas", "Configurações"]);
  assert.ok(ehTela("notes") && !ehTela("dividir") && !ehTela(null) && !ehTela("menu"));
  assert.equal(tituloTela("menu"), "Despesas Integradas");
  const app = readFileSync("src/App.tsx", "utf8");
  for (const t of TELAS) assert.ok(app.includes(`activeTab === "${t.id}"`), `${t.id} sem tela`);
});

test("textos da interface sem travessão", async () => {
  const ts = (await import("typescript")).default;
  const arquivos = ["src/App.tsx", "src/context/DataContext.tsx", ...["components", "lib"].flatMap(d => readdirSync(`src/${d}`).filter(f => /\.tsx?$/.test(f) && !/test/.test(f)).map(f => `src/${d}/${f}`))];
  const achados: string[] = [];
  for (const f of arquivos) {
    const s = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const ver = (n: import("typescript").Node) => {
      const t = ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : "";
      if (t.includes("—")) achados.push(`${f}: ${t.trim().slice(0, 60)}`);
      ts.forEachChild(n, ver);
    };
    ver(s);
  }
  assert.deepEqual(achados, []);
});
