import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { gitChangeSet, parseNameStatus } from '#code-graph/code-graph/rename-detect.js';

describe('parseNameStatus()', () => {
  it('R 줄은 새 경로 하나와 이름 바뀜 기록으로 읽는다', () => {
    const out = ['M', 'src/a.ts', 'R087', 'src/old.ts', 'lib/new.ts', 'A', 'src/b.ts', ''].join(
      '\0',
    );

    const result = parseNameStatus(out);

    expect(result.files).toEqual(['src/a.ts', 'lib/new.ts', 'src/b.ts']);
    expect(result.renames).toEqual([
      { oldPath: 'src/old.ts', newPath: 'lib/new.ts', similarity: 87 },
    ]);
  });

  it('C 줄은 새 경로만 변경으로 보고 이름 바뀜에 넣지 않는다', () => {
    const result = parseNameStatus(['C100', 'src/a.ts', 'src/copy.ts', ''].join('\0'));

    expect(result.files).toEqual(['src/copy.ts']);
    expect(result.renames).toEqual([]);
  });

  it('공백과 탭이 든 경로도 그대로 읽는다', () => {
    const result = parseNameStatus(['R100', 'a b.ts', 'c\td.ts', ''].join('\0'));

    expect(result.renames[0]).toEqual({ oldPath: 'a b.ts', newPath: 'c\td.ts', similarity: 100 });
  });

  it('빈 출력은 빈 결과다', () => {
    expect(parseNameStatus('')).toEqual({ files: [], renames: [] });
  });
});

describe('이름 바꿈과 디렉토리 이동이 섞인 커밋', () => {
  let repoRoot: string;
  let engine: CodeGraphEngine;

  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      [
        '-c',
        'user.email=t@example.com',
        '-c',
        'user.name=t',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: repoRoot, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] },
    );

  function write(rel: string, content: string): string {
    const abs = join(repoRoot, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    return abs;
  }

  beforeEach(() => {
    repoRoot = resolve(process.cwd(), '.gestalt-test', `rename-radius-${randomUUID()}`);
    mkdirSync(repoRoot, { recursive: true });
    engine = new CodeGraphEngine();
    git('init', '-q', '-b', 'main');
    write(
      'src/util/format.ts',
      'export function format(v: string): string {\n  return v.trim().toLowerCase();\n}\n',
    );
    write(
      'src/util/parse.ts',
      'export function parse(v: string): number {\n  return Number.parseInt(v, 10);\n}\n',
    );
    write(
      'src/view.ts',
      "import { format } from './util/format.js';\nexport const view = (v: string) => format(v);\n",
    );
    write(
      'src/read.ts',
      "import { parse } from './util/parse.js';\nexport const read = (v: string) => parse(v);\n",
    );
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    // 그래프는 이동 전 시점으로 색인해 둔다. 옛 경로를 import하던 파일이 남아 있는 상태다
    engine.build(repoRoot, { mode: 'full' });
    // 디렉토리 이동, 같은 디렉토리 안의 이름 바꿈
    mkdirSync(join(repoRoot, 'lib'), { recursive: true });
    git('mv', 'src/util/format.ts', 'lib/format.ts');
    git('mv', 'src/util/parse.ts', 'src/util/parse-int.ts');
    git('commit', '-q', '-m', 'move');
  });

  afterEach(() => {
    engine.close();
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it('gitChangeSet이 이동과 이름 바꿈을 각각 하나로 잡는다', () => {
    const set = gitChangeSet(repoRoot, ['HEAD~1']);

    expect(set.files.sort()).toEqual(
      [join(repoRoot, 'lib/format.ts'), join(repoRoot, 'src/util/parse-int.ts')].sort(),
    );
    expect(set.renames.map((r) => [r.oldPath, r.newPath, r.similarity]).sort()).toEqual(
      [
        [join(repoRoot, 'src/util/format.ts'), join(repoRoot, 'lib/format.ts'), 100],
        [join(repoRoot, 'src/util/parse.ts'), join(repoRoot, 'src/util/parse-int.ts'), 100],
      ].sort(),
    );
  });

  it('blastRadius가 삭제와 추가 대신 이동 하나로 잡고 옛 경로 사용처를 영향 범위에 넣는다', () => {
    const result = engine.blastRadius(repoRoot, { base: 'HEAD~1', maxDepth: 1 });

    expect(result.changedFiles).toHaveLength(2);
    expect(result.changedFiles).not.toContain(join(repoRoot, 'src/util/format.ts'));
    expect(result.changedFiles).not.toContain(join(repoRoot, 'src/util/parse.ts'));
    expect(result.renames).toHaveLength(2);
    expect(result.impactedFiles).toEqual(
      expect.arrayContaining([join(repoRoot, 'src/view.ts'), join(repoRoot, 'src/read.ts')]),
    );
    expect(result.summary).toContain('2 of them moved or renamed');
  });

  it('diffRadius도 스테이징한 이동을 하나로 잡고 옛 경로 사용처를 넣는다', () => {
    git('reset', '-q', '--soft', 'HEAD~1');

    const result = engine.diffRadius(repoRoot, { mode: 'staged', maxDepth: 1 });

    expect(result.changedFiles).toHaveLength(2);
    expect(result.renames.map((r) => r.newPath).sort()).toEqual(
      [join(repoRoot, 'lib/format.ts'), join(repoRoot, 'src/util/parse-int.ts')].sort(),
    );
    expect(result.impactedFiles).toEqual(
      expect.arrayContaining([join(repoRoot, 'src/view.ts'), join(repoRoot, 'src/read.ts')]),
    );
  });

  it('변경 목록을 직접 넘기면 이름 바뀜을 모른다', () => {
    const result = engine.blastRadius(repoRoot, {
      changedFiles: [join(repoRoot, 'lib/format.ts')],
    });

    expect(result.renames).toEqual([]);
  });
});
