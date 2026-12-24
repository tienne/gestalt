import type { EvidenceItem } from '#core/core/types.js';

/** 레포 루트와 패키지 폴더 어디서 돌아도 맞는 근거. 근거 내용을 보지 않는 테스트가 쓴다 */
export const CODE_EVIDENCE: EvidenceItem[] = [
  { kind: 'code', file: 'package.json', line: 2, excerpt: '"name": "' },
];

/** package.json을 JSON.stringify로 한 줄에 쓴 픽스처 레포에서 맞는 근거 */
export const FIXTURE_EVIDENCE: EvidenceItem[] = [
  { kind: 'code', file: 'package.json', line: 1, excerpt: '{"name":"fixture"' },
];
