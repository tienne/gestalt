import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GENERATED,
  formatInfo,
  main,
  normalizePath,
  whichGenerated,
} from '../../scripts/which-generated.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const which = (path: string) => whichGenerated(path, ROOT, ROOT);

describe('whichGenerated', () => {
  it('agents/ 아래 파일은 원본 AGENT.md와 pnpm build:agents를 알려준다', () => {
    const info = which('agents/code-review-writer.md');
    expect(info).toMatchObject({
      generated: true,
      sources: ['plugin/role-agents/code-review-writer/AGENT.md'],
      command: 'pnpm build:agents',
    });
    expect(info.part).toBeUndefined();
    expect(formatInfo(info, ROOT)).toContain(
      '원본: plugin/role-agents/code-review-writer/AGENT.md',
    );
    expect(formatInfo(info, ROOT)).toContain('다시 뽑는 명령: pnpm build:agents');
  });

  it('레포의 agents/ 파일마다 원본이 있다', () => {
    for (const file of readdirSync(join(ROOT, 'agents')).filter((f) => f.endsWith('.md'))) {
      const [source] = which(`agents/${file}`).sources;
      expect(source, file).toMatch(/^plugin\/(?:review-agents|role-agents|agents)\/.+\/AGENT\.md$/);
    }
  });

  it('proactive-routing.md는 스킬 표만 생성물이고 pnpm build:routing을 알려준다', () => {
    const info = which('plugin/skills/_shared/proactive-routing.md');
    expect(info).toMatchObject({ generated: true, command: 'pnpm build:routing' });
    expect(info.part).toContain('skill-routing:start');
    const doc = readFileSync(join(ROOT, 'plugin/skills/_shared/proactive-routing.md'), 'utf8');
    expect(doc).toContain('<!-- skill-routing:start -->');
    expect(doc).toContain('<!-- skill-routing:end -->');
    expect(formatInfo(info, ROOT)).toContain('일부가 생성물이다');
  });

  it('dist/plugin은 plugin/ 원본을 가리킨다', () => {
    expect(which('dist/plugin/skills/review/SKILL.md').sources).toEqual([
      'plugin/skills/review/SKILL.md',
    ]);
  });

  it('생성물이 아닌 경로는 아니라고 알려준다', () => {
    for (const path of ['src/cli/index.ts', 'plugin/skills/review/SKILL.md', 'CLAUDE.md']) {
      const info = which(path);
      expect(info.generated, path).toBe(false);
      expect(formatInfo(info, ROOT)).toBe(`${path}: 생성물이 아니다. 이 파일을 직접 고친다`);
    }
  });

  it('원본이 없는 agents/ 파일은 다시 뽑으면 지워진다고 알려준다', () => {
    const info = which('agents/no-such-agent.md');
    expect(info.sources).toEqual([]);
    expect(formatInfo(info, ROOT)).toContain('원본: 없다');
  });
});

describe('normalizePath', () => {
  it('부른 자리 기준 상대 경로와 절대 경로를 레포 기준으로 바꾼다', () => {
    expect(normalizePath('../agents/a.md', ROOT, join(ROOT, 'plugin'))).toBe('agents/a.md');
    expect(normalizePath(join(ROOT, 'agents/a.md'), ROOT, '/')).toBe('agents/a.md');
    expect(normalizePath('./agents/a.md', ROOT, ROOT)).toBe('agents/a.md');
  });
});

describe('표', () => {
  it('다시 뽑는 명령은 package.json에 있는 스크립트다', () => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    for (const rule of GENERATED) {
      const name = rule.command.replace(/^pnpm /, '');
      expect(scripts[name], rule.command).toBeDefined();
    }
  });

  it('경로가 없으면 사용법을 내고 1로 끝난다', () => {
    expect(main([], ROOT, ROOT)).toBe(1);
  });
});
