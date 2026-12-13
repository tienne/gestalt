import { describe, it, expect, vi } from 'vitest';
import type { Spec } from '#core/core/types.js';

const { log } = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('#core/core/log.js', () => ({ log }));

const { rememberSpec } = await import('#engine/spec/finalize.js');

const spec = {
  goal: '카드 결제 모듈',
  constraints: [],
  acceptanceCriteria: [],
  ontologySchema: { entities: [], relations: [] },
  gestaltAnalysis: [],
  metadata: {
    specId: 'spec-1',
    interviewSessionId: 'text-input',
    resolutionScore: 0,
    generatedAt: '2026-12-13T00:00:00.000Z',
  },
} as unknown as Spec;

describe('rememberSpec', () => {
  it('메모리 기록이 던져도 예외 없이 끝나고 로그를 남긴다', () => {
    const addSpec = vi.fn(() => {
      throw new Error('disk full');
    });

    expect(() => rememberSpec(spec, null, { addSpec })).not.toThrow();
    expect(addSpec).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('스펙을 메모리에 기록하지 못했어요:', expect.any(Error));
  });
});
