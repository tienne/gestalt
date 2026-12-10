import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lintOnboarding } from '#viewer/onboarding/lint.js';
import { onboardingSchema } from '#viewer/onboarding/schema.js';
import { handleOnboardingPassthrough } from '../../../src/mcp/tools/onboarding-passthrough.js';
import type { OnboardingToolInput } from '../../../src/mcp/schemas.js';

type Json = Record<string, any>;

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function repo(): string {
  const d = resolve('.gestalt-test', `onboarding-pass-${randomUUID()}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}
const call = (root: string, input: Omit<OnboardingToolInput, 'repoRoot'>) =>
  handleOnboardingPassthrough({ ...input, repoRoot: root } as OnboardingToolInput, root) as Json;

const guideExample = (root: string): Json => call(root, { action: 'guide' }).example;

/** 세션이 Write로 쓰는 자리에 IR을 둔다 */
function writeStored(root: string, ir: Json): string {
  const dir = join(root, '.gestalt', 'onboarding', ir.slug);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'onboarding.json');
  writeFileSync(path, JSON.stringify(ir));
  return path;
}

describe('ges_onboarding', () => {
  it('guide는 그림 목록과 lint를 통과하는 예시를 준다', () => {
    const root = repo();
    const guide = call(root, { action: 'guide' });
    expect(guide.ok).toBe(true);
    expect(guide.featureStages).toEqual(['flow', 'example', 'why', 'more']);
    expect(guide.visuals.map((v: Json) => v.catalogId)).toContain('stepper');
    for (const v of guide.visuals) expect(v.name).not.toBe(v.catalogId);
    expect(lintOnboarding(onboardingSchema.parse(guide.example))).toEqual([]);
  });

  it('guide의 그림 예시는 전부 validate를 통과한다', () => {
    const root = repo();
    const guide = call(root, { action: 'guide' });
    for (const v of guide.visuals) {
      const ir = structuredClone(guide.example);
      ir.questions.why.visual = { catalogId: v.catalogId, data: v.example };
      writeStored(root, ir);
      const r = call(root, { action: 'validate', slug: ir.slug });
      expect({ id: v.catalogId, errors: r.errors }).toEqual({ id: v.catalogId, errors: [] });
    }
  });

  it('validate는 slug 저장본을 읽어 lint 결과를 돌려준다', () => {
    const root = repo();
    const ir = guideExample(root);
    ir.questions.why.evidence = ['missing'];
    writeStored(root, ir);
    const r = call(root, { action: 'validate', slug: ir.slug });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e: Json) => e.code)).toContain('EVIDENCE_REF_UNKNOWN');
  });

  it('스키마가 안 맞으면 경로를 붙여 돌려준다', () => {
    const root = repo();
    const ir = guideExample(root);
    delete ir.questions.what.head;
    writeStored(root, ir);
    const r = call(root, { action: 'validate', slug: ir.slug });
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: 'INVALID_ONBOARDING' });
    expect(r.errors.some((e: Json) => e.path.startsWith('questions.what.head'))).toBe(true);
  });

  it('slug도 irPath도 없으면 거절한다', () => {
    expect(call(repo(), { action: 'validate' }).errors[0].code).toBe('INVALID_SLUG');
  });

  it('slug와 IR의 slug가 다르면 거절한다', () => {
    const root = repo();
    const ir = guideExample(root);
    const irPath = join(root, 'ir.json');
    writeFileSync(irPath, JSON.stringify(ir));
    const r = call(root, { action: 'validate', slug: 'other', irPath });
    expect(r.errors[0].code).toBe('SLUG_MISMATCH');
  });

  it('render는 오류가 남아 있으면 아무것도 쓰지 않는다', () => {
    const root = repo();
    const ir = guideExample(root);
    delete ir.questions.what.visual;
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.errors[0].code).toBe('RENDER_BLOCKED');
    expect(r.lintErrors.map((e: Json) => e.code)).toContain('QUESTION_VISUAL_MISSING');
    expect(existsSync(join(root, '.gestalt', 'onboarding', ir.slug, 'index.html'))).toBe(false);
  });

  it('render는 .gestalt/onboarding/<slug>/index.html을 쓴다', () => {
    const root = repo();
    const ir = guideExample(root);
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.ok).toBe(true);
    expect(r.htmlPath).toBe(join(root, '.gestalt', 'onboarding', ir.slug, 'index.html'));
    expect(readFileSync(r.htmlPath, 'utf8')).toContain('data-tour-side="developer"');
  });

  it('irPath로 받은 IR은 저장소로 옮겨 다음엔 slug로 부를 수 있다', () => {
    const root = repo();
    const ir = guideExample(root);
    const irPath = join(root, 'elsewhere.json');
    writeFileSync(irPath, JSON.stringify(ir));
    const r = call(root, { action: 'render', irPath });
    expect(r.ok).toBe(true);
    expect(JSON.parse(readFileSync(r.jsonPath, 'utf8')).slug).toBe(ir.slug);
    expect(call(root, { action: 'render', slug: ir.slug }).ok).toBe(true);
  });
});
