import { test } from "node:test";
import assert from "node:assert/strict";
import { avisosDoFormulario, dataValida, errosDoFormulario, provavelDuplicada, type Formulario } from "./validar";
import { mascararMoeda } from "./utils";

const HOJE = "2026-12-22", R = { temCategorias: true, temResponsaveis: true };
const f = (p: Partial<Formulario> = {}): Formulario => ({ description: "Luz", value: 180.5, date: HOJE, due_date: HOJE,
  category_id: "1", responsible_id: "r1", parcelas: 1, valorEhTotal: true, repetir: "", ...p });
const campos = (p: Partial<Formulario>, r = R) => Object.keys(errosDoFormulario(f(p), r));

test("cada campo inválido é apontado pelo nome", () => {
  assert.deepEqual(campos({}), []);
  assert.deepEqual(campos({ description: "  " }), ["descricao"]);
  for (const value of [undefined, 0, -5, 0.001, NaN, 1e9]) assert.deepEqual(campos({ value }), ["valor"], String(value));
  assert.deepEqual(campos({ category_id: "", responsible_id: "" }), ["categoria", "responsavel"]);
  assert.deepEqual(campos({ category_id: "", responsible_id: "" }, { temCategorias: false, temResponsaveis: false }), []);
  assert.deepEqual(campos({ date: "", due_date: "2026-02-30" }), ["data", "vencimento"]);
  assert.equal(dataValida("2028-02-29"), true);
  assert.equal(dataValida("0026-12-01"), false);
});
test("parcelas e repetição", () => {
  assert.deepEqual(campos({ parcelas: 12 }), []);
  for (const parcelas of [0, 1.5, 61, NaN]) assert.deepEqual(campos({ parcelas }), ["parcelas"], String(parcelas));
  assert.deepEqual(campos({ parcelas: 10, value: 0.05 }), ["parcelas"]);
  assert.deepEqual(campos({ parcelas: 10, value: 0.05, valorEhTotal: false }), []);
  assert.deepEqual(campos({ parcelas: 2, repetir: "monthly-1" }), ["parcelas"]);
  assert.deepEqual(campos({ repetir: "daily-1" }), ["repetir"]);
});
test("avisos: vencimento antes da compra e repetição no passado", () => {
  assert.equal(avisosDoFormulario(f(), HOJE, true).length, 0);
  assert.match(avisosDoFormulario(f({ due_date: "2026-12-20" }), HOJE, false)[0], /20\/12\/2026.*antes.*22\/12\/2026/);
  assert.equal(avisosDoFormulario(f({ date: "2026-10-05", due_date: "2026-10-05", repetir: "monthly-1" }), HOJE, true).length, 1);
  assert.equal(avisosDoFormulario(f({ date: "2026-10-05", due_date: "2026-10-05", repetir: "monthly-1" }), HOJE, false).length, 0);
});
test("duplicada: mesma descrição, valor e data; acento e espaço não enganam", () => {
  const e = (p: object = {}) => ({ id: "a", description: "Pão  Quente", value: 10, date: "2026-12-20", due_date: "2026-12-22", ...p });
  const nova = { ...e(), id: "b", description: " pao quente" };
  assert.equal(provavelDuplicada(nova, [e()])?.id, "a");
  assert.equal(provavelDuplicada({ ...nova, due_date: "2026-12-30" }, [e()])?.id, "a"); // mesma compra, outro vencimento
  assert.equal(provavelDuplicada({ ...nova, due_date: "2026-12-30" }, [e({ recurring_id: "R" })]), undefined);
  assert.equal(provavelDuplicada({ ...nova, value: 10.01 }, [e()]), undefined);
  assert.equal(provavelDuplicada({ ...nova, date: "2026-12-21", due_date: "2026-12-21" }, [e()]), undefined);
  assert.equal(provavelDuplicada(e(), [e()]), undefined); // ela mesma
});
test("máscara de moeda enquanto digita", () => {
  let t = "";
  for (const c of "1234567,891") t = mascararMoeda(t + c, t);
  assert.equal(t, "1.234.567,89");
  assert.equal(mascararMoeda("1.2345", "1.234"), "12.345");   // digitou mais um
  assert.equal(mascararMoeda("12.34", "12.345"), "1.234");    // apagou um
  assert.equal(mascararMoeda("50.", "50"), "50,");            // teclado sem vírgula
  assert.equal(mascararMoeda("1234.56", ""), "1.234,56");     // colou
  assert.equal(mascararMoeda("R$ 1.234,5", ""), "1.234,5");
  assert.equal(mascararMoeda(",5", ","), "0,5");
  assert.equal(mascararMoeda("007", "00"), "7");
  assert.equal(mascararMoeda("abc", ""), "");
});
