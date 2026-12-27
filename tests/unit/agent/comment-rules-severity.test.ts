import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const rulebook = readFileSync(
  join(process.cwd(), 'plugin/role-agents/_shared/references/comment-rules.md'),
  'utf-8',
);

function severityOf(ruleId: string): string | undefined {
  const row = rulebook.split('\n').find((line) => line.startsWith(`| ${ruleId} |`));
  return row?.split(' | ').at(-2);
}

describe('comment-rules 심각도', () => {
  // high면 테스트 없는 단언 하나가 리뷰 라운드를 통째로 막는다
  it('CM-8은 warning이고 코드와 어긋난 주석(CM-5)은 high다', () => {
    expect(severityOf('CM-8')).toBe('warning');
    expect(severityOf('CM-5')).toBe('high');
  });
});
