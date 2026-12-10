import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';

const PATH = resolve('plugin/skills/onboarding/SKILL.md');
const raw = readFileSync(PATH, 'utf-8');
const skill = parseSkillMd(raw, PATH);

function section(heading: string): string {
  const lines = skill.body.split('\n');
  const start = lines.indexOf(`## ${heading}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

describe('onboarding 스킬 브라우저 열기', () => {
  const open = section('브라우저 열기');

  it('독자 값을 htmlUrl 뒤에 붙인다', () => {
    expect(open).toContain('`htmlUrl`');
    expect(open).toContain('?reader=nontech');
  });

  // 경로에 #, ?, %가 있으면 file://<htmlPath>로 만든 주소가 다른 파일을 가리킨다
  it('htmlPath에 file://를 이어 붙인 주소로 열지 않는다', () => {
    expect(skill.body).not.toMatch(/file:\/\/<htmlPath>\?reader=/);
  });

  it('htmlUrl이 없는 옛 서버에서는 htmlPath를 열고 토글을 안내한다', () => {
    expect(open).toContain('옛 서버');
    expect(open).toContain('토글');
  });
});
