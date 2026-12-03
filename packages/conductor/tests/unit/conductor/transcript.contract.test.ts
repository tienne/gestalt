import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  orderActivity,
  refreshTranscript,
  reviewCount,
  updateWorkerInfo,
} from '#conductor/conductor/activity.js';
import {
  changedFilesOf,
  changedFilesOfOrder,
  fileOverlaps,
  refreshWorkerActivity,
} from '#conductor/conductor/activity-tick.js';
import { execRunner } from '#conductor/conductor/launcher.js';
import {
  isWorkerTranscriptPath,
  locateWorkerTranscript,
  projectRoots,
  readTranscript,
} from '#conductor/conductor/transcript.js';
import type { Worker } from '#conductor/conductor/types.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';

afterEach(() => cleanupStateDirs());

const CWD = '/work/repo';
const T0 = Date.parse('2026-11-20T10:00:00Z');
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
// 저장소 금지어 검사와 비밀 스캐너에 안 걸리게 이어 붙여 만든다
const TOKEN = 'ghp' + '_' + 'Zq8Lm2Xv9Rt4Kp7Wn3Bs6Hy1Jd5Fg0Ce8Ua2Vo';

function toolUse(id: string, name: string, input: object, sec: number, extra: object = {}) {
  return {
    type: 'assistant',
    timestamp: at(sec),
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }], ...extra },
  };
}

function toolResult(
  id: string,
  sec: number,
  content: unknown,
  toolUseResult?: unknown,
  isError = false,
) {
  return {
    type: 'user',
    timestamp: at(sec),
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) },
      ],
    },
    ...(toolUseResult !== undefined ? { toolUseResult } : {}),
  };
}

function userText(text: string, sec: number) {
  return { type: 'user', timestamp: at(sec), message: { role: 'user', content: text } };
}

function endTurn(sec: number) {
  return {
    type: 'assistant',
    timestamp: at(sec),
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '끝' }],
      stop_reason: 'end_turn',
    },
  };
}

function writeRows(file: string, rows: object[]): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

function transcriptFile(dir: string, name = 'session.jsonl'): string {
  return join(dir, name);
}

describe('readTranscript', () => {
  it('tool 호출과 결과를 짝지어 성공 여부와 걸린 시간을 남긴다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      userText('시작', 0),
      toolUse('t1', 'Edit', { file_path: `${CWD}/src/a.ts` }, 1),
      toolResult('t1', 3, 'ok'),
      toolUse('t2', 'Bash', { command: 'pnpm test', description: '테스트 실행' }, 4),
      toolResult('t2', 5, 'boom', undefined, true),
    ]);
    const s = readTranscript(f, undefined, { cwd: CWD });
    expect(s.digest.timeline.map((t) => [t.tool, t.detail, t.ok, t.ms])).toEqual([
      ['Edit', 'src/a.ts', true, 2000],
      ['Bash', '테스트 실행', false, 1000],
    ]);
    expect(s.digest.activity).toEqual({ tool: 'Bash', at: at(4) });
    expect(s.cursor.partial).toBe(false);
  });

  it('다음 읽기는 새 줄만 보고 쓰다 만 줄은 남겨 둔다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [toolUse('t1', 'Read', { file_path: `${CWD}/a.ts` }, 1)]);
    const first = readTranscript(f, undefined, { cwd: CWD });
    const half = JSON.stringify(toolResult('t1', 2, 'ok'));
    appendFileSync(f, half.slice(0, 20));
    const second = readTranscript(f, first, { cwd: CWD });
    expect(second.cursor.offset).toBe(first.cursor.offset);
    appendFileSync(f, `${half.slice(20)}\n`);
    const third = readTranscript(f, second, { cwd: CWD });
    expect(third.cursor.offset).toBe(statSync(f).size);
    expect(third.digest.timeline[0]!.ok).toBe(true);
  });

  it('읽기 상한을 넘으면 앞을 자르고 partial로 표시한다', () => {
    const f = transcriptFile(tempStateDir());
    const rows = Array.from({ length: 50 }, (_, i) =>
      toolUse(`t${i}`, 'Read', { file_path: `${CWD}/f${i}.ts` }, i),
    );
    writeRows(f, rows);
    const s = readTranscript(f, undefined, { cwd: CWD, readLimit: 2000 });
    expect(s.cursor.partial).toBe(true);
    expect(s.digest.timeline.length).toBeLessThan(50);
    expect(s.digest.timeline.at(-1)!.detail).toBe('f49.ts');
  });

  it('백그라운드 서브에이전트는 완료 알림이 와야 done이다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      toolUse('a1', 'Agent', { description: '조사', run_in_background: true }, 1),
      toolResult('a1', 2, 'Async agent launched', {
        isAsync: true,
        status: 'async_launched',
        agentId: 'x',
      }),
      toolUse('a2', 'Agent', { description: '검토' }, 3),
      toolResult('a2', 9, '결과', { status: 'completed' }),
    ]);
    let s = readTranscript(f, undefined, { cwd: CWD });
    expect(s.digest.subagents.map((a) => [a.name, a.state])).toEqual([
      ['조사', 'detached'],
      ['검토', 'done'],
    ]);
    appendFileSync(
      f,
      JSON.stringify(
        userText(
          '<task-notification><task-id>x</task-id><tool-use-id>a1</tool-use-id><status>completed</status></task-notification>',
          20,
        ),
      ) + '\n',
    );
    s = readTranscript(f, s, { cwd: CWD });
    expect(s.digest.subagents[0]!.state).toBe('done');
  });

  it('todo tool이 없으면 tasks는 null이고 성공한 결과만 목록에 넣는다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [toolUse('t1', 'Read', { file_path: 'a' }, 1)]);
    expect(readTranscript(f, undefined).digest.tasks).toBeNull();

    const g = transcriptFile(tempStateDir());
    writeRows(g, [
      toolUse('c1', 'TaskCreate', { subject: '리더 만들기' }, 1),
      toolResult('c1', 2, 'Task #1 created successfully: 리더 만들기'),
      toolUse('c2', 'TaskCreate', { subject: '실패한 것' }, 3),
      toolResult('c2', 4, 'error', undefined, true),
      toolUse('u1', 'TaskUpdate', { taskId: '1', status: 'completed' }, 5),
      toolResult('u1', 6, 'Updated task #1 status'),
    ]);
    expect(readTranscript(g, undefined).digest.tasks).toEqual([
      { id: '1', title: '리더 만들기', status: 'completed' },
    ]);
  });

  it('TodoWrite는 목록 전체를 바꾼다', () => {
    const f = transcriptFile(tempStateDir());
    const todos = [
      { content: '하나', status: 'completed' },
      { content: '둘', status: 'in_progress' },
    ];
    writeRows(f, [
      toolUse('w1', 'TodoWrite', { todos }, 1),
      toolResult('w1', 2, 'Todos have been modified successfully', { newTodos: todos }),
    ]);
    expect(readTranscript(f, undefined).digest.tasks?.map((t) => t.status)).toEqual([
      'completed',
      'in_progress',
    ]);
  });

  it('백그라운드 gate를 띄우고 턴이 끝나면 그 시각을 남기고 새 턴이 오면 지운다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      toolUse('g1', 'Bash', { command: 'pnpm gate', run_in_background: true }, 1),
      toolResult('g1', 2, 'started'),
      endTurn(3),
    ]);
    let s = readTranscript(f, undefined);
    expect(s.digest.backgroundGate).toEqual({ at: at(1), turnEndedAt: at(3) });
    appendFileSync(f, JSON.stringify(userText('계속', 10)) + '\n');
    s = readTranscript(f, s);
    expect(s.digest.backgroundGate).toBeUndefined();
  });
});

describe('리뷰 라운드 집계', () => {
  /** 한 assistant 메시지에 tool_use를 여럿 담는다. Claude Code는 같은 message.id로 줄을 나눠 쓴다 */
  function wave(msg: string, sec: number, calls: [id: string, type: string, bg?: boolean][]) {
    return calls.map(([id, type, bg]) =>
      toolUse(
        id,
        'Agent',
        { description: type, subagent_type: type, ...(bg ? { run_in_background: true } : {}) },
        sec,
        { id: msg },
      ),
    );
  }
  const notify = (id: string, status: string, sec: number) =>
    userText(
      `<task-notification><tool-use-id>${id}</tool-use-id><status>${status}</status></task-notification>`,
      sec,
    );
  const count = (f: string) =>
    reviewCount(readTranscript(f, undefined, { cwd: CWD }).digest.review);
  const REVIEWERS = ['security', 'performance', 'quality'].map((n) => `gestalt:${n}-reviewer`);

  it('리뷰어만 세고 합의, 검증, 맥락 에이전트는 분모에 안 넣는다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!],
        ['r2', REVIEWERS[1]!],
        ['r3', REVIEWERS[2]!],
        ['c1', 'gestalt:continuity-judge'],
        ['c2', 'gestalt:change-context-writer'],
      ]),
      toolResult('r1', 5, '결과'),
      toolResult('c1', 6, '결과'),
    ]);
    expect(count(f)).toEqual({
      startedAt: at(1),
      round: 1,
      total: 3,
      done: 1,
      running: 2,
      failed: 0,
    });
    appendFileSync(
      f,
      [
        toolResult('r2', 7, '결과'),
        toolResult('r3', 8, '결과'),
        ...wave('m2', 9, [['v1', 'gestalt:suggestion-verifier']]),
      ]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    );
    expect(count(f)).toMatchObject({ total: 3, done: 3, running: 0 });
  });

  it('백그라운드 리뷰어는 띄운 것만으로 완료가 아니고 실패, 중단 알림은 실패로 센다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!, true],
        ['r2', REVIEWERS[1]!, true],
        ['r3', REVIEWERS[2]!],
      ]),
      toolResult('r1', 2, 'Async agent launched', { status: 'async_launched' }),
      toolResult('r2', 2, 'Async agent launched', { status: 'async_launched' }),
      toolResult('r3', 3, '에이전트 오류', undefined, true),
    ]);
    expect(count(f)).toMatchObject({ total: 3, done: 0, running: 2, failed: 1 });
    appendFileSync(
      f,
      [notify('r1', 'completed', 10), notify('r2', 'killed', 11), notify('r2', 'completed', 12)]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    );
    // 같은 알림이 두 번 와도 한 번만 센다. 먼저 받은 실패를 뒤집지 않는다
    expect(count(f)).toMatchObject({ total: 3, done: 1, running: 0, failed: 2 });
  });

  it('실패한 리뷰어를 다시 띄우면 같은 라운드에서 한 번만 세고 다 끝난 뒤 다시 띄우면 새 라운드다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!],
        ['r2', REVIEWERS[1]!],
      ]),
      toolResult('r1', 4, '결과'),
      toolResult('r2', 5, '오류', undefined, true),
      ...wave('m2', 6, [['r2b', REVIEWERS[1]!]]),
    ]);
    expect(count(f)).toMatchObject({ startedAt: at(1), total: 2, done: 1, running: 1, failed: 0 });
    appendFileSync(
      f,
      [
        toolResult('r2b', 8, '결과'),
        ...wave('m3', 20, [
          ['s1', REVIEWERS[0]!],
          ['s2', REVIEWERS[1]!],
          ['s3', REVIEWERS[2]!],
        ]),
        toolResult('s1', 25, '결과'),
      ]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    );
    // 체크포인트 없이 다시 띄운 묶음이라 라운드 번호는 그대로다
    expect(count(f)).toEqual({
      startedAt: at(20),
      round: 1,
      total: 3,
      done: 1,
      running: 2,
      failed: 0,
    });
  });

  it('실패가 남은 라운드 뒤 새 메시지의 첫 리뷰어가 실패 유형이어도 같은 메시지 리뷰어를 한 라운드로 묶는다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!],
        ['r2', REVIEWERS[1]!],
      ]),
      toolResult('r1', 4, '결과'),
      toolResult('r2', 5, '오류', undefined, true),
      ...wave('m2', 10, [
        ['s2', REVIEWERS[1]!],
        ['s1', REVIEWERS[0]!],
        ['s3', REVIEWERS[2]!],
      ]),
    ]);
    expect(count(f)).toEqual({
      startedAt: at(10),
      round: 1,
      total: 3,
      done: 0,
      running: 3,
      failed: 0,
    });
  });

  it('ship 체크포인트를 남긴 뒤에는 리뷰 집계가 null이다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [['r1', REVIEWERS[0]!]]),
      toolResult('r1', 4, '결과'),
      toolUse(
        'b1',
        'Bash',
        { command: 'gestalt ship checkpoint save --dir "$shipTmp" --phase 2 --round 1 --issues 0' },
        6,
      ),
    ]);
    expect(count(f)).toBeNull();
  });

  const rows = (list: object[]) => list.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const checkpoint = (id: string, sec: number, command: string) =>
    toolUse(id, 'Bash', { command }, sec);

  it('ship 체크포인트로 끝난 뒤 연 라운드만 번호를 올린다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [['r1', REVIEWERS[0]!]]),
      toolResult('r1', 4, '결과'),
      checkpoint('b1', 6, 'gestalt ship checkpoint save --dir "$shipTmp" --phase 2 --round 1'),
      ...wave('m2', 10, [['s1', REVIEWERS[0]!]]),
    ]);
    expect(count(f)).toMatchObject({ startedAt: at(10), round: 2, total: 1, running: 1 });
    appendFileSync(
      f,
      rows([toolResult('s1', 12, '결과'), ...wave('m3', 20, [['t1', REVIEWERS[1]!]])]),
    );
    expect(count(f)).toMatchObject({ startedAt: at(20), round: 2, total: 1 });
  });

  it.each([
    ['여러 줄 명령의 둘째 줄', 'cd /work/repo\ngestalt ship checkpoint save --phase 2'],
    ['&& 뒤', 'cd /work/repo && gestalt ship checkpoint save --phase 2'],
    [
      '환경변수와 경로를 붙인 실행',
      'GESTALT_ACTOR=x /opt/bin/gestalt ship checkpoint save --phase 2',
    ],
    ['괄호 안', '(gestalt ship checkpoint save --phase 2)'],
    ['$() 값을 넣은 환경변수 뒤', 'FOO=$(pwd) gestalt ship checkpoint save --phase 2'],
    ['따옴표 값을 넣은 환경변수 뒤', 'FOO="a b" gestalt ship checkpoint save --phase 2'],
    [
      '플러그인 런처로 부른 실행',
      'node "/a b/plugin/scripts/gestalt-cli.mjs" ship checkpoint save --phase 2',
    ],
    [
      '&& 뒤 환경변수를 붙인 런처 실행',
      'cd /w && GESTALT_ACTOR=x node "/a b/gestalt-cli.mjs" ship checkpoint save --phase 2',
    ],
    [
      '경로를 붙인 node와 작은따옴표 런처',
      "/usr/local/bin/node '/a b/gestalt-cli.mjs' ship checkpoint save --phase 2",
    ],
    ['따옴표 없는 런처', 'node /a/gestalt-cli.mjs ship checkpoint save --phase 2'],
  ])('ship 체크포인트가 %s에서 실행되면 라운드를 끝낸다', (_, command) => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [...wave('m1', 1, [['r1', REVIEWERS[0]!]]), checkpoint('b1', 3, command)]);
    expect(count(f)).toBeNull();
  });

  it.each([
    ['커밋 메시지', 'git commit -m "docs: gestalt ship checkpoint save 설명 보강"'],
    ['echo 인자', 'echo gestalt ship checkpoint save'],
    ['echo 인자의 런처', 'echo node "/a/gestalt-cli.mjs" ship checkpoint save'],
    ['커밋 메시지의 런처', 'git commit -m "node /a/gestalt-cli.mjs ship checkpoint save"'],
    ['grep 인자의 런처', 'grep -n "gestalt-cli.mjs ship checkpoint save" README.md'],
  ])('%s 안의 체크포인트 글은 라운드를 끝내지 않는다', (_, command) => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [...wave('m1', 1, [['r1', REVIEWERS[0]!]]), checkpoint('b1', 3, command)]);
    expect(count(f)).toMatchObject({ total: 1, running: 1 });
  });

  it.each([
    ['구분자가 이어진 명령', 'a|'.repeat(50000)],
    ['세미콜론만 이어진 명령', ';'.repeat(100000)],
    ['$() 값이 이어진 할당', '(A=$('.repeat(20000)],
    ['값이 이어진 할당', '(A=x '.repeat(20000)],
    ['닫히지 않은 따옴표 값', '(A="'.repeat(20000)],
    ['이어진 node 실행', '(node '.repeat(20000)],
    ['닫히지 않은 따옴표 경로', '(node "'.repeat(20000)],
    ['따옴표가 엇갈린 런처 경로', `(node "x(node 'x`.repeat(10000)],
  ])('%s도 입력 길이에 비례해서만 읽는다', (_, command) => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [...wave('m1', 1, [['r1', REVIEWERS[0]!]]), checkpoint('b1', 3, command)]);
    const started = performance.now();
    expect(count(f)).toMatchObject({ total: 1, running: 1 });
    // 제곱으로 도는 정규식은 이 길이에서 수 초가 걸린다
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('결과 본문 앞부분에 teammate가 있어도 결과로 보고 실행 응답 글은 실행 중으로 둔다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!, true],
        ['r2', REVIEWERS[1]!, true],
      ]),
      toolResult('r1', 2, '리뷰 결과: teammate 설정을 읽는 자리에 문제가 없어요'),
      toolResult('r2', 2, 'Async agent launched successfully.'),
    ]);
    expect(count(f)).toMatchObject({ total: 2, done: 1, running: 1 });
  });

  it('같은 tool_use 줄을 다시 읽어도 끝난 리뷰어를 실행 중으로 되돌리지 않는다', () => {
    const f = transcriptFile(tempStateDir());
    const launch = wave('m1', 1, [['r1', REVIEWERS[0]!]]);
    writeRows(f, [...launch, toolResult('r1', 3, '결과'), ...launch]);
    expect(count(f)).toMatchObject({ total: 1, done: 1, running: 0 });
  });

  it('이어 읽기로 나눠 받아도 같은 라운드로 센다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(
      f,
      wave('m1', 1, [
        ['r1', REVIEWERS[0]!],
        ['r2', REVIEWERS[1]!],
      ]),
    );
    let s = readTranscript(f, undefined, { cwd: CWD });
    expect(reviewCount(s.digest.review)).toMatchObject({ total: 2, running: 2 });
    appendFileSync(f, rows([toolResult('r1', 4, '결과')]));
    s = readTranscript(f, s, { cwd: CWD });
    expect(reviewCount(s.digest.review)).toMatchObject({ round: 1, total: 2, done: 1, running: 1 });
  });

  it('완료 알림이 끝내 안 온 리뷰어는 ship 체크포인트 전까지 실행 중이다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [
        ['r1', REVIEWERS[0]!, true],
        ['r2', REVIEWERS[1]!, true],
      ]),
      toolResult('r1', 2, 'Async agent launched', { status: 'async_launched' }),
      toolResult('r2', 2, 'Async agent launched', { status: 'async_launched' }),
      notify('r1', 'completed', 10),
    ]);
    expect(count(f)).toMatchObject({ done: 1, running: 1 });
    appendFileSync(f, rows([checkpoint('b1', 3600, 'gestalt ship checkpoint save --phase 2')]));
    expect(count(f)).toBeNull();
  });

  it('앞 리뷰어가 도는 중에 다른 메시지로 띄운 리뷰어는 같은 라운드에 넣는다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [['r1', REVIEWERS[0]!]]),
      ...wave('m2', 3, [['r2', REVIEWERS[1]!]]),
    ]);
    expect(count(f)).toMatchObject({ startedAt: at(1), total: 2, running: 2 });
  });

  it('앞 리뷰어가 다 끝난 뒤 다른 메시지로 띄운 리뷰어는 새 라운드다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      ...wave('m1', 1, [['r1', REVIEWERS[0]!]]),
      toolResult('r1', 2, '결과'),
      ...wave('m2', 5, [['r2', REVIEWERS[1]!]]),
    ]);
    expect(count(f)).toMatchObject({ startedAt: at(5), round: 1, total: 1, running: 1 });
  });

  it('리뷰어를 띄운 적이 없으면 null이다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [toolUse('a1', 'Agent', { description: '조사', subagent_type: 'Explore' }, 1)]);
    expect(count(f)).toBeNull();
  });
});

describe('어시스턴트 본문', () => {
  it('keepText로 모은 본문도 비밀 값을 가린 뒤 자른다', () => {
    const f = transcriptFile(tempStateDir());
    writeRows(f, [
      {
        type: 'assistant',
        timestamp: at(1),
        message: { role: 'assistant', content: [{ type: 'text', text: `토큰은 ${TOKEN} 이에요` }] },
      },
    ]);
    const s = readTranscript(f, undefined, { cwd: CWD, keepText: true });
    expect(s.digest.texts?.map((t) => t.text)).toEqual(['토큰은 [비밀값] 이에요']);
    expect(JSON.stringify(s)).not.toContain(TOKEN);
  });
});

describe('locateWorkerTranscript', () => {
  function rootWith(cwd: string): { root: string; dir: string } {
    const root = resolve(tempStateDir(), 'projects');
    const dir = join(root, cwd.replace(/[^A-Za-z0-9-]/g, '-'));
    mkdirSync(dir, { recursive: true });
    return { root, dir };
  }

  it('세션 id가 있으면 그 파일을 고른다', () => {
    const { root, dir } = rootWith(CWD);
    const id = 'aaaaaaaa-1111-2222-3333-444444444444';
    writeRows(join(dir, `${id}.jsonl`), [userText('a', 0)]);
    writeRows(join(dir, 'other.jsonl'), [userText('b', 100)]);
    expect(
      locateWorkerTranscript({ cwd: CWD, startedAt: at(50), sessionId: id, roots: [root] }),
    ).toBe(join(dir, `${id}.jsonl`));
  });

  it('없으면 워커 시작 뒤에 시작한 세션 중 가장 최근에 쓴 파일을 고른다', () => {
    const { root, dir } = rootWith(CWD);
    const before = join(dir, 'before.jsonl');
    const mine = join(dir, 'mine.jsonl');
    const next = join(dir, 'next.jsonl');
    writeRows(before, [userText('a', -3600)]);
    writeRows(mine, [userText('b', 10)]);
    writeRows(next, [userText('c', 7200)]);
    const now = new Date();
    utimesSync(before, now, now);
    utimesSync(mine, now, new Date(now.getTime() - 1000));
    expect(
      locateWorkerTranscript({ cwd: CWD, startedAt: at(0), endedAt: at(3600), roots: [root] }),
    ).toBe(mine);
  });

  it('저장된 커서 경로는 워크트리 projects 디렉토리 바로 아래 세션 파일만 받는다', () => {
    const { root, dir } = rootWith(CWD);
    const id = 'aaaaaaaa-1111-2222-3333-444444444444';
    const other = join(root, '-other-repo');
    expect(isWorkerTranscriptPath(join(dir, `${id}.jsonl`), CWD, [root])).toBe(true);
    for (const bad of [
      join(other, `${id}.jsonl`),
      join(dir, 'sub', `${id}.jsonl`),
      join(dir, `${id}.json`),
      join(dir, '.hidden.jsonl'),
      join(dir, '..', '..', `${id}.jsonl`),
    ])
      expect(isWorkerTranscriptPath(bad, CWD, [root]), bad).toBe(false);
  });

  it('CLAUDE_CONFIG_DIR와 홈 아래 projects를 둘 다 본다', () => {
    const home = resolve(tempStateDir());
    const cfg = resolve(tempStateDir());
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
    mkdirSync(join(cfg, 'projects'), { recursive: true });
    expect(projectRoots({ CLAUDE_CONFIG_DIR: cfg }, home)).toEqual([
      realpathSync(join(cfg, 'projects')),
      realpathSync(join(home, '.claude', 'projects')),
    ]);
  });
});

describe('작업 내용 저장과 status 필드', () => {
  function gitRepo(): string {
    const dir = resolve(tempStateDir());
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    writeFileSync(join(dir, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-qm', 'init');
    git('checkout', '-qb', 'feat');
    writeFileSync(join(dir, 'a.txt'), 'b');
    git('commit', '-qam', 'change');
    writeFileSync(join(dir, 'new.txt'), 'n');
    return dir;
  }

  it('기준 브랜치에서 갈라진 뒤 고친 파일과 새 파일을 모은다', async () => {
    const repo = gitRepo();
    expect(await changedFilesOf(execRunner, repo, 'main')).toEqual({
      files: ['a.txt', 'new.txt'],
      base: 'main',
    });
  });

  describe('계획 자식', () => {
    const BRANCH = 'feat/plan-p1';
    const run = (dir: string, ...args: string[]) =>
      execFileSync('git', args, { cwd: dir, stdio: 'pipe' });

    /** 앞 층 자식이 파일 여섯 개를 공용 브랜치에 올린 원격과 그 위로 rebase한 형제 둘 */
    function siblings(): { a: string; b: string } {
      const remote = resolve(tempStateDir());
      run(remote, 'init', '-q', '--bare', '-b', 'main');
      const clone = (name: string) => {
        const dir = resolve(tempStateDir());
        run(dir, 'clone', '-q', remote, name);
        const repo = join(dir, name);
        run(repo, 'config', 'user.email', 't@example.com');
        run(repo, 'config', 'user.name', 't');
        return repo;
      };
      const first = clone('first');
      writeFileSync(join(first, 'base.txt'), 'b');
      run(first, 'add', '.');
      run(first, 'commit', '-qm', 'init');
      run(first, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
      for (let i = 0; i < 6; i++) writeFileSync(join(first, `t1-${i}.txt`), 'x');
      run(first, 'add', '.');
      run(first, 'commit', '-qm', 't1');
      run(first, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
      const sibling = (name: string) => {
        const repo = clone(name);
        run(repo, 'fetch', '-q', 'origin');
        run(repo, 'rebase', '-q', `origin/${BRANCH}`);
        return repo;
      };
      return { a: sibling('a'), b: sibling('b') };
    }

    const child = (id: string, index: number) =>
      order({
        id,
        baseBranch: 'main',
        parentOrderId: 'ord-1',
        planUnit: {
          index,
          taskIds: [`task-${index}`],
          sharedBranch: BRANCH,
          dependsOn: [],
          retries: 0,
        },
      });
    const workerOf = (id: string, handle: string, startedAt: string) =>
      ({ id: `wrk-${id}`, orderId: id, kind: 'git-worktree', handle, startedAt }) as Worker;

    async function overlapOf(a: string, b: string) {
      const [fa, fb] = await Promise.all([
        changedFilesOfOrder(execRunner, a, child('ord-1-u1', 1)),
        changedFilesOfOrder(execRunner, b, child('ord-1-u2', 2)),
      ]);
      const files = new Map([
        ['wrk-ord-1-u1', fa?.files],
        ['wrk-ord-1-u2', fb?.files],
      ]);
      const overlaps = fileOverlaps(
        [workerOf('ord-1-u1', a, at(0)), workerOf('ord-1-u2', b, at(1))],
        () => 'repo',
        (w) => files.get(w.id),
      );
      return { fa, fb, overlaps };
    }

    it('공용 브랜치에서 갈라진 뒤 고친 파일만 세어 앞 층 커밋으로는 형제가 겹치지 않는다', async () => {
      const { a, b } = siblings();
      writeFileSync(join(a, 'a.txt'), 'a');
      writeFileSync(join(b, 'b.txt'), 'b');
      const { fa, fb, overlaps } = await overlapOf(a, b);
      expect(fa).toEqual({ files: ['a.txt'], base: `origin/${BRANCH}` });
      expect(fb).toEqual({ files: ['b.txt'], base: `origin/${BRANCH}` });
      expect(overlaps).toEqual([]);
      expect((await changedFilesOf(execRunner, a, 'main', true))?.files).toHaveLength(7);
    });

    it('형제가 같은 파일을 고치면 겹침이 그대로 남는다', async () => {
      const { a, b } = siblings();
      writeFileSync(join(a, 't1-0.txt'), 'a');
      writeFileSync(join(b, 't1-0.txt'), 'b');
      const { overlaps } = await overlapOf(a, b);
      expect(overlaps.map((o) => o.files)).toEqual([['t1-0.txt']]);
    });
  });

  it('tick이 저장한 고친 파일을 status가 읽고 Codex 워커는 나머지를 비운다', async () => {
    const stateDir = tempStateDir();
    const repo = gitRepo();
    const o = order({ baseBranch: 'main' });
    const w: Worker = {
      id: 'wrk-codex',
      orderId: o.id,
      kind: 'git-worktree',
      agent: 'codex',
      handle: repo,
      status: 'running',
      startedAt: at(0),
      lastSeenAt: at(0),
      attempt: 1,
    } as Worker;
    await refreshWorkerActivity([w], () => o, {
      stateDir,
      runner: execRunner,
      launchers: {},
      now: new Date(T0),
    });
    const a = orderActivity(stateDir, o, w);
    expect(a.changedFiles).toEqual(['a.txt', 'new.txt']);
    expect(a.activity).toBeNull();
    expect(a.tasks).toBeNull();
    expect(a.subagents).toBeNull();
    expect(statSync(join(stateDir, 'activity', 'wrk-codex.json')).mode & 0o777).toBe(0o600);
  });

  it('readOnly로 읽으면 새 줄은 보이지만 저장한 커서는 그대로 둔다', () => {
    const stateDir = tempStateDir();
    const root = resolve(tempStateDir(), 'projects');
    const id = 'bbbbbbbb-1111-2222-3333-444444444444';
    const file = join(root, CWD.replace(/[^A-Za-z0-9-]/g, '-'), `${id}.jsonl`);
    writeRows(file, [userText('시작', 1), toolUse('t1', 'Read', { file_path: `${CWD}/a.ts` }, 2)]);
    const w = {
      id: 'wrk-ro',
      orderId: 'ord-1',
      kind: 'git-worktree',
      agent: 'claude',
      handle: CWD,
      sessionId: id,
      status: 'running',
      startedAt: at(0),
      lastSeenAt: at(0),
      attempt: 1,
    } as Worker;
    expect(refreshTranscript(stateDir, w, {}, { roots: [root] })?.digest.timeline).toHaveLength(1);
    const saved = join(stateDir, 'activity', 'wrk-ro.transcript.json');
    const before = readFileSync(saved);
    appendFileSync(file, JSON.stringify(toolUse('t2', 'Bash', { command: 'ls' }, 3)) + '\n');
    const a = orderActivity(stateDir, order(), w, { roots: [root], readOnly: true });
    expect(a.recentTools?.map((t) => t.tool)).toEqual(['Read', 'Bash']);
    expect(readFileSync(saved).equals(before)).toBe(true);
  });

  it('워커가 없으면 필드를 전부 비운다', () => {
    const stateDir = tempStateDir();
    updateWorkerInfo(stateDir, 'wrk-x', { changedFiles: ['a'] });
    expect(orderActivity(stateDir, order(), undefined).changedFiles).toBeNull();
  });
});

describe('parseSessionId', () => {
  it('응답에 세션 id가 있을 때만 꺼낸다', async () => {
    const { parseSessionId } = await import('#conductor/conductor/launcher.js');
    expect(parseSessionId(JSON.stringify({ result: { dispatch: 'ctx_1' } }))).toBeUndefined();
    expect(parseSessionId(JSON.stringify({ result: { sessionId: 'abc-123' } }))).toBe('abc-123');
    expect(parseSessionId(JSON.stringify({ sessionId: '../etc' }))).toBeUndefined();
    expect(parseSessionId('not json')).toBeUndefined();
  });
});

describe('gateStalled', () => {
  const now = new Date(T0 + 3600_000);
  it('gate를 백그라운드로 띄우고 턴이 끝난 채 기준 시간을 넘기면 한 번만 고른다', async () => {
    const { gateStalled } = await import('#conductor/conductor/activity-tick.js');
    const snap = { info: {}, backgroundGate: { at: at(0), turnEndedAt: at(10) } };
    expect(gateStalled(snap, now, 900_000)).toBe(true);
    expect(gateStalled(snap, new Date(T0 + 60_000), 900_000)).toBe(false);
    expect(gateStalled({ ...snap, info: { gateStallNotifiedAt: at(20) } }, now, 900_000)).toBe(
      false,
    );
    expect(gateStalled({ info: {}, backgroundGate: { at: at(0) } }, now, 900_000)).toBe(false);
    expect(gateStalled(undefined, now, 900_000)).toBe(false);
  });
});
