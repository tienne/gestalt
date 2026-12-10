import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintOnboarding, onboardingErrors } from '#viewer/onboarding/lint.js';
import { renderOnboardingHtml } from '#viewer/onboarding/render.js';
import { onboardingSchema, type Onboarding } from '#viewer/onboarding/schema.js';
import { describe, expect, it } from 'vitest';

// 성격이 다른 지어낸 레포 넷. 틀은 같고 기능 수와 그림, 예시만 달라야 한다
const FIXTURE_DIR = join(import.meta.dirname, 'fixtures');
const NAMES = ['library', 'plugin', 'web-app', 'cli-monorepo'] as const;
const SOURCE_DIR = join(import.meta.dirname, '../../../src/onboarding');

const load = (name: string): Onboarding =>
  onboardingSchema.parse(JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf8')));
const fixtures = NAMES.map((name) => ({ name, ir: load(name) }));

const catalogIds = (ir: Onboarding): string[] => {
  const all = [
    ir.questions.what,
    ir.questions.principle,
    ir.questions.why,
    ir.questions.start,
    ...ir.features.flatMap((f) => f.stages),
  ];
  return [...new Set(all.flatMap((x) => (x.visual ? [x.visual.catalogId] : [])))].sort();
};

/** 레포마다 달라지는 글과 그림을 걷어낸 화면 뼈대. 장면 순서와 기능마다 단계 순서 */
const frame = (html: string) => ({
  scenes: [...html.matchAll(/<section id="([a-z]+)"/g)].map((m) => m[1]),
  stages: new Set(
    html
      .split('<article ')
      .slice(1)
      .map((a) => [...a.matchAll(/data-stage="([a-z]+)"/g)].map((m) => m[1]).join(',')),
  ),
});

describe('레포 성격별 fixture', () => {
  it('fixture 폴더에 네 개가 다 있다', () => {
    const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json'));
    expect(files.sort()).toEqual(NAMES.map((n) => `${n}.json`).sort());
  });

  it.each(fixtures)('$name은 lint 오류가 없다', ({ ir }) => {
    expect(onboardingErrors(lintOnboarding(ir))).toEqual([]);
  });

  it('네 레포 모두 장면 순서와 기능 단계 틀이 같다', () => {
    const frames = fixtures.map(({ ir }) => frame(renderOnboardingHtml(ir)));
    for (const f of frames) expect(f).toEqual(frames[0]);
    expect([...frames[0]!.stages]).toEqual(['flow,example,why,more']);
  });

  it('기능 수와 그림 종류는 레포마다 다르다', () => {
    const counts = fixtures.map(({ ir }) => ir.features.length);
    expect(new Set(counts).size).toBe(fixtures.length);
    const sets = fixtures.map(({ ir }) => catalogIds(ir).join(','));
    expect(new Set(sets).size).toBe(fixtures.length);
  });

  it('렌더러 코드에 fixture 레포 이름이 없다', () => {
    const source = readdirSync(SOURCE_DIR)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => readFileSync(join(SOURCE_DIR, f), 'utf8'))
      .join('\n');
    for (const { ir } of fixtures) {
      expect(source).not.toContain(ir.repo.name);
      for (const f of ir.features) expect(source).not.toContain(f.name);
    }
  });
});
