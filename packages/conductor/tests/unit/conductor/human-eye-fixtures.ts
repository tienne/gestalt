import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  answerHumanEyeCheck,
  type HumanEyeAnswer,
  humanEyeChecksPath,
  upsertHumanEyeCheck,
} from '#engine/execute/human-eye-pending.js';

/** 사람 확인 대기 목록만 담는 임시 홈. 워커 번호로 나눈 공용 테스트 홈에는 다른 파일의 항목이 섞인다 */
export function humanEyeHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'human-eye-home-')));
  const previous = process.env['GESTALT_HOME'];
  process.env['GESTALT_HOME'] = home;
  return {
    /** 작업 폴더에 확인을 올리고 id를 돌려준다. answer를 주면 답까지 적는다 */
    add(worktreePath: string, answer?: HumanEyeAnswer): string {
      const { id } = upsertHumanEyeCheck({
        sessionId: worktreePath,
        repoRoot: home,
        worktreePath,
        acIds: ['AC-2'],
        criteria: ['버튼 색이 시안과 같다'],
        requestedAt: '2026-11-01T00:00:00.000Z',
      });
      if (answer) this.answer(id, answer);
      return id;
    },
    answer(id: string, answer: HumanEyeAnswer): void {
      answerHumanEyeCheck(id, answer, { answeredAt: '2026-11-01T01:00:00.000Z' });
    },
    breakFile(): void {
      mkdirSync(dirname(humanEyeChecksPath()), { recursive: true });
      writeFileSync(humanEyeChecksPath(), '{ 깨짐');
    },
    cleanup(): void {
      if (previous === undefined) delete process.env['GESTALT_HOME'];
      else process.env['GESTALT_HOME'] = previous;
      rmSync(home, { recursive: true, force: true });
    },
  };
}
