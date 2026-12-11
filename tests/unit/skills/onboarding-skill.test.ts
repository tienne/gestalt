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

  // Windows의 ShellExecute는 file 주소의 쿼리와 해시를 브라우저에 온전히 넘기지 않는다
  it('독자 값을 주소에 붙이지 않고 IR의 reader로 정한다', () => {
    expect(open).toContain('`htmlUrl`');
    expect(open).not.toMatch(/htmlUrl[^\n]*뒤에[^\n]*\?reader=nontech/);
    expect(open).toContain('IR의 `reader`');
    expect(section('전체 흐름')).toContain('최상위 `reader`에 넣는다');
  });

  it('WSL과 Windows에서 nontech를 골라도 토글을 누르라고 안내하지 않는다', () => {
    expect(open).not.toContain('토글');
  });

  // 경로에 #, ?, %가 있으면 file://<htmlPath>로 만든 주소가 다른 파일을 가리킨다
  it('htmlPath에 file://를 이어 붙인 주소로 열지 않는다', () => {
    expect(skill.body).not.toMatch(/file:\/\/<htmlPath>\?reader=/);
  });

  it('htmlUrl이 없는 옛 서버에서는 htmlPath를 연다', () => {
    expect(open).toContain('옛 서버');
    expect(open).toContain("`open '<htmlPath>'`");
  });

  it('주소와 경로를 셸에 넣는 인용 규칙은 그대로 둔다', () => {
    expect(open).toContain("주소 안의 `'`는 `'\\''`로 바꾼다");
    expect(open).toContain('경로에 `$`, 백틱, `"`, 줄바꿈이 있으면 명령을 부르지 않고');
    expect(open).toContain('Windows 행은 작은따옴표 대신 큰따옴표로 감싼다');
    expect(open).toContain("줄바꿈이나 `&`, `^`, `%`, `|`, `<`, `>`, `'`가 있으면");
  });

  it('render 응답에 reader가 없는 옛 서버면 저장된 IR로 독자를 확인한다', () => {
    const flow = section('전체 흐름');
    expect(flow).toContain('응답의 `reader`');
    expect(flow).toMatch(/`reader`가 없으면 `Read`로 `jsonPath`/);
  });
});
