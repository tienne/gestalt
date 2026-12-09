import { afterEach, describe, expect, it } from 'vitest';
import { workspaceDepsExtractor } from '#code-graph/structure/extractors/workspace-deps.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
} from '../../../helpers/structure-fixture.js';
import { cleanupTempRepos, makeTempRepo } from '../../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

describe('workspace-deps 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(workspaceDepsExtractor);
  });

  it('워크스페이스 패키지와 의존 관계를 낸다', async () => {
    const doc = parseDocument(await extractFixture(workspaceDepsExtractor));
    expect(doc.items.map((i) => i.name)).toEqual([
      '@acme/cli',
      '@acme/core',
      '@acme/web',
      'acme-root',
    ]);
    const edges = doc.relations.map((r) => `${r.from} -> ${r.to} ${JSON.stringify(r.attributes)}`);
    expect(edges).toContain(
      'workspace-package:@acme/web -> workspace-package:@acme/core {"via":["dependencies","peerDependencies"]}',
    );
    expect(edges).toContain(
      'workspace-package:@acme/cli -> workspace-package:@acme/web {"via":["dependencies","imports"]}',
    );
    expect(edges).toContain(
      'workspace-package:acme-root -> workspace-package:@acme/core {"via":["imports"]}',
    );
  });

  it('부정 글롭으로 뺀 패키지와 node_modules는 안 나온다', async () => {
    const doc = parseDocument(await extractFixture(workspaceDepsExtractor));
    expect(doc.items.some((i) => i.name === '@acme/shared-excluded')).toBe(false);
    expect(doc.items.some((i) => i.name === 'should-be-ignored')).toBe(false);
  });

  it('버전을 올려도 출력이 안 바뀐다', async () => {
    const pkg = (version: string) =>
      JSON.stringify({ name: 'solo', version, dependencies: { zod: '^3.0.0' } });
    const a = makeTempRepo({ 'package.json': pkg('1.0.0') });
    const b = makeTempRepo({ 'package.json': pkg('9.9.9') });
    const run = async (root: string) =>
      (await extractAt(root, { extractors: [workspaceDepsExtractor] })).documents[0];
    expect(await run(a)).toEqual(await run(b));
  });

  it('워크스페이스 안에서 이름이 겹치면 오류로 남긴다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['a', 'b'] }),
      'a/package.json': JSON.stringify({ name: 'dup' }),
      'b/package.json': JSON.stringify({ name: 'dup' }),
    });
    const { report } = await extractAt(root, { extractors: [workspaceDepsExtractor] });
    expect(report.errors[0]?.id).toBe('workspace-deps');
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([workspaceDepsExtractor]);
    expect(report!.ok).toBe(true);
  });
});
