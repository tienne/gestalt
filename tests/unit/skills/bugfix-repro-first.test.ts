import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';

const readDoc = (path: string) => readFileSync(resolve('plugin/skills', path), 'utf-8');

/** 코드펜스 안의 `#` 줄은 절 경계로 보지 않는다. 하위 절은 함께 돌려준다 */
function section(markdown: string, heading: string): string {
  const level = heading.match(/^#+/)![0].length;
  const out: string[] = [];
  let inFence = false;
  let inside = false;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) inFence = !inFence;
    const found = inFence ? null : line.match(/^(#+) /);
    if (inside && found && found[1]!.length <= level) break;
    if (!inFence && line === heading) inside = true;
    if (inside) out.push(line);
  }
  if (!inside) throw new Error(`${heading} 절이 없다`);
  return out.join('\n');
}

const skillBody = (name: string) => {
  const path = `${name}/SKILL.md`;
  return parseSkillMd(readDoc(path), path).body;
};

describe('버그 수정 스펙의 재현 우선', () => {
  it('spec은 버그 수정인지 표시하고 애매하면 사용자에게 묻는다', () => {
    const rule = section(skillBody('spec'), '## 버그 수정 표시');
    expect(rule).toContain('`bugfix: true`를 넣는다');
    expect(rule).toMatch(/애매하다.*사용자에게 묻는다\. 짐작해서 넣거나 빼지 않는다/);
    expect(rule).toContain('실행 중에는 버그 수정인지 다시 판단하지 않으므로');
    expect(rule).toMatch(/`spec` 안이 아니라/);
  });

  it('solve는 버그 수정인지 애매하면 인터뷰 중에 묻고 스펙 생성에서는 묻지 않는다', () => {
    const body = skillBody('solve');
    const interview = section(body, '## Phase 1 — Interview (사람 참여)');
    expect(interview).toMatch(/버그 수정인지도 인터뷰에서 정한다.*애매하면 인터뷰 질문으로 묻는다/);
    expect(interview).toContain('../spec/SKILL.md#버그-수정-표시');

    const generation = section(body, '## Phase 2 — Spec 생성 (자율)');
    expect(generation).toContain('사람에게 묻지 않는다');
    expect(generation).toContain('"bugfix": true');
    expect(generation).toMatch(/`bugfix`는 인터뷰에서 버그 수정으로 정했을 때만.*묻지 않는다/);
  });

  it('재현이 안 되면 시도한 내용과 미증명을 남기고 수정은 계속한다', () => {
    const summary = section(skillBody('execute'), '### 버그 수정 스펙이면 재현부터');
    expect(summary).toMatch(/시도한 내용과 `미증명`.*`failed`가 아니라 `completed`로 낸다/);
    expect(summary).toContain('멈추거나 묻지 않고 계속한다');
    expect(summary).toContain('./references/bugfix-repro.md');

    const detail = readDoc('execute/references/bugfix-repro.md');
    expect(detail).toContain('../../_shared/execution-evidence.md');
    expect(section(detail, '## 결과 내기')).toContain('재현이 안 됐다고 `failed`로 내지 않는다');
    expect(section(detail, '## 수정 태스크')).toContain('멈추거나 사용자에게 묻지 않는다');

    const unattended = section(skillBody('solve'), '## 무인 구간');
    expect(unattended).toMatch(/재현이 안 돼도 멈추거나 묻지 않는다.*`미증명`.*수정을 계속한다/);
  });
});
