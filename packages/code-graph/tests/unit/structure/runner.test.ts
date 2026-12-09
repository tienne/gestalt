import { afterEach, describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { ExtractorRegistry } from '#code-graph/structure/registry.js';
import { cacheHits, formatTimings } from '#code-graph/structure/report.js';
import {
  compareAt,
  extractAt,
  fileStructureCache,
  structureCacheDir,
} from '#code-graph/structure/runner.js';
import { stableId } from '#code-graph/structure/stable-id.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

/** sources에 맞는 파일 하나가 항목 하나. 내용은 attributes.text에 담는다 */
function fileExtractor(id: string, sources: string[], calls: string[] = []): Extractor {
  return {
    id,
    family: 'generic',
    riskTier: 'read-only',
    description: id,
    sources,
    version: 1,
    extract({ source, files }) {
      calls.push(`${id}@${source.point}`);
      return {
        items: files.map((f) => ({
          id: stableId('file', f),
          kind: 'file',
          name: f,
          path: f,
          attributes: { text: source.readFile(f) ?? '' },
        })),
        relations: [],
      };
    },
  };
}

describe('ExtractorRegistry', () => {
  it('계약을 어긴 추출기와 같은 ID는 등록하지 않는다', () => {
    const reg = new ExtractorRegistry([fileExtractor('a', ['*.txt'])]);
    expect(() => reg.register(fileExtractor('a', ['*.md']))).toThrow(/이미 등록/);
    expect(() => reg.register(fileExtractor('Bad', ['*.md']))).toThrow(/소문자/);
    expect(() => reg.register({ ...fileExtractor('b', []) })).toThrow(/sources/);
    expect(() => reg.register({ ...fileExtractor('c', ['*']), riskTier: 'toolchain' })).toThrow(
      /toolchain/,
    );
    expect(() => reg.select(['nope'])).toThrow(/모르는 추출기: nope/);
  });
});

describe('extractAt', () => {
  it('sources 파일이 없는 추출기는 안 돌고 notApplicable에 남는다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    const { documents, report } = await extractAt(root, {
      extractors: [fileExtractor('txt', ['*.txt']), fileExtractor('md', ['**/*.md'])],
    });
    expect(documents.map((d) => d.extractor)).toEqual(['txt']);
    expect(report.notApplicable).toEqual(['md']);
    expect(report.ran[0]).toMatchObject({ id: 'txt', cacheHit: false, itemCount: 1 });
    expect(Number.isInteger(report.ran[0]!.durationMs)).toBe(true);
    expect(formatTimings(report)[0]).toMatch(/^txt {2}항목 1 {2}관계 0 {2}\d+ms$/);
  });

  it('추출기 하나가 던져도 나머지는 돌고 그 추출기만 오류로 남는다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    const broken: Extractor = {
      ...fileExtractor('broken', ['*.txt']),
      extract: () => {
        throw new Error('깨짐');
      },
    };
    const { documents, report } = await extractAt(root, {
      extractors: [broken, fileExtractor('txt', ['*.txt'])],
    });
    expect(documents.map((d) => d.extractor)).toEqual(['txt']);
    expect(report.errors).toEqual([{ id: 'broken', message: '깨짐' }]);
  });

  it('툴체인 추출기는 허락 없이 안 돌고 건너뜀에 남는다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    const tool: Extractor = {
      ...fileExtractor('tool', ['*.txt']),
      riskTier: 'toolchain',
      toolchain: 'faketool',
    };
    const denied = await extractAt(root, { extractors: [tool] });
    expect(denied.report.skipped).toEqual([
      { id: 'tool', reason: 'untrusted', detail: 'faketool' },
    ]);
    const allowed = await extractAt(root, {
      extractors: [tool],
      allowToolchain: true,
      toolchainEnv: {
        available: () => true,
        run: () => ({ status: 0, stdout: '', stderr: '' }),
      },
    });
    expect(allowed.documents).toHaveLength(1);
  });

  it('sources 덮어쓰기와 exclude를 따른다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A', 'fixtures/b.txt': 'B', 'c.md': 'C' });
    const { documents } = await extractAt(root, {
      extractors: [{ ...fileExtractor('txt', ['**/*.txt']), exclude: ['fixtures/**'] }],
      overrides: { txt: { sources: ['**/*.{txt,md}'] } },
    });
    expect(documents[0]!.items.map((i) => i.name)).toEqual(['a.txt', 'c.md']);
  });
});

describe('compareAt', () => {
  it('바뀐 파일이 sources에 걸린 추출기만 돌고 base 결과는 캐시를 다시 쓴다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A', 'b.md': 'B' });
    const base = initGitRepo(root);
    writeFiles(root, { 'a.txt': 'A2', 'new.txt': 'N' });
    const head = commitAll(root, 'change txt');

    const calls: string[] = [];
    const extractors = [
      fileExtractor('txt', ['*.txt'], calls),
      fileExtractor('md', ['*.md'], calls),
    ];
    const cache = fileStructureCache(structureCacheDir(root));

    const first = await compareAt(root, { base, head, extractors, cache });
    expect(first.changedFiles).toEqual(['a.txt', 'new.txt']);
    expect(first.base.report.notAffected).toEqual(['md']);
    expect(first.diffs).toHaveLength(1);
    expect(first.diffs[0]!.modified.map((m) => m.id)).toEqual(['file:a.txt']);
    expect(first.diffs[0]!.added.map((m) => m.id)).toEqual(['file:new.txt']);
    expect(calls).toEqual([`txt@${base}`, `txt@${head}`]);

    const second = await compareAt(root, { base, head, extractors, cache });
    expect(cacheHits(second.base.report)).toEqual(['txt']);
    expect(cacheHits(second.head.report)).toEqual(['txt']);
    expect(calls).toHaveLength(2);
    expect(second.diffs).toEqual(first.diffs);
  });

  it('head를 비우면 작업 트리와 비교하고 작업 트리는 캐시하지 않는다', async () => {
    const root = makeTempRepo({ 'a.txt': 'A' });
    const base = initGitRepo(root);
    writeFiles(root, { 'untracked.txt': 'U' });
    const cache = fileStructureCache(structureCacheDir(root));
    const extractors = [fileExtractor('txt', ['*.txt'])];
    await compareAt(root, { base, extractors, cache });
    const again = await compareAt(root, { base, extractors, cache });
    expect(again.head.report.point).toBe('worktree');
    expect(cacheHits(again.head.report)).toEqual([]);
    expect(again.diffs[0]!.added.map((i) => i.id)).toEqual(['file:untracked.txt']);
  });
});
