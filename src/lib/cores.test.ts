import test from "node:test";
import assert from "node:assert/strict";
import { corDeTexto } from "./utils";

const lum = (c: number[]) => {
  const [r, g, b] = c.map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

test("corDeTexto: qualquer cor escolhida fica legível no fundo claro dela", () => {
  for (const cor of ["#ffffff", "#ffff00", "#eab308", "#10b981", "#3b82f6", "#c026d3", "#64748b", "#ef4444", "#000000"]) {
    for (const linha of [[255, 255, 255], [245, 243, 255]]) {
      const fundo = rgb(cor).map((v, i) => v * (34 / 255) + linha[i] * (221 / 255));
      const contraste = (lum(fundo) + 0.05) / (lum(rgb(corDeTexto(cor))) + 0.05);
      assert.ok(contraste >= 4.5, `${cor} em ${linha}: ${contraste.toFixed(2)}`);
    }
  }
});

test("corDeTexto: cor já escura não muda e valor inválido vira cinza", () => {
  assert.equal(corDeTexto("#000000"), "#000000");
  assert.equal(corDeTexto("#1e3a8a"), "#1e3a8a");
  assert.equal(corDeTexto("vermelho"), "#334155");
});
