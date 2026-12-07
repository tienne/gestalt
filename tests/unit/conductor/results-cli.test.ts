import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { MAX_DIR_ENTRIES, MAX_FULL_READ_BYTES } from '#conductor/conductor/results.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorBrowseCommand,
  conductorResultsListCommand,
  conductorResultsSearchCommand,
  conductorResultsShowCommand,
  serveBrowse,
} from '../../../src/cli/commands/conductor-results.js';
import { dropLegacyPort } from '../../../src/cli/commands/legacy-flags.js';
import {
  cleanupStateDirs,
  tempStateDir,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import {
  cleanupOutsideDirs,
  hasControl,
  outsideDir,
  put,
  seed,
  snapshotTree,
} from '../../../packages/conductor/tests/unit/conductor/results-fixtures.js';

let out: string[] = [];
let err: string[] = [];
let prevDb: string | undefined;

beforeEach(() => {
  // browse는 세션 탭도 같이 그려서 events.db를 읽는다. 이 머신의 db 대신 없는 자리를 보게 한다
  prevDb = process.env.GESTALT_DB_PATH;
  process.env.GESTALT_DB_PATH = join('.gestalt-test', `results-cli-${randomUUID()}.db`);
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((v: unknown) => void out.push(String(v)));
  vi.spyOn(console, 'error').mockImplementation((v: unknown) => void err.push(String(v)));
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (prevDb === undefined) delete process.env.GESTALT_DB_PATH;
  else process.env.GESTALT_DB_PATH = prevDb;
  cleanupStateDirs();
  cleanupOutsideDirs();
});

const A = 'ord-aaaaaaaa';
const B = 'ord-bbbbbbbb';
const text = () => out.join('\n');
const json = () => JSON.parse(out.join('\n')) as Record<string, any>;

function fixture() {
  const base = tempStateDir();
  const abs = realpathSync(base);
  const note = put(join(abs, 'reports', 'final.md'), '# 최종\n본문 needle 한 줄\n둘째 줄');
  const outside = put(join(outsideDir(), 'tmp.md'), '밖');
  const { dir } = seed(
    [
      {
        order: {
          id: A,
          title: '결과 뷰어 만들기',
          repo: 'acme/app',
          status: 'done',
          issueKey: 'ACME-1',
          prRef: 'acme/app#12',
          updatedAt: '2026-11-03T00:00:00.000Z',
        },
        reports: [
          { summary: '첫 보고 needle', skill: 'solve' },
          {
            summary: '마무리',
            refs: [note, outside, 'https://example.com/pr/12'],
            prRef: 'acme/app#12',
          },
        ],
      },
      {
        order: {
          id: B,
          title: '다른 일',
          repo: 'acme/web',
          status: 'queued',
          updatedAt: '2026-11-04T00:00:00.000Z',
        },
      },
    ],
    base,
  );
  put(join(abs, 'reports', 'loose.md'), '떠도는 needle');
  put(join(abs, 'notes', `${A}-extra.md`), '관련 파일의 본문은 터미널에 안 찍는다');
  return { dir };
}

describe('results list', () => {
  it('평문으로 머리 줄과 주문 줄을 최근 갱신순으로 찍는다', () => {
    const { dir } = fixture();
    conductorResultsListCommand({ stateDir: dir });
    const lines = text().split('\n');
    expect(lines[0]).toBe('주문 2개 중 2개 (최근 갱신순)');
    expect(lines[1]).toContain(B);
    expect(lines[2]).toContain(A);
    expect(lines[2]).toContain('done');
    expect(lines[2]).toContain('acme/app');
    expect(lines[2]).toContain('2026-11-03');
    expect(lines[2]).toContain('보고 2');
    expect(lines[2]).toContain('참조 3');
    expect(lines[2]).toContain('결과 뷰어 만들기');
    expect(text()).not.toContain('\u001b');
  });

  it('--json은 total과 orders', () => {
    const { dir } = fixture();
    conductorResultsListCommand({ stateDir: dir, json: true, limit: '1' });
    const j = json();
    expect(j.total).toBe(2);
    expect(j.orders).toHaveLength(1);
    expect(j.orders[0].id).toBe(B);
  });

  it('필터와 limit을 적용하고 맞는 게 없으면 안내한다', () => {
    const { dir } = fixture();
    conductorResultsListCommand({ stateDir: dir, repo: 'acme/app', json: true });
    expect(json().orders.map((o: { id: string }) => o.id)).toEqual([A]);
    out = [];
    conductorResultsListCommand({ stateDir: dir, status: 'parked' });
    expect(text()).toBe('맞는 주문이 없어요');
    out = [];
    conductorResultsListCommand({ stateDir: dir, since: '2026-11-04', json: true });
    expect(json().total).toBe(1);
  });

  it('잘못된 status, since, limit과 없는 저장소는 메시지와 exit 1', () => {
    const { dir } = fixture();
    expect(() => conductorResultsListCommand({ stateDir: dir, status: 'bogus' })).toThrow('exit 1');
    expect(err.at(-1)).toContain('--status는');
    expect(() => conductorResultsListCommand({ stateDir: dir, since: 'nope' })).toThrow('exit 1');
    expect(err.at(-1)).toContain('--since는');
    for (const limit of ['0', '-1', 'abc', '1.5']) {
      expect(() => conductorResultsListCommand({ stateDir: dir, limit })).toThrow('exit 1');
      expect(err.at(-1)).toContain('--limit는');
    }
  });

  it('없는 저장소는 디렉토리를 만들지 않고 exit 1', () => {
    const missing = join('.gestalt-test', 'conductor-없는경로-cli');
    expect(() => conductorResultsListCommand({ stateDir: missing })).toThrow('exit 1');
    expect(err.at(-1)).toContain('상태 저장소가 없어요');
    expect(existsSync(missing)).toBe(false);
  });

  it('events.jsonl이 없는 저장소는 안내하고 exit 1', () => {
    const dir = tempStateDir();
    expect(() => conductorResultsListCommand({ stateDir: dir })).toThrow('exit 1');
    expect(err.at(-1)).toContain('events.jsonl');
    expect(existsSync(join(dir, 'events.jsonl'))).toBe(false);
  });
});

describe('results search', () => {
  it('주문 머리 아래에 출처별 줄과 발췌를 찍고 주문 없음 파일도 낸다', () => {
    const { dir } = fixture();
    conductorResultsSearchCommand('NEEDLE', { stateDir: dir });
    const t = text();
    expect(t).toContain('"NEEDLE" 결과');
    expect(t).toContain(`${A}  acme/app  결과 뷰어 만들기`);
    expect(t).toContain('요약 #1');
    expect(t).toContain('final.md:2');
    expect(t).toContain('본문 needle 한 줄');
    expect(t).toContain('주문 없음  reports/loose.md');
  });

  it('--json과 --no-body, --limit', () => {
    const { dir } = fixture();
    conductorResultsSearchCommand('needle', { stateDir: dir, json: true });
    const all = json();
    expect(all.total).toBeGreaterThanOrEqual(3);
    out = [];
    conductorResultsSearchCommand('needle', { stateDir: dir, json: true, body: false });
    expect(json().hits.map((h: { source: string }) => h.source)).toEqual(['summary']);
    out = [];
    conductorResultsSearchCommand('needle', { stateDir: dir, limit: '1' });
    expect(text()).toContain(`결과 전체 ${all.total}건 중 1건만 보여요`);
  });

  it('--json의 저장소 파일 결과에는 absPath가 있다', () => {
    const { dir } = fixture();
    conductorResultsSearchCommand('needle', { stateDir: dir, json: true });
    const loose = json().hits.find((h: { where: string }) => h.where === 'reports/loose.md');
    expect(loose.absPath).toBe(join(realpathSync(dir), 'reports', 'loose.md'));
  });

  it('앞부분만 읽은 큰 파일에서 찾았으면 한 줄 안내를 붙이고 파일에 더 있으면 건수를 단다', () => {
    const base = tempStateDir();
    const abs = realpathSync(base);
    const big = put(
      join(abs, 'reports', 'big.md'),
      `${'bigneedle\n'.repeat(5)}${'x'.repeat(MAX_FULL_READ_BYTES)}`,
    );
    seed([{ order: { id: A }, reports: [{ refs: [big] }] }], base);
    conductorResultsSearchCommand('bigneedle', { stateDir: base });
    expect(text()).toContain('"bigneedle" 결과 전체 5건 중 3건만 보여요');
    expect(text()).toContain('큰 파일은 앞부분만 찾았어요');
    expect(text()).toContain('big.md:3  (이 파일에 2건 더)');
  });

  it('앞부분만 읽은 큰 파일만 있고 0건이어도 큰 파일 안내를 낸다', () => {
    const base = tempStateDir();
    const big = put(
      join(realpathSync(base), 'reports', 'big.md'),
      `${'x'.repeat(MAX_FULL_READ_BYTES)}\nlateneedle\n`,
    );
    seed([{ order: { id: A }, reports: [{ refs: [big] }] }], base);
    conductorResultsSearchCommand('lateneedle', { stateDir: base });
    expect(out).toEqual(['큰 파일은 앞부분만 찾았어요', '"lateneedle"에 맞는 결과가 없어요']);
  });

  it('limit에 잘려 큰 파일 결과가 안 보여도 큰 파일 안내를 낸다', () => {
    const base = tempStateDir();
    const big = put(
      join(realpathSync(base), 'reports', 'big.md'),
      `cutneedle\n${'x'.repeat(MAX_FULL_READ_BYTES)}`,
    );
    seed([{ order: { id: A, title: 'cutneedle 제목' }, reports: [{ refs: [big] }] }], base);
    conductorResultsSearchCommand('cutneedle', { stateDir: base, limit: '1' });
    expect(text()).toContain('전체 2건 중 1건만 보여요');
    expect(text()).toContain('큰 파일은 앞부분만 찾았어요');
    expect(text()).not.toContain('big.md');
  });

  it('맞는 게 없으면 안내하고 빈 검색어는 exit 1', () => {
    const { dir } = fixture();
    conductorResultsSearchCommand('zzzzzz', { stateDir: dir });
    expect(text()).toBe('"zzzzzz"에 맞는 결과가 없어요');
    expect(() => conductorResultsSearchCommand('   ', { stateDir: dir })).toThrow('exit 1');
    expect(err.at(-1)).toContain('찾을 말을 적어 주세요');
  });

  it('ESC가 섞인 요약과 제목은 제어 문자가 공백으로 바뀐다', () => {
    const { dir } = seed([
      {
        order: { id: A, title: '제목\u001b[31m빨강' },
        reports: [{ summary: '앞\u001b]0;탈취\u0007needle\u001b[2J뒤' }],
      },
    ]);
    conductorResultsSearchCommand('needle', { stateDir: dir });
    expect(hasControl(text(), true)).toBe(false);
    expect(text()).toContain('needle');
  });
});

describe('results show', () => {
  it('머리, 보고 타임라인, refs 분류, 관련 파일, refs 본문 순으로 찍는다', () => {
    const { dir } = fixture();
    conductorResultsShowCommand(A, { stateDir: dir });
    const t = text();
    expect(t.split('\n')[0]).toBe(`${A}  결과 뷰어 만들기`);
    expect(t).toContain('레포: acme/app  상태: done');
    expect(t).toContain('지라: ACME-1  PR: acme/app#12');
    expect(t).toContain('보고 이력 (2건)');
    expect(t).toContain('#1  ');
    expect(t).toContain('solve');
    expect(t).toContain('참조 (3)');
    expect(t).toContain('[1] 파일  ');
    expect(t).toContain('[2] 바깥  ');
    expect(t).toContain('(허용 범위 밖이라 본문을 안 읽어요)');
    expect(t).toContain('[3] 링크  https://example.com/pr/12');
    expect(t).toContain('관련 파일 (1)');
    expect(t).toContain('notes/ord-aaaaaaaa-extra.md');
    expect(t).toContain('── [1] ');
    expect(t).toContain('# 최종\n본문 needle 한 줄\n둘째 줄');
    expect(t).not.toContain('관련 파일의 본문은 터미널에 안 찍는다');
    expect(t).not.toContain('밖\n');
    expect(t.indexOf('참조 (3)')).toBeLessThan(t.indexOf('── [1]'));
  });

  it('앞부분 id가 유일하면 받는다', () => {
    const { dir } = fixture();
    conductorResultsShowCommand('ord-bb', { stateDir: dir });
    expect(text().split('\n')[0]).toBe(`${B}  다른 일`);
  });

  it('모호한 id는 후보를 보여주고 exit 1, 모르는 id도 exit 1', () => {
    const { dir } = fixture();
    expect(() => conductorResultsShowCommand('ord-', { stateDir: dir })).toThrow('exit 1');
    expect(err.at(-1)).toContain(A);
    expect(err.at(-1)).toContain(B);
    expect(() => conductorResultsShowCommand('zzz', { stateDir: dir })).toThrow('exit 1');
    expect(err.at(-1)).toContain('모르는 주문이에요');
  });

  it('--no-body는 본문을 안 찍고 --report n은 그 보고만 찍는다', () => {
    const { dir } = fixture();
    conductorResultsShowCommand(A, { stateDir: dir, body: false });
    expect(text()).not.toContain('── [1]');
    expect(text()).not.toContain('본문 needle 한 줄');
    out = [];
    conductorResultsShowCommand(A, { stateDir: dir, report: '1' });
    expect(text()).toContain('보고 #1 (전체 2건 중)');
    expect(text()).toContain('첫 보고 needle');
    expect(text()).not.toContain('마무리');
    expect(text()).toContain('참조 (0)');
    expect(text()).not.toContain('관련 파일');
    out = [];
    conductorResultsShowCommand(A, { stateDir: dir, report: '2' });
    expect(text()).toContain('참조 (3)');
  });

  it('--report 범위를 벗어나거나 숫자가 아니면 exit 1', () => {
    const { dir } = fixture();
    for (const report of ['0', '3', 'x', '1.5']) {
      expect(() => conductorResultsShowCommand(A, { stateDir: dir, report })).toThrow('exit 1');
      expect(err.at(-1)).toContain('--report는');
    }
  });

  it('--json은 order, reports, refs(본문 포함), related를 낸다', () => {
    const { dir } = fixture();
    conductorResultsShowCommand(A, { stateDir: dir, json: true });
    const j = json();
    expect(j.order.id).toBe(A);
    expect(j.reports).toHaveLength(2);
    expect(j.refs.map((r: { kind: string }) => r.kind)).toEqual(['file', 'outside', 'url']);
    expect(j.refs[0].body.text).toContain('본문 needle 한 줄');
    expect(j.refs[1].body).toBeUndefined();
    expect(j.related[0].rel).toBe(`notes/${A}-extra.md`);
    expect(j.related[0].path).toBeTruthy();
    out = [];
    conductorResultsShowCommand(A, { stateDir: dir, json: true, body: false });
    expect(json().refs[0].body).toBeUndefined();
  });

  it('ESC가 섞인 요약, 제목, refs 본문은 제어 문자가 공백이 되고 줄바꿈은 남는다', () => {
    const base = tempStateDir();
    const note = put(
      join(realpathSync(base), 'reports', 'esc.md'),
      '줄1\u001b[31m빨강\n줄2\u0007끝',
    );
    const { dir } = seed(
      [
        {
          order: { id: A, title: '제목\u001b[2J' },
          reports: [{ summary: '요약\u001b]0;x\u0007뒤', refs: [note] }],
        },
      ],
      base,
    );
    conductorResultsShowCommand(A, { stateDir: dir });
    expect(hasControl(text(), true)).toBe(false);
    expect(text()).toContain('줄1 [31m빨강\n줄2 끝');
  });
});

describe('디렉토리 ref 자르기 표시', () => {
  it('show 평문과 --json에 자르기 전 파일 수가 보인다', () => {
    const base = tempStateDir();
    const d = join(realpathSync(base), 'refs', 'many');
    for (let i = 0; i < MAX_DIR_ENTRIES + 2; i++) put(join(d, `f${String(i).padStart(3, '0')}.md`));
    seed([{ order: { id: A }, reports: [{ refs: [d] }] }], base);
    conductorResultsShowCommand(A, { stateDir: base, body: false });
    expect(text()).toContain(`(파일 ${MAX_DIR_ENTRIES + 2}개 중 ${MAX_DIR_ENTRIES}개만 보여요)`);
    out = [];
    conductorResultsShowCommand(A, { stateDir: base, json: true });
    expect(json().refs[0].entriesTotal).toBe(MAX_DIR_ENTRIES + 2);
  });
});

describe('읽기 전용', () => {
  it('list, search, show를 돌려도 저장소 파일의 이름, 크기, mtime이 그대로다', () => {
    const { dir } = fixture();
    const before = snapshotTree(dir);
    conductorResultsListCommand({ stateDir: dir });
    conductorResultsListCommand({ stateDir: dir, json: true });
    conductorResultsSearchCommand('needle', { stateDir: dir });
    conductorResultsSearchCommand('needle', { stateDir: dir, json: true });
    conductorResultsShowCommand(A, { stateDir: dir });
    conductorResultsShowCommand(A, { stateDir: dir, json: true });
    expect(snapshotTree(dir)).toEqual(before);
  });
});

describe('browse 인자 검증', () => {
  it('잘못된 --port는 안내하고 exit 1', async () => {
    const { dir } = fixture();
    for (const port of ['abc', '-1', '1.5', '123456']) {
      await expect(conductorBrowseCommand({ stateDir: dir, port, open: false })).rejects.toThrow(
        'exit 1',
      );
      expect(err.at(-1)).toContain('--port는');
    }
  });

  it('--blick-port는 떼어 내 값을 안 쓰고 안 쓴다는 한 줄만 남긴다', async () => {
    const { dir } = fixture();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const opts = dropLegacyPort('browse', { stateDir: dir, port: '0', blickPort: 'abc' });
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('--blick-port는 이제 쓰지 않아요'));
    stderr.mockRestore();
    const { server } = await serveBrowse(opts);
    try {
      expect(out.at(-1)).toMatch(/^컨덕터 결과 뷰어: http:\/\/127\.0\.0\.1:\d+$/);
      expect(err).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('없는 저장소는 서버를 띄우지 않고 exit 1', async () => {
    const missing = join('.gestalt-test', 'conductor-없는경로-browse');
    await expect(
      conductorBrowseCommand({ stateDir: missing, port: '0', open: false }),
    ).rejects.toThrow('exit 1');
    expect(err.at(-1)).toContain('결과 뷰어를 못 띄웠어요');
    expect(existsSync(missing)).toBe(false);
  });
});

describe('browse --out', () => {
  it('서버를 띄우지 않고 없는 디렉토리까지 만들어 파일 한 장을 쓰고 경로를 알린다', async () => {
    const { dir } = fixture();
    const before = snapshotTree(dir);
    const file = join(outsideDir(), 'sub', 'browse.html');
    await conductorBrowseCommand({ stateDir: dir, out: file, port: 'abc' });
    expect(out).toEqual([file]);
    expect(err).toEqual(['--out에는 --port를 쓰지 않아요. 무시하고 파일만 뽑아요.']);
    const html = readFileSync(file, 'utf8');
    expect(html).toContain(`<template data-detail="${A}"`);
    expect(html).toContain('<body data-default-tab="o" data-blick-home="#s">');
    expect(snapshotTree(dir)).toEqual(before);
  });

  it('있던 파일 위에 다시 뽑으면 내용을 바꾸고 나만 읽게 둔다', async () => {
    const { dir } = fixture();
    const file = join(outsideDir(), 'browse.html');
    writeFileSync(file, '옛 내용', { mode: 0o644 });
    await conductorBrowseCommand({ stateDir: dir, out: file });
    expect(readFileSync(file, 'utf8')).toContain(`<template data-detail="${A}"`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(file, '..'))).toEqual(['browse.html']);
  });

  it('출력 경로가 디렉토리면 그대로 두고 임시 파일도 안 남긴 채 exit 1', async () => {
    const { dir } = fixture();
    const parent = outsideDir();
    const target = join(parent, 'browse.html');
    mkdirSync(target);
    await expect(conductorBrowseCommand({ stateDir: dir, out: target })).rejects.toThrow('exit 1');
    expect(err.at(-1)).toContain('결과 파일을 못 뽑았어요');
    expect(statSync(target).isDirectory()).toBe(true);
    expect(readdirSync(parent)).toEqual(['browse.html']);
  });

  it('출력 경로가 심링크면 따라가 쓰지 않고 exit 1', async () => {
    const { dir } = fixture();
    const parent = outsideDir();
    const victim = join(parent, 'victim.txt');
    writeFileSync(victim, '건드리면 안 되는 파일');
    const link = join(parent, 'browse.html');
    symlinkSync(victim, link);
    await expect(conductorBrowseCommand({ stateDir: dir, out: link })).rejects.toThrow('exit 1');
    expect(err.at(-1)).toContain('심링크라 쓰지 않아요');
    expect(readFileSync(victim, 'utf8')).toBe('건드리면 안 되는 파일');
    expect(readdirSync(parent).sort()).toEqual(['browse.html', 'victim.txt']);
  });

  it('없는 저장소는 파일을 안 쓰고 exit 1', async () => {
    const missing = join('.gestalt-test', 'conductor-없는경로-browse-out');
    const file = join(outsideDir(), 'sub', 'browse.html');
    await expect(conductorBrowseCommand({ stateDir: missing, out: file })).rejects.toThrow(
      'exit 1',
    );
    expect(err.at(-1)).toContain('결과 파일을 못 뽑았어요');
    expect(existsSync(file)).toBe(false);
    expect(existsSync(missing)).toBe(false);
  });
});
