import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assemble,
  insertEntry,
  main,
  parseFragment,
  readFragments,
} from '../../scripts/changelog-fragments.js';

const CHANGELOG = `# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0] - 2026-12-01

### Added

- 처음 항목이에요.
`;

const fragment = (section: string, body: string) => `---\nsection: ${section}\n---\n\n${body}\n`;

let root = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

function setup(files: Record<string, string>) {
  root = mkdtempSync(join(tmpdir(), 'changelog-d-'));
  mkdirSync(join(root, 'changelog.d'));
  writeFileSync(join(root, 'CHANGELOG.md'), CHANGELOG);
  writeFileSync(join(root, 'changelog.d', 'README.md'), '# 안내\n');
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, 'changelog.d', name), text);
  }
}

describe('parseFragment', () => {
  it('맞는 조각을 읽는다', () => {
    const { fragment: f, problems } = parseFragment(
      'a-b.md',
      fragment('Fixed', '- **고쳤어요.** 본문\n  - 세부'),
    );
    expect(problems).toEqual([]);
    expect(f).toEqual({ name: 'a-b.md', section: 'Fixed', body: '- **고쳤어요.** 본문\n  - 세부' });
  });

  it.each([
    ['머리가 없다', 'a.md', '- 항목\n', '머리'],
    ['모르는 절', 'a.md', fragment('Misc', '- 항목'), 'section은'],
    ['절이 없다', 'a.md', '---\npr: 1\n---\n- 항목\n', '모르는 키 pr'],
    ['본문이 비었다', 'a.md', fragment('Added', ''), '본문이 비었다'],
    ['제목을 썼다', 'a.md', fragment('Added', '- 항목\n### 더'), '제목(#)'],
    ['목록으로 안 연다', 'a.md', fragment('Added', '그냥 문장'), '목록 항목으로 시작'],
    ['목록 밖 줄', 'a.md', fragment('Added', '- 항목\n들여 쓰지 않은 줄'), '두 칸 들여'],
    ['파일 이름', 'A_B.md', fragment('Added', '- 항목'), '파일 이름은'],
    ['md가 아니다', 'a.txt', fragment('Added', '- 항목'), '파일 이름은'],
  ])('%s면 실패다', (_label, name, text, message) => {
    const { fragment: f, problems } = parseFragment(name, text);
    expect(f).toBeUndefined();
    expect(problems).toEqual(expect.arrayContaining([expect.stringContaining(message)]));
  });
});

describe('check', () => {
  it('README만 있으면 통과다', () => {
    setup({});
    expect(main(['check'], root)).toBe(0);
  });

  it('형식이 틀린 조각이 있으면 실패다', () => {
    setup({ 'bad.md': '- 머리 없는 조각\n' });
    expect(main(['check'], root)).toBe(1);
    expect(readFragments(root).problems).toHaveLength(1);
  });

  it('조각 자리에 디렉토리가 있으면 실패다', () => {
    setup({});
    mkdirSync(join(root, 'changelog.d', 'nested'));
    expect(readFragments(root).problems).toEqual([expect.stringContaining('디렉토리')]);
  });
});

describe('assemble', () => {
  it('조각을 절 순서대로 새 버전 항목에 합치고 조각을 지운다', () => {
    setup({
      'b-fix.md': fragment('Fixed', '- 고친 것'),
      'a-add.md': fragment('Added', '- 더한 것 A'),
      'c-add.md': fragment('Added', '- 더한 것 C\n  - 세부'),
      'd-left.md': fragment('남긴 것', '- 남긴 것'),
    });
    expect(main(['assemble', 'v0.2.0', '--date', '2026-12-10'], root)).toBe(0);

    const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    expect(text).toContain(
      [
        '## [0.2.0] - 2026-12-10',
        '',
        '### Added',
        '',
        '- 더한 것 A',
        '- 더한 것 C',
        '  - 세부',
        '',
        '### Fixed',
        '',
        '- 고친 것',
        '',
        '### 남긴 것',
        '',
        '- 남긴 것',
        '',
        '## [0.1.0] - 2026-12-01',
      ].join('\n'),
    );
    expect(text.indexOf('## [0.2.0]')).toBeLessThan(text.indexOf('## [0.1.0]'));
    for (const name of ['a-add.md', 'b-fix.md', 'c-add.md', 'd-left.md']) {
      expect(existsSync(join(root, 'changelog.d', name))).toBe(false);
    }
    expect(existsSync(join(root, 'changelog.d', 'README.md'))).toBe(true);
  });

  it('형식이 틀린 조각이 있으면 아무것도 안 바꾼다', () => {
    setup({ 'ok.md': fragment('Added', '- 좋은 조각'), 'bad.md': '- 머리 없음\n' });
    expect(() => assemble(root, '0.2.0', '2026-12-10')).toThrow('조각 형식이 틀렸다');
    expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toBe(CHANGELOG);
    expect(existsSync(join(root, 'changelog.d', 'ok.md'))).toBe(true);
  });

  it('합칠 조각이 없거나 같은 버전이 있으면 실패다', () => {
    setup({});
    expect(() => assemble(root, '0.2.0', '2026-12-10')).toThrow('합칠 조각이 없다');
    expect(() => insertEntry(CHANGELOG, '0.1.0', '## [0.1.0] - x\n')).toThrow('이미 있다');
  });

  it('버전과 날짜 꼴이 틀리면 실패다', () => {
    setup({ 'a.md': fragment('Added', '- 항목') });
    expect(() => assemble(root, 'next', '2026-12-10')).toThrow('버전 꼴');
    expect(() => assemble(root, '0.2.0', '12/10')).toThrow('YYYY-MM-DD');
  });
});
