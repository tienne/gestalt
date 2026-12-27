import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadSkillBody } from '../../helpers/skill-section.js';

const read = (path: string): string =>
  loadSkillBody(resolve(process.cwd(), path), (f) => readFileSync(f, 'utf8'));
const review = read('plugin/skills/review/SKILL.md');
const loop = read('plugin/skills/review-loop/SKILL.md');

function section(doc: string, from: string, to: string): string {
  const start = doc.indexOf(from);
  expect(start).toBeGreaterThan(-1);
  const end = doc.indexOf(to, start + from.length);
  expect(end).toBeGreaterThan(start);
  return doc.slice(start, end);
}

describe('review 스킬의 위험 등급 게이트', () => {
  const gate = section(review, '**`prTarget`이 `github`이고', '이유 없이');

  it('GitHub PR에서 APPROVE가 나온 모든 라운드에 approve-gate를 부른다', () => {
    expect(gate).toContain('위 계산이 `APPROVE`면 모든 라운드에서 `approve-gate`를 부릅니다');
    expect(gate).toContain('approve-gate --pr <PR URL> --scope');
  });

  it('--pr이 빠져 등급을 안 본 응답으로는 승인하지 않는다', () => {
    expect(gate).toContain('응답의 `risk`가 `null`');
    expect(gate).toContain('그 응답으로는 `APPROVE`를 게시하지 않고');
  });

  it('high와 unknown만 막고 등급을 인자로 넘기지 않는다', () => {
    expect(gate).toContain('위험 등급이 `high`거나 등급을 못 구한(`unknown`) PR');
    expect(gate).toContain('`medium`과 `low`는 안 막고');
    expect(gate).toContain('등급을 인자로 넘기는 자리는 없습니다');
    expect(gate).not.toMatch(/--risk/);
  });

  it('리포트 등급과 다르면 게이트를 따른다', () => {
    expect(gate).toContain('등급이 다르면 게시 이벤트는 `approve-gate`를 따릅니다');
  });

  it('결과 표시의 판정 줄 바로 아래에 등급 줄이 온다', () => {
    expect(review).toContain('**판정**: PASS / BLOCK\n{riskLine}\n');
  });
});

describe('review-loop 스킬의 위험 등급 게이트', () => {
  it('승인 검사 명령에 --pr이 있고 high와 unknown을 막는다', () => {
    expect(loop).toMatch(/approve-gate[^\n]*(\\\n[^\n]*)*--pr/);
    expect(loop).toContain(
      '위험 등급이 `high`거나 등급을 못 구한(`unknown`) PR도 명시가 없으면 막는다',
    );
  });
});
