import { afterEach, describe, expect, it } from 'vitest';
import {
  structureDeterminismCommand,
  structureDiffCommand,
  structureExtractCommand,
  structureListCommand,
  structureSnapshotCommand,
} from '../../../src/cli/commands/structure.js';
import { builtinExtractors } from '#code-graph/structure/extractors/index.js';
import { handleCodeGraphPassthrough } from '../../../src/mcp/tools/code-graph-passthrough.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../../packages/code-graph/tests/helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const workflow = (jobs: string) => `on: push\njobs:\n${jobs}`;

function repoWithWorkflow(): string {
  const root = makeTempRepo({
    'package.json': JSON.stringify({ name: 'demo', main: './dist/index.js' }),
    'src/index.ts': 'export const answer = 42;\n',
    '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n'),
  });
  initGitRepo(root);
  return root;
}

describe('gestalt structure CLI', () => {
  it('list는 내장 추출기를 전부 ID 순으로 낸다', () => {
    const { output, exitCode } = structureListCommand({ json: true });
    expect(exitCode).toBe(0);
    expect((JSON.parse(output) as { id: string }[]).map((e) => e.id)).toEqual(
      builtinExtractors.map((e) => e.id).sort(),
    );
  });

  it('list에 --extractor를 주면 그 추출기만 낸다', () => {
    const { output } = structureListCommand({ json: true, extractor: ['mcp-tools'] });
    expect((JSON.parse(output) as { id: string }[]).map((e) => e.id)).toEqual(['mcp-tools']);
  });

  it('extract는 추출기별 시간을 출력에 싣는다', async () => {
    const root = repoWithWorkflow();
    const { output, exitCode } = await structureExtractCommand({ repoRoot: root });
    expect(exitCode).toBe(0);
    expect(output).toMatch(/github-actions {2}항목 2 {2}관계 1 {2}\d+ms/);
    expect(output).toMatch(/ts-public-api {2}항목 2 {2}관계 1 {2}\d+ms/);
    expect(output).toMatch(/해당 파일 없음: .*\bplugin-assets\b/);
  });

  it('extract --ref는 커밋 시점을 읽고 두 번째는 캐시를 탄다', async () => {
    const root = repoWithWorkflow();
    const opts = { repoRoot: root, ref: 'HEAD', extractor: ['github-actions'], json: true };
    await structureExtractCommand(opts);
    const second = JSON.parse((await structureExtractCommand(opts)).output) as {
      report: { ran: { cacheHit: boolean }[] };
    };
    expect(second.report.ran[0]!.cacheHit).toBe(true);
    const noCache = JSON.parse(
      (await structureExtractCommand({ ...opts, cache: false })).output,
    ) as {
      report: { ran: { cacheHit: boolean }[] };
    };
    expect(noCache.report.ran[0]!.cacheHit).toBe(false);
  });

  it('diff는 커밋과 작업 트리의 구조 변경을 낸다', async () => {
    const root = repoWithWorkflow();
    writeFiles(root, {
      '.github/workflows/ci.yml': workflow('  a:\n    runs-on: x\n  b:\n    runs-on: y\n'),
    });
    const { output, exitCode } = await structureDiffCommand('HEAD', undefined, { repoRoot: root });
    expect(exitCode).toBe(0);
    expect(output).toContain('github-actions  추가 1');
    expect(output).toContain('+ gha-job:.github/workflows/ci.yml#b');
    expect(output).toContain('바뀐 파일과 무관: mcp-tools, ts-public-api, workspace-deps');
  });

  it('determinism은 통과하면 종료 코드 0이다', async () => {
    const root = repoWithWorkflow();
    const { output, exitCode } = await structureDeterminismCommand({ repoRoot: root });
    expect(exitCode).toBe(0);
    expect(output).toContain('determinism 통과');
  });

  it('snapshot adopt → 변경 뒤 check 실패(1) → update 뒤 check 통과', async () => {
    const root = repoWithWorkflow();
    expect((await structureSnapshotCommand('adopt', { repoRoot: root })).exitCode).toBe(0);
    expect((await structureSnapshotCommand('check', { repoRoot: root })).exitCode).toBe(0);
    writeFiles(root, { 'src/index.ts': 'export const answer: string = "42";\n' });
    const failed = await structureSnapshotCommand('check', { repoRoot: root });
    expect(failed.exitCode).toBe(1);
    expect(failed.output).toContain('~ ts-export:demo#answer (attributes.signature)');
    expect((await structureSnapshotCommand('update', { repoRoot: root })).exitCode).toBe(0);
    expect((await structureSnapshotCommand('check', { repoRoot: root })).exitCode).toBe(0);
  });
});

describe('ges_code_graph 구조 액션', () => {
  it('structure_extract는 요약과 리포트를 내고 추출기를 고르면 문서도 싣는다', async () => {
    const root = repoWithWorkflow();
    const all = (await handleCodeGraphPassthrough({
      action: 'structure_extract',
      repoRoot: root,
    })) as Record<string, unknown>;
    expect(all['documents']).toBeUndefined();
    expect(all['summary']).toContainEqual({ extractor: 'github-actions', items: 2, relations: 1 });
    const picked = (await handleCodeGraphPassthrough({
      action: 'structure_extract',
      repoRoot: root,
      extractors: ['github-actions'],
    })) as { documents: { extractor: string }[] };
    expect(picked.documents.map((d) => d.extractor)).toEqual(['github-actions']);
  });

  it('structure_diff는 빈 비교를 빼고 base가 없으면 오류를 낸다', async () => {
    const root = repoWithWorkflow();
    writeFiles(root, { 'src/index.ts': 'export const answer = 42;\nexport const extra = 1;\n' });
    commitAll(root, 'extra');
    const result = (await handleCodeGraphPassthrough({
      action: 'structure_diff',
      repoRoot: root,
      base: 'HEAD~1',
      head: 'HEAD',
    })) as { diffs: { extractor: string }[] };
    expect(result.diffs.map((d) => d.extractor)).toEqual(['ts-public-api']);
    expect(await handleCodeGraphPassthrough({ action: 'structure_diff', repoRoot: root })).toEqual({
      error: 'structure_diff needs base',
    });
  });

  it('스냅샷 액션과 determinism 액션이 돈다', async () => {
    const root = repoWithWorkflow();
    const adopt = (await handleCodeGraphPassthrough({
      action: 'structure_snapshot_adopt',
      repoRoot: root,
      snapshotDir: 'snap',
    })) as { ok: boolean; written: string[] };
    expect(adopt.ok).toBe(true);
    expect(adopt.written).toContain('snap/github-actions.json');
    const check = (await handleCodeGraphPassthrough({
      action: 'structure_snapshot_check',
      repoRoot: root,
      snapshotDir: 'snap',
    })) as { ok: boolean };
    expect(check.ok).toBe(true);
    const det = (await handleCodeGraphPassthrough({
      action: 'structure_determinism',
      repoRoot: root,
    })) as {
      ok: boolean;
    };
    expect(det.ok).toBe(true);
  });
});
