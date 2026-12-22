#!/usr/bin/env node
// Publica o leitor de fotos em public/ocr, para ser servido pelo próprio site:
// nada vem de CDN de terceiros e nenhuma foto sai do aparelho. A pasta é gerada,
// não vai para o git. Ao trocar um arquivo, suba o número no nome (aqui e em
// src/lib/ocr.worker.ts): os aparelhos guardam cada nome para sempre.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const PARA = "public/ocr/";
rmSync(PARA, { recursive: true, force: true });
mkdirSync(PARA, { recursive: true });
copyFileSync("modelos-ocr/detector.onnx", PARA + "detector-1.onnx");
copyFileSync("modelos-ocr/letras.onnx",   PARA + "letras-1.onnx");
copyFileSync("modelos-ocr/letras.json",   PARA + "letras-1.json");
writeFileSync(PARA + "motor-1.wasm.gz",
  gzipSync(readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"), { level: 9 }));
