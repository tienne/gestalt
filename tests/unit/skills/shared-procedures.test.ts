import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string) => readFileSync(resolve(rel), 'utf-8');
const skill = (name: string) => read(`plugin/skills/${name}/SKILL.md`);

/**
 * 스킬 여럿이 같은 절차를 따로 적어 두면 한쪽만 고쳐져 갈라진다(명령 꼴이 실제로 갈렸다).
 * 공유 문서 하나만 절차를 적고 스킬은 그 문서를 가리키는지 본다.
 */
describe('로컬 PR 가리기 공유 절차', () => {
  const doc = read('plugin/skills/_shared/local-pr-lookup.md');

  it('공유 문서가 조회 명령과 커밋 기준 걸러내기를 적는다', () => {
    expect(doc).toContain('gestalt pr --json list');
    expect(doc).toContain('git merge-base --is-ancestor <PR의 headSha> HEAD');
    expect(doc).toContain('head가 뒤처진 로컬 PR이 있을 수 있어요');
  });

  it.each(['pr', 'review', 'review-reply', 'ship'])(
    '%s는 공유 문서를 가리키고 절차를 옮겨 적지 않는다',
    (name) => {
      const body = skill(name);
      expect(body).toContain('../_shared/local-pr-lookup.md');
      expect(body).not.toContain('git merge-base --is-ancestor <PR의 headSha> HEAD');
      expect(body).not.toContain('gestalt pr list --json');
    },
  );

  it('review의 재리뷰 비교 표는 다른 용도라 본문에 남는다', () => {
    expect(skill('review')).toContain('--is-ancestor <sinceSha> <headSha>');
  });
});
