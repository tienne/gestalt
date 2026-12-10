import { afterEach, describe, expect, it } from 'vitest';
import { githubActionsExtractor } from '#code-graph/structure/extractors/github-actions.js';
import { workspaceDepsExtractor } from '#code-graph/structure/extractors/workspace-deps.js';
import { parseRulesFile } from '#code-graph/structure/rules-file.js';
import { extractAt } from '#code-graph/structure/runner.js';
import {
  checkStructureRules,
  formatViolation,
  newViolations,
} from '#code-graph/structure/structure-rules.js';
import { cleanupTempRepos, makeTempRepo } from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const pkg = (name: string, deps: string[] = []) =>
  JSON.stringify({
    name,
    dependencies: Object.fromEntries(deps.map((d) => [d, 'workspace:*'])),
  });

/** core <- engine <- app, util은 홀로. ui는 app에 거꾸로 기댄다 */
function workspaceRepo(extra: Record<string, string> = {}): string {
  return makeTempRepo({
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
    'packages/core/package.json': pkg('@acme/core'),
    'packages/engine/package.json': pkg('@acme/engine', ['@acme/core']),
    'packages/app/package.json': pkg('@acme/app', ['@acme/engine']),
    'packages/util/package.json': pkg('@acme/util'),
    ...extra,
  });
}

async function docsOf(root: string) {
  const { documents } = await extractAt(root, {
    extractors: [workspaceDepsExtractor, githubActionsExtractor],
  });
  return documents;
}

describe('의존 금지 규칙 — workspace 패키지 의존', () => {
  const RULES = parseRulesFile(`
forbidden:
  - name: core-stays-leaf
    extractor: workspace-deps
    relation: depends-on
    from: "@acme/core"
    to: "@acme/*"
    message: core는 다른 워크스페이스 패키지를 쓰지 않는다
  - name: util-not-on-app
    from: "@acme/util"
    to: "@acme/app"
`).forbidden;

  it('규칙을 안 어기면 위반이 없다', async () => {
    const docs = await docsOf(workspaceRepo());

    expect(checkStructureRules(docs, RULES)).toEqual([]);
  });

  it('직접 위반을 잡고 위반 경로를 낸다', async () => {
    const docs = await docsOf(
      workspaceRepo({ 'packages/core/package.json': pkg('@acme/core', ['@acme/util']) }),
    );

    const violations = checkStructureRules(docs, RULES);

    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      rule: 'core-stays-leaf',
      extractor: 'workspace-deps',
      direct: true,
      relations: ['depends-on'],
    });
    expect(violations[0]!.path.map((p) => p.name)).toEqual(['@acme/core', '@acme/util']);
    expect(formatViolation(violations[0]!)).toBe(
      'core-stays-leaf [workspace-deps]: @acme/core -> @acme/util (직접) — core는 다른 워크스페이스 패키지를 쓰지 않는다',
    );
  });

  it('다른 패키지를 거친 간접 위반도 잡고 거친 경로를 다 낸다', async () => {
    const docs = await docsOf(
      workspaceRepo({ 'packages/util/package.json': pkg('@acme/util', ['@acme/engine']) }),
    );
    const transitiveOnly = parseRulesFile(`
forbidden:
  - name: util-not-on-core
    from: "@acme/util"
    to: "@acme/core"
`).forbidden;

    const [violation] = checkStructureRules(docs, transitiveOnly);

    expect(violation).toBeDefined();
    expect(violation!.direct).toBe(false);
    expect(violation!.path.map((p) => p.name)).toEqual([
      '@acme/util',
      '@acme/engine',
      '@acme/core',
    ]);
    expect(violation!.relations).toEqual(['depends-on', 'depends-on']);
  });

  it('transitive: false면 간접 위반은 보지 않는다', async () => {
    const docs = await docsOf(
      workspaceRepo({ 'packages/util/package.json': pkg('@acme/util', ['@acme/engine']) }),
    );
    const directOnly = parseRulesFile(`
forbidden:
  - name: util-not-on-core
    from: "@acme/util"
    to: "@acme/core"
    transitive: false
`).forbidden;

    expect(checkStructureRules(docs, directOnly)).toEqual([]);
  });

  it('base에 이미 있던 위반은 새 위반에서 빠진다', async () => {
    const base = checkStructureRules(
      await docsOf(
        workspaceRepo({ 'packages/core/package.json': pkg('@acme/core', ['@acme/util']) }),
      ),
      RULES,
    );
    const head = checkStructureRules(
      await docsOf(
        workspaceRepo({
          'packages/core/package.json': pkg('@acme/core', ['@acme/util']),
          'packages/util/package.json': pkg('@acme/util', ['@acme/app']),
        }),
      ),
      RULES,
    );

    expect(head.map((v) => [v.rule, v.to.name])).toEqual([
      ['core-stays-leaf', '@acme/app'],
      ['core-stays-leaf', '@acme/engine'],
      ['core-stays-leaf', '@acme/util'],
      ['util-not-on-app', '@acme/app'],
    ]);
    expect(newViolations(base, head).map((v) => [v.rule, v.to.name])).toEqual([
      ['core-stays-leaf', '@acme/app'],
      ['core-stays-leaf', '@acme/engine'],
      ['util-not-on-app', '@acme/app'],
    ]);
  });
});

describe('의존 금지 규칙 — CI 잡 순서', () => {
  const workflow = (deployNeeds: string[]) => `
name: CI
on: push
jobs:
  lint:
    runs-on: ubuntu-latest
    steps: [{ run: echo lint }]
  experimental:
    runs-on: ubuntu-latest
    steps: [{ run: echo exp }]
  build:
    needs: [experimental]
    runs-on: ubuntu-latest
    steps: [{ run: echo build }]
  deploy:
    needs: [${deployNeeds.join(', ')}]
    runs-on: ubuntu-latest
    steps: [{ run: echo deploy }]
`;
  const RULES = parseRulesFile(`
forbidden:
  - name: deploy-not-after-experimental
    extractor: github-actions
    relation: needs
    from: "gha-job:*#deploy"
    to: "gha-job:*#experimental"
`).forbidden;

  it('needs가 실험 잡에 안 닿으면 위반이 없다', async () => {
    const docs = await docsOf(workspaceRepo({ '.github/workflows/ci.yml': workflow(['lint']) }));

    expect(checkStructureRules(docs, RULES)).toEqual([]);
  });

  it('needs로 바로 걸면 직접 위반이다', async () => {
    const docs = await docsOf(
      workspaceRepo({ '.github/workflows/ci.yml': workflow(['lint', 'experimental']) }),
    );

    const [violation] = checkStructureRules(docs, RULES);

    expect(violation!.direct).toBe(true);
    expect(violation!.path.map((p) => p.name)).toEqual(['deploy', 'experimental']);
  });

  it('다른 잡의 needs를 거쳐 닿으면 간접 위반이고 경로에 거친 잡이 나온다', async () => {
    const docs = await docsOf(
      workspaceRepo({ '.github/workflows/ci.yml': workflow(['lint', 'build']) }),
    );

    const [violation] = checkStructureRules(docs, RULES);

    expect(violation!.direct).toBe(false);
    expect(violation!.path.map((p) => p.name)).toEqual(['deploy', 'build', 'experimental']);
    expect(violation!.relations).toEqual(['needs', 'needs']);
  });

  it('relation을 좁히면 다른 종류의 관계는 안 따라간다', async () => {
    const docs = await docsOf(
      workspaceRepo({ '.github/workflows/ci.yml': workflow(['lint', 'experimental']) }),
    );
    const containsOnly = parseRulesFile(`
forbidden:
  - name: contains-only
    relation: contains
    from: "gha-job:*#deploy"
    to: "gha-job:*#experimental"
`).forbidden;

    expect(checkStructureRules(docs, containsOnly)).toEqual([]);
  });
});
