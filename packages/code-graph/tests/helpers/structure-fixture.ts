import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { checkDeterminismAt, type DeterminismReport } from '#code-graph/structure/determinism.js';
import type { Extractor, ExtractorOverride } from '#code-graph/structure/extractor.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { serializeDocument } from '#code-graph/structure/serialize.js';

/**
 * 추출기 fixture. 추출기 ID마다 `tests/fixtures/structure/<id>/`나 묶음 아래
 * `tests/fixtures/structure/<family>/<id>/`에 예제 레포(`repo/`)와 기대 JSON(`expected.json`)을 둔다.
 * 기대 JSON은 serializeDocument 출력 그대로다. `options.json`이 있으면 그 추출기 옵션으로 돈다.
 * 툴체인 추출기는 이 옵션으로 미리 뽑아 둔 출력을 넘겨 툴체인 없이 돈다. 미리 뽑을 출력이 없는
 * command-output처럼 fixture 레포 안 스크립트를 돌리는 것도 있어서 툴체인 실행은 허용한다.
 *
 * 기대 JSON을 다시 뽑으려면 `pnpm structure:fixtures:update`를 돈다.
 * UPDATE_STRUCTURE_FIXTURES=1이면 비교하지 않고 지금 출력으로 덮어쓴다
 */
export const STRUCTURE_FIXTURE_ROOT = resolve(import.meta.dirname, '../fixtures/structure');

type FixtureTarget = string | Pick<Extractor, 'id' | 'family'>;

/** 추출기 fixture 디렉토리. 묶음 아래 자리를 먼저 보고 없으면 바로 아래 자리를 쓴다 */
export function fixtureDir(target: FixtureTarget): string {
  if (typeof target === 'string') return join(STRUCTURE_FIXTURE_ROOT, target);
  const nested = join(STRUCTURE_FIXTURE_ROOT, target.family, target.id);
  return existsSync(nested) ? nested : join(STRUCTURE_FIXTURE_ROOT, target.id);
}

export function fixtureRepo(target: FixtureTarget): string {
  return join(fixtureDir(target), 'repo');
}

export function fixtureExpectedPath(target: FixtureTarget): string {
  return join(fixtureDir(target), 'expected.json');
}

/** fixture의 options.json. 없으면 undefined */
export function fixtureOverride(target: FixtureTarget): ExtractorOverride | undefined {
  const path = join(fixtureDir(target), 'options.json');
  if (!existsSync(path)) return undefined;
  return { options: JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown> };
}

export function updatingFixtures(): boolean {
  return process.env['UPDATE_STRUCTURE_FIXTURES'] === '1';
}

/**
 * fixture 레포에서 추출기 하나를 돌려 직렬화한 출력을 낸다. 오류가 나면 던진다.
 * fixture를 주면 추출기 ID 자리 말고 그 이름의 fixture를 쓴다. 한 추출기에 레포 꼴이 여럿일 때다
 */
export async function extractFixture(
  extractor: Extractor,
  override?: ExtractorOverride,
  fixture: FixtureTarget = extractor,
): Promise<string> {
  const repo = fixtureRepo(fixture);
  if (!existsSync(repo)) throw new Error(`fixture 레포가 없습니다: ${repo}`);
  const effective = override ?? fixtureOverride(fixture);
  const { documents, report } = await extractAt(repo, {
    extractors: [extractor],
    overrides: effective ? { [extractor.id]: effective } : undefined,
    allowToolchain: true,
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
  fixture: FixtureTarget = extractor,
): Promise<void> {
  const actual = await extractFixture(extractor, override, fixture);
  const target = fixtureExpectedPath(fixture);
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
    extractors.map((ex) => {
      const override = fixtureOverride(ex);
      return checkDeterminismAt(fixtureRepo(ex), {
        extractors: [ex],
        overrides: override ? { [ex.id]: override } : undefined,
        allowToolchain: true,
      });
    }),
  );
}
