import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';

// 캐시가 빈 러너에서는 모델 23MB를 받는다
const TIMEOUT = 120_000;

function check(engine: 'native' | 'wasm') {
  return spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      './tests/native/fixtures/block-onnxruntime-node.mjs',
      'scripts/check-embedding.ts',
      '--engine',
      engine,
    ],
    { encoding: 'utf8', timeout: TIMEOUT },
  );
}

describe('onnxruntime-node를 못 불러오는 환경', () => {
  it(
    'wasm 엔진은 임베딩하고 기준을 통과한다',
    () => {
      const result = check('wasm');

      expect(result.stderr).not.toContain('blocked');
      expect(result.stdout).toMatch(/엔진\s+wasm/);
      expect(result.stdout).toMatch(/결과\s+통과/);
      expect(result.status).toBe(0);
    },
    TIMEOUT,
  );

  it(
    '네이티브 엔진은 실패한다',
    () => {
      const result = check('native');

      expect(result.stderr).toContain('blocked: onnxruntime-node');
      expect(result.status).not.toBe(0);
    },
    TIMEOUT,
  );
});
