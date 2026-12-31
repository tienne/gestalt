import { Tokenizer } from '@huggingface/tokenizers';
import { InferenceSession, Tensor } from 'onnxruntime-web';
import type { EmbedChunk } from './embedding-model.js';
import { readModelFile } from './embedding-model-files.js';

interface TokenizerConfig {
  model_max_length?: number;
}

function meanPool(hidden: Float32Array, start: number, tokens: number, dim: number): number[] {
  const sum = new Float64Array(dim);
  for (let t = 0; t < tokens; t++) {
    for (let d = 0; d < dim; d++) sum[d]! += hidden[start + t * dim + d]!;
  }
  // 정규화하면 길이가 1이 되므로 토큰 수로 나누는 계산은 결과에 안 남는다
  const norm = Math.hypot(...sum);
  return Array.from(sum, (v) => v / norm);
}

/**
 * onnxruntime-node에 바이너리가 없는 플랫폼에서 쓴다.
 * @huggingface/transformers는 import하는 순간 onnxruntime-node를 부르므로 여기서는 쓸 수 없다.
 */
export async function loadWasmEmbedder(): Promise<EmbedChunk> {
  const [tokenizerJson, configJson, model] = await Promise.all([
    readModelFile('tokenizer.json'),
    readModelFile('tokenizer_config.json'),
    readModelFile('onnx/model_quantized.onnx'),
  ]);
  const config = JSON.parse(configJson.toString('utf8')) as TokenizerConfig;
  const tokenizer = new Tokenizer(JSON.parse(tokenizerJson.toString('utf8')) as object, config);
  const maxTokens = config.model_max_length ?? Infinity;
  const session = await InferenceSession.create(model, {
    executionProviders: ['wasm'],
    // 네이티브와 달리 wasm은 all이 옛 벡터에 더 가깝다. 배열로 넣으면 basic은 0.99에 못 미친다
    graphOptimizationLevel: 'all',
  });

  return async (texts) => {
    // 네이티브 쪽 토크나이저도 끝 토큰([SEP])을 남기지 않고 앞에서부터 잘라 쓴다
    const rows = texts.map((text) => tokenizer.encode(text).ids.slice(0, maxTokens));
    const width = Math.max(...rows.map((ids) => ids.length));
    const size = rows.length * width;
    const inputIds = new BigInt64Array(size);
    const attentionMask = new BigInt64Array(size);
    rows.forEach((ids, row) => {
      ids.forEach((id, col) => {
        inputIds[row * width + col] = BigInt(id);
        attentionMask[row * width + col] = 1n;
      });
    });

    const shape = [rows.length, width];
    const output = await session.run({
      input_ids: new Tensor('int64', inputIds, shape),
      attention_mask: new Tensor('int64', attentionMask, shape),
      token_type_ids: new Tensor('int64', new BigInt64Array(size), shape),
    });
    const hidden = output['last_hidden_state']!;
    const dim = hidden.dims[2]!;
    const data = hidden.data as Float32Array;
    return rows.map((ids, row) => meanPool(data, row * width * dim, ids.length, dim));
  };
}
