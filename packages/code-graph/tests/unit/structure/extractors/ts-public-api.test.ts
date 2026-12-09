import { afterEach, describe, expect, it } from 'vitest';
import { diffStructure } from '#code-graph/structure/diff.js';
import { tsPublicApiExtractor } from '#code-graph/structure/extractors/ts-public-api.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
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

  it('exports 맵의 진입점을 소스 파일로 옮기고 와일드카드는 뺀다', async () => {
    const doc = await fixtureDoc();
    const entries = doc.items
      .filter((i) => i.kind === 'ts-entry')
      .map((i) => `${i.name} ${i.path}`);
    expect(entries).toEqual([
      '@acme/app packages/app/src/index.ts',
      '@acme/lib packages/lib/src/index.ts',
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

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([tsPublicApiExtractor]);
    expect(report!.ok).toBe(true);
  });
});
