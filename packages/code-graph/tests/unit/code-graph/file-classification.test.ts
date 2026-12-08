import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { classifyPath, classifyRepoFiles } from '#code-graph/code-graph/file-classification.js';
import { getPluginForFile } from '#code-graph/code-graph/plugins/index.js';

describe('classifyPath — 경로별 판정', () => {
  const cases: [string, string, string | undefined, string | undefined][] = [
    // [경로, origin, rule, matched]
    ['src/index.ts', 'own', undefined, undefined],
    ['packages/core/src/core/config.ts', 'own', undefined, undefined],
    ['third_party/zlib/inflate.c.ts', 'vendored', 'vendor-dir', 'third_party'],
    ['deps/lodash/index.js', 'vendored', 'vendor-dir', 'deps'],
    ['lib/vendor/jquery.js', 'vendored', 'vendor-dir', 'vendor'],
    ['native/Third-Party/sqlite/shell.ts', 'vendored', 'vendor-dir', 'third-party'],
    ['external/proto/api.go', 'vendored', 'vendor-dir', 'external'],
    ['src/generated/schema.ts', 'generated', 'generated-dir', 'generated'],
    ['src/__generated__/graphql.ts', 'generated', 'generated-dir', '__generated__'],
    ['src/api.pb.go', 'generated', 'made-by-tool', 'api.pb.go'],
    ['py/service_pb2.py', 'generated', 'made-by-tool', 'service_pb2.py'],
    ['py/service_pb2_grpc.py', 'generated', 'made-by-tool', 'service_pb2_grpc.py'],
    ['web/app.bundle.js', 'generated', 'made-by-tool', 'app.bundle.js'],
    ['src/types.generated.ts', 'generated', 'made-by-tool', 'types.generated.ts'],
    ['src/routes_generated.ts', 'generated', 'made-by-tool', 'routes_generated.ts'],
    // 생성 표식이 폴더 규칙보다 먼저다
    ['third_party/lib.min.js', 'generated', 'made-by-tool', 'lib.min.js'],
    // 이름에 표식 단어가 들어 있어도 꼴이 아니면 자기 코드다
    ['src/generator.ts', 'own', undefined, undefined],
    ['src/vendor-api.ts', 'own', undefined, undefined],
    ['src/deps.ts', 'own', undefined, undefined],
  ];

  it.each(cases)('%s → %s', (path, origin, rule, matched) => {
    expect(classifyPath(path, 'typescript')).toEqual({
      origin,
      ...(rule && { rule }),
      ...(matched && { matched }),
    });
  });

  it('윈도우 구분자도 같게 판정한다', () => {
    expect(classifyPath('third_party\\zlib\\a.ts').origin).toBe('vendored');
  });

  describe('wrappers/와 contrib/', () => {
    it('라이브러리 폴더에 주 언어가 아닌 파일이 있으면 vendored다', () => {
      expect(classifyPath('lib/wrappers/linenoise/linenoise.py', 'typescript')).toEqual({
        origin: 'vendored',
        rule: 'library-copy',
        matched: 'wrappers/linenoise',
      });
    });

    it('주 언어 파일은 자기 코드다', () => {
      expect(classifyPath('lib/wrappers/openssl/index.ts', 'typescript').origin).toBe('own');
    });

    it('wrappers/ 바로 아래 파일은 자기 코드다', () => {
      expect(classifyPath('lib/wrappers/openssl.py', 'typescript').origin).toBe('own');
    });

    it('주 언어를 모르면 판정하지 않는다', () => {
      expect(classifyPath('lib/contrib/foo/bar.py').origin).toBe('own');
    });
  });
});

describe('classifyRepoFiles — 생성 표식', () => {
  it('표식이 있는 파일과 없는 파일을 다르게 판정한다', () => {
    const { files, stats } = classifyRepoFiles(['src/schema.ts', 'src/schema.generated.ts']);
    expect(files.get('src/schema.ts')).toEqual({ origin: 'own' });
    expect(files.get('src/schema.generated.ts')).toEqual({
      origin: 'generated',
      rule: 'made-by-tool',
      matched: 'schema.generated.ts',
    });
    expect(stats).toMatchObject({ own: 1, generated: 1, vendored: 0 });
  });

  it('vendored 폴더가 대부분이어도 생성 파일은 늘 뺀다', () => {
    const { files } = classifyRepoFiles(['deps/a.ts', 'deps/b.ts', 'deps/c.pb.go', 'src/a.ts']);
    expect(files.get('deps/c.pb.go')?.origin).toBe('generated');
  });
});

describe('classifyRepoFiles — 절반 경계', () => {
  const own = (n: number): string[] => Array.from({ length: n }, (_, i) => `src/own${i}.ts`);
  const vendored = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => `third_party/lib/v${i}.ts`);

  it('절반 바로 아래면 vendored로 표시한다', () => {
    const { files, stats } = classifyRepoFiles([...own(3), ...vendored(2)]);
    expect(stats).toMatchObject({
      own: 3,
      vendored: 2,
      vendoredCandidates: 2,
      vendoredMarked: true,
    });
    expect(files.get('third_party/lib/v0.ts')).toEqual({
      origin: 'vendored',
      rule: 'vendor-dir',
      matched: 'third_party',
    });
  });

  it('절반 바로 위면 표시하지 않고 자기 코드로 둔다', () => {
    const { files, stats } = classifyRepoFiles([...own(2), ...vendored(3)]);
    expect(stats).toMatchObject({
      own: 5,
      vendored: 0,
      vendoredCandidates: 3,
      vendoredMarked: false,
    });
    expect(files.get('third_party/lib/v0.ts')).toEqual({ origin: 'own' });
  });

  it('딱 절반이면 표시하지 않는다', () => {
    expect(classifyRepoFiles([...own(2), ...vendored(2)]).stats.vendoredMarked).toBe(false);
  });

  it('생성 파일은 절반 계산에 안 들어간다', () => {
    const generated = Array.from({ length: 10 }, (_, i) => `src/g${i}.generated.ts`);
    const { stats } = classifyRepoFiles([...own(2), ...vendored(3), ...generated]);
    expect(stats.vendoredMarked).toBe(false);
    expect(stats.generated).toBe(10);
  });

  it('테스트와 문서 파일은 절반 계산에 안 들어간다', () => {
    const testsAndDocs = [
      ...Array.from({ length: 6 }, (_, i) => `tests/t${i}.ts`),
      ...Array.from({ length: 4 }, (_, i) => `src/x${i}.test.ts`),
      ...Array.from({ length: 4 }, (_, i) => `docs/d${i}.ts`),
    ];
    const { stats } = classifyRepoFiles([...own(2), ...vendored(3), ...testsAndDocs]);
    expect(stats.vendoredMarked).toBe(false);
    expect(stats.own).toBe(2 + 3 + testsAndDocs.length);
  });

  // 위 테스트는 분모만 본다. 테스트 폴더 안의 vendored 후보가 분자에서도 빠지는지 따로 본다
  it('테스트 폴더 안의 vendored 후보는 분자에 안 들어간다', () => {
    const { stats } = classifyRepoFiles([
      ...own(3),
      ...vendored(1),
      'tests/third_party/a.ts',
      'tests/third_party/b.ts',
    ]);
    expect(stats).toMatchObject({
      own: 3,
      vendored: 3,
      vendoredCandidates: 3,
      vendoredMarked: true,
    });
  });

  it('주 언어는 vendored 후보와 생성 파일을 빼고 센다', () => {
    const { stats } = classifyRepoFiles([
      'src/a.ts',
      'third_party/x/a.py',
      'third_party/x/b.py',
      'src/c.generated.py',
    ]);
    expect(stats.mainLanguage).toBe(getPluginForFile('a.ts')!.language);
  });

  it('주 언어에서 html, css, shell, sql을 세지 않는다', () => {
    const languageOf = (p: string): string | null =>
      p.endsWith('.sql') ? 'SQL' : p.endsWith('.ts') ? 'typescript' : null;
    const { stats } = classifyRepoFiles(
      ['db/a.sql', 'db/b.sql', 'db/c.sql', 'src/a.ts'],
      languageOf,
    );
    expect(stats.mainLanguage).toBe('typescript');
  });

  it('자기 코드가 없으면 vendored 후보까지 넣어 주 언어를 센다', () => {
    const { stats } = classifyRepoFiles(['third_party/a.ts']);
    expect(stats.mainLanguage).toBe(getPluginForFile('a.ts')!.language);
    expect(stats.vendoredMarked).toBe(false);
  });
});

describe('CodeGraphEngine.build() — 인덱스 제외', () => {
  let engine: CodeGraphEngine;
  let repoRoot: string;

  const write = (rel: string, body = 'export function fn() {\n  return 1;\n}\n'): void => {
    const full = join(repoRoot, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };

  beforeEach(() => {
    engine = new CodeGraphEngine();
    repoRoot = resolve(process.cwd(), '.gestalt-test', `classify-${randomUUID()}`);
    mkdirSync(repoRoot, { recursive: true });
  });

  afterEach(() => {
    engine.close();
    if (existsSync(repoRoot)) rmSync(repoRoot, { recursive: true, force: true });
  });

  const indexedFiles = (): string[] =>
    engine
      .listAllFiles(repoRoot)
      .map((f) => relative(repoRoot, f))
      .sort();

  it('vendored와 생성 파일을 그래프에서 빼고 통계를 싣는다', () => {
    write('src/a.ts');
    write('src/b.ts');
    write('src/c.ts');
    write('third_party/lib/v.ts');
    write('src/schema.generated.ts');

    const result = engine.build(repoRoot, { mode: 'full' });

    expect(result.classification).toMatchObject({
      own: 3,
      vendored: 1,
      generated: 1,
      vendoredMarked: true,
    });
    expect(indexedFiles()).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('vendored가 절반을 넘으면 그 파일도 인덱스에 남긴다', () => {
    write('src/a.ts');
    write('deps/x/v1.ts');
    write('deps/x/v2.ts');

    const result = engine.build(repoRoot, { mode: 'full' });

    expect(result.classification?.vendoredMarked).toBe(false);
    expect(indexedFiles()).toEqual(['deps/x/v1.ts', 'deps/x/v2.ts', 'src/a.ts']);
  });

  it('include로 좁혀도 절반 경계는 레포 전체로 정한다', () => {
    write('src/a.ts');
    write('src/b.ts');
    write('src/c.ts');
    write('third_party/lib/v1.ts');
    write('third_party/lib/v2.ts');

    const result = engine.build(repoRoot, { mode: 'full', include: ['third_party/**'] });

    expect(result.classification?.vendoredMarked).toBe(true);
    expect(indexedFiles()).toEqual([]);
  });

  it('뺀 파일을 refresh가 새 파일로 잡지 않는다', async () => {
    write('src/a.ts');
    write('src/b.ts');
    write('src/c.ts');
    write('vendor/v.ts');
    engine.build(repoRoot, { mode: 'full' });

    // 방금 쓴 파일은 racy 구간이라 refresh가 touched로 잡는다. added만 없으면 된다
    expect(await engine.refresh(repoRoot)).toMatchObject({ changed: { added: 0, removed: 0 } });
    expect(indexedFiles()).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });
});

describe('게슈탈트 레포 자기 코드', () => {
  // engine.ts DEFAULT_EXCLUDE와 같은 폴더를 건너뛰고 레포 코드 파일을 모은다
  const SKIP = new Set(['node_modules', '.git', '.gestalt', 'dist', 'build', 'coverage']);
  const repoRoot = resolve(import.meta.dirname, '../../../../..');

  const collect = (dir: string, out: string[]): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name) || entry.name.startsWith('.gestalt-test')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) collect(full, out);
      else if (entry.isFile() && !entry.name.endsWith('.min.js') && getPluginForFile(full)) {
        out.push(relative(repoRoot, full));
      }
    }
  };

  it('packages/*/src와 루트 src 파일이 전부 자기 코드로 남는다', () => {
    const all: string[] = [];
    collect(repoRoot, all);
    const ownCode = all.filter((p) => /^(packages\/[^/]+\/)?src\//.test(p));
    expect(ownCode.length).toBeGreaterThan(100);

    const { files } = classifyRepoFiles(all);
    const wronglyExcluded = ownCode.filter((p) => files.get(p)?.origin !== 'own');

    expect(wronglyExcluded).toEqual([]);
  });
});
