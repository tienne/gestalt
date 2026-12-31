import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codeBlockContainingIn } from '../../helpers/skill-section.js';

const shared = readFileSync(resolve('plugin/skills/_shared/recurring-review.md'), 'utf8');
const collect = codeBlockContainingIn(shared, '## 모으기', 'mktemp -d');
const remove = codeBlockContainingIn(shared, '## 모으기', 'rm -rf');
const search = codeBlockContainingIn(shared, '## 찾아보기', '--args');

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

interface Opinion {
  from: string;
  thread: string;
  path: string;
  line: number | null;
  commit: string;
  body: string;
  replies: string[];
}

// 문서의 명령을 그대로 꺼내 가짜 gestalt와 gh를 앞에 둔 PATH로 돌린다
describe('반복된 의견 모으기 명령', { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;

  const stub = (name: string, body: string): void =>
    writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const run = (script: string, cwd = repo): { lines: string[]; dir: string } => {
    const result = spawnSync('sh', ['-c', script], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(root, 'bin')}:${process.env.PATH}`,
        TMPDIR: join(root, 'tmp'),
      },
    });
    const lines = result.stdout.trim().split('\n');
    return { lines, dir: lines[0]! };
  };
  const read = (name: string): string => readFileSync(join(root, name), 'utf8').trim();
  const opinions = (dir: string): Opinion[] =>
    JSON.parse(readFileSync(join(dir, 'opinions.json'), 'utf8')) as Opinion[];
  const withLocalDb = (): void => {
    mkdirSync(join(repo, '.gestalt'), { recursive: true });
    writeFileSync(join(repo, '.gestalt/reviews.db'), '');
  };
  const local = (comments: object[]): void =>
    writeFileSync(
      join(root, 'local.json'),
      JSON.stringify([
        { id: 'aaaa1111', title: 'PR', comments },
        { id: 'bbbb2222', title: '빈 PR', comments: [] },
      ]),
    );
  const page = (n: number, comments: object[]): void =>
    writeFileSync(join(root, `page-${n}.json`), JSON.stringify(comments));
  const remote = (id: number, over: object = {}): object => ({
    id,
    in_reply_to_id: undefined,
    path: 'src/a.ts',
    line: null,
    original_line: 7,
    original_commit_id: `c${id}`,
    created_at: daysAgo(1),
    user: { login: 'reviewer' },
    html_url: `https://github.com/acme/app/pull/1#discussion_r${id}`,
    body: `의견 ${id}`,
    ...over,
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'recurring-review-'));
    repo = join(root, 'repo');
    for (const dir of ['bin', 'tmp', 'repo']) mkdirSync(join(root, dir));
    spawnSync('git', ['init', '-q'], { cwd: repo });
    local([]);
    page(1, []);
    stub(
      'gestalt',
      `mkdir -p .gestalt; echo "$*" >> '${root}/gestalt-called'; cat '${root}/local.json'`,
    );
    stub(
      'gh',
      `n="\${2##*&page=}"; echo "$*" >> '${root}/gh-called'; [ -f '${root}/page-'"$n.json" ] && cat '${root}/page-'"$n.json" && exit; echo '{"message":"Bad credentials"}'; exit 1`,
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('로컬과 GitHub 의견을 한 모양으로 모으고 답글은 원래 의견에 붙인다', () => {
    withLocalDb();
    const base = {
      path: 'src/b.ts',
      line: 3,
      headSha: 'abc',
      createdAt: daysAgo(2),
      author: 'agent:x',
    };
    local([
      { ...base, id: 't1', threadId: 't1', body: 'push로 펼치지 않는다' },
      { ...base, id: 't2', threadId: 't1', body: '고쳤어요' },
    ]);
    page(1, [
      remote(10, { line: 99, original_line: 7 }),
      remote(11, { in_reply_to_id: 10, body: '반영했어요' }),
    ]);

    const { lines, dir } = run(collect);
    expect(lines.slice(1)).toEqual(['OPINIONS 2']);
    expect(read('gestalt-called')).toBe('pr --json list');
    expect(read('gh-called')).toBe(
      'api repos/{owner}/{repo}/pulls/comments?sort=created&direction=desc&per_page=100&page=1',
    );
    const [first, second] = opinions(dir);
    expect(first).toMatchObject({
      from: 'https://github.com/acme/app/pull/1',
      thread: 'https://github.com/acme/app/pull/1#discussion_r10',
      line: 7,
      commit: 'c10',
      replies: ['reviewer: 반영했어요'],
    });
    expect(second).toMatchObject({
      from: '로컬 PR aaaa1111',
      thread: 't1',
      commit: 'abc',
      replies: ['agent:x: 고쳤어요'],
    });
  });

  it('90일이 지난 의견은 뺀다', () => {
    page(1, [remote(1), remote(2, { created_at: daysAgo(91) })]);
    expect(opinions(run(collect).dir).map((o) => o.commit)).toEqual(['c1']);
  });

  it('로컬 기록이 없으면 gestalt를 안 불러 레포에 파일이 안 생긴다', () => {
    const { lines } = run(collect);
    expect(lines).toContain('LOCAL_NONE');
    expect(existsSync(join(root, 'gestalt-called'))).toBe(false);
    expect(readdirSync(repo)).toEqual(['.git']);
  });

  it('링크된 워크트리에서도 메인 체크아웃의 로컬 기록을 읽는다', () => {
    withLocalDb();
    const git = (...args: string[]): unknown =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: repo,
        // 내 PC의 서명이나 훅 설정이 fixture 커밋을 막거나 멈추지 않게 한다
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
        timeout: 30_000,
      });
    git('commit', '-q', '--allow-empty', '-m', 'i');
    git('worktree', 'add', '-q', join(root, 'wt'));
    expect(run(collect, join(root, 'wt')).lines).not.toContain('LOCAL_NONE');
    expect(read('gestalt-called')).toBe('pr --json list');
  });

  it('한 곳을 못 읽어도 다른 곳의 의견은 나온다', () => {
    rmSync(join(root, 'page-1.json'));
    withLocalDb();
    local([
      {
        id: 't1',
        threadId: 't1',
        path: 'a',
        line: 1,
        headSha: 'abc',
        createdAt: daysAgo(1),
        author: 'x',
        body: 'b',
      },
    ]);
    expect(run(collect).lines.slice(1)).toEqual(['GITHUB_FAILED', 'OPINIONS 1']);

    stub('gestalt', 'exit 1');
    page(1, [remote(1)]);
    expect(run(collect).lines.slice(1)).toEqual(['LOCAL_FAILED', 'OPINIONS 1']);
  });

  it('pages만큼 넘겨 읽고 한 쪽에서 막히면 앞쪽 결과를 남긴다', () => {
    page(1, [remote(1)]);
    page(2, [remote(2)]);
    const { lines, dir } = run(collect.replace('pages=1', 'pages=3'));
    expect(lines).toContain('GITHUB_FAILED');
    expect(opinions(dir)).toHaveLength(2);
    expect(
      read('gh-called')
        .split('\n')
        .map((call) => call.split('&page=')[1]),
    ).toEqual(['1', '2', '3']);
  });

  it('찾아보기는 낱말이 전부 든 의견만 대소문자 없이 글자 그대로 찾는다', () => {
    page(1, [
      remote(1, { body: 'lines.PUSH(...out) RangeError' }),
      remote(2, { body: 'pushXXXout RangeError' }),
    ]);
    const { dir } = run(collect);
    const script = search
      .replace('<echo한 절대 경로>', dir)
      .replace("'<낱말>' '<낱말>'", "'push(...' 'rangeerror'");
    const { lines } = run(script);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('FOUND 1');
    expect(lines[1]).toContain('discussion_r1');
  });

  it.each(['--force', '-n'])('%s처럼 -로 시작하는 낱말도 찾는다', (word) => {
    page(1, [remote(1, { body: `git push ${word}` })]);
    const script = search
      .replace('<echo한 절대 경로>', run(collect).dir)
      .replace("'<낱말>' '<낱말>'", `'${word}'`);
    expect(run(script).lines[0]).toBe('FOUND 1');
  });

  it('모은 폴더를 지우는 명령은 그 폴더만 지운다', () => {
    const { dir } = run(collect);
    const other = run(collect).dir;
    run(remove.replace('<echo한 절대 경로>', dir));
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(other)).toBe(true);
  });
});
