import { join } from 'node:path';
import { PROMPTS_DIR } from './archive.js';
import {
  detectOrca,
  GitWorktreeLauncher,
  OrcaLauncher,
  SubagentLauncher,
  type LauncherSet,
} from './launcher.js';
import type { Ctx } from './run-context.js';

/** 저장소 자리와 설정으로 런처 묶음을 만든다. 오르카 런처는 오르카 CLI를 찾았을 때만 넣는다 */
export function launchersFor(
  ctx: Pick<Ctx, 'store' | 'config'>,
  env: NodeJS.ProcessEnv,
): { launchers: LauncherSet; orcaAvailable: boolean } {
  const promptDir = join(ctx.store.dir, PROMPTS_DIR);
  const orca = detectOrca(env);
  const launchers: LauncherSet = {
    subagent: new SubagentLauncher({ promptDir }),
    'git-worktree': new GitWorktreeLauncher({
      worktreeRoot: join(ctx.store.dir, 'worktrees'),
      promptDir,
      repoPaths: ctx.config.repoPaths,
    }),
  };
  if (orca) {
    launchers['orca-worktree'] = new OrcaLauncher({
      orcaCommand: orca,
      promptDir,
      repoPaths: ctx.config.repoPaths,
    });
  }
  return { launchers, orcaAvailable: orca !== undefined };
}
