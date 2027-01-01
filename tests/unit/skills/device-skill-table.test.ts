import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(path), 'utf-8');

const skill = read('plugin/skills/device/SKILL.md');
const tools = read('plugin/skills/device/references/tools.md');

function section(doc: string, heading: string): string {
  const start = doc.indexOf(`\n${heading}`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const body = doc.slice(start + 1);
  const end = body.indexOf('\n## ');
  return end === -1 ? body : body.slice(0, end);
}

function toolRows(): string[][] {
  return section(skill, '## Step 2')
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .slice(1)
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

describe('device 스킬의 도구 선택표', () => {
  it('끝난 단계의 줄은 새 명령이고 qa 줄과 idb 절은 그대로다', () => {
    expect(toolRows()).toEqual([
      ['research, check', 'iOS', '실기기 iOS 27 이상', '`gestalt device`. 안 되면 `iph`'],
      [
        'research, check',
        'iOS',
        '실기기 iOS 26 이하',
        '`gestalt device`. 안 되면 mobile-mcp, 서명이 안 되면 iPhone 미러링과 화면 조작',
      ],
      ['research, check', 'Android', '실기기나 에뮬레이터', '`gestalt device`'],
      ['check', 'iOS', '시뮬레이터', '`gestalt device`'],
      ['qa', 'iOS', '시뮬레이터', 'idb. 흐름을 파일로 남길 거면 Maestro'],
      ['qa', 'Android', '에뮬레이터', 'Maestro'],
    ]);
    expect(section(tools, '## gestalt device')).toContain('ges_device');

    const idb = section(tools, '## idb');
    for (const command of ['idb connect', 'idb screenshot', 'idb ui tap', 'idb ui swipe']) {
      expect(idb, command).toContain(command);
    }
  });

  it('도구 표의 CLI 명령이 모두 실제 하위 명령이다', () => {
    const cli = read('src/cli/index.ts');
    const documented = [...section(tools, '## gestalt device').matchAll(/`gestalt device (\w+)/g)];
    const names = new Set(documented.map((match) => match[1]!));
    expect(names.size).toBe(12);
    for (const name of names)
      expect(cli, name).toMatch(new RegExp(`deviceCommand\\(\\s*'${name}[ ']`));
  });

  it('iOS 실기기에서 확인한 범위와 애플 계정에 남는 것을 적는다', () => {
    const tools = section(skill, '## Step 2');
    expect(tools).toContain('USB로 아이패드(iOS 26.0.1)와 아이폰(iOS 27.0.1) 각 한 대');
    expect(tools).toContain('Wi-Fi 연결은 지원하지 않는다');
    const setup = section(skill, '## Step 3');
    expect(setup).toContain('Xcode가 그 기기를 개발 팀에 등록하고 러너의 앱 ID를 만든다');
    expect(setup).toContain('승인받을 때 이 사실을 맨 먼저 보여준다');
  });

  it('시킨 확정과 시키지 않은 확정을 나누고 도구가 막지 않는다고 적는다', () => {
    const rules = section(skill, '## 안전 규칙');
    expect(rules).toContain('사용자가 시킨 결제나 삭제는 다시 묻지 않고 진행한다');
    expect(rules).toContain('시키지 않은 결제, 예약 확정, 삭제, 게시는 누르지 않고 멈춘다');
    expect(rules).toContain('도구는 막아 주지 않는다');
    expect(rules).toContain('이 규칙은 Android와 iOS, 어떤 도구에나 똑같이 적용한다');
  });

  it('사용 문서가 있다', () => {
    expect(existsSync(resolve('docs/device.md'))).toBe(true);
  });
});
