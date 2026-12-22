#!/usr/bin/env node
// Copia o leitor de fotos (Tesseract + português) de node_modules para
// public/ocr, para ser servido pelo próprio site: nada vem de CDN de terceiros
// e nenhuma foto sai do aparelho. A pasta é gerada — não vai para o git.
import { copyFileSync, mkdirSync } from "node:fs";
const DE = "node_modules/";
const ARQUIVOS = [
  "tesseract.js/dist/worker.min.js",
  "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  "tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js",
  "@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz",
];
mkdirSync("public/ocr", { recursive: true });
for (const a of ARQUIVOS) copyFileSync(DE + a, "public/ocr/" + a.split("/").pop());
