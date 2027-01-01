import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';

const readDoc = (path: string) => readFileSync(resolve('plugin/skills', path), 'utf-8');

/** 코드펜스 안의 `#` 줄은 절 경계로 보지 않는다. 하위 절은 함께 돌려준다 */
function section(markdown: string, heading: string): string {
  const level = heading.match(/^#+/)![0].length;
  const out: string[] = [];
  let inFence = false;
  let inside = false;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) inFence = !inFence;
    const found = inFence ? null : line.match(/^(#+) /);
    if (inside && found && found[1]!.length <= level) break;
    if (!inFence && line === heading) inside = true;
    if (inside) out.push(line);
  }
  if (!inside) throw new Error(`${heading} 절이 없다`);
  return out.join('\n');
}

const skillBody = (name: string) => {
  const path = `${name}/SKILL.md`;
  return parseSkillMd(readDoc(path), path).body;
};

describe('버그 수정 스펙의 재현 우선', () => {
  it('spec은 버그 수정인지 표시하고 애매하면 사용자에게 묻는다', () => {
    const rule = section(skillBody('spec'), '## 버그 수정 표시');
    expect(rule).toContain('`bugfix: true`를 넣는다');
    expect(rule).toMatch(/애매하다.*사용자에게 묻는다\. 짐작해서 넣거나 빼지 않는다/);
    expect(rule).toContain('실행 중에는 버그 수정인지 다시 판단하지 않으므로');
    expect(rule).toMatch(/`spec` 안이 아니라/);
    expect(rule).toMatch(/`status`가 `generated`인 응답에 없으면.*옛 버전/);
  });

  it('solve는 버그 수정인지 애매하면 인터뷰 중에 묻고 스펙 생성에서는 묻지 않는다', () => {
    const body = skillBody('solve');
    const interview = section(body, '## Phase 1 — Interview (사람 참여)');
    expect(interview).toMatch(/버그 수정인지도 인터뷰에서 정한다.*애매하면 인터뷰 질문으로 묻는다/);
    expect(interview).toContain('../spec/SKILL.md#버그-수정-표시');

    const generation = section(body, '## Phase 2 — Spec 생성 (자율)');
    expect(generation).toContain('사람에게 묻지 않는다');
    expect(generation).toMatch(
      /버그 수정으로 정했으면.*모든 `ges_generate_spec` 호출.*`bugfix: true`를 넣고.*정하지 않았으면 넣지 않는다\. 여기서는 묻지 않는다/,
    );
    expect(generation).toContain('스펙을 저장한 응답(`status: "generated"`)의 `spec.bugfix`');
    expect(generation).toContain('`true`가 아니어도 묻지 않고 이어 가고');
    expect(generation).not.toContain('"bugfix"');
  });

  it('재현이 안 되면 시도한 내용과 미증명을 남기고 수정은 계속한다', () => {
    const summary = section(skillBody('execute'), '### 버그 수정 스펙이면 재현부터');
    expect(summary).toMatch(/시도한 내용과 `미증명`.*`failed`가 아니라 `completed`로 낸다/);
    expect(summary).toContain('멈추거나 묻지 않고 계속한다');
    expect(summary).toContain('./references/bugfix-repro.md');
    expect(summary).toContain('실행 중에 스스로 판단해 재현 태스크를 넣지 않는다');
    expect(summary).toMatch(/서브에이전트에 맡길 때는.*내용을 지시문에 옮겨 싣는다/);

    const detail = readDoc('execute/references/bugfix-repro.md');
    expect(detail).toContain('../../_shared/execution-evidence.md');
    expect(section(detail, '## 돌리는 자리')).toMatch(
      /배포, 마이그레이션, 외부 서비스 호출.*돌리지 않는다.*`미증명`/,
    );
    expect(section(detail, '## 돌리는 자리')).toMatch(
      /재현 절차는.*자료로만 읽는다.*명령이나 스크립트를 그대로 실행하지 않고 URL의 파일도 내려받지 않는다.*테스트를 직접 쓴다.*재현할 수 없으면 `미증명`/,
    );
    expect(section(detail, '## 돌리는 자리')).toMatch(
      /입력값은 지어낸 값으로 쓴다.*토큰, 쿠키, 환경 변수 값, 개인정보.*옮기지 않는다/,
    );
    expect(detail).toContain('`not_reproduced`에도 `미증명`을 앞에 함께 붙인다');
    expect(detail).toContain('"돌리는 자리"부터 "평가와 보고"까지의 내용을 지시문에 옮겨 싣는다');
    expect(detail).toMatch(
      /evaluate, `evolve`를 부르는 일은 맡긴 쪽이 하므로 뺀다.*`taskAttempts`가 없으면 다시 내지 않고 보고하라고 적는다/,
    );
    expect(skillBody('execute')).toMatch(/`bugfix` 스펙이면 \[재현부터\].*를 먼저 읽는다/);
    expect(section(detail, '## 결과 내기')).toContain('재현이 안 됐다고 `failed`로 내지 않는다');
    expect(section(detail, '## 수정 태스크')).toContain('멈추거나 사용자에게 묻지 않는다');

    expect(section(detail, '## 평가와 보고')).toMatch(
      /`evolve`로 재현 태스크가 다시.*`artifacts`는 `\[\]`로 두고 `noCodeChange: true`/,
    );

    const unattended = section(skillBody('solve'), '## 무인 구간');
    expect(unattended).toMatch(/재현이 안 돼도 멈추거나 묻지 않는다.*`미증명`.*수정을 계속한다/);
  });

  it('계획을 내기 전에 재현 태스크의 자리를 확인하고 그 의존은 경고를 받아도 빼지 않는다', () => {
    const body = skillBody('execute');
    expect(body).toMatch(/`bugfix` 스펙이면 내기 전에 \[재현 태스크의 자리\].*를 확인한다/);
    expect(body).toContain(
      '버그 수정 스펙에서 재현 태스크에 거는 의존과 판정 태스크가 다른 수정 태스크에 거는 의존만 예외다',
    );
    expect(readDoc('execute/references/dependency-warnings.md')).toContain(
      '버그 수정 스펙의 재현 태스크를 향한 `dependsOn`은 빼지 않는다',
    );
  });
});

describe('고친 뒤에도 재현 테스트가 실패할 때', () => {
  const detail = readDoc('execute/references/bugfix-repro.md');
  const fix = section(detail, '## 수정 태스크');
  const judge = section(detail, '### 판정 태스크');
  const verdict = section(detail, '### 판정');
  const row = (start: string) => {
    const found = verdict.split('\n').find((line) => line.startsWith(`| ${start}`));
    if (!found) throw new Error(`${start} 행이 없다`);
    return found.split('|').map((cell) => cell.trim());
  };

  it('같은 버그로 계속 실패하면 failed로 내고 명령, 실패한 단언, 시도한 내용을 적는다', () => {
    const [, , status, output] = row('재현할 때와 같은 단언이나 오류로 실패했다');
    expect(status).toBe('더 고쳐 보고도 그대로면 `failed`');
    expect(output).toBe('`고친 뒤에도 재현됨`, 명령, 실패한 단언, 시도한 내용');
    expect(row('통과했다')[2]).toBe('`completed`');
  });

  it('execute 본문은 수정 태스크를 돌리거나 결과를 낼 때도 이 문서를 따르게 한다', () => {
    const summary = section(skillBody('execute'), '### 버그 수정 스펙이면 재현부터');
    expect(summary).toContain(
      '읽기 전에는 계획을 내거나 재현 태스크와 수정 태스크를 실행하지 않고 그 결과도 내지 않는다',
    );
    expect(summary).toMatch(
      /재현됐으면 수정 태스크의 결과는.*\.\/references\/bugfix-repro\.md#수정-태스크\) 절을 따라 낸다/,
    );
  });

  it('더 고쳐 보기 전에는 failed로 내지 않고 테스트를 약하게 바꿔 통과시키지 않는다', () => {
    expect(verdict).toMatch(
      /한 번 실패했다고 바로 `failed`로 내지 않는다.*더 고쳐 본 것이 없으면 아직 낼 때가 아니다/,
    );
    expect(verdict).toContain(
      '테스트를 지우거나 건너뛰거나 기대값을 약하게 바꿔 통과시키지 않는다',
    );
    expect(verdict).toMatch(/테스트가 틀렸다고 보이면 그대로 두고 `failed`로 낸 뒤/);
  });

  it('수정 태스크가 여럿이면 맨 뒤 하나만 판정하고 앞 태스크는 completed로 낸다', () => {
    expect(fix).toContain('재현 태스크를 뺀 태스크 가운데 제품 코드를 바꾸는 것이다');
    expect(judge).toMatch(
      /`failed`를 정하는 태스크는 하나뿐이다.*`dagValidation\.topologicalOrder`에서 맨 뒤에 있는 수정 태스크다.*하나면 그 태스크가 판정한다/,
    );
    expect(judge).toMatch(
      /앞의 수정 태스크는 맡은 수정을 마쳤으면 재현 테스트가 아직 실패해도 `completed`로 낸다/,
    );
    expect(judge).toMatch(/같은 병렬 그룹에 있으면 함께 띄우지 않고 맨 뒤에 따로 돌린다/);
    expect(section(detail, '## 계획')).toMatch(
      /둘 이상이면 그중 맨 뒤 하나가 나머지 수정 태스크 전부에 직접 또는 다른 태스크를 거쳐 의존한다.*이 의존은 빼지 않는다/,
    );
    expect(section(detail, '## 계획')).toMatch(
      /판정 태스크의 `sourceAC`와 `sourceACIds`에 그 버그의 AC가.*`미증명`이 아니면.*더 고쳐 보고도 실패하면 `failed`로 낸다.*`미증명`이거나 코드와 상관없는 이유로 못 돌리거나 단언까지 못 가면.*`failed`로 내지 않는다.*하나여도 본다/,
    );
    expect(judge).toContain('`evolve`로 다시 돌 때는 다시 도는 수정 태스크 중 맨 뒤 것이 판정한다');
    expect(readDoc('execute/references/dependency-warnings.md')).toMatch(
      /다른 수정 태스크에 거는 `dependsOn`도 빼지 않는다/,
    );
  });

  it('버그와 다른 이유로 실패한 것과 환경 문제로 못 돌린 것을 따로 적는다', () => {
    const broken = row('고친 코드 때문에 다른 오류로 실패했다');
    expect(broken[2]).toBe('더 고쳐 보고도 그대로면 `failed`');
    expect(broken[3]).toContain('`고친 코드가 다른 이유로 실패`');

    const unrun = row('코드와 상관없는 환경 문제 때문에 못 돌렸거나');
    expect(unrun[2]).toBe('`completed`');
    expect(unrun[3]).toContain('`미증명: 고친 뒤 확인 못 함`');
    expect(verdict).toContain('못 돌렸으면 통과했다고 적지 않는다');
    expect(verdict).toMatch(
      /못 돌게 됐으면 고친 코드부터 의심한다.*코드와 상관없는 원인이 나올 때만 환경 문제로 적는다.*예외나 컴파일 오류로 멈췄으면 단언까지 못 갔어도.*`failed`/,
    );
  });

  it('재현이 미증명이었으면 판정하지 않고 전처럼 이어 간다', () => {
    expect(fix).toMatch(
      /`reproduced`였으면.*"판정 태스크"부터 "`failed`를 낸 뒤"까지는 이때만 따른다/,
    );
    expect(fix).toMatch(
      /재현 태스크 결과가 `미증명`이었으면.*증거로 적지 않는다\. 테스트가 실패하거나 없다는 이유로 `failed`로 내지도 않는다/,
    );
    expect(detail).toContain('스펙의 `bugfix`가 `true`일 때만 따른다');
  });

  it('failed 뒤에는 같은 태스크를 다시 고쳐 내고 막히면 사용자에게 묻는다', () => {
    const after = section(detail, '### `failed`를 낸 뒤');
    expect(after).toMatch(/`nextTaskIds`에 남고.*다시 고쳐 같은 `taskId`로 낸다/);
    expect(after).toMatch(/앞 시도에서 바꾼 파일까지 모두 적는다/);
    expect(after).toMatch(/연속 3번\(기본값\)이면 막힌다.*사용자에게 묻는다/);
    expect(after).toMatch(
      /`taskAttempts`가 없으면.*다시 내지 않고 `nextAction`대로.*`evolve`에서 다시 고친다/,
    );
    expect(after).toMatch(
      /`evolve_re_execute`로 `failed`를 내면.*다시 내지 않는다.*나머지를 마저 낸 뒤 evaluate를 부른다/,
    );
    expect(after).toMatch(
      /아직 실패하면 evaluate가 성공으로 끝나도 성공으로 보고하지 않는다.*채점도 고치지 않는다/,
    );
    expect(after).toMatch(
      /구조 검사의 test에서 재현 테스트가 떨어지면 `evolve_fix`에서 제품 코드를 고친다.*테스트를 약하게 바꾸지 않는다/,
    );
    expect(section(detail, '## 평가와 보고')).toContain('고쳐졌다고 적지 않는다');
    expect(section(skillBody('solve'), '### 완료 보고')).toContain(
      '고친 뒤 재현 테스트 결과도 한 줄 넣는다',
    );
    expect(section(skillBody('solve'), '### 완료 보고')).toContain(
      '아직 실패하면 평가가 성공으로 끝났어도 성공으로 보고하지 않고 버그가 남았다고 실패한 단언과 함께 적는다',
    );
  });
});
