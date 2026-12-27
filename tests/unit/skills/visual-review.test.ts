import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadSkillBody } from '../../helpers/skill-section.js';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');

const skill = loadSkillBody('plugin/skills/review/SKILL.md', read);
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

  it('수정 전 화면은 base 끝이 아니라 head와 갈라진 지점에서 띄운다', () => {
    const cfg = section(ref, '## 설정 읽기');
    expect(cfg).toContain('git merge-base "$baseSha" "$headSha"');
    expect(cfg).toContain('| `{baseSha}` | 수정 전 화면 커밋(`forkSha`) 전체 해시 |');
    const local = section(ref, '### 로컬 실행');
    expect(local).toContain('git worktree add --detach "$wtRoot/base" "$forkSha"');
    expect(local).not.toContain('"$wtRoot/base" "$baseSha"');
    expect(section(ref, '### 찍기')).toContain('"baseSha": "<forkSha>"');
    expect(section(ref, '## 판정')).toContain('git diff -U3 "$forkSha" "$headSha"');
  });

  it('브랜치 자리 표시가 남은 실행 명령은 돌리지 않고 건너뛴 이유를 남긴다', () => {
    expect(section(ref, '## 설정 읽기')).toContain(
      '`{branch}`나 `{baseBranch}`가 남아 있으면 그 명령은 돌리지 않고',
    );
    expect(section(ref, '## 실패하면')).toContain('실행 명령에 `{branch}`나 `{baseBranch}`가 남음');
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

  it('브라우저는 공용 capture 순서로 고르고 base와 head를 같은 도구로 찍는다', () => {
    const shoot = section(ref, '### 찍기');
    expect(shoot).toContain('browser-choice.md)의 `capture` 순서로 고릅니다');
    expect(shoot).toContain('base와 head는 같은 도구로 찍습니다');
  });

  it('로그인 세션이 없으면 멈추지 않고 로그인 필요로 남긴 채 다음 쌍으로 간다', () => {
    const shoot = section(ref, '### 찍기');
    expect(shoot).toContain('`unverified`에 `로그인 필요`로 남긴 채 다음 쌍으로 갑니다');
    expect(shoot).toContain('"로그인 화면이 뜨면 멈춘다"보다 이 경로가 앞섭니다');
  });

  it('설정을 읽기 전에 base와 head 커밋을 받아 두고 못 받으면 빈 설정으로 넘어가지 않는다', () => {
    const cfg = section(ref, '## 설정 읽기');
    expect(cfg).toContain(
      'git cat-file -e "$baseSha^{commit}" 2>/dev/null || git fetch origin "$baseSha"',
    );
    expect(cfg.indexOf('git fetch origin "$baseSha"')).toBeLessThan(
      cfg.indexOf('git show "$baseSha:gestalt.json"'),
    );
    expect(cfg).toContain('빈 설정으로 넘어가지 않고 시각 리뷰를 건너뜁니다');
    expect(section(ref, '## 실패하면')).toContain('커밋을 못 받음');
  });

  it('찍고 나면 서버와 워크트리를 정리하고 남은 게 없는지 확인한다', () => {
    const run = section(ref, '### 로컬 실행');
    expect(run).toContain('local-run.json');
    expect(run).toContain('&& pwd -P)"');
    expect(run).toMatch(/판정을 기다리지 않고 바로 \[정리\]\(#정리\)/);
    const clean = section(ref, '### 서버와 워크트리');
    expect(run).toContain('mktemp -d "${TMPDIR:-/tmp}/gestalt-visual-wt.XXXXXX"');
    expect(clean).toContain('tmpRoot="$(cd "${TMPDIR:-/tmp}" && pwd -P)"');
    expect(clean).toContain('[ "$(dirname "$wtRoot")" = "$tmpRoot" ]');
    expect(clean).toContain('case "$(basename "$wtRoot")" in gestalt-visual-wt.*)');
    expect(clean).toContain('case "$wtRoot" in */..|*/../*|*/.|*/./*) false');
    expect(clean).toContain('grep -qxF "worktree $wtRoot/$side"');
    expect(clean).toContain('git worktree remove --force "$wtRoot/$side"');
    expect(clean).toContain('git worktree prune');
    expect(clean).toContain('case "$cwd" in "$wtRoot"/*) kill "$pid" ;; esac');
    expect(clean).toContain('git worktree list --porcelain | grep -F "$wtRoot"');
    expect(clean).toContain('정리 못 함');
    expect(section(ref, '### 캡처 폴더')).toContain('rm -rf "$visTmp"');
    expect(skill).toMatch(/references\/visual-review\.md#정리/);
  });

  it('화면 label은 파일 이름에 안전한 슬러그로 만들고 그 값으로 비교한다', () => {
    const shoot = section(ref, '### 찍기');
    expect(shoot).toContain('`^[0-9A-Za-z가-힣._-]{1,60}$`');
    expect(shoot).toContain('맨 앞의 `.`은 떼고');
    expect(shoot).toContain('`-2`, `-3`을 붙입니다');
    expect(section(ref, '### 지난 라운드와 같은 화면 빼기')).toContain('슬러그 값으로 비교합니다');
    expect(ref).not.toContain('"label": "목록-빈 상태"');
    expect(agent).not.toContain('"label": "목록-빈 상태"');
  });

  it('피그마 node-id는 디코딩한 뒤 숫자 꼴만 받고 나머지는 못 읽은 출처로 남긴다', () => {
    const req = section(ref, '## 요구사항 모으기');
    expect(req).toContain("new URL(link).searchParams.get('node-id')");
    expect(req).toContain('`^[0-9]+[-:][0-9]+$`');
    expect(req).toContain('`링크 형식 이상`');
  });

  it('공개 여부는 REST 소문자 값으로 보고 조회가 실패하면 공개로 본다', () => {
    const ask = section(ref, '### 올리기 전에 묻는 것');
    expect(ask).toContain('gh api "repos/{owner}/{repo}" --jq .visibility');
    expect(ask).toContain('`public`이거나 조회가 실패하면 공개 레포로 봅니다');
  });

  it('지라 키는 제목, 브랜치, browse 링크에서만 뽑고 티켓이 없는 키는 못 읽은 출처로 세지 않는다', () => {
    const jira = section(ref, '### 지라 키 찾기');
    expect(jira).toContain('`\\[([A-Z][A-Z0-9]+-[0-9]+)\\]`');
    expect(jira).toContain('`/browse/<키>`');
    expect(jira).toContain('프로젝트 접두어');
    expect(jira).toContain('`지라 키 아님: <키>`');
    expect(section(ref, '## 리포트에 싣는 꼴')).toContain('- 지라 키 아님:');
  });

  it('같은 head로 다시 리뷰해도 코멘트를 두 번 올리지 않는다', () => {
    const body = section(ref, '### 코멘트 본문');
    expect(body).toContain('<!-- gestalt:visual-review head=<headSha> -->');
    expect(body).toContain('gestalt:visual-review head=$headSha');
    // 같은 표식을 남이 적어도 속지 않게 내 코멘트만 본다
    expect(body).toContain('me="$(gh api user --jq .login)"');
    expect(body).toContain('select(.user.login == \\"$me\\")');
    expect(section(ref, '### 지난 라운드와 같은 화면 빼기')).toContain(
      'select(.user.login == \\"$me\\")',
    );
  });

  it('재리뷰에서 지난 라운드와 같은 화면은 지문으로 걸러 다시 싣지 않는다', () => {
    const skip = section(ref, '### 지난 라운드와 같은 화면 빼기');
    expect(skip).toContain('gestalt:visual-review-shots');
    expect(skip).toContain('shasum -a 256');
    expect(skip).toContain('지난 라운드와 화면 변화 없음');
    // 다음 라운드가 읽을 지문 줄을 코멘트가 실제로 남겨야 비교가 이어진다
    expect(section(ref, '### 코멘트 본문')).toContain('<!-- gestalt:visual-review-shots');
    // 이번 라운드에 다시 안 찍은 화면도 지문 줄에 남아야 그다음 라운드가 비교한다
    expect(section(ref, '### 코멘트 본문')).toContain(
      '다시 찍지 않은 화면은 지난 지문 줄의 값을 그대로 옮겨',
    );
    expect(section(skill, '### 1.6단계: 화면 변경 감지와 캡처')).toContain(
      '지난 라운드와 똑같이 찍힌 화면',
    );
  });

  it('화면은 요구사항이 가리키는 것부터 열 개까지 찍는다', () => {
    const order = section(ref, '### 화면 순서와 상한');
    expect(order.indexOf('요구사항 항목이 가리키는 화면')).toBeLessThan(
      order.indexOf('변경 파일이 많이 걸린 화면'),
    );
    expect(order).toContain('화면 수 상한');
  });

  it('움직임은 정지 이미지로 판정이 안 될 때만 녹화하고 상한을 둔다', () => {
    const motion = section(ref, '### 움직임 녹화');
    expect(motion).toContain('**꼭 필요할 때만 녹화합니다.**');
    expect(motion).toContain('세 화면까지');
    expect(motion).toContain('../../pr/SKILL.md#움직임-녹화');
    // ffmpeg는 애니메이션 webp를 못 읽는다
    expect(motion).toContain('mp4에서 뜹니다');
    expect(agent).toContain('`frames`');
  });

  it('visual-reviewer 이슈의 인라인 코멘트에도 전후 캡처를 붙이고 업로드는 리뷰 게시 전에 한다', () => {
    const inline = section(ref, '### 인라인 코멘트에 붙이기');
    expect(inline).toContain('| 수정 전 | 수정 후 |');
    expect(section(ref, '## 게시')).toContain('리뷰를 올리기 전에 캡처를 [업로드]');
    expect(section(skill, '### 4.7단계: 인라인 코멘트 게시 (code-review-writer)')).toContain(
      'references/visual-review.md#인라인-코멘트에-붙이기',
    );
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

  it('플러그인 에이전트로 뽑혀 읽기 도구만 받는다', () => {
    expect(generated).toContain('name: visual-reviewer');
    expect(generated).toMatch(/^tools: Read, Grep, Glob$/m);
    expect(generated).not.toMatch(/^tools:.*(Write|Edit|Bash)/m);
  });
});
