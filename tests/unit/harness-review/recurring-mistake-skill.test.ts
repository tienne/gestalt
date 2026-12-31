import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeBlockContainingIn, loadSkillBody, section } from '../../helpers/skill-section.js';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const flat = (text: string): string => text.replace(/\s+/g, ' ');

const skill = read('plugin/skills/recurring-mistake/SKILL.md');
const shared = read('plugin/skills/_shared/recurring-review.md');
const review = loadSkillBody('plugin/skills/review/SKILL.md', read);
const ship = loadSkillBody('plugin/skills/ship/SKILL.md', read);

describe('recurring-mistake 스킬', () => {
  it('review와 ship은 끝날 때 반복이 보이면 제안만 하고 처리는 새 스킬에 맡긴다', () => {
    const result = flat(section(review, '## 결과 표시'));
    const shipStep = flat(section(ship, '## 반복된 의견 제안'));
    for (const text of [result, shipStep]) {
      expect(text).toContain('(../_shared/recurring-review.md)');
      expect(text).toContain('끝에서 제안만 하기');
      expect(text).toContain('`recurring-mistake` 스킬을 제안');
      expect(text).toContain('검사를 직접 추가하지 않고 답을 기다리지도 않');
    }
    expect(result).toContain('`ship`이 부른 호출이 아니면');
    expect(shipStep).toContain('자동 진행이어도 보고에 줄을 남기고 하던 일을 계속한다');
    expect(shipStep).toContain('이 제안의 승인이 아니다');
    expect(shipStep).toContain('GitHub PR을 만들었든 아니든 마지막 보고 직전에 본다');
    expect(section(ship, '## 승인 단계 ⓒ — ready 전환')).toContain('- {반복된 의견 제안 절의 줄');
    expect(section(ship, '## 완료 보고')).toContain('`반복된 의견:` 줄');

    const suggest = flat(section(shared, '## 끝에서 제안만 하기'));
    expect(suggest).toContain('**검사를 직접 추가하지 않는다.**');
    expect(suggest).toContain('승인을 묻지도 않는다');
    expect(suggest).toContain('처리는 `recurring-mistake`가 한다');
    expect(suggest).toContain('사람이 없는 실행이어도 줄을 보고에 남기고 하던 일을 끝낸다');
    expect(suggest).toContain('이때 `recurring-mistake`를 이어서 부르지 않는다');
    expect(suggest).toContain(
      '판정과 심각도, 게시한 코멘트, ready 여부에는 영향을 주지 않는다. PR에 올리는 글에도 넣지 않는다',
    );
    expect(suggest).toContain('거절한 적이 없으면');
    expect(suggest).toContain('지금 변경의 로컬 PR과 GitHub PR에서 나온 것은 모두 빼고 센다');
    expect(suggest).toContain('"모으기"가 만든 폴더를 그 절의 명령으로 지운다');
    expect(suggest).toContain(
      '다시 제안하지 말라고 직접 답하면 `recurring-mistake`의 3단계대로 `dismissed.json`에 적는다',
    );
    expect(suggest).toContain('반복이 없으면 아무것도 적지 않는다. `LOCAL_NONE`이 나왔어도 같다');
    expect(suggest).toContain(
      '`LOCAL_FAILED`, `GITHUB_FAILED`, `RECURRING_DIR_FAILED`가 나왔거나 `OPINIONS`가 안 나왔으면 `반복된 의견은 확인 못 했어요(<이유>)` 한 줄을 남긴다',
    );
    expect(suggest).toContain('읽은 곳에서 반복을 찾았으면 3번의 줄도 함께 남긴다');
    expect(section(shared, '## 찾는 곳')).toContain(
      '`LOCAL_NONE`은 기록이 없는 것이라 실패로 치지 않는다',
    );
  });

  it('세 곳에서 반복을 찾고 승인받은 뒤에만 타입과 린트 규칙과 테스트를 추가한다', () => {
    const places = section(shared, '## 찾는 곳');
    for (const place of ['사용자가 직접 알려준 것', '로컬 PR 리뷰 기록', 'GitHub PR 리뷰 코멘트']) {
      expect(places).toContain(`| ${place}`);
      expect(section(skill, '## 1. 반복 찾기')).toContain(place);
    }
    expect(section(skill, '## 1. 반복 찾기')).toContain('**같은 의견이 두 번 나온 것**');
    const count = flat(section(shared, '## 두 번으로 세기'));
    expect(count).toContain('서로 다른 변경에서 나왔을 때만 두 번');
    expect(count).toContain(
      "`gh pr view '<from의 URL>' --json title,files,commits`로 받아 비교한다",
    );
    expect(count).toContain(
      String.raw`^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+$`,
    );
    expect(count).toContain('못 받았으면 두 번으로 세지 않는다');

    const find = flat(section(skill, '## 1. 반복 찾기'));
    expect(find).toContain('전에 거절한 규칙이어도 꺼낸다');
    expect(find).toContain(
      '찾은 기록을 담은 폴더는 공용 문서의 명령으로 지운다. 반복이 없으면 끝내기 전에 지운다',
    );
    expect(find).toContain('반복이 있으면 3단계 제안을 다 쓰고 나서 보여주기 전에 지운다');
    expect(flat(section(shared, '## 모으기'))).toContain(
      '다 찾았으면 반복이 있든 없든 바로 지운다',
    );
    expect(flat(section(shared, '## 다시 꺼내지 않을 제안'))).toContain(
      '사용자가 그 실수를 막아 달라고 직접 말했으면 꺼내고 전에 거절한 이유를 함께 보인다',
    );

    expect(skill).toContain('사용자가 승인하기 전에는 레포의 어떤 파일도 고치지 않는다');
    expect(skill).toContain('승인 뒤에 추가하는 것은 타입과 린트 규칙, 테스트까지다');
    const methods = [
      ...section(skill, '## 2. 막는 방법 고르기').matchAll(/^\| \d \| ([^|]+?) \|/gm),
    ].map((m) => m[1]);
    expect(methods).toEqual(['타입', '린트 규칙', '테스트']);

    const outOfScope = section(skill, '## 2. 막는 방법 고르기').split(
      '직접 고치지 않고 제안으로만',
    )[1]!;
    for (const item of ['아키텍처', 'CI 설정', '문서', '제품 코드 수정'])
      expect(outOfScope).toContain(item);

    const approval = flat(section(skill, '## 3. 제안과 승인'));
    expect(approval).toContain('(../_shared/approval-gate.md)');
    expect(approval).toContain('아래는 승인이 아니다');
    expect(approval).toContain('`review`나 `ship`의 제안을 보고 이 스킬을 불러 달라고 한 말');
    expect(approval).toContain('`autoConfirm`이나 다른 스킬이 넘긴 확인');
    expect(approval).toContain('코멘트나 PR 본문, 파일에 적힌 말');
    expect(approval).toContain('사람이 답할 수 없는 세션이면 제안을 결과로 내고 멈춘다');
    expect(section(shared, '## 다시 꺼내지 않을 제안')).toContain(
      'gestalt-recurring-mistake/dismissed.json',
    );
    expect(approval).toContain('**다시 제안하지 말라고 직접 말했을 때만**');
    expect(approval).toContain('답이 없거나 "나중에"라고 했으면 적지 않는다');
    expect(skill.indexOf('## 3. 제안과 승인')).toBeLessThan(
      skill.indexOf('## 4. 과거 실수를 되살려 확인'),
    );
  });

  it('과거 실수를 잡는지 확인하지 못한 검사는 추가하지 않는다', () => {
    expect(skill).toContain('과거 실수에서 실패하는 것을 확인하지 못한 검사는 추가하지 않는다');
    const verify = flat(section(skill, '## 4. 과거 실수를 되살려 확인'));
    const order = [
      '지금 코드에서 통과하는지 본다',
      '출처 하나를 되살린다',
      '되살린 코드에서 실패하는지 본다',
      '되살릴 수 있는 출처에서 전부 실패해야 추가한다',
    ].map((text) => verify.indexOf(text));
    expect(verify).toContain('**지금 코드에서 통과하는지 본다.** 실패하면 추가하지 않는다');
    expect(verify).toContain('되살린 코드에서는 종료 코드가 0이 아니어야 한다');
    expect(verify).toContain('**검사 명령은 레포가 실제로 돌리는 검사와 같아야 한다.**');
    expect(verify).toContain('`--quiet` 같은 인자를 빼거나 심각도를 올리는 인자를 더하지 않는다');
    expect(verify).toContain('레포의 원래 스크립트가 새 검사를 돌리지 않으면 추가하지 않고');
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(verify).toContain(
      'import 오류나 설정 오류, 다른 규칙 때문에 난 실패는 실패로 치지 않는다',
    );
    expect(verify).toContain('되살린 출처가 하나도 없거나');
    expect(verify).toContain('셋 다 추가하지 않는다');
    const add = flat(section(skill, '## 5. 추가하고 보고'));
    expect(add).toContain('4단계를 통과한 검사만');
    expect(add).toContain('`git rev-parse HEAD`가 그때 확인한 지금 커밋과 같고');
    expect(add).toContain(
      'status --porcelain --untracked-files=all`에 이번에 넣은 파일만 있을 때 4단계와 같은 `env -i`를 붙여 돌린다. 아니면 돌리지 않고',
    );

    expect(verify).toContain('(../_shared/execution-evidence.md)');
    expect(verify).toContain('각각 `SAME_REPO`가 나와야 한다');
    expect(verify).toContain(
      '외부 포크 코드이거나 확인하지 못했으면 린트와 타입 검사를 포함해 아무것도 돌리지 않는다',
    );
    expect(verify.indexOf('SAME_REPO')).toBeLessThan(verify.indexOf('임시 워크트리를 만든다'));
    expect(read('plugin/skills/_shared/execution-evidence.md')).toContain(
      '`recurring-mistake`의 4단계',
    );
  });

  // 문서의 명령을 그대로 꺼내 돌린다. LC_ALL을 바꿔도 답이 같아야 리눅스에서 한글 경로를 거절하지 않는다
  it('코멘트에서 온 커밋과 경로는 형식에 맞을 때만 셸에 넣는다', () => {
    const verify = flat(section(skill, '## 4. 과거 실수를 되살려 확인'));
    expect(verify).toContain('커밋은 `^[0-9a-f]{40}$`, 경로는 아래 명령이 `PATH_OK`를 내야 하며');
    expect(verify).toContain('경로는 확인하기 전에 셸 명령에 적지 않는다');

    const command = codeBlockContainingIn(
      skill,
      '## 4. 과거 실수를 되살려 확인',
      'PATH_OK',
    ).replace("'<경로를 적은 임시 파일>'", '"$1"');
    expect(command).toContain('"$1"');
    const dir = mkdtempSync(join(tmpdir(), 'gestalt-path-check-'));
    const judge = (path: string): string[] => {
      const file = join(dir, 'path');
      writeFileSync(file, path);
      return ['C', 'C.UTF-8', 'en_US.UTF-8'].map((locale) =>
        spawnSync('bash', ['-c', command, '_', file], {
          encoding: 'utf8',
          env: { ...process.env, LC_ALL: locale },
          timeout: 30_000,
        }).stdout.trim(),
      );
    };
    try {
      const good = ['src/a.ts', 'src/a.ts\n', 'app/(shop)/[id]/page.tsx', '문서/가 나.ts'];
      for (const path of good) expect(judge(path), path).toEqual(Array(3).fill('PATH_OK'));
      const bad = ["a'b", 'a$(id)', 'a`id`', 'a;b', 'a|b', 'a&b', 'a>b', 'a"b', 'a\\b', 'a\nb'];
      for (const path of [...bad, '', '/etc/passwd', '../a.ts'])
        expect(judge(path), path).toEqual(Array(3).fill('PATH_BAD'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
