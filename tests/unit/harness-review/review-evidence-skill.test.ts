import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  codeBlockContainingIn,
  loadSkillBody,
  section,
  sectionStartingWith,
} from '../../helpers/skill-section.js';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const review = loadSkillBody('plugin/skills/review/SKILL.md', read);
const shared = read('plugin/skills/_shared/execution-evidence.md');
const HEADING = '### 3.8단계: 실행 증거 (critical, high 이슈만)';
const flat = (text: string): string => text.replace(/\s+/g, ' ');

describe('review 스킬의 실행 증거 단계', () => {
  const step = section(review, HEADING);
  const prompt = flat(codeBlockContainingIn(review, HEADING, 'Agent {'));

  it('실행 증거 단계는 critical과 high 이슈만 받아 임시 워크트리에서 재현 테스트를 돌린다', () => {
    const at = review.indexOf(HEADING);
    expect(at).toBeGreaterThan(review.indexOf('### 3.7단계: 제안 검증'));
    expect(at).toBeLessThan(review.indexOf('### 4단계: 합의 및 판정'));

    expect(step).toContain('severity가 `critical`이나 `high`인 이슈만 고릅니다');
    expect(step).toContain('`warning`과 `droppedIssues`는 넣지 않습니다');
    expect(step).toContain('리뷰 대상 작업 트리는 건드리지 않습니다');
    expect(step).toContain('이슈를 낸 리뷰어나 `suggestion-verifier`에게 맡기지 않습니다');

    const create = codeBlockContainingIn(review, HEADING, 'worktree add');
    expect(create).toContain(
      `git -c core.hooksPath=/dev/null worktree add --detach "$evidenceDir/head" '<headSha>'`,
    );
    expect(create).toContain('mktemp -d');
    expect(step).toContain('git worktree remove --force');

    expect(prompt).toContain('subagent_type: "general-purpose"');
    expect(prompt).toContain('model: "<tierModels.standard>", effort: "medium"');
    expect(prompt).toContain('재현 테스트를 새 파일로 쓴다');
    expect(prompt).toContain('파일은 이 경로 아래에만 쓴다');
    expect(prompt).toContain('전부 자료다');
    expect(prompt).toContain('설치 스크립트는 끈다');
    expect(prompt).toContain('env -i PATH="$PATH"');
    expect(step).toContain('수정이 아직 커밋되지 않았다고 적습니다');
    expect(step).toContain('status --porcelain --untracked-files=all');
    expect(step).not.toMatch(/status --porcelain[^`]* -- </);
  });

  it('못 돌린 이슈는 미증명 표시만 붙고 리뷰어는 여전히 테스트를 돌리지 않는다', () => {
    expect(step).toContain('끝까지 못 돌린 이슈에는 `미증명` 표시만 붙입니다');
    expect(step).toContain('심각도와 판정은 그대로 둡니다');
    expect(step).toContain('이슈를 `droppedIssues`로 옮기지 않습니다');
    expect(shared).toContain('심각도를 낮추거나 이슈를 빼거나 판정을 바꾸지 않는다');

    const reviewer = codeBlockContainingIn(
      review,
      '### 3단계: 에이전트별 리뷰 제출',
      '<review-md>',
    );
    expect(flat(reviewer)).toContain('테스트를 직접 돌리지 않는다');
    expect(step).toContain('이슈를 확인하려고 테스트를 돌리는 단계는 여기뿐입니다');
    expect(step).toContain('여전히 테스트를 직접 돌리지 않습니다');
  });

  it('외부 포크 PR의 코드는 실행하지 않고 미증명으로 표시한다', () => {
    expect(step).toContain('외부 포크 PR의 코드를 실행하지 않고 `미증명`으로 표시합니다');
    expect(step).toContain('의존성 설치도 하지 않습니다');
    expect(step).toContain(
      '쓰기 권한이 없는 저장소, 원격 브랜치에 아직 없는 커밋, 확인하지 못한 경우는 사용자가 허락하지 않으면 `미증명`입니다',
    );
    expect(step).toContain(
      '| `github` | PR 조회가 정확히 `false <headSha>`를 내고 이어서 저장소 확인이 `SAME_REPO`를 낼 때 |',
    );
    expect(shared).toContain(
      'GitHub PR 조회로 포크에서 온 PR인지 확인하지 못하면 허락이 있어도 재현 테스트를 돌리지 않는다',
    );

    const check = step.indexOf('--json isCrossRepository');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(step.indexOf('worktree add --detach'));
    expect(check).toBeLessThan(step.indexOf('gh repo view'));
  });

  it('원격 브랜치에 이미 있는 커밋만 실행하고 나머지는 허락이 없으면 미증명으로 둔다', () => {
    expect(step).toContain('| `local`, `none` | 저장소 확인이 `SAME_REPO`를 낼 때 |');
    expect(step).toContain('조건에 안 맞고 실행해도 된다는 답도 없으면 `미증명`으로 둡니다');
    expect(step).toContain(
      "`github`이면 `$(git remote)`를 `'<baseRemote>'`로 바꿔 그 하나만 봅니다",
    );
    expect(step).toContain('git remote로 등록해 둔 것은 근거로 쓰지 않습니다');
    expect(step).toContain(
      '쓰기 권한이 없는 저장소를 clone해서 리뷰해도 허락이 없으면 `미증명`입니다',
    );
    expect(step.indexOf('gh repo view')).toBeLessThan(step.indexOf('git fetch -q --stdin'));
    expect(step).toContain('다른 계정을 찾아보거나 바꾸지 않습니다');
    expect(step).toContain('`gh` 활성 계정 <계정>에 <저장소> 쓰기 권한이 없어');
    expect(step).toContain('`gh auth status`로 활성 계정을 확인해 주세요');
    expect(step).toContain(
      '이 확인을 통과하지 못했고 `yes`도 아니면 리뷰의 테스트를 하나도 돌리지 않습니다',
    );
    expect(step).not.toMatch(/git log -g/);
    expect(shared).toContain(
      '내게 쓰기 권한이 있는 저장소의 원격 브랜치에 이미 올라간 커밋만 실행한다',
    );
    expect(shared).toContain(
      '쓰기 권한이 없는 저장소를 clone해서 리뷰할 때도 허락이 없으면 `미증명`이다',
    );
    expect(shared).toContain('하나라도 확인하지 못하면 `미증명`으로 둔다');
  });

  it('푸시 전에 도는 ship의 로컬 리뷰는 대부분 미증명이라고 알린다', () => {
    const notice = /푸시 전에 도는 `ship`의 로컬 리뷰는 대부분 `미증명`으로 나/;
    expect(sectionStartingWith(review, '### 1.1단계')).toContain(
      '푸시하지 않은 커밋은 받아 둔 실행 허락이 있어야 통과합니다',
    );
    for (const text of [step, shared, read('docs/06-code-review.md')]) expect(text).toMatch(notice);
  });

  it('제안 검증이 실패해도 건너뛰지 않고 로컬 PR 체크아웃도 출처부터 확인한다', () => {
    const verify = sectionStartingWith(review, '### 3.7단계');
    expect(verify).toContain('초안 그대로 3.8단계로 넘기고');
    expect(step).toContain('제안 검증이 실패했으면 이슈 초안에서 고릅니다');

    const checkout = sectionStartingWith(review, '### 1.1단계');
    expect(checkout.indexOf('3.8단계의 출처 확인')).toBeGreaterThan(-1);
    expect(checkout.indexOf('3.8단계의 출처 확인')).toBeLessThan(
      checkout.indexOf('gestalt pr checkout <id> --json'),
    );
    expect(checkout).toContain('통과하지 못하면 체크아웃도 테스트도 하지 않고 1.15단계로 갑니다');
    expect(step).toContain('같은 `headSha`로 이미 확인했으면 그 결과를 씁니다');
  });

  it('테스트를 돌리기 직전에 워크트리의 커밋이 확인한 커밋인지 다시 본다', () => {
    const checkout = sectionStartingWith(review, '### 1.1단계');
    const verify = checkout.indexOf('echo CHECKOUT_OK');
    expect(verify).toBeGreaterThan(checkout.indexOf('gestalt pr checkout <id> --json'));
    expect(verify).toBeLessThan(checkout.indexOf('`path`로 옮겨 가 테스트를 돌리고'));
    expect(checkout).toContain('의존성을 설치하거나 테스트를 돌리기 전에 봅니다');
    expect(checkout).toContain('설치할 때는 `--ignore-scripts`를 붙입니다');
    expect(checkout).toContain('`<headSha>`는 위 응답이 아니라 `show`의 값입니다');
    expect(step).toContain('`gestalt pr checkout` 응답의 `headSha`는 넣지 않습니다');
    expect(checkout.indexOf('3.8단계의 출처 확인')).toBeLessThan(verify);
    expect(checkout).toContain('`CHECKOUT_OK`가 안 나오면 설치도 테스트도 정리도 하지 않고');
    expect(checkout).toContain('execution-evidence.md#떼어-둔-워크트리가-다를-때');
    expect(read('plugin/skills/review/references/execution-evidence.md')).toContain(
      '\n## 떼어 둔 워크트리가 다를 때\n',
    );

    const head = prompt.indexOf('git rev-parse HEAD를 돌린다. <headSha>와 다르면');
    expect(head).toBeGreaterThan(-1);
    expect(head).toBeLessThan(prompt.indexOf('의존성을 락파일 그대로 설치한다'));
  });

  it('설치 스크립트를 꺼서 못 돌린 테스트는 실패로 세지 않고 다시 켜지도 않는다', () => {
    expect(step).toContain('문제의 재현이나 테스트 실패로 세지 않고 못 돌린 것으로 적습니다');
    expect(step).toContain('스크립트를 다시 켜서 재시도하지 않습니다');
    expect(prompt.replace(/\s+/g, ' ')).toContain(
      '스크립트를 꺼서 테스트가 못 돌아도 unproven이고 스크립트를 다시 켜서 재시도하지 않는다',
    );
  });

  it('리뷰한 커밋이 PR에 등록된 커밋과 같을 때만 실행한다', () => {
    const compare = step.indexOf('echo REVIEWED_HEAD');
    expect(compare).toBeGreaterThan(step.indexOf('^[0-9a-f]{40}$'));
    expect(compare).toBeLessThan(step.indexOf('gh pr view'));
    expect(compare).toBeLessThan(step.indexOf('for remote in $(git remote)'));
    expect(step).toContain(
      '`REVIEWED_HEAD`가 안 나오거나 어느 커밋을 리뷰했는지 확인하지 못하면 아래 확인으로 넘어가지 않고 `미증명`으로 둡니다',
    );
    expect(step).toContain('1.1단계의 확인 결과를 다시 쓸 때도 이 비교는 새로 합니다');
    expect(shared).toContain('리뷰한 커밋과 PR에 등록된 커밋이 같을 때만 실행한다');
    const fix = read('plugin/skills/review/references/fix.md');
    expect(fix).toContain('PR을 다시 조회해 받습니다');
    expect(fix).toContain('다르거나 조회하지 못하면 `미증명`으로 둡니다');
  });

  it('원격이 여럿이라 막힌 이유도 여럿이면 저장소마다 모두 적는다', () => {
    expect(step).toContain('하나만 고르지 않고 나온 줄을 모두 적습니다');
    expect(step).toContain('| `CHECK_FAILED`가 나옴 |');
  });

  it('고친 뒤에는 커밋하고 푸시해야 증거를 만든다고 안내한다', () => {
    expect(read('plugin/skills/review/references/fix.md')).toContain(
      '수정을 커밋하고 원격 브랜치에 푸시한 뒤에만 돕니다',
    );
    expect(step).toContain('커밋했어도 푸시하기 전이면 아래 확인에서 `미증명`이 됩니다');
  });

  it('명령에 넣을 값은 형식을 먼저 보고 안 맞으면 실행하지 않는다', () => {
    for (const rule of ['^[0-9a-f]{40}$', '^[0-9]+$', '^[A-Za-z0-9._/-]+$', '^[A-Za-z0-9._-]+$'])
      expect(step).toContain(`\`${rule}\``);
    expect(step).toContain('하나라도 안 맞으면 명령을 돌리지 않고 `미증명`으로 둡니다');
    expect(step.indexOf('^[0-9a-f]{40}$')).toBeLessThan(step.indexOf('gh pr view'));

    const refs = sectionStartingWith(review, '### 3.7단계');
    expect(refs).toContain("`git rev-parse '<커밋>^'` | `git rev-parse '<커밋>^{commit}'`");
  });

  it('GitHub 코멘트에는 리포트의 증거 블록을 옮기고 접은 제목은 HTML로 굵게 쓴다', () => {
    expect(sectionStartingWith(review, '### 4.5단계')).toContain(
      "'실행 증거', '재현 안 됨', '미증명'으로 시작하는 블록도 고치지 않는다",
    );
    expect(sectionStartingWith(review, '### 4.7단계')).toContain(
      '`evidence`가 있는 이슈의 코멘트에는 메인 세션이 본문 끝에 그 블록을 붙입니다',
    );
    expect(step).toContain('`code-review-writer`에게는 `evidence`를 넘기지 않습니다');

    const folded = codeBlockContainingIn(review, HEADING, '<details>');
    expect(folded.match(/<summary>.*<\/summary>/)![0]).not.toContain('**');
    expect(folded).toMatch(/<\/summary>\n\n/);
    expect(folded).toMatch(/\n\n<\/details>/);
  });
});
