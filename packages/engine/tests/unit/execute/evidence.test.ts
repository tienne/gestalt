import { describe, expect, it } from 'vitest';
import type { EvidenceItem } from '#core/core/types.js';
import { normalizeEvidence } from '#engine/execute/evidence.js';

describe('normalizeEvidence', () => {
  it('문자열은 note 하나로 바꾼다', () => {
    expect(normalizeEvidence('확인했다')).toEqual([{ kind: 'note', text: '확인했다' }]);
  });

  it('배열은 그대로 돌려준다', () => {
    const items: EvidenceItem[] = [{ kind: 'code', file: 'a.ts', line: 1, excerpt: 'const a = 1' }];
    expect(normalizeEvidence(items)).toBe(items);
  });

  it('빈 문자열과 undefined는 빈 배열이다', () => {
    expect(normalizeEvidence('')).toEqual([]);
    expect(normalizeEvidence(undefined)).toEqual([]);
  });
});
