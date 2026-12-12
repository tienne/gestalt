import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BROWSER_TOOLS, loadConfig } from '#core/core/config.js';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');
const doc = read('plugin/skills/_shared/browser-choice.md');

describe('브라우저 도구 고르기 공용 문서', () => {
  it('기본 순서 표가 설정 기본값과 같다', () => {
    const { browser } = loadConfig({}, { skipDotEnv: true, skipGestaltJson: true });
    for (const purpose of ['capture', 'upload', 'record'] as const) {
      expect(doc).toContain(`| \`${purpose}\` |`);
      const row = doc.split('\n').find((l) => l.startsWith(`| \`${purpose}\` |`))!;
      expect(row.trimEnd().endsWith(`| ${browser[purpose].join(', ')} |`), row).toBe(true);
    }
  });

  it('설정이 받는 도구 이름마다 할 수 있는 일을 적는다', () => {
    for (const tool of BROWSER_TOOLS) {
      expect(doc).toContain(`| \`${tool}\` |`);
    }
  });

  it('직접 해 본 orca는 올리기와 녹화가 되고 확인 안 된 칸은 건너뛴다', () => {
    const row = doc.split('\n').find((l) => l.startsWith('| `orca` |'))!;
    expect(row).toContain('됨 (`orca upload`)');
    expect(row).toContain('됨 (`record start`)');
    expect(doc).toContain('`확인 안 됨` 칸은 `안 됨`으로 보고 건너뛴다');
  });

  it('순서는 ges_status에서 읽고 비교할 두 장은 같은 도구로 찍는다', () => {
    expect(doc).toContain('`ges_status` 응답의 `browser`');
    expect(doc).toContain('비교할 두 장은 같은 도구로 찍는다');
    expect(doc).toContain('~/.gestalt/browser.json');
  });

  it('로그인 화면에서 멈추되 부르는 스킬이 정한 경로가 있으면 그 경로를 따른다', () => {
    expect(doc).toContain('로그인 화면이 뜨면 멈추고 사람에게 로그인을 부탁한다');
    expect(doc).toContain('부르는 스킬이 로그인 세션이 없을 때 갈 경로를 정해 뒀으면');
    expect(doc).toContain('자격 증명은 어느 경우든 대신 입력하지 않는다');
  });

  it('브라우저를 다루는 스킬은 순서를 직접 적지 않고 이 문서를 가리킨다', () => {
    const callers: Record<string, string[]> = {
      'plugin/skills/pr/SKILL.md': ['`capture` 순서', '`record` 순서', '`upload` 순서'],
      'plugin/skills/_shared/before-screenshot.md': ['`capture` 순서'],
      'plugin/skills/research/SKILL.md': ['`capture` 순서'],
      'plugin/skills/review/references/visual-review.md': [
        '`capture` 순서',
        '`record` 순서',
        '`upload` 순서',
      ],
    };
    for (const [file, purposes] of Object.entries(callers)) {
      const text = read(file);
      expect(text, file).toContain('browser-choice.md');
      for (const purpose of purposes) expect(text, `${file} ${purpose}`).toContain(purpose);
      expect(text, file).not.toMatch(/순서로 고른다\(aside|순서로 고릅니다\(aside|기본은 aside/);
    }
  });
});
