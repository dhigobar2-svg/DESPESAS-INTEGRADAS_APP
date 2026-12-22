Reconhecimento de voz em português, usado no iPhone (e onde o navegador não oferece um):

- `voz.onnx`: Citrinet 512, https://huggingface.co/neongeckocom/stt_pt_citrinet_512_gamma_0_25
  (licença BSD-3-Clause; ponto de partida NVIDIA stt_en_citrinet_512_gamma_0_25, CC-BY-4.0).
  Exportação: https://huggingface.co/OpenVoiceOS-Model-Exports/neongeckocom-stt_pt_citrinet_512_gamma_0_25_onnx,
  convertida aqui para 8 bits (onnxruntime `quantize_dynamic`, QUInt8, Conv e MatMul).
- `simbolos.json`: os símbolos do modelo, na ordem da saída.
- `lingua.txt`: palavras comuns do português, extraídas das frases de treino do FLEURS (Google, CC-BY-4.0).

`scripts/copiar-ocr.mjs` publica estes arquivos em `/voz`. Rodam no próprio aparelho.
