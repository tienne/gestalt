import { lstatSync, mkdirSync, writeFileSync, type Stats } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { isValidSlug } from './slug.js';

/**
 * `<repoRoot>/.gestalt/<name>/<slug>/`에 결과를 두는 저장소의 공통부.
 * slug를 더 좁게 받는 저장소는 acceptsSlug를 덮는다
 */
export abstract class SlugDirStore {
  readonly root: string;

  constructor(repoRoot: string, name: string) {
    this.root = join(resolve(repoRoot), '.gestalt', name);
  }

  protected acceptsSlug(slug: string): boolean {
    return isValidSlug(slug);
  }

  /** slug는 경로 조각이라 패턴을 통과한 것만 받는다 */
  dir(slug: string): string {
    if (!this.acceptsSlug(slug)) throw new Error(`slug가 올바르지 않다: ${slug}`);
    return join(this.root, slug);
  }

  protected fileIn(slug: string, name: string): string {
    return join(this.dir(slug), name);
  }

  protected writeJson(path: string, value: unknown): string {
    writeJsonAtomic(path, value);
    return path;
  }

  protected writeText(slug: string, path: string, content: string): string {
    mkdirSync(this.dir(slug), { recursive: true });
    writeFileSync(path, content, 'utf-8');
    return path;
  }
}

// existsSync는 링크를 따라가서 대상이 없는 링크를 못 본다
export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}
