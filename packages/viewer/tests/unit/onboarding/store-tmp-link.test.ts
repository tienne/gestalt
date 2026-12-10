import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  randomUUID: () => 'fixed-uuid',
}));

const { OnboardingStore } = await import('#viewer/onboarding/store.js');

describe('OnboardingStore 임시 파일', () => {
  const root = join('.gestalt-test', `onboarding-tmp-link-${process.pid}-${Date.now()}`);
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('임시 파일 자리에 미리 만든 링크가 있으면 따라가지 않고 실패한다', () => {
    const store = new OnboardingStore(root);
    mkdirSync(store.dir('s'), { recursive: true });
    const victim = join(store.dir('s'), 'victim.txt');
    writeFileSync(victim, 'original');
    symlinkSync('victim.txt', `${store.htmlPath('s')}.${process.pid}.fixed-uuid.tmp`);

    expect(() => store.write('s', {}, '<p>x</p>')).toThrow(/EEXIST/);
    expect(readFileSync(victim, 'utf8')).toBe('original');
  });
});
