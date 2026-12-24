import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as childProcess from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import type {
  AcCheckRun,
  AcceptanceCriterionInput,
  EvidenceItem,
  ExecuteSession,
  Spec,
} from '#core/core/types.js';
import { redactSecrets } from '#core/utils/redact-secrets.js';
import {
  checkEvidence,
  resolveEvidenceRoot,
  type CheckEvidenceInput,
} from '#engine/execute/evidence-check.js';

vi.mock('node:child_process', () => {
  const blocked = () =>
    vi.fn(() => {
      throw new Error('근거 확인은 프로세스를 띄우지 않는다');
    });
  return {
    exec: blocked(),
    execSync: blocked(),
    execFile: blocked(),
    execFileSync: blocked(),
    spawn: blocked(),
    spawnSync: blocked(),
    fork: blocked(),
  };
});

const SOURCE = [
  'import { readFileSync } from "node:fs";',
  '',
  'export function loadConfig(path: string) {',
  '  return JSON.parse(readFileSync(path, "utf-8"));',
  '}',
  '',
  'const SECRET_MARKER = "파일에만 있는 줄";',
].join('\n');

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gestalt-evidence-'));
  write('src/config.ts', SOURCE);
  write(
    'tests/config.test.ts',
    'describe("설정", () => {\n  it("경로로 읽는다", () => {});\n});\n',
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  // 어느 테스트에서든 프로세스를 띄웠으면 실패한다
  for (const fn of Object.values(childProcess)) {
    if (vi.isMockFunction(fn)) expect(fn).toHaveBeenCalledTimes(0);
  }
});

function write(path: string, content: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
}

const MANUAL: AcceptanceCriterionInput = '설정을 읽는다';
const COMMAND: AcceptanceCriterionInput = {
  id: 'AC-1',
  criterion: '테스트가 통과한다',
  verifyBy: 'command',
  check: { run: 'pnpm test', judge: 'exit-code' },
};

function check(
  evidence: EvidenceItem[],
  opts: {
    ac?: AcceptanceCriterionInput;
    satisfied?: boolean;
    structuralCommands?: CheckEvidenceInput['structuralCommands'];
    acCheckRuns?: AcCheckRun[];
  } = {},
) {
  const spec = {
    acceptanceCriteria: normalizeAcceptanceCriteria([opts.ac ?? MANUAL]),
  } as Spec;
  const result = checkEvidence({
    spec,
    verifications: [
      { acIndex: 0, acId: 'AC-1', satisfied: opts.satisfied ?? true, evidence, gaps: [] },
    ],
    repoRoot: root,
    structuralCommands: opts.structuralCommands ?? [],
    acCheckRuns: opts.acCheckRuns ?? [],
  });
  return { ...result, items: result.verifications[0]!.evidence };
}

const code = (over: Partial<Extract<EvidenceItem, { kind: 'code' }>> = {}): EvidenceItem => ({
  kind: 'code',
  file: 'src/config.ts',
  line: 3,
  excerpt: 'export function loadConfig',
  ...over,
});
const note: EvidenceItem = { kind: 'note', text: '눈으로 봤다' };
const reasons = (failures: { reason: string; itemIndex?: number }[]) =>
  failures.map((f) => [f.reason, f.itemIndex]);

describe('code 근거', () => {
  it('그 줄이 excerpt와 맞으면 확인됨이다', () => {
    const { items, failures } = check([code()]);
    expect(items).toEqual([{ ...code(), check: { status: 'verified' } }]);
    expect(failures).toEqual([]);
  });

  it('줄이 밀렸으면 가장 가까운 줄로 바꾸고 원래 줄과 후보를 남긴다', () => {
    write(
      'src/dup.ts',
      ['// a', 'const value = 1;', '// b', '// c', 'const value = 1;'].join('\n'),
    );
    const { items, failures } = check([
      code({ line: 1 }),
      code({ file: 'src/dup.ts', line: 4, excerpt: 'const value = 1;' }),
    ]);
    expect(items).toEqual([
      code({ line: 3, check: { status: 'relocated', originalLine: 1, candidates: [3] } }),
      code({
        file: 'src/dup.ts',
        line: 5,
        excerpt: 'const value = 1;',
        check: { status: 'relocated', originalLine: 4, candidates: [5, 2] },
      }),
    ]);
    expect(failures).toEqual([]);
  });

  it('파일이 짧아져 줄 번호가 끝을 넘어도 근처에 있으면 고친다', () => {
    const { items, failures } = check([code({ line: 40 })]);
    expect(items[0]).toMatchObject({ line: 3, check: { status: 'relocated', originalLine: 40 } });
    expect(failures).toEqual([]);
  });

  it.each([
    ['없는 파일', code({ file: 'src/none.ts' }), 'missing_file'],
    ['절대 경로', code({ file: '/etc/hosts' }), 'absolute_path'],
    ['레포 밖 경로', code({ file: '../outside.ts' }), 'outside_root'],
    ['excerpt 불일치', code({ excerpt: 'export function saveConfig' }), 'excerpt_mismatch'],
    ['excerpt 없음', code({ excerpt: undefined }), 'no_excerpt'],
    ['빈 excerpt', code({ excerpt: ' \n ' }), 'no_excerpt'],
    ['첫 줄이 8자 미만', code({ line: 5, excerpt: '}\n\nconst SECRET' }), 'short_excerpt'],
    ['끝을 넘고 못 찾은 줄', code({ line: 99, excerpt: 'nothing here' }), 'line_out_of_range'],
    ['0번 줄', code({ line: 0 }), 'line_out_of_range'],
    ['음수 줄', code({ line: -1 }), 'line_out_of_range'],
    ['정수가 아닌 줄', code({ line: 2.5 }), 'line_out_of_range'],
  ])('%s이면 틀림이다', (_name, item, reason) => {
    const { items, failures } = check([item]);
    expect(failures).toEqual([{ acId: 'AC-1', itemIndex: 0, reason, message: expect.any(String) }]);
    expect(items[0]!.check).toEqual({ status: 'failed', reason });
  });

  it('첫 줄이 딱 8자면 받고 7자면 짧다고 한다', () => {
    write('src/short.ts', 'let a=1;\n');
    const short = (excerpt: string) => code({ file: 'src/short.ts', line: 1, excerpt });
    expect(check([short('let a=1;')]).failures).toEqual([]);
    expect(reasons(check([short('let a=1')]).failures)).toEqual([['short_excerpt', 0]]);
  });

  it('마지막 줄 바로 다음 줄 번호로도 앞의 맞는 줄을 찾는다', () => {
    const { items, failures } = check([code({ line: SOURCE.split('\n').length + 1 })]);
    expect(items[0]!.check).toMatchObject({ status: 'relocated' });
    expect(failures).toEqual([]);
  });
});

describe('test 근거', () => {
  it('파일에 이름이 있으면 확인됨이고 줄을 적는다', () => {
    const { items, failures } = check([
      { kind: 'test', file: 'tests/config.test.ts', name: '경로로 읽는다' },
    ]);
    expect(items[0]!.check).toEqual({ status: 'verified', line: 2 });
    expect(failures).toEqual([]);
  });

  it.each([
    ['없는 파일', { file: 'tests/none.test.ts', name: '경로로 읽는다' }, 'missing_file'],
    ['없는 이름', { file: 'tests/config.test.ts', name: '없는 이름' }, 'test_name_not_found'],
    ['빈 이름', { file: 'tests/config.test.ts', name: ' ' }, 'test_name_not_found'],
    ['레포 밖 파일', { file: '../a.test.ts', name: '경로로 읽는다' }, 'outside_root'],
  ])('%s이면 틀림이다', (_name, item, reason) => {
    const { failures } = check([{ kind: 'test', ...item }]);
    expect(reasons(failures)).toEqual([[reason, 0]]);
  });

  it('파일을 안 적으면 틀림은 아니지만 위치로도 안 친다', () => {
    const { items, failures } = check([{ kind: 'test', name: '경로로 읽는다' }]);
    expect(items[0]!.check).toEqual({ status: 'unchecked' });
    expect(reasons(failures)).toEqual([['no_location', undefined]]);
  });
});

describe('command 근거', () => {
  const structuralCommands = [{ command: 'pnpm lint', exitCode: 0 }];
  const command = (cmd: string, exitCode = 0): EvidenceItem => ({
    kind: 'command',
    command: cmd,
    exitCode,
  });

  it('구조 평가 기록이나 AC 검사 기록과 명령, 종료 코드가 같으면 뒷받침됨이다', () => {
    const acCheckRuns: AcCheckRun[] = [
      {
        acId: 'AC-9',
        run: 'pnpm e2e',
        effectiveVerifyBy: 'command',
        exitCode: 1,
        result: 'failed',
      },
    ];
    const { items, failures } = check([code(), command(' pnpm lint\n'), command('pnpm e2e', 1)], {
      structuralCommands,
      acCheckRuns,
    });
    expect(items.map((i) => i.check!.status)).toEqual(['verified', 'supported', 'supported']);
    expect(failures).toEqual([]);
  });

  it('돌린 적이 없거나 종료 코드가 다르면 틀림이다', () => {
    const { failures } = check([code(), command('pnpm build'), command('pnpm lint', 1)], {
      structuralCommands,
    });
    expect(reasons(failures)).toEqual([
      ['command_not_run', 1],
      ['exit_code_mismatch', 2],
    ]);
  });

  it('아직 안 돌린 AC 검사와 명령이 비어 있는 옛 기록은 맞는 것으로 안 친다', () => {
    const { failures } = check([code(), command('pnpm e2e'), command('')], {
      structuralCommands: [{ command: '', exitCode: 0 }],
      acCheckRuns: [{ acId: 'AC-9', run: 'pnpm e2e', effectiveVerifyBy: 'command' }],
    });
    expect(reasons(failures)).toEqual([
      ['command_not_run', 1],
      ['command_not_run', 2],
    ]);
  });

  it('이벤트에서 되살려 토큰이 가려진 기록과도 맞춰 본다', () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const masked = check([code(), command(`TOKEN=${token} pnpm lint`)], {
      structuralCommands: [{ command: redactSecrets(`TOKEN=${token} pnpm lint`), exitCode: 0 }],
    });
    expect(masked.failures).toEqual([]);
  });

  it('토큰만 다른 명령의 종료 코드를 섞지 않는다', () => {
    const run = (letter: string) => `TOKEN=ghp_${letter.repeat(36)} pnpm lint`;
    const ran = [
      { command: run('a'), exitCode: 0 },
      { command: run('b'), exitCode: 1 },
    ];
    const { failures } = check([code(), command(run('a'), 1), command(run('b'), 1)], {
      structuralCommands: ran,
    });
    expect(reasons(failures)).toEqual([['exit_code_mismatch', 1]]);
  });

  it('뒷받침된 command 근거만으로는 위치 요건을 못 채운다', () => {
    const { failures } = check([command('pnpm lint')], { structuralCommands });
    expect(reasons(failures)).toEqual([['no_location', undefined]]);
  });
});

describe('위치 요건', () => {
  it('note만 있거나 근거가 비어 있으면 AC 단위 실패다', () => {
    for (const evidence of [[note], []]) {
      const { failures } = check(evidence);
      expect(failures).toEqual([
        { acId: 'AC-1', reason: 'no_location', message: expect.any(String) },
      ]);
    }
  });

  it('확인 방법이 test인 AC도 위치가 있어야 한다', () => {
    const { failures } = check([note], {
      ac: { id: 'AC-1', criterion: '테스트로 본다', verifyBy: 'test' } as AcceptanceCriterionInput,
    });
    expect(reasons(failures)).toEqual([['no_location', undefined]]);
  });

  it('밀린 줄을 고친 code 근거도 위치로 친다', () => {
    expect(check([note, code({ line: 1 })]).failures).toEqual([]);
  });

  it('틀린 위치 근거가 있으면 위치가 없다는 실패를 겹쳐 내지 않는다', () => {
    expect(reasons(check([code({ file: 'src/none.ts' })]).failures)).toEqual([['missing_file', 0]]);
  });

  it('틀린 command 근거뿐이면 위치가 없다는 것도 함께 알린다', () => {
    const { failures } = check([{ kind: 'command', command: 'pnpm x', exitCode: 0 }]);
    expect(reasons(failures)).toEqual([
      ['command_not_run', 0],
      ['no_location', undefined],
    ]);
  });

  it('humanEye AC는 note만 있어도 되지만 틀린 근거는 잡는다', () => {
    const ac: AcceptanceCriterionInput = {
      id: 'AC-1',
      criterion: '화면이 시안과 같다',
      verifyBy: 'manual',
      humanEye: true,
    };
    expect(check([note], { ac }).failures).toEqual([]);
    expect(reasons(check([code({ file: 'src/none.ts' })], { ac }).failures)).toEqual([
      ['missing_file', 0],
    ]);
  });

  it('command AC는 그 검사의 결과가 나왔을 때만 위치를 면제받는다', () => {
    const run = (result: AcCheckRun['result']): AcCheckRun => ({
      acId: 'AC-1',
      run: 'pnpm test',
      effectiveVerifyBy: result === 'manual' ? 'manual' : 'command',
      ...(result ? { result } : {}),
    });
    for (const result of ['passed', 'failed'] as const) {
      const acCheckRuns = [run(result)];
      expect(check([note], { ac: COMMAND, acCheckRuns }).failures).toEqual([]);
      const wrong = check([code({ file: 'src/none.ts' })], { ac: COMMAND, acCheckRuns });
      expect(reasons(wrong.failures)).toEqual([['missing_file', 0]]);
    }
    for (const result of ['manual', undefined] as const) {
      const { failures } = check([note], { ac: COMMAND, acCheckRuns: [run(result)] });
      expect(reasons(failures)).toEqual([['no_location', undefined]]);
    }
  });
});

describe('확인 범위', () => {
  it('미충족으로 적힌 AC의 근거는 보지 않고 호스트가 보낸 check는 버린다', () => {
    const { items, failures } = check(
      [code({ file: 'src/none.ts', check: { status: 'verified' } }), note],
      { satisfied: false },
    );
    expect(items.map((i) => i.check)).toEqual([{ status: 'unchecked' }, { status: 'unchecked' }]);
    expect(failures).toEqual([]);
  });

  it.each([true, false])('토큰은 가린 사본으로 돌려준다 (satisfied: %s)', (satisfied) => {
    const token = `ghp_${'a'.repeat(36)}`;
    write('src/token.ts', `const token = "${token}";\nit("${token}", run);\n`);
    const { items, failures } = check(
      [
        code({ file: 'src/token.ts', line: 1, excerpt: `const token = "${token}";` }),
        { kind: 'test', file: 'src/token.ts', name: token },
        { kind: 'command', command: `TOKEN=${token} pnpm lint`, exitCode: 0 },
        { kind: 'note', text: `${token}으로 불렀다` },
      ],
      { satisfied, structuralCommands: [{ command: `TOKEN=${token} pnpm lint`, exitCode: 0 }] },
    );
    expect(failures).toEqual([]);
    expect(items).toHaveLength(4);
    expect(JSON.stringify(items)).not.toContain(token);
  });

  it('실패 목록과 확인 기록에 파일 내용과 excerpt 원문이 없다', () => {
    const { items, failures } = check([
      code({ excerpt: 'export function 틀린발췌문' }),
      code({ line: 1 }),
      { kind: 'test', file: 'src/config.ts', name: '없는 테스트 이름' },
      code({ line: 99, excerpt: 'export function 틀린발췌문' }),
    ]);
    const written = JSON.stringify([failures, items.map((i) => i.check)]);
    for (const secret of ['SECRET_MARKER', '파일에만 있는 줄', 'loadConfig', '틀린발췌문']) {
      expect(written).not.toContain(secret);
    }
  });
});

// 이 파일은 child_process를 막아 두어서 폴더를 고르다 git이나 ssh를 부르면 실패한다
describe('근거를 대조할 폴더', () => {
  const HTTPS = 'https://github.com/acme/widget-kit.git';

  function clone(name: string, config: string | null = `[remote "origin"]\n\turl = ${HTTPS}\n`) {
    mkdirSync(join(root, name, '.git'), { recursive: true });
    if (config !== null) write(`${name}/.git/config`, config);
    return join(root, name);
  }

  const withOrigin = (name: string, url: string) =>
    clone(name, `[remote "origin"]\n\turl = ${url}\n`);

  /** main의 .git을 같이 쓰는 워크트리. 제 폴더에는 config가 없다 */
  function worktree(name: string, main: string): string {
    write(`${main}/.git/worktrees/${name}/commondir`, '../..\n');
    write(`${name}/.git`, `gitdir: ${join(root, main, '.git/worktrees', name)}\n`);
    return join(root, name);
  }

  function resolved(
    recorded: {
      planned?: string;
      started?: string;
      target?: string;
      opened?: string;
      skipped?: ExecuteSession['workingTreeBaselineSkipped'];
    },
    cwd?: string,
  ) {
    const session = {
      codeGraphRepoRoot: recorded.planned,
      origin: recorded.opened ? { worktreePath: recorded.opened } : undefined,
      workingTreeBaseline: recorded.started ? { repoRoot: recorded.started } : undefined,
      workingTreeBaselineSkipped: recorded.skipped,
      targetRepository: recorded.target ? { name: recorded.target } : undefined,
    } as ExecuteSession;
    return resolveEvidenceRoot(session, cwd);
  }

  let stderr: string[];
  let consoleError: MockInstance<typeof console.error>;

  beforeEach(() => {
    stderr = [];
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      stderr.push(args.join(' '));
    });
  });

  afterEach(() => {
    // vi.restoreAllMocks()를 쓰면 child_process 목의 호출 기록까지 지워져 바깥 afterEach의 0번 확인이 늘 통과한다.
    // 그래서 console.error 스파이만 되돌린다
    consoleError.mockRestore();
  });

  describe.each([
    ['계획한 체크아웃이 있을 때', () => ({ planned: clone('plan') })],
    [
      '계획한 체크아웃이 지워지고 대상 레포를 알 때',
      () => ({ planned: join(root, 'gone'), started: clone('plan'), target: 'acme/widget-kit' }),
    ],
    [
      '계획한 체크아웃이 지워지고 실행을 시작한 체크아웃만 남았을 때',
      () => ({ planned: join(root, 'gone'), started: clone('plan') }),
    ],
  ])('%s', (_, recorded) => {
    it.each<[string, () => string]>([
      ['일반 체크아웃', () => join(root, 'plan')],
      ['워크트리', () => worktree('wt', 'plan')],
      ['따로 클론한 레포', () => clone('second')],
      ['따로 클론한 레포의 워크트리', () => (clone('second'), worktree('wt', 'second'))],
    ])('%s를 cwd로 주면 거기서 찾는다', (_name, make) => {
      const session = recorded();
      const cwd = make();
      expect(resolved(session, cwd)).toEqual({ ok: true, value: cwd });
    });

    it.each<[string, () => string]>([
      ['origin이 다른 레포', () => withOrigin('other', 'https://github.com/acme/other.git')],
      [
        '다른 레포의 워크트리',
        () => (withOrigin('other', 'git@github.com:acme/other'), worktree('wt', 'other')),
      ],
      ['origin이 없는 레포', () => clone('other', '[remote "fork"]\n\turl = ' + HTTPS + '\n')],
      ['config를 못 읽는 레포', () => clone('other', null)],
      ['insteadOf로 줄인 주소', () => withOrigin('other', 'https://gh.example/widget-kit')],
    ])('%s를 cwd로 주면 건너뛰고 세션에 적힌 폴더에서 찾는다', (_name, make) => {
      const session = recorded();
      expect(resolved(session, make())).toEqual({ ok: true, value: join(root, 'plan') });
    });
  });

  it.each([
    ['ssh 주소', HTTPS, 'git@github.com:Acme/Widget-Kit.git'],
    ['ssh 별칭', HTTPS, 'git@github-work:acme/widget-kit.git'],
    ['따옴표와 주석', HTTPS, `"${HTTPS}" # 주석`],
    ['www', HTTPS, 'https://www.github.com/acme/widget-kit'],
    ['기본 포트', 'https://git.example.com/a/b', 'ssh://git@git.example.com:22/a/b.git'],
    ['로컬 경로', '/srv/git/kit.git', 'file:///srv/git/kit'],
  ])('%s로 적은 같은 origin은 같은 레포로 본다', (_, mine, theirs) => {
    const cwd = withOrigin('second', theirs);
    expect(resolved({ planned: withOrigin('plan', mine) }, cwd)).toEqual({ ok: true, value: cwd });
  });

  it.each([
    ['호스트가 다르면', 'https://git.example.com/a/b', 'https://git.example.org/a/b'],
    ['포트가 다르면', 'https://git.example.com:8443/a/b', 'https://git.example.com:9443/a/b'],
    ['상대 경로면', '../kit.git', '../kit.git'],
    ['한쪽만 GitHub이면', HTTPS, 'https://gitlab.example.com/acme/widget-kit'],
    ['점 없는 https 호스트면', HTTPS, 'https://gitserver/acme/widget-kit'],
  ])('%s 다른 레포로 본다', (_, mine, theirs) => {
    const planned = withOrigin('plan', mine);
    expect(resolved({ planned }, withOrigin('second', theirs))).toEqual({
      ok: true,
      value: planned,
    });
  });

  it('주소의 토큰은 비교할 때 떼고 오류와 로그에도 싣지 않는다', () => {
    const secret = 'fixture-credential';
    const planned = withOrigin('plan', `https://${secret}@git.example.com/a/b.git`);
    const same = withOrigin('second', `https://user:p@${secret}@git.example.com/a/b.git`);
    expect(resolved({ planned }, same)).toEqual({ ok: true, value: same });

    const other = withOrigin('other', `https://user:${secret}@git.example.com/a/c.git`);
    const res = resolved({ planned: join(root, 'gone'), target: 'acme/widget-kit' }, other);
    expect(res.ok).toBe(false);
    expect(res.ok ? '' : `${res.error.message}${JSON.stringify(res.error)}`).not.toContain(secret);
    expect(stderr.join('')).not.toContain(secret);
  });

  it('config를 못 읽으면 폴더만 로그로 알린다', () => {
    const planned = clone('plan');
    resolved({ planned }, clone('other', null));
    expect(stderr.join('')).toContain(join(realpathSync(root), 'other/.git'));
  });

  it('계획한 체크아웃이 지워지고 대상 레포를 모르면 세션을 연 체크아웃에서 찾지 않는다', () => {
    const res = resolved({ planned: join(root, 'gone'), opened: clone('opened') });
    expect(res.ok ? res.value : res.error.message).toContain('근거를 대조할 폴더가 없어요');
  });

  it('.git 없이 남은 폴더는 상위 레포로 올려 비교하지 않는다', () => {
    const left = join(withOrigin('outer', 'https://github.com/acme/other.git'), 'left');
    mkdirSync(left);
    const cwd = clone('second');
    expect(resolved({ planned: join(root, 'gone'), started: left }, cwd)).toEqual({
      ok: true,
      value: cwd,
    });
  });

  it('.git이 읽히지 않는 폴더는 기준으로 삼지 않는다', () => {
    write('left/.git', `gitdir: ${join(root, 'no-such-git-dir')}\n`);
    const cwd = clone('second');
    expect(resolved({ planned: join(root, 'gone'), started: join(root, 'left') }, cwd)).toEqual({
      ok: true,
      value: cwd,
    });
  });

  it('비교할 체크아웃이 하나도 안 남았으면 cwd를 확인 없이 쓰고 로그로 알린다', () => {
    const cwd = withOrigin('other', 'https://git.example.com/a/b');
    const gone = join(root, 'gone');
    expect(resolved({ planned: gone, started: gone }, cwd)).toEqual({ ok: true, value: cwd });
    expect(stderr.join('')).toContain('without a check');
  });

  describe('실행을 시작한 경로에서 git 레포를 찾지 못했을 때', () => {
    const plain = (name: string) => {
      mkdirSync(join(root, name));
      return join(root, name);
    };
    const recorded = () => ({ opened: clone('opened'), skipped: 'no_baseline' as const });

    it.each<[string, () => string]>([
      ['다른 레포', () => withOrigin('other', 'https://github.com/acme/other.git')],
      ['git 레포가 아닌 폴더', () => plain('work')],
      ['git init만 한 폴더', () => clone('work', '[core]\n\tbare = false\n')],
    ])('%s를 cwd로 주면 그대로 믿고 로그로 알린다', (_name, make) => {
      const cwd = make();
      expect(resolved(recorded(), cwd)).toEqual({ ok: true, value: cwd });
      expect(resolved({ ...recorded(), planned: join(root, 'gone') }, cwd)).toEqual({
        ok: true,
        value: cwd,
      });
      expect(stderr.filter((line) => line.includes('without a check'))).toHaveLength(2);
    });

    it('cwd가 없으면 세션을 연 체크아웃에서 찾는다', () => {
      const session = recorded();
      expect(resolved(session)).toEqual({ ok: true, value: session.opened });
    });

    it('계획한 체크아웃이 있으면 다른 레포의 cwd는 건너뛴다', () => {
      const planned = clone('plan');
      const other = withOrigin('other', 'https://github.com/acme/other.git');
      expect(resolved({ ...recorded(), planned }, other)).toEqual({ ok: true, value: planned });
    });
  });
});
