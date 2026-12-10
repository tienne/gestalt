import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, writeFileSync, type Stats } from 'node:fs';
import { join, resolve } from 'node:path';
import { SLUG_PATTERN } from '../digest/schema-base.js';

export const isValidOnboardingSlug = (slug: string | undefined): slug is string =>
  typeof slug === 'string' && SLUG_PATTERN.test(slug);

export type OnboardingWriteResult =
  | { ok: true; jsonPath: string; htmlPath: string }
  | { ok: false; code: 'INVALID_SLUG' | 'UNSAFE_PATH'; message: string };

/**
 * 결과는 `<repoRoot>/.gestalt/onboarding/<slug>/`에 `onboarding.json`과 `index.html`로 둔다.
 * 사용자가 고른 폴더에 쓰는 길은 두지 않는다. 남의 index.html을 덮을 일이 없게 자리를 하나로 묶었다
 */
export class OnboardingStore {
  readonly root: string;

  constructor(repoRoot: string) {
    this.root = join(resolve(repoRoot), '.gestalt', 'onboarding');
  }

  dir(slug: string): string {
    if (!isValidOnboardingSlug(slug)) throw new Error(`slug가 올바르지 않다: ${slug}`);
    return join(this.root, slug);
  }

  jsonPath(slug: string): string {
    return join(this.dir(slug), 'onboarding.json');
  }

  htmlPath(slug: string): string {
    return join(this.dir(slug), 'index.html');
  }

  /** IR과 HTML을 같이 쓴다. 폴더나 파일이 심볼릭 링크면 링크 대상에 쓰게 되니 거절한다 */
  write(slug: string, ir: unknown, html: string): OnboardingWriteResult {
    if (!isValidOnboardingSlug(slug)) {
      return { ok: false, code: 'INVALID_SLUG', message: `slug가 올바르지 않다: ${slug}` };
    }
    const dir = this.dir(slug);
    for (const p of [join(this.root, '..'), this.root, dir]) {
      const st = lstatOrNull(p);
      if (st?.isSymbolicLink() || (st && !st.isDirectory())) {
        return { ok: false, code: 'UNSAFE_PATH', message: `폴더가 아니거나 심볼릭 링크다: ${p}` };
      }
    }
    mkdirSync(dir, { recursive: true });
    const jsonPath = this.jsonPath(slug);
    const htmlPath = this.htmlPath(slug);
    for (const p of [jsonPath, htmlPath]) {
      const st = lstatOrNull(p);
      if (st && (st.isSymbolicLink() || !st.isFile())) {
        return { ok: false, code: 'UNSAFE_PATH', message: `파일이 아니거나 심볼릭 링크다: ${p}` };
      }
    }
    writeAtomic(jsonPath, `${JSON.stringify(ir, null, 2)}\n`);
    writeAtomic(htmlPath, html);
    return { ok: true, jsonPath, htmlPath };
  }
}

function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, path);
}

// existsSync는 링크를 따라가서 대상이 없는 링크를 못 본다
function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}
