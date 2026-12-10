import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  structureDeterminismCommand,
  structureDiffCommand,
  structureExtractCommand,
  structureListCommand,
  structureSnapshotCommand,
  structureTrustListCommand,
  structureTrustRevokeCommand,
} from '../../../src/cli/commands/structure.js';
import { rememberRendererTrust, userRenderers } from '#code-graph/structure/render/renderers.js';
import { canonicalJson } from '#code-graph/structure/serialize.js';
import { fileTrustStore } from '#code-graph/structure/trust.js';
import { builtinExtractors } from '#code-graph/structure/extractors/index.js';
import { STRUCTURE_CONFIG_PATH } from '#code-graph/structure/user-extractor.js';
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
    expect(output).toContain(
      '바뀐 파일과 무관: mcp-tools, mongoose-schema, sequelize-schema, ts-public-api, typeorm-schema, workspace-deps',
    );
  });

  it('diff는 규칙 파일이 없으면 기본 위험 규칙을 걸어 공개 API 삭제를 요약에 싣는다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export function keep(): void {}\nexport function gone(): void {}\n',
    });
    initGitRepo(root);
    writeFiles(root, { 'src/index.ts': 'export function keep(): void {}\n' });
    const { output, exitCode } = await structureDiffCommand('HEAD', undefined, {
      repoRoot: root,
      extractor: ['ts-public-api'],
    });
    expect(exitCode).toBe(0);
    expect(output).toContain('규칙 파일 없음, 기본 위험 규칙만 건다');
    expect(output).toContain('[공개 API 깨짐]');
    expect(output).toContain('[high] 삭제 `solo#gone`');

    const parsed = JSON.parse(
      (
        await structureDiffCommand('HEAD', undefined, {
          repoRoot: root,
          extractor: ['ts-public-api'],
          json: true,
        })
      ).output,
    ) as {
      rules: { source: string | null };
      summary: { riskLevel: string };
      violations: unknown[];
    };
    expect(parsed.rules.source).toBeNull();
    expect(parsed.summary.riskLevel).toBe('high');
    expect(parsed.violations).toEqual([]);
  });

  it('diff는 rules.yaml의 이름 바뀜과 의존 금지를 리뷰 요약과 같이 건다', async () => {
    const pkg = (name: string, deps: string[] = []) =>
      JSON.stringify({
        name,
        dependencies: Object.fromEntries(deps.map((d) => [d, 'workspace:*'])),
      });
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'packages/core/package.json': pkg('@acme/core'),
      'packages/util/package.json': pkg('@acme/util'),
      'packages/util/index.ts': 'export function oldName(a: string): string {\n  return a;\n}\n',
      '.gestalt-structure/rules.yaml': `renames:
  - name: same-signature
    kind: ts-export
    when: before.attributes.kind == after.attributes.kind
forbidden:
  - name: util-not-on-core
    extractor: workspace-deps
    from: "@acme/util"
    to: "@acme/core"
    message: util은 core에 기대지 않는다
`,
    });
    initGitRepo(root);
    writeFiles(root, {
      'packages/util/package.json': pkg('@acme/util', ['@acme/core']),
      'packages/util/index.ts': 'export function newName(a: string): string {\n  return a;\n}\n',
    });
    const opts = { repoRoot: root, extractor: ['ts-public-api', 'workspace-deps'] };
    const { output, exitCode } = await structureDiffCommand('HEAD', undefined, opts);
    expect(exitCode).toBe(0);
    expect(output).toContain('규칙 .gestalt-structure/rules.yaml');
    expect(output).toContain('[규칙 위반]');
    expect(output).toContain('util-not-on-core (workspace-deps)');
    expect(output).toContain('util은 core에 기대지 않는다');

    const parsed = JSON.parse(
      (await structureDiffCommand('HEAD', undefined, { ...opts, json: true })).output,
    ) as {
      rules: { source: string; errors: unknown[] };
      violations: { rule: string }[];
      summary: { publicApi: { change: string; previousName?: string; name: string }[] };
    };
    expect(parsed.rules).toEqual({ source: '.gestalt-structure/rules.yaml', errors: [] });
    expect(parsed.violations.map((v) => v.rule)).toEqual(['util-not-on-core']);
    expect(parsed.summary.publicApi).toEqual([
      expect.objectContaining({
        change: 'renamed',
        previousName: '@acme/util#oldName',
        name: '@acme/util#newName',
      }),
    ]);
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

/** 목록 파일 줄마다 항목 하나를 내는 사용자 추출기 */
const LIST_SCRIPT = `
const fs = require('fs');
const req = JSON.parse(fs.readFileSync(0, 'utf-8'));
const items = [];
for (const f of req.files) for (const line of fs.readFileSync(f, 'utf-8').split('\\n').filter(Boolean))
  items.push({ id: 'entry:' + line, kind: 'entry', name: line, attributes: { prefix: req.options.prefix || '' } });
process.stdout.write(JSON.stringify({ items }));
`;

function repoWithUserExtractor(): string {
  const root = makeTempRepo({
    'lists/a.txt': 'one\ntwo\n',
    'tools/lists.cjs': LIST_SCRIPT,
    [STRUCTURE_CONFIG_PATH]: JSON.stringify({
      userExtractors: [
        {
          id: 'lists',
          command: [process.execPath, 'tools/lists.cjs'],
          sources: ['lists/*.txt'],
          options: { prefix: 'p' },
        },
      ],
    }),
  });
  initGitRepo(root);
  return root;
}

const terminal = (answer: boolean) => {
  const asked: string[] = [];
  return {
    asked,
    terminal: {
      interactive: true,
      prompt: async (ex: { id: string }) => {
        asked.push(ex.id);
        return answer;
      },
    },
  };
};

describe('gestalt structure 사용자 추출기와 신뢰', () => {
  it('list에 등록 파일의 사용자 추출기가 툴체인 위험으로 나온다', () => {
    const root = repoWithUserExtractor();
    const { output } = structureListCommand({ repoRoot: root, extractor: ['lists'], json: true });
    expect(JSON.parse(output)).toMatchObject([{ id: 'lists', riskTier: 'toolchain' }]);
  });

  it('묻지 못하는 자리에서는 건너뛰고 종료 코드 0, --trust를 주면 돈다', async () => {
    const root = repoWithUserExtractor();
    const quiet = { interactive: false, prompt: async () => true };
    const skipped = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true },
      quiet,
    );
    expect(skipped.exitCode).toBe(0);
    expect(JSON.parse(skipped.output).report.skipped).toMatchObject([
      { id: 'lists', reason: 'untrusted' },
    ]);

    const trusted = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true, trust: true },
      quiet,
    );
    const doc = JSON.parse(trusted.output).documents[0];
    expect(doc.items.map((i: { id: string }) => i.id)).toEqual(['entry:one', 'entry:two']);
    expect(doc.items[0].attributes).toEqual({ prefix: 'p' });
  });

  it('터미널에서는 한 번 묻고 승인을 기억해 다음부터는 안 묻는다', async () => {
    const root = repoWithUserExtractor();
    const first = terminal(true);
    const ran = await structureDeterminismCommand(
      { repoRoot: root, extractor: ['lists'] },
      first.terminal,
    );
    expect(ran.exitCode).toBe(0);
    expect(ran.output).toContain('lists  같음');
    // determinism은 두 번 돌지만 묻는 건 한 번이다
    expect(first.asked).toEqual(['lists']);

    const second = terminal(false);
    const again = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true },
      second.terminal,
    );
    expect(second.asked).toEqual([]);
    expect(JSON.parse(again.output).documents).toHaveLength(1);
  });

  it('거절하면 건너뛰고 기억하지 않는다', async () => {
    const root = repoWithUserExtractor();
    const no = terminal(false);
    const result = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'] },
      no.terminal,
    );
    expect(result.exitCode).toBe(0);
    expect(no.asked).toEqual(['lists']);
    const quiet = { interactive: false, prompt: async () => true };
    const later = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true },
      quiet,
    );
    expect(JSON.parse(later.output).report.skipped).toHaveLength(1);
  });

  it('등록 파일의 내장 옵션이 추출기에 들어가고 모르는 ID는 오류다', async () => {
    const root = makeTempRepo({
      'src/routes.tsx':
        "export const routes = [{ link: '/a', element: <A /> }];\nfunction A() {\n  return <div />;\n}\n",
      [STRUCTURE_CONFIG_PATH]: JSON.stringify({
        extractors: { 'frontend-routes': { options: { pathKeys: ['link'] } } },
      }),
    });
    initGitRepo(root);
    const result = await structureExtractCommand({
      repoRoot: root,
      extractor: ['frontend-routes'],
      json: true,
    });
    const ids = JSON.parse(result.output).documents[0].items.map((i: { id: string }) => i.id);
    expect(ids.some((id: string) => id.includes('/a'))).toBe(true);

    writeFiles(root, {
      [STRUCTURE_CONFIG_PATH]: JSON.stringify({ extractors: { 'no-such': {} } }),
    });
    await expect(structureExtractCommand({ repoRoot: root })).rejects.toThrow('no-such');
  });
});

describe('gestalt structure trust', () => {
  const home = resolve('.gestalt-test', `trust-home-${randomUUID()}`);
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env['GESTALT_HOME'];
    process.env['GESTALT_HOME'] = home;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = saved;
    rmSync(home, { recursive: true, force: true });
  });

  const quiet = { interactive: false, prompt: async () => true };
  const listed = (root: string) =>
    JSON.parse(structureTrustListCommand({ repoRoot: root, json: true }).output) as {
      id: string;
      kind: string;
      state: string;
    }[];

  it('추출기와 렌더러 신뢰를 한 목록으로 보여주고 하나씩 지운다', async () => {
    const root = repoWithUserExtractor();
    writeFiles(root, { '.gestalt-structure/renderers/mine.js': 'export default () => 1;\n' });
    await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'] },
      terminal(true).terminal,
    );
    rememberRendererTrust(root, userRenderers(root)[0]!);
    expect(existsSync(join(home, '.gestalt', 'structure-trust.json'))).toBe(true);

    expect(listed(root)).toMatchObject([
      { id: 'lists', kind: 'user', state: 'current' },
      { id: 'renderer:mine', kind: 'renderer', state: 'current' },
    ]);
    const text = structureTrustListCommand({ repoRoot: root }).output;
    expect(text).toContain('lists  사용자 추출기  그대로');

    writeFiles(root, { '.gestalt-structure/renderers/mine.js': 'export default () => 2;\n' });
    expect(listed(root).find((e) => e.id === 'renderer:mine')?.state).toBe('changed');

    expect(structureTrustRevokeCommand('renderer:mine', { repoRoot: root }).exitCode).toBe(0);
    const missing = structureTrustRevokeCommand('renderer:mine', { repoRoot: root });
    expect(missing.exitCode).toBe(1);
    expect(missing.output).toContain('renderer:mine');
    expect(structureTrustRevokeCommand('lists', { repoRoot: root, json: true })).toEqual({
      output: JSON.stringify({ removed: true, id: 'lists' }, null, 2),
      exitCode: 0,
    });
    expect(structureTrustListCommand({ repoRoot: root }).output).toBe(
      '이 레포에 기억한 신뢰가 없어요.',
    );

    const skipped = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true },
      quiet,
    );
    expect(JSON.parse(skipped.output).report.skipped).toMatchObject([
      { id: 'lists', reason: 'untrusted' },
    ]);
  });

  it('명령줄에 적은 스크립트 내용이 바뀌면 다시 묻는다', async () => {
    const root = repoWithUserExtractor();
    await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'] },
      terminal(true).terminal,
    );
    writeFiles(root, { 'tools/lists.cjs': `${LIST_SCRIPT}\n// changed\n` });
    expect(listed(root)).toMatchObject([{ id: 'lists', state: 'changed' }]);

    const skipped = await structureExtractCommand(
      { repoRoot: root, extractor: ['lists'], json: true },
      quiet,
    );
    expect(JSON.parse(skipped.output).report.skipped).toMatchObject([
      { id: 'lists', reason: 'untrusted' },
    ]);
    const again = terminal(true);
    await structureExtractCommand({ repoRoot: root, extractor: ['lists'] }, again.terminal);
    expect(again.asked).toEqual(['lists']);
  });

  it('스크립트 해시가 없던 예전 지문은 맞지 않아 다시 묻는다', async () => {
    const root = repoWithUserExtractor();
    const command = [process.execPath, 'tools/lists.cjs'];
    const legacy = createHash('sha256')
      .update(canonicalJson({ kind: 'user', id: 'lists', command }))
      .digest('hex')
      .slice(0, 16);
    fileTrustStore().set(root, { extractor: 'lists', fingerprint: legacy, trustedAt: 't' });
    expect(
      JSON.parse(readFileSync(join(home, '.gestalt', 'structure-trust.json'), 'utf-8')),
    ).toMatchObject({
      version: 1,
    });
    expect(listed(root)).toMatchObject([{ id: 'lists', state: 'changed' }]);

    const asked = terminal(false);
    await structureExtractCommand({ repoRoot: root, extractor: ['lists'] }, asked.terminal);
    expect(asked.asked).toEqual(['lists']);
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
    })) as {
      diffs: { extractor: string }[];
      rules: { source: string | null };
      summary: { riskLevel: string };
    };
    expect(result.diffs.map((d) => d.extractor)).toEqual(['ts-public-api']);
    expect(result.rules.source).toBeNull();
    expect(result.summary.riskLevel).toBe('none');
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
