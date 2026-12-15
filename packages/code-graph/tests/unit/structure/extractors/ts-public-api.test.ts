import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDeterminismAt } from '#code-graph/structure/determinism.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import { tsPublicApiExtractor } from '#code-graph/structure/extractors/ts-public-api.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
  fixtureRepo,
} from '../../../helpers/structure-fixture.js';
import { cleanupTempRepos, makeTempRepo, writeFiles } from '../../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

async function fixtureDoc(): Promise<StructureDocument> {
  return parseDocument(await extractFixture(tsPublicApiExtractor));
}

function attrs(doc: StructureDocument, id: string): Record<string, unknown> | undefined {
  return doc.items.find((i) => i.id === id)?.attributes as Record<string, unknown> | undefined;
}

describe('ts-public-api 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(tsPublicApiExtractor);
  });

  it('exports 맵의 진입점을 소스 파일로 옮기고 와일드카드는 맞는 파일마다 편다', async () => {
    const doc = await fixtureDoc();
    const entries = doc.items
      .filter((i) => i.kind === 'ts-entry')
      .map((i) => `${i.name} ${i.path}`);
    expect(entries).toEqual([
      '@acme/app packages/app/src/index.ts',
      '@acme/lib packages/lib/src/index.ts',
      '@acme/lib/internal/helper packages/lib/src/internal/helper.ts',
      '@acme/lib/math packages/lib/src/math.ts',
      'acme-root src/index.ts',
    ]);
  });

  it('함수 오버로드는 구현 시그니처를 빼고 합친다', async () => {
    const add = attrs(await fixtureDoc(), 'ts-export:@acme/lib#add');
    expect(add).toEqual({
      kind: 'function',
      signature:
        'function add(a: number, b: number): number ; function add(a: string, b: string): string',
    });
  });

  it('클래스는 private 멤버와 본문, 초깃값을 뺀다', async () => {
    const counter = attrs(await fixtureDoc(), 'ts-export:@acme/lib#Counter');
    expect(counter?.['signature']).not.toMatch(/secret|hidden|this\.count/);
    expect(counter?.['signature']).toContain('increment(by = 1): number');
  });

  it('export *는 명시 내보내기에 밀리고 default를 안 넘긴다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:@acme/lib#add')?.['kind']).toBe('function');
    expect(attrs(doc, 'ts-export:@acme/lib#fromStar')).toBeDefined();
    expect(attrs(doc, 'ts-export:@acme/lib#default')).toBeUndefined();
  });

  it('워크스페이스 패키지를 거친 re-export와 레포 밖 모듈을 가른다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:acme-root#add')?.['kind']).toBe('function');
    expect(attrs(doc, 'ts-export:acme-root#default')?.['signature']).toContain('startApp');
    expect(attrs(doc, 'ts-export:@acme/lib#read')).toEqual({
      kind: 're-export',
      signature: "readFile from 'node:fs'",
    });
  });

  it('구현만 바꾸면 비교 결과가 비고 시그니처를 바꾸면 수정으로 나온다', async () => {
    const files = {
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export function f(a: number): number {\n  return a;\n}\n',
    };
    const root = makeTempRepo(files);
    const run = async () =>
      (await extractAt(root, { extractors: [tsPublicApiExtractor] })).documents[0]!;
    const before = await run();

    writeFiles(root, {
      'src/index.ts': '// 주석\nexport function f(a: number): number {\n  return a * 2;\n}\n',
    });
    expect(diffStructure(before, await run()).modified).toEqual([]);

    writeFiles(root, {
      'src/index.ts': 'export function f(a: string): number {\n  return 1;\n}\n',
    });
    const diff = diffStructure(before, await run());
    expect(diff.modified.map((c) => c.id)).toEqual(['ts-export:solo#f']);
  });

  it('인터페이스와 객체 타입 별칭의 필드를 선택 여부와 함께 따로 담는다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:@acme/lib#Circle')).toEqual({
      kind: 'interface',
      signature: 'interface Circle { }',
    });
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#label')).toEqual({
      kind: 'property',
      optional: true,
      readonly: false,
      signature: 'label?: string',
    });
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#kind')?.['readonly']).toBe(true);
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#area')?.['kind']).toBe('method');
    expect(attrs(doc, 'ts-field:@acme/lib#Point#z')?.['optional']).toBe(true);
    // 병합 선언의 필드는 한 인터페이스로 모인다
    expect(attrs(doc, 'ts-field:@acme/lib#Options#retries')?.['optional']).toBe(false);
    expect(attrs(doc, 'ts-field:@acme/lib#Options#verbose')?.['optional']).toBe(true);
    // 유니온 같은 별칭은 필드로 안 나눈다
    expect(attrs(doc, 'ts-export:@acme/lib#Shape')?.['signature']).toBe(
      'type Shape = Circle | Square',
    );
    expect(doc.relations.map((r) => r.id)).toContain(
      'has-field(ts-export:@acme/lib#Circle -> ts-field:@acme/lib#Circle#label)',
    );
  });

  it('필드를 더하면 인터페이스 수정이 아니라 필드 추가로 나온다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export interface Opts {\n  a: string;\n}\n',
    });
    const run = async () =>
      (await extractAt(root, { extractors: [tsPublicApiExtractor] })).documents[0]!;
    const before = await run();
    writeFiles(root, {
      'src/index.ts': 'export interface Opts {\n  a: string;\n  b?: number;\n}\n',
    });
    const diff = diffStructure(before, await run());
    expect(diff.modified).toEqual([]);
    expect(diff.added.map((i) => i.id)).toEqual(['ts-field:solo#Opts#b']);
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([tsPublicApiExtractor]);
    expect(report!.ok).toBe(true);
  });
});

describe('ts-public-api의 exports 와일드카드', () => {
  async function wildcardDoc(): Promise<StructureDocument> {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'w', private: true }),
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      // 글자 그대로 옮기는 패턴. 테스트, 선언 없는 파일, 패턴 밖 파일이 섞여 있다
      'packages/a/package.json': JSON.stringify({
        name: '@w/a',
        exports: { './src/*': './src/*' },
      }),
      'packages/a/src/a.ts': 'export function alpha(): number {\n  return 1;\n}\n',
      'packages/a/src/nested/b.ts': 'export const beta = 2;\n',
      'packages/a/src/types.d.ts': 'export interface Shape {\n  id: string;\n}\n',
      'packages/a/src/a.test.ts': 'export const fromTest = 1;\n',
      'packages/a/src/side.ts': 'console.log(1);\n',
      'packages/a/scripts/run.ts': 'export const outside = 1;\n',
      // replaceAll이면 `$&`를 치환 패턴으로 읽어 이 파일을 놓친다
      'packages/a/src/cost$&.ts': 'export const cost = 1;\n',
      // 조건부 대상과 빌드 출력, null로 막은 더 구체적인 키
      'packages/b/package.json': JSON.stringify({
        name: '@w/b',
        exports: {
          '.': { types: './dist/index.d.ts', default: './dist/index.js' },
          // 선호 순서와 반대로 적어도 types를 고른다
          './*': { import: './dist/*.js', types: './dist/*.d.ts' },
          './internal/*': null,
        },
      }),
      'packages/b/src/index.ts': "export { gamma } from './math';\n",
      'packages/b/src/math.ts': 'export function gamma(x: number): number {\n  return x;\n}\n',
      'packages/b/src/internal/secret.ts': 'export const secret = 1;\n',
      // 키에 접미가 있는 패턴. `.mts`는 대상 `*.ts`에 안 맞는다
      'packages/c/package.json': JSON.stringify({
        name: '@w/c',
        exports: { './lib/*.js': './src/*.ts' },
      }),
      'packages/c/src/x.ts': 'export type X = string;\n',
      'packages/c/src/y.mts': 'export const y = 1;\n',
      // 대상에 `*`가 둘인 항목은 지원 밖이라 진입점이 안 나온다
      'packages/d/package.json': JSON.stringify({
        name: '@w/d',
        exports: { './m/*': './src/*/*.ts' },
      }),
      'packages/d/src/k/k.ts': 'export const k = 1;\n',
    });
    const { documents, report } = await extractAt(root, { extractors: [tsPublicApiExtractor] });
    expect(report.errors).toEqual([]);
    return documents[0]!;
  }

  it('패턴에 맞고 내보내는 이름이 있는 소스 파일만 진입점으로 편다', async () => {
    const doc = await wildcardDoc();
    const entries = doc.items
      .filter((i) => i.kind === 'ts-entry')
      .map((i) => `${i.name} ${i.path} ${String(i.attributes['pattern'] ?? '')}`.trim());
    expect(entries).toEqual([
      '@w/a/src/a.ts packages/a/src/a.ts ./src/*',
      '@w/a/src/cost$&.ts packages/a/src/cost$&.ts ./src/*',
      '@w/a/src/nested/b.ts packages/a/src/nested/b.ts ./src/*',
      '@w/a/src/types.d.ts packages/a/src/types.d.ts ./src/*',
      '@w/b packages/b/src/index.ts',
      '@w/b/index packages/b/src/index.ts ./*',
      '@w/b/math packages/b/src/math.ts ./*',
      '@w/c/lib/x.js packages/c/src/x.ts ./lib/*.js',
    ]);
  });

  it('편 진입점의 내보내기를 공개 API에 넣고 대상은 * 자리를 채운 꼴로 담는다', async () => {
    const doc = await wildcardDoc();
    expect(attrs(doc, 'ts-export:@w/a/src/a.ts#alpha')).toEqual({
      kind: 'function',
      signature: 'function alpha(): number',
    });
    expect(attrs(doc, 'ts-entry:@w/b/math')).toEqual({
      pattern: './*',
      resolved: true,
      target: './dist/math.d.ts',
    });
    const names = doc.items.filter((i) => i.kind === 'ts-export').map((i) => i.name);
    expect(names).not.toContain('@w/a/src/a.test.ts#fromTest');
    expect(names.some((n) => n.endsWith('#outside') || n.endsWith('#secret'))).toBe(false);
  });

  async function patternDoc(files: Record<string, string>): Promise<StructureDocument> {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'w', private: true }),
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      ...files,
    });
    const { documents, report } = await extractAt(root, { extractors: [tsPublicApiExtractor] });
    expect(report.errors).toEqual([]);
    return documents[0]!;
  }

  function entryLines(doc: StructureDocument): string[] {
    return doc.items
      .filter((i) => i.kind === 'ts-entry')
      .map((i) => `${i.name} ${i.path} ${String(i.attributes['pattern'] ?? '')}`.trim());
  }

  it('* 없는 키가 그대로 맞으면 그 키가 이기고 패턴은 그 subpath를 안 낸다', async () => {
    const doc = await patternDoc({
      'packages/p/package.json': JSON.stringify({
        name: '@w/p',
        exports: { './math': './dist/other.js', './*': './dist/*.js' },
      }),
      'packages/p/src/math.ts': 'export const m = 1;\n',
      'packages/p/src/other.ts': 'export const o = 1;\n',
    });
    expect(entryLines(doc)).toEqual([
      '@w/p/math packages/p/src/other.ts',
      '@w/p/other packages/p/src/other.ts ./*',
    ]);
    expect(doc.items.some((i) => i.name === '@w/p/math#m')).toBe(false);
  });

  it('* 앞 길이가 같으면 키 전체가 긴 패턴이 이긴다', async () => {
    const doc = await patternDoc({
      'packages/p/package.json': JSON.stringify({
        name: '@w/p',
        exports: { './lib/*': './src/a/*.ts', './lib/*.js': './src/b/*.ts' },
      }),
      // src/b 아래 파일이 있어야 순서가 틀렸을 때 결과가 달라진다
      'packages/p/src/a/y.ts': 'export const y = 1;\n',
      'packages/p/src/b/x.ts': 'export const x = 1;\n',
    });
    expect(entryLines(doc)).toEqual([
      '@w/p/lib/x.js packages/p/src/b/x.ts ./lib/*.js',
      '@w/p/lib/y packages/p/src/a/y.ts ./lib/*',
    ]);
  });

  function bDoc(exports: Record<string, unknown>): Promise<StructureDocument> {
    return patternDoc({
      'packages/p/package.json': JSON.stringify({ name: '@w/p', exports }),
      'packages/p/src/b.ts': 'export const b = 1;\n',
    });
  }

  it('* 자리가 비면 그 키에 안 맞는다', async () => {
    const doc = await bDoc({ './a/*': './src/*.ts', './a/b*': './other/*.ts' });
    expect(entryLines(doc)).toEqual(['@w/p/a/b packages/p/src/b.ts ./a/*']);
  });

  it('./로 시작하지 않는 대상은 배열이면 다음 원소를 쓰고 아니면 그 키를 못 쓴다', async () => {
    const doc = await bDoc({ './arr/*': ['src/*.ts', './src/*.ts'], './bad/*': 'src/*.ts' });
    expect(entryLines(doc)).toEqual(['@w/p/arr/b packages/p/src/b.ts ./arr/*']);
  });

  it('배열 안 null은 건너뛰고 잘못된 대상만 있는 배열 조건은 다음 조건으로 넘어간다', async () => {
    const doc = await bDoc({
      './n/*': [null, './src/*.ts'],
      './nu/*': { types: ['bad'], default: './src/*.ts' },
    });
    expect(entryLines(doc)).toEqual([
      '@w/p/n/b packages/p/src/b.ts ./n/*',
      '@w/p/nu/b packages/p/src/b.ts ./nu/*',
    ]);
  });

  it('null 조건과 빈 배열 조건, 대상 없이 null이 섞인 배열 조건은 그 키를 막는다', async () => {
    const doc = await bDoc({
      './blk/*': { types: null, default: './src/*.ts' },
      './e/*': { types: [], default: './src/*.ts' },
      './nb/*': { node: [null], default: './src/*.ts' },
      './bn/*': { node: ['bad', null], default: './src/*.ts' },
      // 막힌 키만 있으면 기대가 빈 목록이라 파일을 못 찾아도 통과한다. 맞는 키 하나를 같이 둔다
      './ok/*': './src/*.ts',
    });
    expect(entryLines(doc)).toEqual(['@w/p/ok/b packages/p/src/b.ts ./ok/*']);
  });

  it('빌드 디렉토리 대상은 src가 있으면 src 아래만 보고 없으면 패키지 루트도 본다', async () => {
    const doc = await patternDoc({
      'packages/s/package.json': JSON.stringify({
        name: '@w/s',
        exports: { './*': './dist/*.js' },
      }),
      'packages/s/src/a.ts': 'export const a = 1;\n',
      'packages/s/vitest.config.ts': 'export default {};\n',
      'packages/r/package.json': JSON.stringify({
        name: '@w/r',
        exports: { './*': './dist/*.js' },
      }),
      'packages/r/b.ts': 'export const b = 1;\n',
    });
    expect(entryLines(doc)).toEqual([
      '@w/r/b packages/r/b.ts ./*',
      '@w/s/a packages/s/src/a.ts ./*',
    ]);
  });

  it('테스트와 목, 타입 테스트, 스토리 파일과 다른 워크스페이스 패키지 파일은 뺀다', async () => {
    const doc = await patternDoc({
      'package.json': JSON.stringify({ name: 'w', private: true, exports: { './*': './*' } }),
      'src/r.ts': 'export const r = 1;\n',
      'src/r.spec.ts': 'export const spec = 1;\n',
      'src/__tests__/t.ts': 'export const t = 1;\n',
      'src/__mocks__/m.ts': 'export const mock = 1;\n',
      'src/r.test-d.ts': 'export const typeTest = 1;\n',
      'src/Button.stories.tsx': 'export const Story = 1;\n',
      'packages/x/package.json': JSON.stringify({ name: '@w/x' }),
      'packages/x/src/k.ts': 'export const k = 1;\n',
    });
    expect(entryLines(doc)).toEqual(['w/src/r.ts src/r.ts ./*']);
  });
});

describe('ts-public-api를 이 레포에 돌렸을 때', () => {
  // core와 design-system은 `"./src/*"`로만 내보낸다. 와일드카드를 안 따라가면 이 이름이 비교
  // 결과의 added에 안 나와서 structure-verdict가 계획한 이름을 missing-public-api로 잡았다
  const EXPECTED = [
    '@gestalt/core/src/llm/llm-json.ts#readLlmJson',
    '@gestalt/core/src/llm/llm-json.ts#readLlmJsonObject',
    '@gestalt/core/src/utils/git-remote.ts#parseGitRemote',
    '@gestalt/core/src/utils/git-remote.ts#githubRepoOf',
    '@gestalt/core/src/utils/git-remote.ts#resolveSshAlias',
    '@gestalt/core/src/utils/gh.ts#runGh',
    '@gestalt/core/src/utils/walk-files.ts#walkFiles',
    '@gestalt/core/src/utils/walk-files.ts#BASE_SKIP_DIRS',
    '@gestalt/design-system/src/ui/csp.ts#cspHash',
    '@gestalt/design-system/src/ui/csp.ts#buildCsp',
    '@gestalt/design-system/src/ui/csp.ts#cspMeta',
    '@gestalt/design-system/src/ui/document.ts#htmlDocument',
  ];

  it('core와 design-system의 와일드카드 exports 이름이 공개 API에 나온다', async () => {
    const { documents, report } = await extractAt(process.cwd(), {
      extractors: [tsPublicApiExtractor],
    });
    expect(report.errors).toEqual([]);
    const names = new Set(documents[0]!.items.map((i) => i.name));
    expect(EXPECTED.filter((n) => !names.has(n))).toEqual([]);
  });

  it('패턴 진입점은 패키지 src 아래 파일만 가리키고 내보내는 이름이 하나 이상 있다', async () => {
    const { documents } = await extractAt(process.cwd(), { extractors: [tsPublicApiExtractor] });
    const doc = documents[0]!;
    const exporting = new Set(doc.relations.filter((r) => r.kind === 'exports').map((r) => r.from));
    const patterned = doc.items.filter(
      (i) => i.kind === 'ts-entry' && i.attributes['pattern'] !== undefined,
    );
    expect(patterned.length).toBeGreaterThan(0);
    const bad = patterned.filter((i) => {
      const pkgDir = /^(packages\/[^/]+)\/src\//.exec(i.path ?? '')?.[1];
      if (pkgDir === undefined) return true;
      const manifest = JSON.parse(readFileSync(`${pkgDir}/package.json`, 'utf8')) as {
        name: string;
      };
      return !i.name.startsWith(`${manifest.name}/src/`) || !exporting.has(i.id);
    });
    expect(bad.map((i) => i.name)).toEqual([]);
  });
});

describe('ts-public-api의 Nx 라이브러리 진입점', () => {
  it('package.json 없는 라이브러리를 tsconfig paths와 project.json으로 찾는다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'acme', private: true }),
      'tsconfig.base.json': `{
        // Nx가 만드는 꼴. 주석과 끝 쉼표를 받는다
        "compilerOptions": {
          "baseUrl": ".",
          "paths": {
            "@acme/util": ["libs/util/src/index.ts"],
            "@acme/ui": ["libs/ui/src/index.ts"],
            "@acme/*": ["libs/*/src/index.ts"],
          },
        },
      }`,
      'libs/util/project.json': JSON.stringify({
        name: 'util',
        projectType: 'library',
        sourceRoot: 'libs/util/src',
      }),
      'libs/util/src/index.ts': "export * from './lib/format';\n",
      'libs/util/src/lib/format.ts':
        'export function format(v: number): string {\n  return String(v);\n}\n',
      'libs/ui/src/index.ts':
        "export { format as fmt } from '@acme/util';\nexport const Button = 'button';\n",
      'libs/data/project.json': JSON.stringify({ name: 'data', projectType: 'library' }),
      'libs/data/src/index.ts': 'export type Row = { id: string };\n',
      'apps/web/project.json': JSON.stringify({ name: 'web', projectType: 'application' }),
      'apps/web/src/index.ts': 'export const app = 1;\n',
    });
    const { documents, report } = await extractAt(root, { extractors: [tsPublicApiExtractor] });
    expect(report.errors).toEqual([]);
    const doc = documents[0]!;
    const entries = doc.items.filter((i) => i.kind === 'ts-entry');
    expect(entries.map((e) => [e.name, e.attributes['via']])).toEqual([
      ['@acme/ui', 'tsconfig-paths'],
      ['@acme/util', 'tsconfig-paths'],
      ['data', 'project.json'],
    ]);
    const exports = doc.items.filter((i) => i.kind === 'ts-export').map((i) => i.name);
    expect(exports).toEqual(['@acme/ui#Button', '@acme/ui#fmt', '@acme/util#format', 'data#Row']);
    const fmt = doc.items.find((i) => i.name === '@acme/ui#fmt');
    expect(fmt?.path).toBe('libs/util/src/lib/format.ts');
  });
});

describe('ts-public-api의 Nx 워크스페이스 fixture', () => {
  const NX = 'ts-public-api-nx';

  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(tsPublicApiExtractor, undefined, NX);
  });

  it('workspace에 앱 하나만 있어도 paths와 project.json의 라이브러리를 전부 진입점으로 본다', async () => {
    const doc = parseDocument(await extractFixture(tsPublicApiExtractor, undefined, NX));
    const entries = doc.items.filter((i) => i.kind === 'ts-entry');
    expect(entries.map((e) => [e.name, e.attributes['via'], e.attributes['resolved']])).toEqual([
      ['@acme/api-client', 'tsconfig-paths', true],
      ['@acme/domain/auth', 'tsconfig-paths', true],
      ['@acme/domain/auth/mocks', 'tsconfig-paths', true],
      ['@acme/removed', 'tsconfig-paths', false],
      ['@acme/socket/definition', 'tsconfig-paths', true],
      ['@acme/ui', 'tsconfig-paths', true],
      ['legacy', 'project.json', true],
      ['socket', 'project.json', true],
    ]);
    const exports = doc.items.filter((i) => i.kind === 'ts-export').map((i) => i.name);
    expect(exports).toContain('@acme/domain/auth#RequestOptions');
    expect(exports).toContain('@acme/socket/definition#SocketMessage');
    expect(exports).toContain('@acme/ui#Button');
    expect(exports.some((n) => n.startsWith('@acme/app'))).toBe(false);
    expect(
      doc.items.find((i) => i.name === '@acme/ui#ButtonProps.disabled')?.attributes,
    ).toMatchObject({
      optional: true,
    });
  });

  it('determinism check를 통과한다', async () => {
    const report = await checkDeterminismAt(fixtureRepo(NX), {
      extractors: [tsPublicApiExtractor],
    });
    expect(report.ok).toBe(true);
  });
});
