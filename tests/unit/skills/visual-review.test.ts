import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');

const skill = read('plugin/skills/review/SKILL.md');
const ref = read('plugin/skills/review/references/visual-review.md');
const agent = read('plugin/review-agents/visual-reviewer/AGENT.md');
const generated = read('agents/visual-reviewer.md');

function section(doc: string, heading: string): string {
  const start = doc.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const level = /^#+/.exec(heading)![0];
  const rest = doc.slice(start + heading.length);
  const next = rest.search(new RegExp(`\\n${level} `));
  return next === -1 ? rest : rest.slice(0, next);
}

describe('review 스킬의 화면 변경 리뷰', () => {
  it('감지와 캡처는 3단계 파도 전에, 게시는 4.7단계 뒤에 둔다', () => {
    const s16 = skill.indexOf('### 1.6단계: 화면 변경 감지와 캡처');
    const s2 = skill.indexOf('### 2단계: 리뷰 시작');
    const s47 = skill.indexOf('### 4.7단계');
    const s48 = skill.indexOf('### 4.8단계: 화면 변경 코멘트 게시');
    const s5 = skill.indexOf('### 5단계');
    expect(s16).toBeGreaterThan(0);
    expect(s16).toBeLessThan(s2);
    expect(s48).toBeGreaterThan(s47);
    expect(s48).toBeLessThan(s5);
  });

  it('스킬 단계와 상세 문서가 같은 화면 변경 판정 기준을 쓴다', () => {
    expect(section(skill, '### 1.6단계: 화면 변경 감지와 캡처')).toContain(
      '../_shared/screen-change.md',
    );
    expect(ref).toContain('../../_shared/screen-change.md');
  });

  it('3단계 파도에 visual-reviewer를 스킬이 직접 넣는다', () => {
    const s3 = section(skill, '### 3단계: 에이전트별 리뷰 제출');
    expect(s3).toContain('`visual-reviewer` 호출도 이 파도에 함께 담습니다');
    expect(ref).toContain('subagent_type: "gestalt:visual-reviewer"');
    expect(ref).toContain('reviewAgentName: "visual-reviewer"');
  });

  it('요구사항을 확인 못 한 화면은 변경 요청 없이 확인 문구와 캡처만 남긴다', () => {
    const s48 = section(skill, '### 4.8단계: 화면 변경 코멘트 게시');
    expect(s48).toContain('"변경사항 확인했어요"와 전후 캡처만 남깁니다');
    expect(s48).toContain('이슈도 변경 요청도 만들지 않습니다');
    // 에이전트가 규칙을 어겨도 스킬이 한 번 더 거른다
    expect(section(ref, '## 판정')).toContain('`review_submit`에서 빼고');
  });

  it('프리뷰를 먼저 쓰고 두 쪽을 같은 경로로 찍는다', () => {
    const where = section(ref, '### 어디서 띄우나');
    expect(where).toContain('프리뷰를 먼저 쓰고 없으면 로컬로 띄웁니다');
    expect(where).toContain('두 쪽은 같은 경로로 찍습니다');
  });

  it('실행 명령은 head가 아니라 base 커밋의 gestalt.json에서 읽는다', () => {
    const cfg = section(ref, '## 설정 읽기');
    expect(cfg).toContain('head가 아니라 base 커밋에서 읽습니다');
    expect(cfg).toContain('git show "$baseSha:gestalt.json"');
  });

  it('쓰기 권한이 없는 작성자의 PR은 로컬 실행 전에 묻고 autoConfirm으로 넘기지 않는다', () => {
    const local = section(ref, '### 로컬 실행');
    expect(local).toContain('collaborators/{author}/permission');
    expect(local).toContain('이 확인은 `autoConfirm`으로 넘기지 않습니다');
  });

  it('이미지는 GitHub 첨부 주소에만 올리고 사내 주소나 커밋으로 대신하지 않는다', () => {
    const upload = section(ref, '### 업로드');
    expect(upload).toContain('../../pr/SKILL.md#업로드');
    expect(upload).toContain('사내 서비스 주소로 대신하지 않습니다');
  });

  it('실패해도 리뷰를 막지 않고 건너뛴 이유를 리포트에 남긴다', () => {
    expect(ref).toContain('**시각 리뷰는 리뷰를 막지 않습니다.**');
    expect(section(skill, '### 1.6단계: 화면 변경 감지와 캡처')).toContain(
      '시각 리뷰만 건너뛰고 리뷰는 이어갑니다',
    );
    expect(ref).toContain('### 화면 변경 리뷰');
  });

  it('같은 head로 다시 리뷰해도 코멘트를 두 번 올리지 않는다', () => {
    const body = section(ref, '### 코멘트 본문');
    expect(body).toContain('<!-- gestalt:visual-review head=<headSha> -->');
    expect(body).toContain('gestalt:visual-review head=$headSha');
  });
});

describe('visual-reviewer 에이전트', () => {
  it('판정 값과 요구사항 상태를 스킬 문서와 같은 이름으로 쓴다', () => {
    for (const word of ['confirmed', 'unverified', 'match', 'mismatch', 'observed']) {
      expect(agent, word).toContain(`\`${word}\``);
    }
    expect(ref).toContain(
      '`requirementStatus`가 `unverified`인데 `verdict`가 `observed`가 아니거나',
    );
  });

  it('diff는 요구사항으로 세지 않는다', () => {
    expect(agent).toContain('**diff와 코드는 요구사항이 아닙니다.**');
    expect(ref).toContain('**diff는 요구사항으로 넣지 않습니다.**');
  });

  it('플러그인 에이전트로 뽑혀 셸과 읽기 도구만 받는다', () => {
    expect(generated).toContain('name: visual-reviewer');
    expect(generated).toMatch(/^tools: Read, Grep, Glob, Bash$/m);
    expect(generated).not.toMatch(/^tools:.*(Write|Edit)/m);
  });
});
