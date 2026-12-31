import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SHARED = 'plugin/skills/_shared/multi-pr.md';
const SPEC = 'plugin/skills/spec/SKILL.md';
const HANDOFF = 'plugin/skills/handoff/SKILL.md';
const DISPATCH = 'plugin/skills/dispatch/SKILL.md';
const EXECUTE = 'plugin/skills/execute/SKILL.md';
const DEFERRED = 'plugin/skills/execute/references/deferred-evaluate.md';
const DEFERRED_LINK = '../execute/SKILL.md#미룬-evaluate-이어-받기';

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

/** `### <제목>` 소절 하나를 다음 `### `나 `## `, 구분선 앞까지 자른다 */
function subsection(raw: string, heading: string): string {
  const start = raw.indexOf(`### ${heading}`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const ends = ['\n### ', '\n## ', '\n---']
    .map((marker) => raw.indexOf(marker, start + 4))
    .filter((i) => i !== -1);
  return raw.slice(start, ends.length > 0 ? Math.min(...ends) : undefined);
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

  it('공용 문서가 1~5절을 모두 갖는다', () => {
    const raw = read(SHARED);
    for (const heading of ['1. ', '2. ', '3. ', '4. ', '5. ']) {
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

  it('dispatch가 PR 여러 개로 나뉜 계획을 PR 묶음으로 handoff에 넘겨 PR마다 새 세션을 띄운다', () => {
    const raw = read(DISPATCH);
    expect(section(raw, '1단계')).toContain('개수로 거르지 않고 2단계로 간다');
    const route = section(raw, '2단계');
    expect(route).toContain('### PR 여러 개로 나뉜 계획은 PR마다 handoff로 보낸다');
    expect(route).toContain('아래에서는 이 모음을 PR 묶음이라 부른다');
    expect(route).toContain('서로 의존하는 순서대로');
    expect(route).toContain('태스크를 마칠 때마다 같은 `cwd`로 `execute_task`를 낸다');
    expect(route).toContain('코디네이터가 `evolve_re_execute`로 대신 낸다');
    expect(route).toContain('이때 `cwd`는 넣지 않는다');
    expect(route).toContain('noCodeChange: true');
    const brief = section(raw, '3단계');
    expect(brief).toContain('이 브리핑으로 넣지 않는다');
    expect(brief).toContain('`sourceACIds`의 id로 현재 스펙에서 찾은 완료 조건');
    expect(brief).toContain('`taskContext`가 그 태스크 것이면');
    expect(brief).toContain('받을 길이 없다');
    expect(brief).not.toContain('PR 묶음의 태스크마다 `taskContext.taskPrompt`를');
    expect(brief).toContain('앞 PR이 남긴 인계 문서의 경로');
    expect(brief).toContain('같은 `cwd`로 `execute_task`를 내라는 말');
    expect(brief).toContain('코디네이터가 대신 낸다고 알린다');
    const next = section(raw, '5단계');
    expect(next).toContain('### PR 여러 개로 나뉜 계획은 PR마다 새 세션');
    expect(next).toContain('다시 handoff로 보내');
    const doNot = section(raw, 'Do-NOT');
    expect(doNot).toContain('같은 워크트리 터미널에 뿌리지 않는다');
    expect(doNot).toContain('끝난 워커 터미널에 이어 넣지 않는다');
    const errors = section(raw, '에러 처리');
    expect(errors).toContain('PR 묶음으로 나눠');
    expect(errors).toContain('handoff의 PR 여러 개 경로');
    const report = section(raw, '완료 보고');
    expect(report).toContain('PR마다 URL과 브랜치, 인계 문서 경로');
    expect(report).toContain('그 PR 묶음에 넣은 태스크');
  });

  it('dispatch가 PR 여러 개로 나뉜 계획의 evaluate를 PR이 다 머지된 뒤로 미룬다', () => {
    const raw = read(DISPATCH);
    expect(section(raw, '1단계')).toContain('PR이 다 머지될 때까지 미룬다');
    const route = section(raw, '2단계');
    expect(route).toContain('이 워크트리에서 evaluate로 넘기지 않는다');
    expect(route).toContain('이 워크트리에 기본 브랜치를 받아 온 뒤');
    expect(section(raw, '5단계')).toContain(
      'PR 묶음의 결과가 다 들어왔으면 evaluate로 넘기지 않고',
    );
    expect(section(raw, '에러 처리')).toContain('evaluate는 PR이 다 머지된 뒤에 돌린다');
    expect(section(raw, '완료 보고')).toContain('evaluate를 미뤘다는 사실');
  });

  it('dispatch가 미룬 evaluate를 기록으로 남기고 이어 받는 절차로 보낸다', () => {
    const raw = read(DISPATCH);
    const route = section(raw, '2단계');
    expect(route).toContain(DEFERRED_LINK);
    expect(route).toContain('`evaluate-deferred.md`');
    expect(route).toContain('실행 세션 UUID와 PR 목록');
    expect(section(raw, '5단계')).toContain('미룬 기록을 남기고');
    expect(section(raw, '에러 처리')).toContain(DEFERRED_LINK);
    expect(section(raw, '완료 보고')).toContain('미룬 기록 경로, 실행 세션 UUID');
  });

  it('handoff가 PR 묶음 워커에 evaluate를 맡기지 않고 미룬 기록을 보고한다', () => {
    const raw = read(HANDOFF);
    const multi = subsection(raw, 'PR 여러 개로 나뉘는 일');
    expect(multi).toContain('워커는 evaluate를 부르지 않는다');
    expect(multi).toContain(DEFERRED_LINK);
    expect(section(raw, '완료 보고')).toContain('미룬 evaluate 기록 경로');
  });

  it('공용 문서 5절이 미룬 evaluate 기록의 자리와 적을 것을 정한다', () => {
    const body = section(read(SHARED), '5. 미룬 evaluate 기록');
    expect(body).toContain('`evaluate-deferred.md`');
    for (const item of [
      '실행 세션 UUID',
      '코디네이터 워크트리 경로',
      '기본 브랜치 이름',
      'PR마다 URL과 브랜치',
    ]) {
      expect(body, item).toContain(item);
    }
    expect(body).toContain('같은 파일에 PR을 덧붙인다');
    expect(body).toContain(DEFERRED_LINK);
  });

  it('execute가 미룬 evaluate를 이어 받는 절차를 둔다', () => {
    const raw = read(EXECUTE);
    expect(section(raw, 'Full Pipeline')).toContain('(#미룬-evaluate-이어-받기)');
    expect(subsection(raw, '미룬 evaluate 이어 받기')).toContain(
      '(./references/deferred-evaluate.md)',
    );
    const body = read(DEFERRED);
    // 진입 조건: UUID로 부르고 상태와 남은 태스크를 본다
    expect(body).toContain('`active`나 `latest`로 부르지 않는다');
    expect(body).toContain('`resumeContext.nextTaskIds`가 비었으면 이어 받는다');
    expect(body).toContain('남았으면 제출 안 한 PR 묶음이 있는 것이라 dispatch로 돌아간다');
    // Evolve로 새 PR을 기다리는 세션도 같은 자리에서 이어 받는다
    expect(body).toContain('| `true` | `fix` |');
    expect(body).toContain('| `false` | `fix` |');
    expect(body).toContain('| `true` | `re_executing` |');
    expect(body).toContain('status의 `taskBreakerThreshold`부터 본다');
    expect(body).toContain('status의 `taskResults` 개수를 `resumeContext.totalTasks`와 비교한다');
    // 표 밖 조합에서는 멈춘다. 표 뒤에 빈 줄이 있어야 다음 불릿이 표 행으로 안 읽힌다
    expect(body).toMatch(/\| 그 밖의 조합 \|[^\n]*보고하고 멈춘다 \|\n\n- 세션 기록은/);
    expect(body).toContain('`evolveStage`가 `fix`인 두 행 가운데');
    // 머지 확인과 일부만 머지됐을 때
    expect(body).toContain('gh pr view <PR URL> --json state,mergedAt,baseRefName');
    expect(body).toContain('| 하나라도 `OPEN` | evaluate를 부르지 않는다');
    expect(body).toContain('| `CLOSED` |');
    // 기본 브랜치 받기와 지워진 체크아웃
    expect(body).toContain('git merge --ff-only origin/<기본 브랜치>');
    // 작업 트리 확인이 엔진이 남긴 활성 기록을 커밋 안 한 변경으로 읽지 않는다
    expect(body).toContain("':(exclude,glob)**/.gestalt/active-session.json'");
    expect(body).toContain("':(exclude,glob)**/.claude/rules/gestalt-active.md'");
    expect(body).toContain("':(exclude,glob)**/.grok/rules/gestalt-active.md'");
    expect(body).toContain('`git diff -- AGENTS.md`');
    expect(body).toContain('evaluate마다 `cwd`를 싣는다');
    expect(body).toContain('`git remote get-url origin`');
    expect(body).toContain('"cwd": "<평가할 체크아웃>"');
    expect(body).toContain('gh pr diff <PR URL> --name-only');
    // Evolve로 가면 PR로 다시 돈다
    expect(body).toContain('바로 고쳐 커밋하지 않는다');
    expect(body).toContain('| Flow A |');
    expect(body).toContain('고칠 PR의 URL과 브랜치를 미룬 기록에 덧붙인다');
    expect(body).toContain('| Flow B, C |');
    expect(body).toContain('handoff의 PR 여러 개 경로');
    expect(body).toContain('`evolve_re_execute`');
    expect(relativeLinks(DEFERRED)).toContain(resolve(SHARED));
    for (const target of relativeLinks(DEFERRED)) {
      expect(existsSync(target), target).toBe(true);
    }
  });

  it('공용 문서가 인계 문서에 적을 것을 정한다', () => {
    const body = section(read(SHARED), '4. 인계 문서');
    for (const item of [
      'PR URL',
      '정한 것',
      '남은 질문',
      '다음 PR이 알아야 할 것',
      '리뷰 근거: 지시서에서 정한 것. 못 돌렸으면 그 사실과 이유',
      '`worker_done` 본문에는 인계 문서 경로와 리뷰 근거 한 줄을 적는다',
      '리뷰 근거는 지시서에서 정한 것이고 못 돌렸으면 그 사실과 이유다',
    ]) {
      expect(body, item).toContain(item);
    }
  });

  it('워커는 지시서에 적힌 리뷰와 끝나는 자리를 따른다', () => {
    const body = section(read(SHARED), '3. ');
    expect(body).toContain('지시서에 적힌 리뷰를 거쳐 정해진 자리(draft나 ready)까지');
    expect(body).toContain('다음 PR로 이어가지 않는다');
    expect(body).toContain(
      '예외는 [handoff 3단계](../handoff/SKILL.md)의 Copilot 생략 한 줄뿐이다',
    );
  });

  it('handoff와 공용 문서가 같은 인계 문서 자리를 쓴다', () => {
    const shared = read(SHARED);
    const handoff = read(HANDOFF);
    for (const place of ['~/.gestalt/handoffs/<묶음 이름>/', '<PR 이름>-handoff.md']) {
      expect(shared, place).toContain(place);
      expect(handoff, place).toContain(place);
    }
    expect(section(shared, '4. 인계 문서')).toContain('PR마다 폴더를 따로 만들지 않는다');
  });
});
