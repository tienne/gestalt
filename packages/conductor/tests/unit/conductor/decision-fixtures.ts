import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockedTasksPath, replaceBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import {
  pendingCommandId,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { commandRepoKey } from '#engine/execute/command-trust/approvals.js';
import { humanEyeHome } from './human-eye-fixtures.js';

/** 세 가지 대기 목록을 다 올릴 수 있는 임시 홈. 사람 확인은 humanEyeHome의 것을 그대로 쓴다 */
export function decisionHome() {
  const base = humanEyeHome();
  const root = process.env['GESTALT_HOME']!;
  return {
    ...base,
    root,
    /** 주문에 안 이어지는 명령 승인을 올리고 id를 돌려준다 */
    addCommand(command = 'pnpm run e2e'): string {
      syncPendingCommands(root, {
        add: [{ command, acId: 'AC-1', sessionId: 's1', segments: [command], riskPatterns: [] }],
        settled: [],
      });
      return pendingCommandId(commandRepoKey(root), command);
    },
    addBlocked(worktreePath: string, id = 'block-0a1b2c3d'): string {
      replaceBlockedTasks(`s-${id}`, [
        {
          id,
          sessionId: `s-${id}`,
          repoRoot: root,
          worktreePath,
          taskId: 'T-1',
          title: '합계 계산',
          failures: 3,
          reason: '테스트가 계속 실패해요',
          blockedAt: '2026-11-01T02:00:00.000Z',
        },
      ]);
      return id;
    },
    breakLists(): void {
      for (const path of [pendingCommandsPath(), blockedTasksPath()]) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, '{ 깨짐');
      }
      base.breakFile();
    },
    /** 워커 작업 폴더로 쓸 실제 폴더 */
    folder(name: string): string {
      const path = join(root, name);
      mkdirSync(path, { recursive: true });
      return path;
    },
  };
}
