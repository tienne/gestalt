import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  builtinExtractors,
  createBuiltinRegistry,
} from '#code-graph/structure/extractors/index.js';
import {
  fixtureDeterminism,
  fixtureRepo,
  STRUCTURE_FIXTURE_ROOT,
} from '../../../helpers/structure-fixture.js';

describe('내장 추출기', () => {
  it('추출기마다 fixture 레포와 기대 JSON이 있다', () => {
    for (const ex of builtinExtractors) {
      expect(existsSync(fixtureRepo(ex.id)), ex.id).toBe(true);
      expect(existsSync(join(STRUCTURE_FIXTURE_ROOT, ex.id, 'expected.json')), ex.id).toBe(true);
    }
  });

  it('레지스트리에 전부 올라가고 ID가 겹치지 않는다', () => {
    const ids = createBuiltinRegistry()
      .list()
      .map((ex) => ex.id);
    expect(ids).toEqual(builtinExtractors.map((ex) => ex.id).sort());
  });

  it('내장 fixture 전부에서 determinism check를 통과한다', async () => {
    const reports = await fixtureDeterminism(builtinExtractors);
    const failed = reports.flatMap((r) => r.results.filter((x) => !x.ok));
    expect(failed).toEqual([]);
    for (const r of reports) expect(r.report.ran.length).toBe(1);
  });
});
