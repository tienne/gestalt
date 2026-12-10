import { afterEach, describe, expect, it } from 'vitest';
import { diffStructure } from '#code-graph/structure/diff.js';
import { githubActionsExtractor } from '#code-graph/structure/extractors/github-actions.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
} from '../../../helpers/structure-fixture.js';
import { cleanupTempRepos, makeTempRepo, writeFiles } from '../../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

describe('github-actions 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(githubActionsExtractor);
  });

  it('워크플로와 잡, needs 관계를 낸다', async () => {
    const doc = parseDocument(await extractFixture(githubActionsExtractor));
    expect(doc.items.filter((i) => i.kind === 'gha-workflow').map((i) => i.name)).toEqual([
      'CI',
      '.github/workflows/deploy.yaml',
    ]);
    const needs = doc.relations
      .filter((r) => r.kind === 'needs')
      .map((r) => `${r.from} -> ${r.to}`);
    expect(needs).toEqual([
      'gha-job:.github/workflows/ci.yml#deploy -> gha-job:.github/workflows/ci.yml#lint',
      'gha-job:.github/workflows/ci.yml#deploy -> gha-job:.github/workflows/ci.yml#test',
      'gha-job:.github/workflows/ci.yml#test -> gha-job:.github/workflows/ci.yml#lint',
    ]);
    const deploy = doc.items.find((i) => i.id === 'gha-job:.github/workflows/ci.yml#deploy');
    expect(deploy?.attributes['needs']).toEqual(['lint', 'missing-job', 'test']);
  });

  it('on 키를 불리언으로 안 바꾸고 트리거 이름으로 읽는다', async () => {
    const doc = parseDocument(await extractFixture(githubActionsExtractor));
    const ci = doc.items.find((i) => i.id === 'gha-workflow:.github/workflows/ci.yml');
    expect(ci?.attributes['triggers']).toEqual(['pull_request', 'push']);
  });

  it('잡을 지우면 삭제로, needs를 바꾸면 수정으로 나온다', async () => {
    const wf = (body: string) => `on: push\njobs:\n${body}`;
    const root = makeTempRepo({
      '.github/workflows/a.yml': wf(
        '  a:\n    runs-on: x\n  b:\n    runs-on: x\n    needs: a\n  c:\n    runs-on: x\n',
      ),
    });
    const run = async () =>
      (await extractAt(root, { extractors: [githubActionsExtractor] })).documents[0]!;
    const before = await run();
    writeFiles(root, {
      '.github/workflows/a.yml': wf('  a:\n    runs-on: x\n  b:\n    runs-on: x\n'),
    });
    const diff = diffStructure(before, await run());
    expect(diff.removed.map((c) => c.id)).toEqual(['gha-job:.github/workflows/a.yml#c']);
    expect(diff.modified.map((c) => [c.id, c.changedFields])).toEqual([
      ['gha-job:.github/workflows/a.yml#b', ['attributes.needs']],
    ]);
    expect(diff.relations.removed.map((c) => c.id)).toContain(
      'needs(gha-job:.github/workflows/a.yml#b -> gha-job:.github/workflows/a.yml#a)',
    );
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([githubActionsExtractor]);
    expect(report!.ok).toBe(true);
  });
});
