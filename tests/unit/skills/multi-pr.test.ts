import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SHARED = 'plugin/skills/_shared/multi-pr.md';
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

/** 마크다운 상대 링크를 문서 위치 기준 절대 경로로 푼다. 외부 링크와 앵커만 있는 링크는 뺀다 */
function relativeLinks(path: string): string[] {
  const base = dirname(resolve(path));
  return [...read(path).matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1]!)
    .filter((href) => !/^[a-z]+:/i.test(href) && !href.startsWith('#'))
    .map((href) => resolve(base, href.split('#')[0]!));
}

describe('PR 여러 개로 나뉘는 일', () => {
  it.each([SPEC, HANDOFF, DISPATCH])('%s가 공용 문서로 가는 링크를 갖는다', (path) => {
    expect(relativeLinks(path)).toContain(resolve(SHARED));
  });

  it('공용 문서의 상대 링크가 모두 있는 파일을 가리킨다', () => {
    const links = relativeLinks(SHARED);
    expect(links.length).toBeGreaterThan(0);
    for (const target of links) {
      expect(existsSync(target), target).toBe(true);
    }
  });

  it('공용 문서가 1~4절을 모두 갖는다', () => {
    const raw = read(SHARED);
    for (const heading of ['1. ', '2. ', '3. ', '4. ']) {
      section(raw, heading);
    }
  });

  it('공용 문서 2절 표가 base를 고르는 네 경우를 모두 행으로 둔다', () => {
    const body = section(read(SHARED), '2. ');
    for (const row of [
      '| 의존 없음 |',
      '| PR 하나에 의존 |',
      '| 의존한 PR이 이미 머지됨 |',
      '| PR 둘 이상에 의존 |',
    ]) {
      expect(body, row).toContain(row);
    }
  });

  it('spec 예시가 머지 순서와 의존을 따로 적고 의존 없는 PR과 의존 이유를 함께 적는다', () => {
    const body = section(read(SPEC), '일이 PR 여러 개로 나뉠 때');
    const example = body.match(/```json\n([\s\S]*?)```/)?.[1] ?? '';
    expect(example).toContain('머지 순서(의존 아님)');
    expect(example).toContain('의존 없음');
    expect(example).toMatch(/에 의존 \(.+\)/);
  });

  it('spec이 추론 서브에이전트에 PR 절을 함께 넘기게 한다', () => {
    expect(section(read(SPEC), 'Passthrough Mode')).toContain('일이 PR 여러 개로 나뉠 때');
  });

  it('handoff 지시서 항목에 PR 하나로 끝나고 멈추는 자리가 있다', () => {
    const body = section(read(HANDOFF), '3단계');
    expect(body).toContain('`worker_done`');
    expect(body).toContain('인계 문서');
  });

  it('handoff가 의존을 따라서만 브랜치를 쌓고 의존 없는 PR은 동시에 띄운다', () => {
    const raw = read(HANDOFF);
    const pick = section(raw, '1단계');
    expect(pick).toContain('multi-pr.md');
    expect(pick).toContain('의존이 없는 PR은 기본 브랜치');
    expect(pick).toContain('이미 머지');
    expect(pick).toContain('둘 이상에 의존');
    expect(section(raw, 'Do-NOT')).toContain('머지 순서대로 브랜치를 쌓지 않는다');
    expect(section(raw, '4단계')).toContain('--base-branch');
  });

  it('dispatch가 PR 하나 크기의 태스크를 handoff로 보내 PR마다 새 세션을 띄운다', () => {
    const raw = read(DISPATCH);
    const route = section(raw, '2단계');
    expect(route).toContain('### PR 하나 크기의 태스크는 handoff로 보낸다');
    expect(route).toContain('`worker_done`');
    expect(route).toContain('noCodeChange: true');
    expect(section(raw, '3단계')).toContain('인계 문서');
    expect(raw).toContain('### PR 하나 크기의 태스크는 태스크마다 새 세션');
    const doNot = section(raw, 'Do-NOT');
    expect(doNot).toContain('같은 워크트리 터미널에 뿌리지 않는다');
    expect(doNot).toContain('끝난 워커 터미널에 이어 넣지 않는다');
  });

  it('공용 문서가 인계 문서에 적을 것을 정한다', () => {
    const body = section(read(SHARED), '4. 인계 문서');
    for (const item of ['PR URL', '정한 것', '남은 질문', '다음 PR이 알아야 할 것']) {
      expect(body, item).toContain(item);
    }
  });

  it('handoff와 공용 문서가 같은 인계 문서 자리를 쓴다', () => {
    const shared = read(SHARED);
    const handoff = read(HANDOFF);
    for (const place of ['~/.gestalt/handoffs/<묶음 이름>/', '<PR 이름>-handoff.md']) {
      expect(shared, place).toContain(place);
      expect(handoff, place).toContain(place);
    }
  });
});
