import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { codeBlockContaining, section } from '../../helpers/skill-section.js';

const read = (rel: string) => readFileSync(resolve(rel), 'utf-8');

const SHARED = '../_shared/safety-evidence.md';
const STEPS = '## Skill Instructions';
const skills = ['blast-radius', 'diff-radius'].map((name) => ({
  name,
  steps: section(read(`plugin/skills/${name}/SKILL.md`), STEPS),
}));
const shared = read('plugin/skills/_shared/safety-evidence.md');

const evidenceLines = (block: string) => {
  const lines = block.split('\n');
  const start = lines.findIndex((l) => l.startsWith('**안전 근거**'));
  expect(start, '안전 근거 줄이 없다').toBeGreaterThan(-1);
  return lines.slice(start + 1).filter((l) => l.startsWith('- '));
};

describe('blast-radius와 diff-radius의 안전 근거', () => {
  it('두 스킬의 결과 양식에 파일:줄을 가리키는 안전 근거 줄이 있다', () => {
    for (const { name, steps } of skills) {
      const template = codeBlockContaining(steps, STEPS, '## 영향범위 분석 결과');
      const found = evidenceLines(template).filter((l) => !l.includes('안전 근거 없음'));
      expect(found.length, name).toBeGreaterThan(0);
      for (const line of found) expect(line, name).toMatch(/^- [\w./-]+\.\w+:\d+/);

      expect(steps, name).toContain('영향받는 파일의 코드를 읽고');
      expect(steps, name).toContain(`](${SHARED})`);
    }
  });

  it('근거를 못 찾으면 안전 근거가 없다고 적고 확인할 것을 같이 적는다', () => {
    for (const { name, steps } of skills) {
      expect(steps, name).toContain(
        '근거를 못 찾으면 "안전 근거 없음"이라고 적고 무엇을 확인하면 되는지도 같이 적습니다',
      );
      const template = codeBlockContaining(steps, STEPS, '## 영향범위 분석 결과');
      const missing = evidenceLines(template).filter((l) => l.includes('안전 근거 없음'));
      expect(missing.length, name).toBeGreaterThan(0);
      for (const line of missing) expect(line, name).toMatch(/확인할 것: \S/);
    }
  });

  it('아직 안 고친 코드에 쓰면 안전 근거 줄을 뺀다', () => {
    for (const { name, steps } of skills) {
      expect(steps, name).toContain('아직 안 고친 코드에 쓰면 안전 근거 줄을 뺍니다');
    }
    const judge = section(shared, '## 이미 고친 변경인지 본다');
    expect(judge).toContain('아직 안 고친 코드면 안전 근거 줄을 뺀다');
    for (const command of ['git diff <base>', 'git diff HEAD', 'git diff --cached']) {
      expect(judge).toContain(command);
    }
  });

  it('안전 근거를 적으려고 테스트를 돌리지 않는다', () => {
    for (const { name, steps } of skills) {
      expect(steps, name).toContain('안전 근거를 적으려고 테스트를 돌리지 않습니다');
    }
  });

  it('읽을 파일 수를 정하고 다 못 읽었으면 결과에 적는다', () => {
    for (const { name, steps } of skills) {
      expect(steps, name).toContain('최대 10개까지 읽습니다. 다 못 읽었으면');
    }
    expect(section(shared, '## 영향받는 파일의 코드를 읽는다')).toContain('최대 10개까지');
    expect(codeBlockContaining(shared, '## 적는 법', '읽지 않았습니다')).toContain('{M-N}개');
  });

  it('이미 있던 안내와 20개 넘을 때의 서브에이전트 규칙이 남아 있다', () => {
    for (const { name, steps } of skills) {
      expect(steps, name).toContain('`coChangeAvailable: false`면');
      expect(steps, name).toContain('`freshness.status`가 `stale`이면');
      expect(steps, name).toContain('`depthExhausted: true`면');
      expect(steps, name).toMatch(/20개를 넘으면 읽는 순서.*서브에이전트에 맡깁니다/);
    }
  });
});
