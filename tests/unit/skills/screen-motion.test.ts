import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadSkillBody } from '../../helpers/skill-section.js';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');

const judge = read('plugin/skills/_shared/screen-change.md');
const pr = read('plugin/skills/pr/SKILL.md');
const ship = loadSkillBody('plugin/skills/ship/SKILL.md', read);
const deviceTools = read('plugin/skills/device/references/tools.md');

function between(doc: string, heading: string, nextHeading: RegExp): string {
  const start = doc.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + heading.length);
  const m = rest.match(nextHeading);
  return heading + (m?.index === undefined ? rest : rest.slice(0, m.index));
}

const motionPair = between(judge, '### 움직임 쌍', /\n## /);
const fallback = between(judge, '## 대체 규칙', /\n## /);
const recording = between(pr, '#### 움직임 녹화', /\n#{2,4} /);

function motionExample(): Record<string, unknown> {
  const m = motionPair.match(/```json\n([\s\S]*?)```/);
  expect(m, '움직임 쌍 JSON 예시').not.toBeNull();
  return JSON.parse(m![1]!) as Record<string, unknown>;
}

describe('manifest 움직임 쌍 형식', () => {
  it('예시가 kind motion과 플랫폼, 조작 순서, 클립 길이를 담는다', () => {
    const pair = motionExample();
    expect(pair.kind).toBe('motion');
    expect(['web', 'ios']).toContain(pair.platform);
    expect(Array.isArray(pair.steps)).toBe(true);
    expect(typeof pair.durationSec).toBe('number');
    expect(pair).toHaveProperty('fallback');
  });

  it('예시의 단계는 표에 정의한 action만 쓴다', () => {
    const actions = [...motionPair.matchAll(/^ {2}\| `(\w+)` \|/gm)]
      .map((m) => m[1])
      .filter((name) => name !== 'action');
    expect(actions.sort()).toEqual(['reload', 'scroll', 'tap', 'wait']);
    const steps = motionExample().steps as Array<{ action: string }>;
    for (const step of steps) expect(actions, JSON.stringify(step)).toContain(step.action);
  });

  it('kind가 없으면 정지 이미지 쌍으로 읽어 움직임 없는 manifest가 그대로 읽힌다', () => {
    expect(motionPair).toContain('`kind`가 없으면 정지 이미지 쌍으로 읽는다');
  });

  it('수정 전과 수정 후 녹화가 같은 steps를 고치지 않고 돌린다', () => {
    expect(motionPair).toContain('같은 `steps`를 고치지 않고 그대로 읽어 돌린다');
    expect(motionPair).toContain('사람에게 검토를 받지 않는다');
  });
});

describe('대체 규칙', () => {
  it('webp → 이미지 → PR 그대로 순서로 물러나고 사람에게 묻지 않는다', () => {
    expect(fallback).toContain('webp → 이미지 → PR 그대로');
    expect(fallback).toContain('사람에게 묻지 않는다');
  });

  it('스펙이 정한 실패 자리를 전부 적는다', () => {
    for (const reason of [
      'base 기동 실패',
      'base 기동 5분 초과',
      '녹화 도구 없음',
      'webp 10MB 초과',
      '조작 실패',
      '사전 영상 불일치',
      '화면 못 띄움',
      '웹뷰 연결 수단 없음',
    ]) {
      expect(fallback, reason).toContain(`\`${reason}`);
    }
  });

  it('대체 이미지는 움직임 변경이 보이는 순간을 찍는다', () => {
    expect(fallback).toContain('움직임 변경이 보이는 순간');
    expect(fallback).toContain('기계적으로 찍지 않는다');
  });

  it('대체된 행은 기본 unverified이고 정지 이미지로 unchanged를 내지 않는다', () => {
    expect(fallback).toContain('대체된 행의 판정은 기본이 `unverified`다');
    expect(fallback).toContain('`unchanged`를 내지는 않는다');
  });
});

describe('pr 스킬의 움직임 녹화', () => {
  it('base 워크트리 기동에 5분 제한을 두고 끝나면 지운다', () => {
    expect(recording).toContain('git worktree add');
    expect(recording).toContain('**5분**');
    expect(recording).toContain('git worktree remove --force');
    expect(recording).toContain('git worktree prune');
  });

  it('웹 녹화는 chrome-devtools screencast로 한다', () => {
    expect(recording).toContain('screencast_start');
    expect(recording).toContain('screencast_stop');
  });

  it('screencast는 filePath 없이 시작해 끝난 뒤 shotTmp로 옮긴다', () => {
    const web = between(recording, '**4. 웹 녹화.**', /\n\*\*iOS /);
    expect(web).toContain('`filePath` 없이');
    expect(web).toContain('`mv`로 `"$shotTmp/<label>-before.mp4"`');
  });

  it('webp는 움직임이 시작된 자리부터 자르고 길이는 프레임 시간을 더해 본다', () => {
    const convert = between(recording, '**5. webp 변환.**', /\n\*\*6\. /);
    expect(convert).toContain('$motionStartSec');
    expect(convert).not.toContain('-ss 0 ');
    expect(convert).toContain("awk 'NR>5 { s += $7 } END { print s }'");
    expect(convert).toContain('프레임 수를 fps로 나누면 안 됩니다');
  });

  it('base가 안 뜨는 흔한 자리(대화형 명령, 첫 로드 빈 화면, 실험 플래그)를 다룬다', () => {
    expect(recording).toContain('첫 로드');
    expect(recording).toContain('`화면 못 띄움: <이유>`');
  });

  it('녹화본은 libwebp_anim으로 바꾸고 10MB를 넘으면 대체한다', () => {
    expect(recording).toContain('libwebp_anim');
    expect(recording).toContain('10485760');
  });

  it('사전 영상이 조작 순서와 다르면 base를 띄우지 않고 이미지로 대체한다', () => {
    expect(pr).toContain('사전 영상 불일치');
  });

  it('4번 질문에 움직임 후보 줄과 영상 빼기 선택지가 있다', () => {
    const q = pr.slice(pr.indexOf('4. 화면이 바뀔 수 있는 파일이 있어요'));
    const block = q.slice(0, q.indexOf('```'));
    expect(block).toContain('[움직임]');
    expect(block).toMatch(/^ {3}- 영상 빼기:/m);
  });

  it('움직임 행도 같은 전후 표에 넣고 표식을 새로 만들지 않는다', () => {
    expect(judge).toContain('움직임용 절이나 표식을 따로 만들지 않는다');
    expect(pr.match(/<!-- gestalt:screenshots -->/g)?.length).toBeGreaterThan(0);
    expect(pr).not.toMatch(/<!-- gestalt:(motion|video)/);
  });
});

describe('pr 스킬의 iOS 시뮬레이터 녹화', () => {
  const ios = between(recording, '**iOS 시뮬레이터 녹화.**', /\n\*\*5\. /);

  it('웹 녹화와 같은 움직임 녹화 절 안에 나란히 있다', () => {
    expect(recording.indexOf('**4. 웹 녹화.**')).toBeLessThan(
      recording.indexOf('**iOS 시뮬레이터 녹화.**'),
    );
    expect(recording.indexOf('**iOS 시뮬레이터 녹화.**')).toBeLessThan(
      recording.indexOf('**5. webp 변환.**'),
    );
  });

  it('device 스킬 표의 도구가 녹화를 못 해서 idb로 설치해 띄운 뒤 녹화한다', () => {
    expect(ios).toContain('../device/SKILL.md#step-2--도구-고르기');
    expect(ios).toContain(
      '`check` 줄이 맞지만 그 줄의 `gestalt device`는 녹화를 못 합니다. 그래서 녹화는 idb로 합니다',
    );
    expect(ios).toContain('../device/references/tools.md#idb-check와-qa-ios-시뮬레이터');
    expect(ios).not.toMatch(/mobile[-_]/);
    for (const cmd of [
      'idb list-targets',
      'idb connect "$udid"',
      'idb install "$app"',
      'idb launch "<app.bundleId>"',
      'idb video "$shotTmp/<label>-before.mp4" &',
      'kill -INT "$videoPid"',
      'idb disconnect "$udid"',
    ]) {
      expect(ios, cmd).toContain(cmd);
    }
  });

  it('device 스킬의 idb 표에 녹화에 쓰는 명령이 다 있다', () => {
    const idb = between(deviceTools, '## idb', /\n## /);
    for (const cmd of ['idb connect', 'idb ui swipe', 'idb terminate', 'idb video', 'kill -INT']) {
      expect(idb, cmd).toContain(cmd);
    }
  });

  it('steps의 네 action을 iOS 도구 호출로 옮기는 표가 있다', () => {
    const rows = new Map(
      [...ios.matchAll(/^ {3}\| `(\w+)` \| (.+) \|$/gm)]
        .filter((m) => m[1] !== 'action')
        .map((m) => [m[1]!, m[2]!] as const),
    );
    expect([...rows.keys()].sort()).toEqual(['reload', 'scroll', 'tap', 'wait']);
    expect(rows.get('scroll')).toContain('idb ui swipe');
    expect(rows.get('scroll')).toContain('`ms`');
    expect(rows.get('tap')).toContain('idb ui describe-all');
    expect(rows.get('tap')).toContain('idb ui tap');
    expect(rows.get('reload')).toContain('idb terminate');
    expect(rows.get('tap')).toContain('접근성 라벨');
    expect(ios).toContain('`조작 실패: <단계 번호와 이유>`');
  });

  it('base 코드로 xcodebuild 해 5분 제한을 두고 끝나면 빌드 결과물째 지운다', () => {
    expect(ios).toContain('xcodebuild');
    expect(ios).toContain('-derivedDataPath "$derived"');
    expect(ios).toContain('derived="$baseWt/');
    expect(ios).toContain('**5분**');
    expect(ios).toContain('`base 기동 5분 초과`');
    expect(ios).toContain('`base 기동 실패: <에러 한 줄>`');
    expect(ios).toContain('성공이든 실패든 위 3번 정리 절차로 base 워크트리를 지웁니다');
  });

  it('iOS 쌍 예시가 웹 쌍과 같은 키에 app을 더하고 url과 viewport를 뺀다', () => {
    const blocks = [...motionPair.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (m) => JSON.parse(m[1]!) as Record<string, unknown>,
    );
    const web = blocks.find((b) => b.platform === 'web');
    const iosPair = blocks.find((b) => b.platform === 'ios');
    expect(web, '웹 쌍 예시').toBeDefined();
    expect(iosPair, 'iOS 쌍 예시').toBeDefined();
    expect(web).not.toHaveProperty('app');
    const expected = Object.keys(web!)
      .filter((k) => k !== 'url' && k !== 'viewport')
      .concat('app')
      .sort();
    expect(Object.keys(iosPair!).sort()).toEqual(expected);
    const app = iosPair!.app as Record<string, unknown>;
    expect(Object.keys(app).sort()).toEqual(['bundleId', 'device', 'scheme', 'workspace']);
    expect(motionPair).toContain('`workspace` 대신 `project`');
    expect(motionPair).toContain('적힌 값을 고치지 않고 그대로 쓴다');
  });

  it('iOS 녹화가 manifest의 app 값으로 기기를 고르고 빌드해 띄운다', () => {
    expect(ios).toContain('이름이 `app.device`와 같은 iOS 시뮬레이터');
    expect(ios).toContain('-scheme "<app.scheme>"');
    expect(ios).toContain('`녹화 도구 없음: 시뮬레이터 <app.device>`');
  });

  it('idb가 없으면 녹화 도구 없음으로 대체한다', () => {
    expect(ios).toContain('`녹화 도구 없음: idb`');
  });

  it('웹뷰 화면은 앱을 빌드하지 않고 깔린 앱을 base 서버에 붙였다가 되돌린다', () => {
    expect(ios).toContain('앱 안 웹뷰 화면이고 그 웹 코드가 이 레포에 있으면');
    expect(ios).toContain('`app.webview.connect`');
    expect(ios).toContain('`웹뷰 연결 수단 없음`');
    expect(ios).toContain('바꾸기 전 상태로 되돌립니다');
    const blocks = [...motionPair.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (m) => JSON.parse(m[1]!) as Record<string, unknown>,
    );
    const webviewApp = blocks.find((b) => 'webview' in b);
    expect(webviewApp, '웹뷰 app 예시').toBeDefined();
    expect(webviewApp).not.toHaveProperty('workspace');
    expect(Object.keys(webviewApp!.webview as object).sort()).toEqual(['connect', 'url']);
  });

  it('녹화본은 웹과 같은 mp4 이름으로 남겨 같은 webp 변환을 탄다', () => {
    expect(ios).toContain('"$shotTmp/<label>-before.mp4"');
    expect(ios).toContain('아래 5번 webp 변환을 그대로 탑니다');
  });
});

describe('ship 연동', () => {
  it('ship 후보 줄의 움직임 표시가 pr과 같은 자리에 붙는다', () => {
    expect(pr).toMatch(/^ {3}후보: .+ \[움직임\]$/m);
    expect(ship).toMatch(/^ {3}후보: .+ \[움직임\]$/m);
  });

  it('정지 이미지를 찍으려고 base를 띄우지 않는 기존 규칙은 남아 있다', () => {
    expect(pr).toContain('정지 이미지를 찍으려고 서버를 대신 띄우지 않습니다');
    expect(ship).toContain('정지 이미지를 찍으려고 base를 체크아웃해 서버를 띄우지도 않는다');
  });
});
