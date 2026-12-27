import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildWorkerPrompt } from '#conductor/conductor/launcher.js';
import type { Order } from '#conductor/conductor/types.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { loadSkillBody } from '../../helpers/skill-section.js';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');

const DOCS = [
  'plugin/skills/ship/SKILL.md',
  'plugin/skills/pr/SKILL.md',
  'plugin/skills/handoff/SKILL.md',
  'plugin/skills/dispatch/SKILL.md',
  'plugin/skills/local-pr/SKILL.md',
  'plugin/skills/execute/SKILL.md',
  'plugin/skills/review-reply/SKILL.md',
  'plugin/skills/_shared/multi-pr.md',
];

const PLAN_CHILD: Partial<Order> = {
  planUnit: {
    index: 0,
    taskIds: ['task-1'],
    sharedBranch: 'feat/plan-1',
    dependsOn: [],
    retries: 0,
  },
};

/** 실행 응답의 필드 이름과 붙일 자리를 한 줄에서 같이 말하는 안내만 센다 */
function specLineGuides(text: string): string[] {
  return text
    .split('\n')
    .filter((line) => line.includes('`commitTrailer`') && line.includes('커밋 메시지 끝'));
}

describe('커밋 스펙 줄 안내', () => {
  it('스킬 문서와 워커 지시서에 스펙 줄 안내가 있다', () => {
    const prompts = [
      ['워커 지시서', buildWorkerPrompt(order(), worker())] as const,
      ['계획 자식 지시서', buildWorkerPrompt(order(PLAN_CHILD), worker())] as const,
    ];
    const sources = [...DOCS.map((path) => [path, loadSkillBody(path, read)] as const), ...prompts];

    for (const [name, text] of sources) {
      expect(specLineGuides(text), name).not.toEqual([]);
      expect(text, name).not.toContain('Gestalt-Session');
    }

    for (const [name, prompt] of prompts) {
      expect(prompt, name).toContain('마지막 문단이 이미 트레일러면');
      expect(prompt, name).toContain('다른 작업의 커밋에는');
    }
  });
});
