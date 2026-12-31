import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';

// @huggingface/transformers는 실제 모델 다운로드가 필요하므로 vi.mock으로 처리한다.
vi.mock('@huggingface/transformers', () => ({
  pipeline: vi.fn(),
}));

import { pipeline } from '@huggingface/transformers';
import type { EmbeddingService as EmbeddingServiceClass } from '#core/llm/embedding.js';
import { MODEL_REVISION } from '#core/llm/embedding-model-files.js';

let EmbeddingService: typeof import('#core/llm/embedding.js').EmbeddingService;
let LocalEmbeddingProvider: typeof import('#core/llm/local-embedding.js').LocalEmbeddingProvider;

// Intel 맥에서는 wasm 엔진을 골라 위 mock을 안 탄다. 어느 컴퓨터에서든 네이티브 경로를 보게 고정한다
const arch = Object.getOwnPropertyDescriptor(process, 'arch')!;
beforeAll(() => {
  Object.defineProperty(process, 'arch', { ...arch, value: 'arm64' });
});
afterAll(() => {
  Object.defineProperty(process, 'arch', arch);
});

// 불러온 모델을 두 클래스가 모듈 단위로 같이 쓴다. 앞 테스트의 mock 모델이 남지 않게 모듈을 새로 읽는다
beforeEach(async () => {
  vi.resetModules();
  vi.mocked(pipeline).mockReset();
  ({ EmbeddingService } = await import('#core/llm/embedding.js'));
  ({ LocalEmbeddingProvider } = await import('#core/llm/local-embedding.js'));
});

// ─── 헬퍼 ─────────────────────────────────────────────────────────

/**
 * 주어진 texts 배열을 받아 flat Float32Array를 반환하는 mock extractor를 만든다.
 * 각 text에 대해 dim 차원 벡터를 생성한다.
 */
function makeMockExtractor(dim = 4, fillValue = 0.1) {
  return vi.fn().mockImplementation(async (texts: string[]) => {
    const count = texts.length;
    const flat = new Float32Array(count * dim).fill(fillValue);
    return { data: flat };
  });
}

// ─── embedBatch ───────────────────────────────────────────────────

describe('EmbeddingService.embedBatch', () => {
  let service: EmbeddingServiceClass;
  let mockExtractor: ReturnType<typeof makeMockExtractor>;

  beforeEach(() => {
    service = new EmbeddingService();
    mockExtractor = makeMockExtractor(4, 0.1);
    vi.mocked(pipeline).mockResolvedValue(mockExtractor as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('빈 배열 입력 시 즉시 [] 반환 (pipeline 호출 없음)', async () => {
    const result = await service.embedBatch([]);
    expect(result).toEqual([]);
    expect(pipeline).not.toHaveBeenCalled();
  });

  it('단일 텍스트 → 길이 1인 결과 배열 반환', async () => {
    const result = await service.embedBatch(['hello']);
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveLength(4); // dim=4
  });

  it('batchSize보다 적은 텍스트는 pipeline을 한 번만 호출한다', async () => {
    const texts = ['a', 'b', 'c'];
    await service.embedBatch(texts, 32);
    // pipeline은 lazy-load 시 1회, extractor는 chunk당 1회
    expect(mockExtractor).toHaveBeenCalledTimes(1);
    expect(mockExtractor).toHaveBeenCalledWith(['a', 'b', 'c'], {
      pooling: 'mean',
      normalize: true,
    });
  });

  it('텍스트 수가 batchSize를 초과하면 청크 수만큼 pipeline이 호출된다', async () => {
    const texts = ['a', 'b', 'c', 'd', 'e'];
    // batchSize=2 → ceil(5/2)=3 청크
    await service.embedBatch(texts, 2);
    expect(mockExtractor).toHaveBeenCalledTimes(3);
    // 첫 번째 청크
    expect(mockExtractor).toHaveBeenNthCalledWith(1, ['a', 'b'], {
      pooling: 'mean',
      normalize: true,
    });
    // 두 번째 청크
    expect(mockExtractor).toHaveBeenNthCalledWith(2, ['c', 'd'], {
      pooling: 'mean',
      normalize: true,
    });
    // 세 번째 청크 (나머지 1개)
    expect(mockExtractor).toHaveBeenNthCalledWith(3, ['e'], {
      pooling: 'mean',
      normalize: true,
    });
  });

  it('반환 벡터 개수가 입력 텍스트 개수와 동일하다', async () => {
    const texts = ['a', 'b', 'c', 'd', 'e'];
    const result = await service.embedBatch(texts, 2);
    expect(result).toHaveLength(5);
  });

  it('dim은 flat.length / chunk.length로 동적 계산된다 (하드코딩 없음)', async () => {
    // dim=8 짜리 extractor로 교체
    mockExtractor = vi.fn().mockImplementation(async (texts: string[]) => {
      const flat = new Float32Array(texts.length * 8).fill(0.5);
      return { data: flat };
    });
    vi.mocked(pipeline).mockResolvedValue(mockExtractor as never);

    // 서비스 인스턴스 새로 생성 (pipeline cache 초기화)
    const svc = new EmbeddingService();
    const result = await svc.embedBatch(['x', 'y'], 32);
    expect(result).toHaveLength(2);
    expect(result[0]).toHaveLength(8);
    expect(result[1]).toHaveLength(8);
  });

  it('batchSize=1 → 각 텍스트마다 개별 청크 처리', async () => {
    const texts = ['x', 'y', 'z'];
    await service.embedBatch(texts, 1);
    expect(mockExtractor).toHaveBeenCalledTimes(3);
  });

  it('각 벡터의 값이 Float32Array에서 올바르게 추출된다', async () => {
    // dim=2, fillValue로 구분 가능한 값 설정
    const customExtractor = vi.fn().mockImplementation(async (texts: string[]) => {
      // text index에 따라 다른 값을 부여
      const count = texts.length;
      const dim = 2;
      const flat = new Float32Array(count * dim);
      for (let i = 0; i < count; i++) {
        flat[i * dim] = i + 1; // 1.0, 2.0, ...
        flat[i * dim + 1] = (i + 1) * 0.1; // 0.1, 0.2, ...
      }
      return { data: flat };
    });
    vi.mocked(pipeline).mockResolvedValue(customExtractor as never);

    const svc = new EmbeddingService();
    const result = await svc.embedBatch(['a', 'b', 'c'], 32);

    expect(result).toHaveLength(3);
    expect(result[0]![0]).toBeCloseTo(1.0, 4);
    expect(result[0]![1]).toBeCloseTo(0.1, 4);
    expect(result[1]![0]).toBeCloseTo(2.0, 4);
    expect(result[1]![1]).toBeCloseTo(0.2, 4);
    expect(result[2]![0]).toBeCloseTo(3.0, 4);
    expect(result[2]![1]).toBeCloseTo(0.3, 4);
  });
});

// ─── embed (단건 위임) ─────────────────────────────────────────────

describe('EmbeddingService.embed', () => {
  let service: EmbeddingServiceClass;
  let mockExtractor: ReturnType<typeof makeMockExtractor>;

  beforeEach(() => {
    service = new EmbeddingService();
    mockExtractor = makeMockExtractor(4, 0.25);
    vi.mocked(pipeline).mockResolvedValue(mockExtractor as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('embed(text) → 1차원 number[] 반환', async () => {
    const result = await service.embed('hello world');
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(4);
  });

  it('embed() 내부에서 embedBatch([text])를 통해 extractor가 1회 호출된다', async () => {
    await service.embed('test');
    expect(mockExtractor).toHaveBeenCalledTimes(1);
    expect(mockExtractor).toHaveBeenCalledWith(['test'], {
      pooling: 'mean',
      normalize: true,
    });
  });

  it('embed()는 embedBatch 결과의 첫 번째 벡터를 반환한다', async () => {
    const customExtractor = vi.fn().mockResolvedValue({
      data: new Float32Array([0.1, 0.2, 0.3, 0.4]),
    });
    vi.mocked(pipeline).mockResolvedValue(customExtractor as never);

    const svc = new EmbeddingService();
    const result = await svc.embed('anything');
    expect(result).toHaveLength(4);
    expect(result[0]).toBeCloseTo(0.1, 4);
    expect(result[3]).toBeCloseTo(0.4, 4);
  });

  it('embedBatch가 빈 배열을 반환하면 embed()는 []를 반환한다 (fallback)', async () => {
    // pipeline 로드 없이 빈 배열 케이스를 시뮬레이션
    // embedBatch([text])는 내부적으로 1건을 처리하므로 실제로 빈 배열은 올 수 없지만
    // ?? [] fallback 동작을 검증하기 위해 embedBatch를 spy로 교체한다
    const spy = vi.spyOn(service, 'embedBatch').mockResolvedValue([]);
    const result = await service.embed('test');
    expect(result).toEqual([]);
    spy.mockRestore();
  });
});

describe('EmbeddingService 모델 로딩', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('로딩이 끝나기 전에 두 번 불러도 모델은 한 번만 받는다', async () => {
    vi.mocked(pipeline).mockClear();
    let resolveLoad!: (v: unknown) => void;
    vi.mocked(pipeline).mockReturnValueOnce(
      new Promise((resolve) => (resolveLoad = resolve)) as never,
    );
    const service = new EmbeddingService();

    const a = service.embed('a');
    const b = service.embed('b');
    resolveLoad(makeMockExtractor(4, 0.1));
    await Promise.all([a, b]);

    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it('로딩이 실패하면 다음 호출에서 다시 받는다', async () => {
    vi.mocked(pipeline).mockClear();
    vi.mocked(pipeline)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeMockExtractor(4, 0.1) as never);
    const service = new EmbeddingService();

    await expect(service.embed('a')).rejects.toThrow('network');
    await expect(service.embed('a')).resolves.toHaveLength(4);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});

describe('LocalEmbeddingProvider 모델 로딩', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('로딩이 끝나기 전에 두 번 불러도 모델은 한 번만 받는다', async () => {
    vi.mocked(pipeline).mockClear();
    let resolveLoad!: (v: unknown) => void;
    vi.mocked(pipeline).mockReturnValueOnce(
      new Promise((resolve) => (resolveLoad = resolve)) as never,
    );
    const provider = new LocalEmbeddingProvider();

    const a = provider.embed(['a']);
    const b = provider.embed(['b']);
    resolveLoad(makeMockExtractor(4, 0.1));
    await Promise.all([a, b]);

    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it('로딩이 실패하면 다음 호출에서 다시 받는다', async () => {
    vi.mocked(pipeline).mockClear();
    vi.mocked(pipeline)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeMockExtractor(4, 0.1) as never);
    const provider = new LocalEmbeddingProvider();

    await expect(provider.embed(['a'])).rejects.toThrow('network');
    await expect(provider.embed(['a'])).resolves.toEqual([[0.1, 0.1, 0.1, 0.1].map(Math.fround)]);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});

describe('네이티브 임베딩 모델', () => {
  it('wasm 엔진과 같은 커밋을 받는다', async () => {
    vi.mocked(pipeline).mockResolvedValue(makeMockExtractor(4, 0.1) as never);

    await new EmbeddingService().embed('a');

    expect(vi.mocked(pipeline).mock.calls[0]![2]).toMatchObject({ revision: MODEL_REVISION });
  });
});

describe('임베딩 로더 공유', () => {
  it('두 임베딩 클래스가 같은 로더로 모델을 한 번만 불러오고 384차원 벡터를 돌려준다', async () => {
    const extractor = makeMockExtractor(384, 0.1);
    vi.mocked(pipeline).mockResolvedValue(extractor as never);
    const service = new EmbeddingService();
    const provider = new LocalEmbeddingProvider();

    const [single, batch, provided] = await Promise.all([
      service.embed('a'),
      service.embedBatch(['b', 'c']),
      provider.embed(['d']),
    ]);

    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(pipeline).toHaveBeenCalledWith('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      revision: MODEL_REVISION,
      dtype: 'q8',
      session_options: { graphOptimizationLevel: 'basic' },
    });
    expect(extractor).toHaveBeenCalledTimes(3);
    for (const call of extractor.mock.calls) {
      expect(call[1]).toEqual({ pooling: 'mean', normalize: true });
    }
    expect([single, ...batch, ...provided].map((v) => v.length)).toEqual([384, 384, 384, 384]);
    expect(provider.dimensions).toBe(384);
  });
});
