import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StructureChangeSummary } from '#core/core/structure-summary.js';
import { LocalPrEngine } from '#local-pr/local-pr/engine.js';
import { generatePrDetailHtml } from '#local-pr/local-pr-web/html-generator.js';

function run(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

function summaryOf(head: string): StructureChangeSummary {
  return {
    status: 'changed',
    base: 'base0000',
    head,
    riskLevel: 'high',
    publicApi: [
      {
        category: 'public-api',
        extractor: 'ts-public-api',
        family: 'public-api',
        change: 'removed',
        target: 'item',
        id: 'ts-export:lib#parse',
        kind: 'ts-export',
        name: 'parse<script>',
        changedFields: [],
        risk: 'high',
        riskRules: ['public-break'],
      },
    ],
    dependency: [],
    other: [],
    violations: [
      {
        rule: 'core-stays-leaf',
        extractor: 'workspace-deps',
        path: ['@acme/core', '@acme/app'],
        direct: true,
      },
    ],
    extractors: ['ts-public-api', 'workspace-deps'],
    skipped: [{ id: 'cargo-deps', reason: 'untrusted' }],
    warnings: [],
    errors: [],
  };
}

describe('로컬 PR의 구조 변경 요약', () => {
  let repo: string;
  let engine: LocalPrEngine;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-pr-structure-'));
    run(repo, ['init', '-q']);
    run(repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    run(repo, ['config', 'user.email', 't@e.st']);
    run(repo, ['config', 'user.name', 'test']);
    writeFileSync(join(repo, 'a.txt'), 'line1\n');
    run(repo, ['add', '-A']);
    run(repo, ['commit', '-q', '-m', 'init']);
    run(repo, ['checkout', '-q', '-b', 'feat/x']);
    writeFileSync(join(repo, 'a.txt'), 'line1\nline2\n');
    run(repo, ['commit', '-q', '-am', 'second']);
    engine = new LocalPrEngine(repo);
  });

  afterEach(() => {
    engine.dispose();
    rmSync(repo, { recursive: true, force: true });
  });

  it('지금 head로 만든 요약을 싣고 PR이 움직인 시각은 그대로 둔다', () => {
    const pr = engine.create({ title: 't', author: 'a' });

    const recorded = engine.recordStructureSummary(pr.id, pr.headSha, summaryOf(pr.headSha));

    expect(recorded.structureSummary?.publicApi[0]!.name).toBe('parse<script>');
    expect(recorded.updatedAt).toBe(pr.updatedAt);
    expect(engine.get(pr.id)!.structureSummary?.head).toBe(pr.headSha);
  });

  it('요약을 만드는 사이 head가 옮겨갔으면 싣지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'a' });

    const recorded = engine.recordStructureSummary(pr.id, 'deadbeef', summaryOf('deadbeef'));

    expect(recorded.structureSummary).toBeUndefined();
  });

  it('head를 옮기면 옛 head의 요약을 버린다', () => {
    const pr = engine.create({ title: 't', author: 'a' });
    engine.recordStructureSummary(pr.id, pr.headSha, summaryOf(pr.headSha));
    writeFileSync(join(repo, 'a.txt'), 'line1\nline2\nline3\n');
    run(repo, ['commit', '-q', '-am', 'third']);

    const updated = engine.update(pr.id);

    expect(updated.structureSummary).toBeUndefined();
  });

  it('웹 상세 화면 맨 위에 요약 카드를 그리고 본문은 이스케이프한다', () => {
    const pr = engine.create({ title: 't', body: 'PR-BODY-MARK', author: 'a' });
    const withSummary = engine.recordStructureSummary(pr.id, pr.headSha, summaryOf(pr.headSha));

    const html = generatePrDetailHtml(withSummary, '');

    const card = html.indexOf('aria-label="구조 변경 요약"');
    expect(card).toBeGreaterThan(-1);
    expect(card).toBeLessThan(html.indexOf('PR-BODY-MARK'));
    expect(html).toContain('<h3>공개 API 깨짐</h3>');
    expect(html).toContain('<h3>규칙 위반</h3>');
    expect(html).toContain('<code>parse&lt;script&gt;</code>');
    expect(html).not.toContain('parse<script>');
    expect(html).toContain('건너뛴 추출기: cargo-deps(untrusted)');
    const links = html.indexOf('<h3>그림으로 보기</h3>');
    expect(links).toBeGreaterThan(card);
    expect(links).toBeLessThan(html.indexOf('<h3>공개 API 깨짐</h3>'));
    expect(html).toContain('<code>gestalt structure render workspace-deps --base ');
    expect(html).toContain('&quot;action&quot;:&quot;open_projection&quot;');
  });

  it('요약이 없으면 카드를 그리지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'a' });
    expect(generatePrDetailHtml(pr, '')).not.toContain('구조 변경 요약');
  });
});
