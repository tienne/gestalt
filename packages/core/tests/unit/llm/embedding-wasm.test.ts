import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  encode: vi.fn(),
  run: vi.fn(),
  create: vi.fn(),
}));

vi.mock('@huggingface/tokenizers', () => ({
  Tokenizer: class {
    encode = mocks.encode;
  },
}));
vi.mock('onnxruntime-web', () => ({
  InferenceSession: { create: mocks.create },
  Tensor: class {
    constructor(
      readonly type: string,
      readonly data: unknown,
      readonly dims: number[],
    ) {}
  },
}));
vi.mock('#core/llm/embedding-model-files.js', () => ({
  readModelFile: (file: string) =>
    Promise.resolve(
      Buffer.from(file === 'tokenizer_config.json' ? '{"model_max_length":4}' : '{}'),
    ),
}));

import { loadWasmEmbedder } from '#core/llm/embedding-wasm.js';

const CLS = 101;
const SEP = 102;
const TOKENS: Record<string, number[]> = {
  long: [CLS, 1, 2, 3, 4, SEP],
  short: [CLS, SEP],
};

describe('loadWasmEmbedder', () => {
  beforeEach(() => {
    mocks.encode.mockImplementation((text: string) => ({ ids: TOKENS[text]! }));
    mocks.create.mockResolvedValue({ run: mocks.run });
  });

  it('긴 글은 네이티브처럼 끝 토큰 없이 앞에서 자르고 짧은 글은 빈자리를 마스크로 가린다', async () => {
    // 토큰마다 2차원이다. 짧은 글의 빈자리에 큰 값을 넣어 평균에 섞이면 드러나게 한다
    const long = [3, 0, 3, 0, 0, 4, 0, 4];
    const short = [1, 0, 1, 0, 99, 99, 99, 99];
    mocks.run.mockResolvedValue({
      last_hidden_state: { dims: [2, 4, 2], data: new Float32Array([...long, ...short]) },
    });

    const vectors = await (await loadWasmEmbedder())(['long', 'short']);

    const feeds = mocks.run.mock.calls[0]![0] as Record<string, { data: unknown; dims: number[] }>;
    expect(feeds['input_ids']!.dims).toEqual([2, 4]);
    expect([...(feeds['input_ids']!.data as BigInt64Array)]).toEqual(
      [CLS, 1, 2, 3, CLS, SEP, 0, 0].map(BigInt),
    );
    expect([...(feeds['attention_mask']!.data as BigInt64Array)]).toEqual(
      [1, 1, 1, 1, 1, 1, 0, 0].map(BigInt),
    );
    expect(vectors).toEqual([
      [0.6, 0.8],
      [1, 0],
    ]);
  });
});
