import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GUARD_DIR,
  GUARD_MANIFEST,
  findVersionProblems,
  run,
} from '../../scripts/verify-write-guard.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const v = (version: string) => ({ version });
const changed = [`${GUARD_DIR}/write-guard.sh`];

/** 폴더 안 파일을 상대 경로와 내용으로 모은다 */
function snapshot(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => !e.isDirectory())
      .map((e) => join(e.parentPath, e.name))
      .sort()
      .map((file) => [file.slice(dir.length + 1), readFileSync(file, 'utf8')]),
  );
}

describe('findVersionProblems', () => {
  it.each([
    ['안 바뀌었고 버전도 그대로다', [], '1.0.0', '1.0.0'],
    ['바뀌었고 패치 버전이 올랐다', changed, '1.0.1', '1.0.0'],
    ['두 자리 수로 올랐다', changed, '1.0.10', '1.0.9'],
    ['앞자리가 오르고 뒷자리가 내려갔다', changed, '2.0.0', '1.9.9'],
  ])('%s: 통과', (_name, files, next, prev) => {
    expect(findVersionProblems(files, v(next), [undefined, v(prev)])).toEqual([]);
  });

  it.each([
    ['버전이 그대로다', '1.0.0', '1.0.0'],
    ['버전이 내려갔다', '1.0.9', '1.1.0'],
  ])('내용이 바뀌었는데 %s: 실패', (_name, next, prev) => {
    const problems = findVersionProblems(changed, v(next), [undefined, v(prev)]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('write-guard.sh');
  });

  it('기준에 폴더가 없으면 통과하고 버전 꼴이 틀리면 실패한다', () => {
    expect(findVersionProblems(changed, v('1.0.0'), [undefined, undefined])).toEqual([]);
    for (const manifest of [v('1.0'), v('v1.0.0'), {}, null])
      expect(findVersionProblems([], manifest, [v('1.0.0')])).toHaveLength(1);
  });
});

describe('run', () => {
  let dir = '';
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, stdio: 'pipe' },
    );
  const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
  const commit = (message: string) => {
    git('add', '.');
    git('commit', '-q', '-m', message);
  };
  function makeRepo(): void {
    dir = mkdtempSync(join(tmpdir(), 'write-guard-'));
    mkdirSync(join(dir, dirname(GUARD_MANIFEST)), { recursive: true });
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.0')));
    write(`${GUARD_DIR}/write-guard.sh`, 'echo 1\n');
    git('init', '-q', '-b', 'work');
    commit('base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  }

  it('커밋한 변경과 안 한 변경, 새 파일을 다 보고 버전을 올리면 통과한다', () => {
    makeRepo();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(run(dir, 'origin/main')).toBe(0);
    write(`${GUARD_DIR}/extra.sh`, '');
    expect(run(dir, 'origin/main')).toBe(1);
    rmSync(join(dir, GUARD_DIR, 'extra.sh'));
    write(`${GUARD_DIR}/write-guard.sh`, 'echo 2\n');
    expect(run(dir, 'origin/main')).toBe(1);
    commit('change');
    expect(run(dir, 'origin/main')).toBe(1);
    expect(String(err.mock.lastCall![0])).toContain('version을 올린다');
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.1')));
    expect(run(dir, 'origin/main')).toBe(0);
  });

  it('main이 먼저 바꾼 폴더를 안 고친 브랜치는 안 걸린다', () => {
    makeRepo();
    git('checkout', '-q', '-b', 'ahead');
    write(`${GUARD_DIR}/write-guard.sh`, 'echo 2\n');
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.1')));
    commit('main change');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('checkout', '-q', 'work');
    expect(run(dir, 'origin/main')).toBe(0);

    // 이 브랜치도 고치면 main이 먼저 올린 버전보다 높아야 한다
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    write(`${GUARD_DIR}/write-guard.sh`, 'echo 3\n');
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.1')));
    expect(run(dir, 'origin/main')).toBe(1);
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.2')));
    expect(run(dir, 'origin/main')).toBe(0);
  });

  it('갈라진 자리를 못 찾으면 기준 ref와 비교하고 매니페스트를 못 읽으면 실패한다', () => {
    makeRepo();
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    git('checkout', '-q', '--orphan', 'other');
    write(`${GUARD_DIR}/write-guard.sh`, 'echo 2\n');
    commit('unrelated');
    expect(run(dir, 'origin/main')).toBe(1);
    write(GUARD_MANIFEST, JSON.stringify(v('1.0.1')));
    expect(run(dir, 'origin/main')).toBe(0);
    write(GUARD_MANIFEST, '{');
    expect(run(dir, 'origin/main')).toBe(1);
  });
});

describe('plugin/write-guard 폴더', () => {
  it('차단에 필요한 파일만 있고 심링크가 없으며 훅은 apply_patch 하나다', () => {
    const files = snapshot(join(ROOT, GUARD_DIR));
    expect(Object.keys(files)).toEqual([
      '.codex-plugin/plugin.json',
      'codex-hooks.json',
      'conductor-state.sh',
      'write-guard.sh',
    ]);
    for (const file of Object.keys(files))
      expect(lstatSync(join(ROOT, GUARD_DIR, file)).isSymbolicLink(), file).toBe(false);
    const manifest = JSON.parse(files['.codex-plugin/plugin.json']!) as Record<string, unknown>;
    expect(manifest).toMatchObject({ name: 'gestalt-write-guard', hooks: './codex-hooks.json' });
    const { hooks } = JSON.parse(files['codex-hooks.json']!) as {
      hooks: Record<string, { matcher: string; hooks: { command: string }[] }[]>;
    };
    expect(Object.keys(hooks)).toEqual(['PreToolUse']);
    expect(hooks['PreToolUse']!.map((h) => h.matcher)).toEqual(['^apply_patch$']);
    expect(hooks['PreToolUse']![0]!.hooks.map((h) => h.command)).toEqual([
      '"$PLUGIN_ROOT/write-guard.sh"',
    ]);
  });

  it('마켓플레이스에 따로 올라가 있고 본 플러그인과 다른 호스트는 이 훅을 안 싣는다', () => {
    const read = (file: string) => JSON.parse(readFileSync(join(ROOT, file), 'utf8'));
    const market = read('.agents/plugins/marketplace.json') as {
      plugins: { name: string; source: { path: string } }[];
    };
    expect(market.plugins.map((p) => [p.name, p.source.path])).toEqual([
      ['gestalt', './plugin'],
      ['gestalt-write-guard', './plugin/write-guard'],
    ]);
    expect(read('plugin/.codex-plugin/plugin.json')).not.toHaveProperty('hooks');
    // Codex와 Grok이 플러그인 루트에서 저절로 읽는 자리
    expect(readdirSync(join(ROOT, 'plugin'))).not.toContain('hooks');
    for (const file of ['.claude-plugin/marketplace.json', '.grok-plugin/marketplace.json'])
      expect(JSON.stringify(read(file)), file).not.toContain('write-guard');
  });

  it('릴리스 버전을 올려도 폴더 내용은 그대로다', () => {
    // prettier 설정과 node_modules를 찾게 레포 안에 복사본을 둔다
    const copy = join(ROOT, '.gestalt-test', `sync-${randomUUID()}`);
    try {
      for (const path of [
        'package.json',
        'scripts/sync-version.ts',
        '.claude-plugin',
        '.mcp.json',
        'plugin/.codex-plugin',
        'plugin/mcp.json',
        'plugin/.mcp.json',
        GUARD_DIR,
      ])
        cpSync(join(ROOT, path), join(copy, path), { recursive: true });
      const pkg = join(copy, 'package.json');
      writeFileSync(
        pkg,
        JSON.stringify({ ...JSON.parse(readFileSync(pkg, 'utf8')), version: '999.0.0' }),
      );
      execFileSync(join(ROOT, 'node_modules/.bin/tsx'), [join(copy, 'scripts/sync-version.ts')], {
        stdio: 'pipe',
      });
      expect(readFileSync(join(copy, 'plugin/.codex-plugin/plugin.json'), 'utf8')).toContain(
        '999.0.0',
      );
      expect(snapshot(join(copy, GUARD_DIR))).toEqual(snapshot(join(ROOT, GUARD_DIR)));
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
