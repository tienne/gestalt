import type { EvidenceItem } from '#core/core/types.js';

/**
 * 근거를 항목 배열로 맞춘다. 문자열만 보내던 옛 호스트의 제출과 옛 이벤트를 note 하나로 읽는다.
 * 배열은 그대로 돌려준다
 */
export function normalizeEvidence(value: string | EvidenceItem[] | undefined): EvidenceItem[] {
  if (Array.isArray(value)) return value;
  return value ? [{ kind: 'note', text: value }] : [];
}
