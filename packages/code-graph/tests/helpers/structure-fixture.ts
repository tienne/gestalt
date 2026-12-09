import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { checkDeterminismAt, type DeterminismReport } from '#code-graph/structure/determinism.js';
import type { Extractor, ExtractorOverride } from '#code-graph/structure/extractor.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { serializeDocument } from '#code-graph/structure/serialize.js';

/**
 * 추출기 fixture. 추출기 ID마다 `tests/fixtures/structure/<id>/`에 예제 레포(`repo/`)와
 * 기대 JSON(`expected.json`)을 둔다. 기대 JSON은 serializeDocument 출력 그대로다.
 *
 * 기대 JSON을 다시 뽑으려면 `pnpm structure:fixtures:update`를 돈다.
 * UPDATE_STRUCTURE_FIXTURES=1이면 비교하지 않고 지금 출력으로 덮어쓴다
 */
export const STRUCTURE_FIXTURE_ROOT = resolve(import.meta.dirname, '../fixtures/structure');

export function fixtureRepo(id: string): string {
  return join(STRUCTURE_FIXTURE_ROOT, id, 'repo');
}

function expectedPath(id: string): string {
  return join(STRUCTURE_FIXTURE_ROOT, id, 'expected.json');
}

export function updatingFixtures(): boolean {
  return process.env['UPDATE_STRUCTURE_FIXTURES'] === '1';
}

/** fixture 레포에서 추출기 하나를 돌려 직렬화한 출력을 낸다. 오류가 나면 던진다 */
export async function extractFixture(
  extractor: Extractor,
  override?: ExtractorOverride,
): Promise<string> {
  const repo = fixtureRepo(extractor.id);
  if (!existsSync(repo)) throw new Error(`fixture 레포가 없습니다: ${repo}`);
  const { documents, report } = await extractAt(repo, {
    extractors: [extractor],
    overrides: override ? { [extractor.id]: override } : undefined,
  });
  if (report.errors.length > 0) throw new Error(report.errors.map((e) => e.message).join('\n'));
  const doc = documents[0];
  if (!doc) throw new Error(`${extractor.id}가 fixture에서 안 돌았습니다`);
  return serializeDocument(doc);
}

/** 추출 결과가 기대 JSON과 바이트까지 같은지 본다 */
export async function expectFixtureMatches(
  extractor: Extractor,
  override?: ExtractorOverride,
): Promise<void> {
  const actual = await extractFixture(extractor, override);
  const target = expectedPath(extractor.id);
  if (updatingFixtures()) {
    writeFileSync(target, actual);
    return;
  }
  if (!existsSync(target)) {
    throw new Error(`기대 JSON이 없습니다: ${target} (pnpm structure:fixtures:update로 만든다)`);
  }
  expect(actual).toBe(readFileSync(target, 'utf-8'));
}

/** fixture 레포에서 determinism check를 돈다 */
export function fixtureDeterminism(extractors: readonly Extractor[]): Promise<DeterminismReport[]> {
  return Promise.all(
    extractors.map((ex) => checkDeterminismAt(fixtureRepo(ex.id), { extractors: [ex] })),
  );
}
