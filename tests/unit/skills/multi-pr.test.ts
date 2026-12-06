import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SHARED_LINK = '../_shared/multi-pr.md';
const SPEC = 'plugin/skills/spec/SKILL.md';
const HANDOFF = 'plugin/skills/handoff/SKILL.md';
const DISPATCH = 'plugin/skills/dispatch/SKILL.md';

function read(path: string): string {
  return readFileSync(resolve(path), 'utf-8');
}

/** `## <제목>`으로 시작하는 절 하나를 다음 `## ` 앞까지 자른다 */
function section(raw: string, heading: string): string {
  const start = raw.indexOf(`## ${heading}`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const next = raw.indexOf('\n## ', start + 3);
  return next === -1 ? raw.slice(start) : raw.slice(start, next);
}

describe('PR 여러 개로 나뉘는 일', () => {
  it.each([SPEC, HANDOFF, DISPATCH])('%s가 공용 문서로 가는 링크를 갖고 대상이 있다', (path) => {
    expect(read(path)).toContain(`](${SHARED_LINK})`);
    expect(existsSync(resolve(dirname(resolve(path)), SHARED_LINK))).toBe(true);
  });

  it('spec 예시가 머지 순서와 의존을 따로 적고 의존 없는 PR과 의존 이유를 함께 적는다', () => {
    const body = section(read(SPEC), '일이 PR 여러 개로 나뉠 때');
    const example = body.match(/```json\n([\s\S]*?)```/)?.[1] ?? '';
    expect(example).toContain('머지 순서(의존 아님)');
    expect(example).toContain('의존 없음');
    expect(example).toMatch(/에 의존 \(.+\)/);
  });

  it('spec이 추론 서브에이전트에 PR 절을 함께 넘기게 한다', () => {
    const body = section(read(SPEC), 'Passthrough Mode');
    expect(body).toContain('"일이 PR 여러 개로 나뉠 때" 절도 함께 넘긴다');
  });

  it('handoff 지시서 항목에 PR 하나로 끝나고 멈추는 자리가 있다', () => {
    const body = section(read(HANDOFF), '3단계');
    expect(body).toContain('다음 PR로 이어가지 않는다');
    expect(body).toContain('`worker_done`으로 멈춘다');
  });

  it('handoff가 의존을 따라서만 브랜치를 쌓게 한다', () => {
    const raw = read(HANDOFF);
    expect(raw).toContain('브랜치는 PR끼리의 실제 의존을 따라서만 쌓는다');
    expect(raw).toContain('--base-branch');
  });

  it('dispatch가 PR 하나 크기의 태스크를 끝난 워커 터미널에 이어 넣지 않는다', () => {
    const raw = read(DISPATCH);
    expect(raw).toContain('### PR 하나 크기의 태스크는 태스크마다 새 세션');
    expect(raw).toContain('끝난 워커 터미널에 이어 넣지 않는다');
  });

  it('공용 문서가 인계 문서에 적을 것을 정한다', () => {
    const body = section(read('plugin/skills/_shared/multi-pr.md'), '4. 인계 문서');
    for (const item of ['PR URL', '정한 것', '남은 질문', '다음 PR이 알아야 할 것']) {
      expect(body, item).toContain(item);
    }
  });

  it('handoff와 공용 문서가 같은 인계 문서 자리를 쓴다', () => {
    const shared = read('plugin/skills/_shared/multi-pr.md');
    const handoff = read(HANDOFF);
    for (const place of ['~/.gestalt/handoffs/<묶음 이름>/', '<PR 이름>-handoff.md']) {
      expect(shared, place).toContain(place);
      expect(handoff, place).toContain(place);
    }
  });
});
