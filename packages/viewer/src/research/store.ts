import { readJsonOrQuarantine } from '#core/core/json-file.js';
import { isValidSlug as isPatternSlug } from '../shared/slug.js';
import { SlugDirStore } from '../shared/slug-store.js';
import { parseResearch, type Research } from './schema.js';

export type ResearchAudience = 'private' | 'shared';

export { SLUG_PATTERN } from '../shared/slug.js';

export const isValidSlug = (slug: string): boolean => isPatternSlug(slug);

/**
 * 리서치 결과 저장소: `<repoRoot>/.gestalt/research/<slug>/`.
 * `.gestalt/`는 gitignore 대상이라 캡처와 근거 자료가 커밋에 딸려가지 않는다.
 */
export class ResearchStore extends SlugDirStore {
  constructor(repoRoot: string) {
    super(repoRoot, 'research');
  }

  capturesDir(slug: string): string {
    return this.fileIn(slug, 'captures');
  }

  jsonPath(slug: string): string {
    return this.fileIn(slug, 'research.json');
  }

  htmlPath(slug: string, audience: ResearchAudience): string {
    return this.fileIn(slug, audience === 'shared' ? 'research.shared.html' : 'research.html');
  }

  /** 없으면 null. 깨졌거나 스키마에 안 맞으면 `.corrupt-*`로 옮기고 null */
  load(slug: string): Research | null {
    const raw = readJsonOrQuarantine(this.jsonPath(slug), (v) => parseResearch(v).ok);
    if (raw === undefined) return null;
    const parsed = parseResearch(raw);
    return parsed.ok ? parsed.value : null;
  }

  save(research: Research): string {
    return this.writeJson(this.jsonPath(research.meta.slug), research);
  }

  saveHtml(slug: string, audience: ResearchAudience, html: string): string {
    return this.writeText(slug, this.htmlPath(slug, audience), html);
  }

  /** research 폴더 바로 아래에 파생 파일(figma-plan.json 등)을 쓴다 */
  saveFile(slug: string, name: string, content: string): string {
    return this.writeText(slug, this.fileIn(slug, name), content);
  }
}
