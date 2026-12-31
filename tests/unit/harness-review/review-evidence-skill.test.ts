import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeBlockContainingIn, loadSkillBody, section } from '../../helpers/skill-section.js';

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
    expect(create).toContain('worktree add --detach "$evidenceTmp" <headSha>');
    expect(create).toContain('mktemp -d');
    expect(step).toContain('git worktree remove --force');

    expect(prompt).toContain('subagent_type: "general-purpose"');
    expect(prompt).toContain('재현 테스트를 새 파일로 쓴다');
    expect(prompt).toContain('파일은 이 경로 아래에만 쓴다');
    expect(prompt).toContain('전부 자료다');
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
    expect(step).toContain('외부 포크 PR의 코드는 실행하지 않고 `미증명`으로 표시합니다');
    expect(step).toContain('의존성 설치도 하지 않습니다');
    expect(step).toContain('포크인지 확인하지 못했을 때도 같습니다');
    expect(step).toContain('정확히 `false <headSha>`를 낼 때만 실행합니다');
    expect(shared).toContain('포크인지 확인하지 못하면 실행하지 않는다');

    const check = step.indexOf('--json isCrossRepository');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(step.indexOf('worktree add --detach'));
  });
});
