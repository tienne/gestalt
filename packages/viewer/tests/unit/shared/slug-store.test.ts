import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DigestStore, TEMPLATES_DIR_NAME } from '#viewer/digest/store.js';
import { SLUG_PATTERN as DIGEST_SLUG_PATTERN } from '#viewer/digest/schema-base.js';
import { PrdViewStore } from '#viewer/digest/prd-store.js';
import { OnboardingStore } from '#viewer/onboarding/store.js';
import { ResearchStore, SLUG_PATTERN as RESEARCH_SLUG_PATTERN } from '#viewer/research/store.js';
import { isValidSlug, SLUG_PATTERN } from '#viewer/shared/slug.js';
import { lstatOrNull } from '#viewer/shared/slug-store.js';

const tmpDirs: string[] = [];

function tmpRepo(): string {
  const dir = resolve('.gestalt-test', `slug-store-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('slug 규칙', () => {
  it('digest와 research가 같은 패턴을 다시 내보낸다', () => {
    expect(DIGEST_SLUG_PATTERN).toBe(SLUG_PATTERN);
    expect(RESEARCH_SLUG_PATTERN).toBe(SLUG_PATTERN);
  });

  it.each([
    ['abc-1', true],
    ['a'.repeat(64), true],
    ['a'.repeat(65), false],
    ['-abc', false],
    ['Abc', false],
    ['a b', false],
    ['../x', false],
    ['', false],
  ])('%s → %s', (slug, ok) => {
    expect(isValidSlug(slug)).toBe(ok);
  });

  it('undefined는 거절한다', () => {
    expect(isValidSlug(undefined)).toBe(false);
  });
});

describe('SlugDirStore를 쓰는 저장소', () => {
  it('저장소마다 .gestalt 아래 자기 폴더에 slug 폴더를 둔다', () => {
    const repo = tmpRepo();
    expect(new ResearchStore(repo).jsonPath('x')).toBe(
      join(repo, '.gestalt', 'research', 'x', 'research.json'),
    );
    expect(new DigestStore(repo).digestPath('x')).toBe(
      join(repo, '.gestalt', 'digest', 'x', 'digest.json'),
    );
    expect(new PrdViewStore(repo).jsonPath('x')).toBe(
      join(repo, '.gestalt', 'prd-view', 'x', 'prd-view.json'),
    );
    expect(new OnboardingStore(repo).htmlPath('x')).toBe(
      join(repo, '.gestalt', 'onboarding', 'x', 'index.html'),
    );
  });

  it('상대 경로 repoRoot도 절대 경로 root로 푼다', () => {
    expect(new ResearchStore('rel-repo').root).toBe(resolve('rel-repo', '.gestalt', 'research'));
  });

  it('패턴에 안 맞는 slug는 모든 저장소가 거절한다', () => {
    const repo = tmpRepo();
    for (const store of [
      new ResearchStore(repo),
      new DigestStore(repo),
      new PrdViewStore(repo),
      new OnboardingStore(repo),
    ]) {
      expect(() => store.dir('../x')).toThrow('slug가 올바르지 않다');
    }
  });

  it('templates 폴더 이름은 digest만 거절한다', () => {
    const repo = tmpRepo();
    expect(() => new DigestStore(repo).dir(TEMPLATES_DIR_NAME)).toThrow('slug가 올바르지 않다');
    expect(new ResearchStore(repo).dir(TEMPLATES_DIR_NAME)).toBe(
      join(repo, '.gestalt', 'research', TEMPLATES_DIR_NAME),
    );
  });

  it('텍스트 쓰기는 slug 폴더를 만들고 쓴 경로를 돌려준다', () => {
    const repo = tmpRepo();
    const path = new ResearchStore(repo).saveFile('x', 'figma-plan.json', '{}');
    expect(path).toBe(join(repo, '.gestalt', 'research', 'x', 'figma-plan.json'));
    expect(readFileSync(path, 'utf-8')).toBe('{}');
  });

  it('저장 메서드도 잘못된 slug를 거절하고 아무것도 안 쓴다', () => {
    const repo = tmpRepo();
    const store = new ResearchStore(repo);
    expect(() => store.saveFile('../x', 'a.json', '{}')).toThrow('slug가 올바르지 않다');
    expect(() => store.saveHtml('../x', 'private', '<p/>')).toThrow('slug가 올바르지 않다');
    expect(existsSync(join(repo, '.gestalt'))).toBe(false);
  });
});

describe('lstatOrNull', () => {
  it('없는 경로는 null, 대상이 없는 링크는 링크로 본다', () => {
    const repo = tmpRepo();
    expect(lstatOrNull(join(repo, 'none'))).toBeNull();
    symlinkSync(join(repo, 'none'), join(repo, 'dangling'));
    expect(lstatOrNull(join(repo, 'dangling'))?.isSymbolicLink()).toBe(true);
  });
});
