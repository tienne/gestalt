import { describe, it, expect } from 'vitest';
import { SkillRegistry } from '#engine/skills/registry.js';
import { packagePath } from '#core/core/package-root.js';
import { fileURLToPath } from 'node:url';

const FIXTURE_SKILLS_DIR = fileURLToPath(new URL('../../fixtures/skills', import.meta.url));

describe('SkillRegistry', () => {
  it('loads skills from directory', () => {
    const registry = new SkillRegistry(FIXTURE_SKILLS_DIR);
    registry.loadAll();

    expect(registry.has('mock-skill')).toBe(true);
    expect(registry.getAll()).toHaveLength(1);
  });

  it('retrieves a skill by name', () => {
    const registry = new SkillRegistry(FIXTURE_SKILLS_DIR);
    registry.loadAll();

    const skill = registry.get('mock-skill');
    expect(skill).toBeDefined();
    expect(skill!.frontmatter.name).toBe('mock-skill');
  });

  it('returns undefined for unknown skill', () => {
    const registry = new SkillRegistry(FIXTURE_SKILLS_DIR);
    registry.loadAll();

    expect(registry.get('nonexistent')).toBeUndefined();
  });

  it('handles non-existent directory gracefully', () => {
    const registry = new SkillRegistry('/nonexistent/path');
    registry.loadAll();
    expect(registry.getAll()).toHaveLength(0);
  });

  // ─── presentation 스킬 (신규) ──────────────────────────────

  it('loads presentation skill from real skills/ directory', () => {
    const registry = new SkillRegistry(packagePath('plugin/skills'));
    registry.loadAll();

    expect(registry.has('presentation')).toBe(true);

    const skill = registry.get('presentation');
    expect(skill).toBeDefined();
    expect(skill!.frontmatter.name).toBe('presentation');
    expect(skill!.frontmatter.description).toBeTruthy();
    // 트리거로 발동 가능해야 한다
    expect(skill!.frontmatter.triggers.length).toBeGreaterThan(0);
    expect(skill!.frontmatter.triggers.some((t) => t.includes('발표자료'))).toBe(true);
  });
});
