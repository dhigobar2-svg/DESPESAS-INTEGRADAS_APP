// Testes das regras puras (npm test). Datas fixas: nada depende do relógio.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Expense, RecurringExpense } from "../types";
import { findRecurringDuplicates, gerarParcelas } from "./utils";
import { contasEmAberto, ocorrenciasPrevistas, ordenarPorUrgencia, recolherParcelas, valorMensal } from "./vencimentos";
import { montarAviso } from "./avisos";
import { entradasPrevistas, resumoEntradas } from "./entradas";
import { interpretarFala, interpretarRecibo, lerBoleto, marcarDuvidas, numerosPorExtenso, sugerirCategoria, type Contexto } from "./interpretar";

const HOJE = "2026-12-22"; // terça-feira
const desp = (p: Partial<Expense>): Expense => ({
  id: "x", category_id: "1", description: "Conta", date: HOJE, due_date: HOJE, value: 10, responsible_id: "r1", paid: 0, ...p });
const recor = (p: Partial<RecurringExpense>): RecurringExpense => ({
  id: "t", category_id: "1", description: "Luz", value: 100, responsible_id: "r1", day_of_month: 10, active: 1, ...p });
const vazio = new Set<string>();

test("vencida não some com o tempo", () => {
  const velha = desp({ id: "velha", due_date: "2024-01-05" });
  assert.deepEqual(contasEmAberto([velha], [], vazio, HOJE, HOJE).map(e => e.id), ["velha"]);
  // Recorrente não lançada há 8 meses (a janela antiga parava em 3).
  const c = contasEmAberto([], [recor({ start_date: "2026-04-10" })], vazio, HOJE, HOJE);
  assert.equal(c.length, 9);
  assert.equal(c[0].due_date, "2026-04-10");
});
test("recorrente recém-criada não inventa meses vencidos", () => {
  assert.equal(contasEmAberto([], [recor({ start_date: "2026-12-28", day_of_month: 28 })], vazio, HOJE, HOJE).length, 0);
  assert.equal(contasEmAberto([], [recor({})], vazio, HOJE, HOJE).length, 1); // sem âncora: só o mês atual
});
test("adiar uma ocorrência não esconde nem apaga a do mês seguinte", () => {
  const rec = recor({ start_date: "2026-11-10" });
  const nov = desp({ id: "rec_t_2026-11", recurring_id: "t", due_date: "2026-12-10", description: "Luz", value: 100 });
  const prev = ocorrenciasPrevistas([{ ...nov, value: 90 }], [rec], vazio, HOJE, "2026-12-31");
  assert.deepEqual(prev.map(e => e.id), ["rec_t_2026-12"]);
  assert.equal(findRecurringDuplicates([nov, { ...nov, id: "rec_t_2026-12" }]).size, 0);
  assert.equal(findRecurringDuplicates([nov, { ...nov, id: "copia" }]).size, 1);
});
test("semanal: cada semana tem o próprio id; pulo respeitado", () => {
  const rec = recor({ frequency: "weekly", interval_n: 1, start_date: "2026-12-01" });
  const p = ocorrenciasPrevistas([], [rec], new Set(["t_2026-12-08"]), HOJE, HOJE);
  assert.deepEqual(p.map(e => e.id), ["rec_t_2026-12-01", "rec_t_2026-12-15", "rec_t_2026-12-22"]);
  assert.equal(valorMensal(recor({ frequency: "yearly", value: 1200 })), 100);
});
test("parcelas futuras recolhidas e vencidas no topo", () => {
  const parc = gerarParcelas(desp({ id: "p1", due_date: "2026-12-15", value: 1000, description: "TV" }), 12, true);
  assert.equal(parc.reduce((s, e) => s + Math.round(e.value * 100), 0), 100000);
  const luz = desp({ id: "luz", due_date: "2026-12-28" });
  const { visiveis, ocultas } = recolherParcelas(ordenarPorUrgencia([...parc, luz], HOJE), "2026-12-31");
  assert.deepEqual(visiveis.map(e => e.id), ["p1", "luz"]);
  assert.equal([...ocultas.values()][0], 11);
});
test("aviso traz nome, valor e prazo; filtra por responsável", () => {
  const dados = { recurring: [], recurringSkips: [], responsibles: [{ id: "r1", name: "Ana" }, { id: "r2", name: "Beto" }],
    expenses: [desp({ id: "a", description: "Luz", value: 180.5 }),
               desp({ id: "b", description: "Água", value: 90, due_date: "2026-12-19", responsible_id: "r2" })] };
  const a = montarAviso(dados, HOJE, { dias: 3, escopo: "todas" })!;
  assert.equal(a.titulo, "2 contas em aberto: R$ 270,50");
  assert.equal(a.corpo, "🟡 Luz R$ 180,50 · hoje\n🔴 Água R$ 90,00 · 19/12");
  const muitas = Array.from({ length: 7 }, (_, i) => desp({ id: `m${i}`, description: "Uma descrição bem comprida" }));
  const linhas = montarAviso({ ...dados, expenses: muitas }, HOJE, { dias: 3, escopo: "todas" })!.corpo.split("\n");
  assert.equal(linhas.length, 4);
  assert.ok(linhas.every(l => l.length <= 36), linhas.join("|"));
  assert.equal(linhas[3], "+ 4 contas · R$ 40,00");
  const uma = montarAviso({ ...dados, expenses: [desp({ description: "DARF", value: 387.91, due_date: "2026-12-23" })] },
    HOJE, { dias: 3, escopo: "todas" })!;
  assert.deepEqual(uma, { titulo: "DARF: R$ 387,91", corpo: "🟡 Vence amanhã" });
  assert.doesNotMatch(montarAviso(dados, HOJE, { dias: 3, escopo: "minhas", usuario: "Ana" })!.corpo, /Água/);
  assert.equal(montarAviso({ ...dados, expenses: [] }, HOJE, { dias: 3, escopo: "todas" }), null);
});

const ctx: Contexto = {
  hoje: HOJE, deviceUser: "Ana", expenses: [desp({ description: "Farmácia São João", category_id: "3" })],
  categories: ["Alimentação", "Transporte", "Lazer", "Moradia"].map((name, i) => ({ id: String(i + 1), name, color: "#000" })),
  responsibles: [{ id: "r1", name: "Ana" }, { id: "r2", name: "Beto Souza" }],
};
const resumo = (t: string) => interpretarFala(t, ctx).map(r => [r.description, r.value, r.due_date, r.paid, r.category_id || r.sugestao]);

test("números por extenso", () => {
  for (const [a, b] of [["cinquenta e dois reais", "52 reais"], ["vinte e nove e noventa", "29,90"],
    ["mil e duzentos reais", "1200 reais"], ["dois mil trezentos e quarenta", "2340"], ["cento e vinte", "120"],
    ["uma pizza", "uma pizza"], ["1,5 mil", "1500"], ["dezoito", "18"]]) assert.equal(numerosPorExtenso(a), b);
});
test("fala: casos do dia a dia", () => {
  assert.deepEqual(resumo("gastei cinquenta e dois reais e noventa no mercado ontem"), [["Mercado", 52.9, "2026-12-21", 1, "1"]]);
  assert.deepEqual(resumo("Conta de luz R$ 180,35 vence dia 10"), [["Conta de luz", 180.35, "2027-01-10", 0, "4"]]);
  assert.deepEqual(resumo("mercado 50 reais e farmácia 30 reais"),
    [["Mercado", 50, HOJE, 1, "1"], ["Farmácia", 30, HOJE, 1, undefined]]);
  assert.deepEqual(resumo("mercado 50 reais e 30 na farmácia").map(r => r[1]), [50, 30]);
  assert.deepEqual(resumo("comprei pão e leite 20 reais"), [["Pão e leite", 20, HOJE, 1, "1"]]);
  assert.deepEqual(resumo("Uber 25"), [["Uber", 25, HOJE, 1, "2"]]);
  assert.deepEqual(resumo("internet 99,90 dia 28 de dezembro").map(r => r.slice(0, 3)), [["Internet", 99.9, "2026-12-28"]]);
  assert.equal(resumo("aluguel 1.500 reais amanhã")[0][1], 1500);
});
test("fala: parcelas, repetição, pagamento e responsável", () => {
  const [tv] = interpretarFala("comprei uma televisão de dois mil reais em 10 vezes no cartão para o Beto", ctx);
  assert.deepEqual([tv.description, tv.value, tv.parcelas, tv.valorEhTotal, tv.notes, tv.responsible_id, tv.paid],
    ["Televisão", 2000, 10, true, "Cartão", "r2", 0]);
  const [s] = interpretarFala("sofá em 5x de 300 reais", ctx);
  assert.deepEqual([s.description, s.value, s.parcelas, s.valorEhTotal], ["Sofá", 300, 5, false]);
  const [a] = interpretarFala("academia 120 reais todo dia 5", ctx);
  assert.deepEqual([a.description, a.value, a.repetir, a.due_date, a.paid], ["Academia", 120, "monthly-1", "2027-01-05", 0]);
  assert.equal(interpretarFala("só testando", ctx)[0].value, undefined);
});
test("comprovante Pix, aviso de cartão, cupom e conta", () => {
  const pix = interpretarRecibo("Comprovante de transferência\n20 DEZ 2026 - 14:32:10\nValor\nR$ 1.250,00\nTipo de transferência\nPix\nDestino\nNome\nPADARIA PAO QUENTE LTDA\nCNPJ 12.345.678/0001-90\nInstituição NU PAGAMENTOS", ctx);
  assert.deepEqual([pix.description, pix.value, pix.date, pix.paid, pix.sugestao], ["Padaria Pao Quente", 1250, "2026-12-20", 1, "1"]);
  const sms = interpretarRecibo("Nubank: Compra aprovada no valor de R$ 52,90 em POSTO SHELL no dia 21/12/2026", ctx);
  assert.deepEqual([sms.description, sms.value, sms.date, sms.sugestao], ["Posto Shell", 52.9, "2026-12-21", "2"]);
  const cupom = interpretarRecibo("SUPERMERCADO BOM PRECO\nCNPJ: 12.345.678/0001-90\nCUPOM FISCAL ELETRONICO\n1 ARROZ 5KG 25,90\n2 LEITE 1L 6,10\nSUBTOTAL 32,00\nDESCONTO 2,00\nTOTAL R$ 30,00\nDINHEIRO 50,00\nTROCO 20,00\n19/12/2026 10:11", ctx);
  assert.deepEqual([cupom.description, cupom.value, cupom.date, cupom.paid], ["Supermercado Bom Preco", 30, "2026-12-19", 1]);
  const luz = interpretarRecibo("ENEL DISTRIBUICAO\nReferência 12/2026\nVencimento\n05/01/2027\nTotal a pagar\nR$ 214,77", ctx);
  assert.deepEqual([luz.value, luz.due_date, luz.paid, luz.sugestao], [214.77, "2027-01-05", 0, "4"]);
});
test("linha digitável do boleto: valor, vencimento e dígito verificador", () => {
  const l = "00190.50095 40144.816069 06809.350314 3 37370000000100";
  assert.equal(lerBoleto(l, "2007-12-20")!.value, 1);
  assert.equal(lerBoleto(l, "2007-12-20")!.due_date, "2007-12-31");
  assert.equal(lerBoleto(l.replace("50095", "50096"), HOJE), undefined);
});

test("entrada só vira saldo na data; recorrente futura fica prevista", () => {
  const ent = (id: string, date: string, value: number) => ({ id, date, value, description: id, type: "s", recurring: 0 });
  const lista = [ent("a", "2026-12-02", 100), ent("b", HOJE, 50), ent("c", "2026-12-23", 900)];
  assert.deepEqual(resumoEntradas(lista, HOJE), { recebido: 150, aReceber: 900, total: 1050 });
  assert.equal(resumoEntradas(lista, "2026-12-23").recebido, 1050);
  const modelo = { id: "m", description: "Salário", value: 5000, type: "s", day_of_month: 5, active: 1, start_date: "2027-01-05" };
  assert.deepEqual(entradasPrevistas([], [modelo], vazio, HOJE, "2027-02-28").map(e => e.date), ["2027-01-05", "2027-02-05"]);
  assert.equal(entradasPrevistas([], [modelo], new Set(["m_2027-01"]), HOJE, "2027-01-31").length, 0);
});

test("entrada por fala e por comprovante", () => {
  const c: Contexto = { ...ctx, entrada: true, expenses: [],
    categories: ["Salário", "Aluguel SM", "PPR"].map((name, i) => ({ id: String(i + 1), name, color: "#000" })) };
  const ler = (t: string) => interpretarFala(t, c).map(r => [r.description, r.value, r.due_date, r.sugestao, r.repetir]);
  assert.deepEqual(ler("recebi 900 reais de aluguel dia 10"), [["Aluguel", 900, "2026-12-10", "2", ""]]);
  assert.deepEqual(ler("salário cinco mil reais todo dia 5"), [["Salário", 5000, "2027-01-05", "1", "monthly-1"]]);
  assert.deepEqual(ler("vou receber PPR de 3 mil reais dia 15 de janeiro"), [["PPR", 3000, "2027-01-15", "3", ""]]);
  const r = interpretarRecibo("Pix recebido\nValor R$ 250,00\n20/12/2026\nDe\nMaria da Silva\nPara\nAna Souza", c);
  assert.deepEqual([r.description, r.value, r.due_date], ["Maria da Silva", 250, "2026-12-20"]);
  assert.equal(interpretarRecibo("Você recebeu um Pix de R$ 80,00 de JOÃO LIMA em 21/12/2026", c).description, "João Lima");
});

test("cupom: desconto, loja no cabeçalho, itens e quantidade que não é parcela", () => {
  const c = interpretarRecibo([
    { texto: "PANIFICADORA E CONFEITARIA", altura: 30 }, { texto: "PÃO DOURADO LTDA ME", altura: 30 },
    { texto: "CNPJ: 33.444.555/0001-22", altura: 30 }, { texto: "RUA DO COMÉRCIO 45", altura: 30 },
    { texto: "QUEIJO MINAS  0,200 × 49,90 9,98", altura: 30 }, { texto: "CAFÉ EXPRESSO  2 x 6,00 12,00", altura: 30 },
    { texto: "VALOR TOTAL R$  21,98", altura: 30 }, { texto: "DESCONTO R$  1,98", altura: 30 },
    { texto: "VALOR A PAGAR R$  20,00", altura: 30, confianca: 0.7 }, { texto: "FORMA DE PAGAMENTO  VALOR PAGO", altura: 30 },
    { texto: "CARTÃO DE CRÉDITO  20,00", altura: 30 }, { texto: "21/12/2026 07:05", altura: 30 }], ctx);
  assert.deepEqual([c.description, c.value, c.date, c.parcelas, c.paid, c.notes, c.conferir],
    ["Panificadora e Confeitaria Pão Dourado", 20, "2026-12-21", 1, 1, "Queijo Minas, Café Expresso · Cartão de crédito", ["valor"]]);
  const loja = interpretarRecibo([{ texto: "COMPROVANTE DE VENDA", altura: 20 }, { texto: "RENNER", altura: 50 },
    { texto: "LOJAS RENNER S.A.", altura: 22 }, { texto: "3x R$ 119,90", altura: 22 }, { texto: "VALOR R$ 359,70", altura: 22 }], ctx);
  assert.deepEqual([loja.description, loja.value, loja.parcelas], ["Renner", 359.7, 3]);
  const dinheiro = interpretarRecibo("MERCEARIA DO ZE\nDINHEIRO 50,00\nTROCO 21,75", ctx);
  assert.deepEqual([dinheiro.description, dinheiro.value], ["Mercearia do ze", 28.25]);
});
test("letra trocada na leitura vira o nome já lançado", () => {
  const c = { ...ctx, expenses: [desp({ description: "Supermercado Bom Preço", category_id: "1" })] };
  assert.equal(interpretarRecibo("SUPERMERCAD0 BOM PRECO\nCNPJ 1\nTOTAL R$ 10,00", c).description, "Supermercado Bom Preço");
});
test("nota comprida e torta: valor da linha vizinha não vira o total", () => {
  const itens = ["Bat Palha Yoki  13,39", "Leite Po Trian  23,99", "Cream Cheese 4  31,49", "Musculo Kg  40,23"];
  const pe = ["FORMA DE PAGAMENTO  VALOR PAGO", "Pix  293,56", "21/12/2026 20:14:05", "COMPRA CARTEIRA DIGITAL", "VAL: R$ 293,56"];
  const nota = (totais: string[]) => interpretarRecibo([
    { texto: "NovaEstrela", altura: 101 }, { texto: "REDE DE SUPERMERCADOS", altura: 42 },
    { texto: "Rua Capitao Olinto Mancini, 2348", altura: 32 }, ...[...itens, ...totais, ...pe].map(texto => ({ texto, altura: 32 }))], ctx);
  const certa = nota(["Qtd. total de itens  27", "Valor total R$  295,19", "Desconto R$  1,63", "Valor a Pagar R$  293,56"]);
  assert.deepEqual([certa.description, certa.value, certa.date, certa.conferir], ["Nova Estrela", 293.56, "2026-12-21", []]);
  // O que aconteceu na foto real: a coluna de valores subiu uma linha.
  const torta = nota(["Qtd. total de itens  295,19", "Valor total R$  1,63", "Desconto R$  293,56", "Valor a Pagar R$  1,63"]);
  assert.equal(torta.value, 293.56);
});
test("data do cupom: nome da loja e CNPJ não viram data; mês por extenso vale", () => {
  assert.equal(interpretarRecibo("CNPJ:12 087 219/002-14 Nova Estrela S.A\n21/12/26 20:11\nTOTAL R$ 10,00", ctx).date, "2026-12-21");
  assert.equal(interpretarRecibo("Comprovante\n20 de dezembro de 2026\nValor R$ 10,00", ctx).date, "2026-12-20");
});

test("categoria nunca vem escolhida sozinha; responsável diz de onde veio", () => {
  const [m] = interpretarFala("mercado 50 reais", ctx);
  assert.deepEqual([m.category_id, m.sugestao, m.responsible_id, m.responsavelDe, m.semData], ["", "1", "r1", "aparelho", true]);
  const [d] = interpretarFala("ingresso 50 reais ontem para o Beto categoria lazer", ctx);
  assert.deepEqual([d.category_id, d.sugestao, d.responsible_id, d.responsavelDe, d.semData], ["3", undefined, "r2", "citado", false]);
  const [s] = interpretarFala("negócio 50 reais", { ...ctx, deviceUser: "" });
  assert.deepEqual([s.category_id, s.sugestao, s.responsible_id, s.responsavelDe], ["", undefined, "", undefined]);
  assert.equal(sugerirCategoria("Uber", ctx), "2");
  assert.equal(sugerirCategoria("Fa", ctx), undefined);
});
test("dúvida da escuta marca o campo em que caiu, e sempre o valor", () => {
  const t = "mercado cinquenta reais", i = interpretarFala(t, ctx), c = (d: Set<string> | "tudo") => marcarDuvidas(i, t, d)[0].conferir;
  assert.deepEqual(c(new Set()), []);
  assert.deepEqual(c(new Set(["Mercado"])), ["descricao", "valor"]);
  assert.deepEqual(c(new Set(["cinquenta"])), ["valor"]);
  assert.deepEqual(c(new Set(["farmácia"])), []); // não está no texto final
  assert.deepEqual(c("tudo"), ["descricao", "valor"]);
  const f = "sofá mil reais em dez vezes vence dia cinco";
  assert.deepEqual(marcarDuvidas(interpretarFala(f, ctx), f, new Set(["dez"]))[0].conferir, ["valor", "data", "parcelas"]);
});
test("foto: data e parcelas sem certeza pedem conferência", () => {
  assert.deepEqual(interpretarRecibo("MERCEARIA DO ZE\nCNPJ 1\nTOTAL R$ 10,00", ctx).conferir, ["data"]);
  assert.deepEqual(interpretarRecibo([{ texto: "MERCEARIA DO ZE" }, { texto: "CNPJ 1" }, { texto: "21/12/2026", confianca: 0.6 }, { texto: "TOTAL R$ 10,00" }], ctx).conferir, ["data"]);
  assert.deepEqual(interpretarRecibo("MERCEARIA DO ZE\nCNPJ 1\n21/12/2026\nTOTAL R$ 90,00\n3 parcelas", ctx).conferir, ["parcelas"]);
});
