import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  captureWorkingTreeBaseline,
  listChangedFiles,
  readChangeCheckIgnore,
  verifyArtifacts,
} from '#engine/execute/artifact-verifier.js';
import { removeAgentsSection, upsertAgentsSection } from '#engine/execute/rule-writer.js';

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

function initRepo(dir: string, withCommit = true): void {
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  if (!withCommit) return;
  writeFileSync(join(dir, 'tracked.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'dirty.ts'), 'export const b = 1;\n');
  writeFileSync(join(dir, '.gitignore'), 'dist/\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
}

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('artifact-verifier', { timeout: 30_000 }, () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gestalt-artifact-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('git 레포가 아니면 기준 트리를 잡지 않는다', async () => {
    expect(await captureWorkingTreeBaseline(dir)).toBeNull();
  });

  it('없는 디렉토리면 기준 트리를 잡지 않는다', async () => {
    expect(await captureWorkingTreeBaseline(join(dir, 'nope'))).toBeNull();
  });

  it('시작 뒤로 수정한 tracked 파일은 changed다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, 'tracked.ts'), 'export const a = 2;\n');

    const result = await verifyArtifacts(baseline, ['tracked.ts']);
    expect(result.verified).toBe(true);
    expect(result.files).toEqual([{ path: 'tracked.ts', status: 'changed' }]);
  });

  it('손대지 않은 파일은 unchanged라 통과하지 않는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    const result = await verifyArtifacts(baseline, ['tracked.ts']);
    expect(result.verified).toBe(false);
    expect(result.files[0]!.status).toBe('unchanged');
  });

  it('시작 전부터 dirty였던 파일은 그 시점 내용과 비교한다', async () => {
    initRepo(dir);
    writeFileSync(join(dir, 'dirty.ts'), 'export const b = 2;\n');
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    // HEAD와는 다르지만 시작 시점 그대로다
    expect((await verifyArtifacts(baseline, ['dirty.ts'])).files[0]!.status).toBe('unchanged');

    writeFileSync(join(dir, 'dirty.ts'), 'export const b = 3;\n');
    expect((await verifyArtifacts(baseline, ['dirty.ts'])).files[0]!.status).toBe('changed');
  });

  it('새로 만든 untracked 파일은 changed다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'new.ts'), 'export {};\n');

    expect((await verifyArtifacts(baseline, ['src/new.ts'])).files[0]!.status).toBe('changed');
  });

  it('시작 전부터 있던 untracked 파일은 그대로면 unchanged다', async () => {
    initRepo(dir);
    writeFileSync(join(dir, 'scratch.ts'), 'x\n');
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    expect((await verifyArtifacts(baseline, ['scratch.ts'])).files[0]!.status).toBe('unchanged');
  });

  it('커밋까지 마친 변경도 changed다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, 'tracked.ts'), 'export const a = 3;\n');
    git(dir, 'commit', '-q', '-am', 'change');

    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('changed');
  });

  it('시작 때 있던 파일을 지웠으면 changed다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    unlinkSync(join(dir, 'tracked.ts'));

    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('changed');
  });

  it('처음부터 없던 파일은 missing이다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    expect((await verifyArtifacts(baseline, ['ghost.ts'])).files[0]!.status).toBe('missing');
  });

  it('레포 밖 경로와 gitignore 경로와 디렉토리는 확인 불가로 막는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'out.js'), 'x\n');
    mkdirSync(join(dir, 'lib'));

    const result = await verifyArtifacts(baseline, ['../elsewhere.ts', 'dist/out.js', 'lib']);
    expect(result.verified).toBe(false);
    expect(result.files.map((f) => f.status)).toEqual(['outside_repo', 'ignored', 'directory']);
  });

  it('절대 경로와 하위 cwd 기준 상대 경로를 같은 파일로 푼다', async () => {
    initRepo(dir);
    mkdirSync(join(dir, 'pkg'));
    const baseline = (await captureWorkingTreeBaseline(join(dir, 'pkg')))!;
    writeFileSync(join(dir, 'pkg', 'mod.ts'), 'x\n');
    writeFileSync(join(dir, 'tracked.ts'), 'changed\n');

    const result = await verifyArtifacts(baseline, ['mod.ts', join(dir, 'tracked.ts')]);
    expect(result.files.map((f) => f.status)).toEqual(['changed', 'changed']);
  });

  it('하나라도 안 바뀌었으면 전체가 통과하지 않는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, 'tracked.ts'), 'changed\n');

    const result = await verifyArtifacts(baseline, ['tracked.ts', 'dirty.ts']);
    expect(result.verified).toBe(false);
    expect(result.files.map((f) => f.status)).toEqual(['changed', 'unchanged']);
  });

  it('커밋이 없는 레포에서도 새 파일을 changed로 본다', async () => {
    initRepo(dir, false);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    expect(baseline.head).toBeNull();
    writeFileSync(join(dir, 'first.ts'), 'x\n');

    expect((await verifyArtifacts(baseline, ['first.ts'])).files[0]!.status).toBe('changed');
  });

  it('개행이 든 artifact는 invalid_path로 막고 다른 항목의 판정을 밀지 않는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, 'tracked.ts'), 'changed\n');

    const result = await verifyArtifacts(baseline, ['ghost.ts\n', 'tracked.ts', 'dirty.ts']);
    expect(result.files.map((f) => f.status)).toEqual(['invalid_path', 'changed', 'unchanged']);
  });

  it('이름에 개행이 든 untracked 파일이 있어도 기준 트리를 잡는다', async () => {
    initRepo(dir);
    writeFileSync(join(dir, 'odd\nname.ts'), 'x\n');
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    expect(baseline.dirty['odd\nname.ts']).toMatch(/^[0-9a-f]{40}$/);

    writeFileSync(join(dir, 'tracked.ts'), 'changed\n');
    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('changed');
  });

  it('비ASCII 이름의 gitignore 경로도 ignored로 본다', async () => {
    initRepo(dir);
    writeFileSync(join(dir, '.gitignore'), 'dist/\n산출물/\n');
    git(dir, 'commit', '-q', '-am', 'ignore');
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    mkdirSync(join(dir, '산출물'));
    writeFileSync(join(dir, '산출물', '결과.js'), 'x\n');

    expect((await verifyArtifacts(baseline, ['산출물/결과.js'])).files[0]!.status).toBe('ignored');
  });

  it("'..'로 시작하는 레포 안 파일은 레포 밖으로 보지 않는다", async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, '..foo.ts'), 'x\n');

    expect((await verifyArtifacts(baseline, ['..foo.ts'])).files[0]!.status).toBe('changed');
  });

  it('같은 artifact를 두 번 적어도 한 번만 대조한다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    writeFileSync(join(dir, 'tracked.ts'), 'changed\n');

    const result = await verifyArtifacts(baseline, ['tracked.ts', 'tracked.ts']);
    expect(result.files).toEqual([{ path: 'tracked.ts', status: 'changed' }]);
  });

  it('시작 때 rename돼 있던 파일은 새 경로와 옛 경로 둘 다 시작 시점과 비교한다', async () => {
    initRepo(dir);
    git(dir, 'mv', 'tracked.ts', 'moved.ts');
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    expect((await verifyArtifacts(baseline, ['moved.ts'])).files[0]!.status).toBe('unchanged');
    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('missing');

    writeFileSync(join(dir, 'moved.ts'), 'changed\n');
    expect((await verifyArtifacts(baseline, ['moved.ts'])).files[0]!.status).toBe('changed');
  });

  it('시작 때 지워져 있던 tracked 파일은 다시 만들어야 changed다', async () => {
    initRepo(dir);
    unlinkSync(join(dir, 'tracked.ts'));
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    expect(baseline.dirty['tracked.ts']).toBeNull();

    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('missing');
    writeFileSync(join(dir, 'tracked.ts'), 'back\n');
    expect((await verifyArtifacts(baseline, ['tracked.ts'])).files[0]!.status).toBe('changed');
  });

  it('FIFO는 읽지 않고 일반 파일이 아니라고 알린다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    execFileSync('mkfifo', [join(dir, 'pipe')]);

    expect((await verifyArtifacts(baseline, ['pipe'])).files[0]!.status).toBe('not_regular_file');
  });

  it('공백과 blob이 든 없는 경로를 changed로 읽지 않는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    expect((await verifyArtifacts(baseline, ['ghost blob'])).files[0]!.status).toBe('missing');
  });

  it('Object.prototype 속성 이름의 없는 경로를 changed로 읽지 않는다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;

    const result = await verifyArtifacts(baseline, ['toString', 'constructor']);
    expect(result.files.map((f) => f.status)).toEqual(['missing', 'missing']);
  });

  it('core.fsmonitor에 적힌 명령을 안 부른다', async () => {
    initRepo(dir);
    const aside = mkdtempSync(join(tmpdir(), 'gestalt-artifact-aside-'));
    try {
      const marker = join(aside, 'RAN');
      const script = join(aside, 'mark.sh');
      writeFileSync(script, `#!/bin/sh\ntouch ${marker}\nexit 0\n`, 'utf-8');
      chmodSync(script, 0o755);
      git(dir, 'config', 'core.fsmonitor', script);
      writeFileSync(join(dir, 'tracked.ts'), 'export const a = 2;\n');

      const baseline = (await captureWorkingTreeBaseline(dir))!;
      expect(baseline.dirty['tracked.ts']).toBeTruthy();
      await verifyArtifacts(baseline, ['tracked.ts']);
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(aside, { recursive: true, force: true });
    }
  });

  it('git이 입력을 다 읽기 전에 죽어도 프로세스를 내리지 않고 거부한다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    // 파이프 버퍼(64KB)를 넘겨야 git이 먼저 끝났을 때 쓰기가 EPIPE로 떨어진다
    const many = Array.from({ length: 20_000 }, (_, i) => `src/generated/module-${i}.ts`);

    await expect(verifyArtifacts(baseline, many)).rejects.toThrow();
  });

  it('작업 트리가 git 레포가 아니게 되면 예외를 던진다', async () => {
    initRepo(dir);
    const baseline = (await captureWorkingTreeBaseline(dir))!;
    rmSync(join(dir, '.git'), { recursive: true, force: true });

    await expect(verifyArtifacts(baseline, ['tracked.ts'])).rejects.toThrow();
  });

  describe('listChangedFiles', () => {
    const write = (path: string, text: string) => {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    const changedSince = async (
      baseline: Awaited<ReturnType<typeof captureWorkingTreeBaseline>>,
    ): Promise<string[]> =>
      listChangedFiles(baseline!, await readChangeCheckIgnore(baseline!.repoRoot, baseline!.head));

    it('잠금 파일과 설정한 파일은 빼고 package.json은 잡는다', async () => {
      initRepo(dir);
      write('package.json', '{}\n');
      write(
        'gestalt.json',
        JSON.stringify({ execute: { changeCheckIgnore: ['gen/', './routes.ts'] } }),
      );
      // 개발자 전역 gitignore에 gestalt.json이 있어도 돌게 -f로 담는다
      git(dir, 'add', '-f', '.');
      git(dir, 'commit', '-q', '-m', 'config');
      const baseline = await captureWorkingTreeBaseline(dir);

      write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
      write('packages/a/yarn.lock', '# yarn\n');
      write('gen/client.ts', 'export {};\n');
      write('routes.ts', 'export {};\n');
      write('package.json', '{ "name": "x" }\n');
      // 실행 중에 목록을 넓혀도 시작 커밋의 목록을 쓴다
      write(
        'gestalt.json',
        JSON.stringify({ execute: { changeCheckIgnore: ['gen/', 'routes.ts', 'sneaky.ts'] } }),
      );
      write('sneaky.ts', 'export {};\n');
      git(dir, 'add', '-f', 'gestalt.json');
      git(dir, 'commit', '-q', '-m', 'widen');

      expect(await changedSince(baseline)).toEqual(['gestalt.json', 'package.json', 'sneaky.ts']);
    });

    it('커밋한 변경과 지운 파일, 되돌린 파일까지 기준점 내용과 견준다', async () => {
      initRepo(dir);
      write('dirty.ts', 'export const b = 2;\n');
      write('early.ts', 'export {};\n');
      const baseline = await captureWorkingTreeBaseline(dir);

      git(dir, 'add', 'early.ts');
      write('committed.ts', 'export {};\n');
      git(dir, 'add', 'committed.ts');
      git(dir, 'commit', '-q', '-m', 'mid');
      unlinkSync(join(dir, 'tracked.ts'));
      git(dir, 'checkout', '--', 'dirty.ts');

      // early.ts는 기준점 때 내용 그대로 커밋만 됐다
      expect(await changedSince(baseline)).toEqual(['committed.ts', 'dirty.ts', 'tracked.ts']);
    });

    it('커밋이 없던 레포에서 첫 커밋을 해도 바뀐 파일을 잡는다', async () => {
      initRepo(dir, false);
      write('before.ts', 'export {};\n');
      const baseline = await captureWorkingTreeBaseline(dir);
      write('after.ts', 'export {};\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'first');

      expect(await changedSince(baseline)).toEqual(['after.ts']);
    });

    it('gitignore에 걸린 파일과 서버가 쓰는 활성 세션 기록은 빼고 AGENTS.md의 다른 변경은 잡는다', async () => {
      initRepo(dir);
      write('AGENTS.md', '# 안내\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'agents');
      const baseline = await captureWorkingTreeBaseline(dir);
      write('dist/out.js', '');
      write('.gestalt/active-session.json', '{}');
      write('.claude/rules/gestalt-active.md', 'x');
      upsertAgentsSection(dir, '첫 태스크');
      expect(await changedSince(baseline)).toEqual([]);

      const next = await captureWorkingTreeBaseline(dir);
      upsertAgentsSection(dir, '다음 태스크');
      expect(await changedSince(next)).toEqual([]);

      write('AGENTS.md', '# 바꾼 안내\n');
      expect(await changedSince(next)).toEqual(['AGENTS.md']);
    });

    it('폴더를 가리키는 링크를 새로 걸어도 기준점을 잡고 그 링크를 산출물로 받는다', async () => {
      initRepo(dir);
      write('lib/a.ts', 'export {};\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'lib');
      const baseline = await captureWorkingTreeBaseline(dir);
      symlinkSync('lib', join(dir, 'link'));

      expect(await changedSince(baseline)).toEqual(['link']);
      expect((await verifyArtifacts(baseline!, ['link'])).verified).toBe(true);

      const next = await captureWorkingTreeBaseline(dir);
      expect(await changedSince(next)).toEqual([]);
    });

    it('폴더를 링크로 바꾸면 사라진 하위 파일까지 산출물로 받는다', async () => {
      initRepo(dir);
      write('docs/a.md', '# a\n');
      write('real/b.md', '# b\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'docs');
      const baseline = await captureWorkingTreeBaseline(dir);
      rmSync(join(dir, 'docs'), { recursive: true });
      symlinkSync('real', join(dir, 'docs'));

      expect(await changedSince(baseline)).toEqual(['docs', 'docs/a.md']);
      expect(await verifyArtifacts(baseline!, ['docs', 'docs/a.md'])).toEqual({
        verified: true,
        files: [
          { path: 'docs', status: 'changed' },
          { path: 'docs/a.md', status: 'changed' },
        ],
      });

      // 링크를 거쳐 적은 실제 파일은 전처럼 실제 파일로 푼다
      const next = await captureWorkingTreeBaseline(dir);
      expect((await verifyArtifacts(next!, ['docs/b.md'])).files).toEqual([
        { path: 'docs/b.md', status: 'unchanged' },
      ]);
      write('real/b.md', '# bb\n');
      expect(await changedSince(next)).toEqual(['real/b.md']);
      expect((await verifyArtifacts(next!, ['docs/b.md'])).verified).toBe(true);
    });

    it('파일과 폴더가 서로 바뀌어도 사라진 경로와 새 경로를 함께 돌려준다', async () => {
      initRepo(dir);
      write('foo/i.ts', 'export {};\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'foo');
      const baseline = await captureWorkingTreeBaseline(dir);
      rmSync(join(dir, 'foo'), { recursive: true });
      write('foo', 'x\n');

      expect(await changedSince(baseline)).toEqual(['foo', 'foo/i.ts']);
      expect((await verifyArtifacts(baseline!, ['foo', 'foo/i.ts'])).verified).toBe(true);
      expect((await captureWorkingTreeBaseline(dir))!.dirty).toMatchObject({ 'foo/i.ts': null });
    });

    it.each([
      ['끝 개행이 없는 파일', '# 안내'],
      ['빈 줄로 끝나는 파일', '# 안내\n\n'],
      ['빈 파일', ''],
      ['CRLF 파일', '# 안내\r\n\r\n본문\r\n'],
      [
        '구간이 이미 커밋된 파일',
        '# 앞\n\n<!-- gestalt-active-start -->\n옛 태스크\n<!-- gestalt-active-end -->\n\n# 뒤\n',
      ],
    ])('커밋된 AGENTS.md가 %s이어도 서버가 구간만 고친 건 뺀다', async (_name, content) => {
      initRepo(dir);
      git(dir, 'config', 'core.autocrlf', 'false');
      write('AGENTS.md', content);
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'agents');
      const baseline = await captureWorkingTreeBaseline(dir);

      upsertAgentsSection(dir, '첫 태스크');
      expect(await changedSince(baseline)).toEqual([]);

      const next = await captureWorkingTreeBaseline(dir);
      removeAgentsSection(dir);
      expect(await changedSince(next)).toEqual([]);
      expect(await changedSince(baseline)).toEqual([]);
    });

    it.each([
      ['core.autocrlf', () => git(dir, 'config', 'core.autocrlf', 'true')],
      ['.gitattributes', () => write('.gitattributes', '* text=auto\n')],
    ])(
      'CRLF로 커밋된 AGENTS.md는 %s로 줄바꿈 변환이 켜져도 서버가 고친 구간만 뺀다',
      async (_name, enable) => {
        initRepo(dir);
        git(dir, 'config', 'core.autocrlf', 'false');
        write('AGENTS.md', '# 안내\r\n\r\n본문\r\n');
        git(dir, 'add', '.');
        git(dir, 'commit', '-q', '-m', 'agents');
        enable();
        const baseline = await captureWorkingTreeBaseline(dir);

        upsertAgentsSection(dir, '첫 태스크');
        expect(await changedSince(baseline)).toEqual([]);

        write('AGENTS.md', '# 안내\r\n\r\n고친 본문\r\n');
        expect(await changedSince(baseline)).toEqual(['AGENTS.md']);
      },
    );

    it('AGENTS.md가 없던 레포에서 서버가 구간만 든 파일을 만들어도 뺀다', async () => {
      initRepo(dir);
      const baseline = await captureWorkingTreeBaseline(dir);
      upsertAgentsSection(dir, '첫 태스크');
      expect(await changedSince(baseline)).toEqual([]);
    });

    it('링크로 커밋된 AGENTS.md는 그대로면 안 바뀐 것으로 본다', async () => {
      initRepo(dir);
      write('CLAUDE.md', '# 안내\n');
      symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'));
      git(dir, 'add', '-f', '.');
      git(dir, 'commit', '-q', '-m', 'link');
      const baseline = await captureWorkingTreeBaseline(dir);

      const result = await verifyArtifacts(baseline!, ['AGENTS.md']);
      expect(result.files).toEqual([{ path: 'AGENTS.md', status: 'unchanged' }]);
    });

    it('구간은 레포 루트와 실행 폴더의 AGENTS.md에서만 뺀다', async () => {
      initRepo(dir);
      write('app/index.ts', 'export {};\n');
      const baseline = await captureWorkingTreeBaseline(join(dir, 'app'));
      upsertAgentsSection(dir, '루트');
      upsertAgentsSection(join(dir, 'app'), '실행 폴더');
      mkdirSync(join(dir, 'other'));
      upsertAgentsSection(join(dir, 'other'), '서버가 안 쓰는 자리');

      expect(await changedSince(baseline)).toEqual(['other/AGENTS.md']);
    });

    it('시작 커밋의 제외 목록을 못 읽으면 이유를 로그로 남기고 빈 목록을 쓴다', async () => {
      initRepo(dir);
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
      const readWith = async (text: string) => {
        stderr.mockClear();
        write('gestalt.json', text);
        git(dir, 'add', '-f', 'gestalt.json');
        git(dir, 'commit', '-q', '-m', 'config');
        const list = await readChangeCheckIgnore(dir, 'HEAD');
        return { list, logged: stderr.mock.calls.flat().join(' ') };
      };
      try {
        expect(await readWith('{ 깨짐')).toEqual({
          list: [],
          logged: expect.stringContaining('not valid JSON'),
        });
        expect(await readWith('{"execute":{"changeCheckIgnore":"gen/"}}')).toEqual({
          list: [],
          logged: expect.stringContaining('changeCheckIgnore'),
        });
        expect(await readWith('{"execute":{}}')).toEqual({ list: [], logged: '' });
      } finally {
        stderr.mockRestore();
      }
    });

    it('기준점 커밋을 못 읽으면 빈 목록으로 넘기지 않고 던진다', async () => {
      initRepo(dir);
      const baseline = (await captureWorkingTreeBaseline(dir))!;
      await expect(listChangedFiles({ ...baseline, head: '0'.repeat(40) }, [])).rejects.toThrow(
        'git diff failed',
      );
    });
  });
});
