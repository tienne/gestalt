import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { defineFamily, StructureBuilder } from '#code-graph/structure/families/define.js';
import { ExtractorRegistry } from '#code-graph/structure/registry.js';
import { structureSweep } from '#code-graph/structure/index.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

/** modules.txt 한 줄이 항목 하나, `a -> b` 줄은 관계 하나다 */
const moduleKind = defineFamily<string[]>('generic', (lines) => {
  const b = new StructureBuilder();
  const ids = new Map<string, string>();
  for (const line of lines.filter((l) => !l.includes('->'))) {
    ids.set(line, b.item('module', [line], line, {}));
  }
  for (const line of lines.filter((l) => l.includes('->'))) {
    const [from, to] = line.split('->').map((s) => s.trim());
    const a = ids.get(from!);
    const z = ids.get(to!);
    if (a && z) b.relation('uses', a, z, {});
  }
  return b.build();
});

const modules = moduleKind({
  id: 'modules',
  description: 'modules.txt를 읽는다',
  sources: ['modules.txt'],
  version: 1,
  read: (ctx) => (ctx.source.readFile('modules.txt') ?? '').split('\n').filter(Boolean),
});

const registry = new ExtractorRegistry([modules]);

function lines(...xs: string[]): string {
  return `${xs.join('\n')}\n`;
}

describe('structureSweep', () => {
  it('구조를 크게 바꾼 커밋을 1위로 낸다', async () => {
    const repo = makeTempRepo({ 'modules.txt': lines('core'), 'README.md': 'hi\n' });
    const base = initGitRepo(repo);

    writeFiles(repo, { 'modules.txt': lines('core', 'api') });
    const small = commitAll(repo, 'api 모듈 추가');

    writeFiles(repo, { 'README.md': 'hello\n' });
    const docsOnly = commitAll(repo, '문서만 수정');

    writeFiles(repo, {
      'modules.txt': lines(
        'core',
        'api',
        'web',
        'worker',
        'db',
        'web -> api',
        'api -> db',
        'worker -> db',
      ),
    });
    const big = commitAll(repo, '모듈 넷과 의존 셋 추가');

    writeFiles(repo, { 'modules.txt': lines('core', 'web', 'worker', 'db', 'worker -> db') });
    const medium = commitAll(repo, 'api 모듈 제거');

    const result = await structureSweep(repo, { base, registry, noCache: true });

    expect(result.total).toBe(4);
    expect(result.omitted).toBe(0);
    expect(result.commits.map((c) => c.sha)).toEqual([big, medium, small, docsOnly]);
    expect(result.commits[0]).toMatchObject({
      subject: '모듈 넷과 의존 셋 추가',
      changes: 6,
      byExtractor: { modules: 6 },
    });
    expect(result.commits[3]).toMatchObject({ changes: 0, byExtractor: {} });
  });

  it('limit을 넘으면 최근 커밋만 보고 빠진 개수를 낸다', async () => {
    const repo = makeTempRepo({ 'modules.txt': lines('a') });
    const base = initGitRepo(repo);
    writeFiles(repo, { 'modules.txt': lines('a', 'b', 'c', 'd') });
    commitAll(repo, '오래된 큰 변경');
    writeFiles(repo, { 'modules.txt': lines('a', 'b', 'c') });
    const recent = commitAll(repo, '최근 작은 변경');

    const result = await structureSweep(repo, { base, registry, limit: 1, noCache: true });
    expect(result.omitted).toBe(1);
    expect(result.commits.map((c) => c.sha)).toEqual([recent]);
  });

  it('변경 수가 같으면 오래된 커밋이 먼저다', async () => {
    const repo = makeTempRepo({ 'modules.txt': lines('a') });
    const base = initGitRepo(repo);
    writeFiles(repo, { 'modules.txt': lines('a', 'b') });
    const first = commitAll(repo, 'b');
    writeFiles(repo, { 'modules.txt': lines('a', 'b', 'c') });
    const second = commitAll(repo, 'c');

    const result = await structureSweep(repo, { base, registry, noCache: true });
    expect(result.commits.map((c) => c.sha)).toEqual([first, second]);
  });

  it('머지 커밋은 첫 부모와 비교한다', async () => {
    const repo = makeTempRepo({ 'modules.txt': lines('a') });
    const base = initGitRepo(repo);
    execFileSync('git', ['checkout', '-q', '-b', 'side'], { cwd: repo });
    writeFiles(repo, { 'modules.txt': lines('a', 'b', 'c') });
    commitAll(repo, 'side');
    execFileSync('git', ['checkout', '-q', 'main'], { cwd: repo });
    execFileSync('git', ['merge', '-q', '--no-ff', '-m', 'merge side', 'side'], { cwd: repo });
    const merge = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();

    const result = await structureSweep(repo, { base, registry, noCache: true });
    const mergeRow = result.commits.find((c) => c.sha === merge);
    expect(mergeRow?.changes).toBe(2);
  });
});
