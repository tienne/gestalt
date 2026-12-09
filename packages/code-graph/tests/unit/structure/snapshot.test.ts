import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { githubActionsExtractor } from '#code-graph/structure/extractors/index.js';
import {
  adoptSnapshots,
  checkSnapshots,
  DEFAULT_SNAPSHOT_DIR,
  updateSnapshots,
} from '#code-graph/structure/snapshot.js';
import { stableId } from '#code-graph/structure/stable-id.js';
import {
  cleanupTempRepos,
  makeTempRepo,
  removeFiles,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const workflow = (jobs: string) => `on: push\njobs:\n${jobs}`;
const extractors = [githubActionsExtractor];

function failing(): Extractor {
  return {
    id: 'broken',
    family: 'generic',
    riskTier: 'read-only',
    description: 'broken',
    sources: ['**/*.yml'],
    version: 1,
    extract: () => {
      throw new Error('boom');
    },
  };
}

describe('구조 스냅샷', () => {
  it('adopt → 구조가 바뀌면 check 실패 → update 뒤 통과', async () => {
    const root = makeTempRepo({ '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n') });
    const adopted = await adoptSnapshots(root, { extractors });
    expect(adopted.ok).toBe(true);
    expect(adopted.written).toEqual([`${DEFAULT_SNAPSHOT_DIR}/github-actions.json`]);
    expect((await checkSnapshots(root, { extractors })).ok).toBe(true);

    writeFiles(root, {
      '.github/workflows/ci.yml': workflow(
        '  a:\n    runs-on: x\n  b:\n    runs-on: x\n    needs: a\n',
      ),
    });
    const changed = await checkSnapshots(root, { extractors });
    expect(changed.ok).toBe(false);
    const entry = changed.entries[0]!;
    expect(entry.status).toBe('changed');
    expect(entry.diff?.added.map((c) => c.id)).toEqual([
      stableId('gha-job', '.github/workflows/ci.yml', 'b'),
    ]);

    const updated = await updateSnapshots(root, { extractors });
    expect(updated.written).toEqual([`${DEFAULT_SNAPSHOT_DIR}/github-actions.json`]);
    expect((await checkSnapshots(root, { extractors })).ok).toBe(true);
  });

  it('구조와 무관한 변경은 check를 통과한다', async () => {
    const root = makeTempRepo({ '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n') });
    await adoptSnapshots(root, { extractors });
    writeFiles(root, {
      '.github/workflows/ci.yml': `# 주석만 더함\n${workflow('  a:\n    runs-on: x\n')}`,
    });
    expect((await checkSnapshots(root, { extractors })).ok).toBe(true);
  });

  it('adopt하지 않은 추출기는 실패로 치지 않고 update도 새로 안 만든다', async () => {
    const root = makeTempRepo({ '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n') });
    const checked = await checkSnapshots(root, { extractors });
    expect(checked.ok).toBe(true);
    expect(checked.entries[0]!.status).toBe('unadopted');
    const updated = await updateSnapshots(root, { extractors });
    expect(updated.written).toEqual([]);
    expect(existsSync(join(root, DEFAULT_SNAPSHOT_DIR, 'github-actions.json'))).toBe(false);
  });

  it('sources 파일을 다 지우면 빈 구조와 비교해 바뀐 걸로 나온다', async () => {
    const root = makeTempRepo({ '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n') });
    await adoptSnapshots(root, { extractors });
    removeFiles(root, ['.github/workflows/ci.yml']);
    const checked = await checkSnapshots(root, { extractors });
    expect(checked.entries[0]!.status).toBe('changed');
    expect(checked.entries[0]!.diff?.removed.length).toBe(2);
  });

  it('추출이 실패하면 check가 실패하고 스냅샷은 안 쓴다', async () => {
    const root = makeTempRepo({ 'a.yml': 'x: 1' });
    const adopted = await adoptSnapshots(root, { extractors: [failing()] });
    expect(adopted.ok).toBe(false);
    expect(adopted.written).toEqual([]);
    const checked = await checkSnapshots(root, { extractors: [failing()] });
    expect(checked.ok).toBe(false);
    expect(checked.entries[0]).toMatchObject({
      status: 'error',
      error: expect.stringContaining('boom'),
    });
  });

  it('update는 레지스트리에서 빠진 추출기의 스냅샷을 지우고 dir을 바꿀 수 있다', async () => {
    const dir = 'structure/snap';
    const root = makeTempRepo({
      '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n'),
      [`${dir}/retired.json`]: '{}',
    });
    await adoptSnapshots(root, { extractors, dir });
    const updated = await updateSnapshots(root, {
      extractors,
      dir,
      knownIds: ['github-actions'],
    });
    expect(updated.removed).toEqual([`${dir}/retired.json`]);
    expect(readFileSync(join(root, dir, 'github-actions.json'), 'utf-8')).toContain('gha-job');
  });
});
