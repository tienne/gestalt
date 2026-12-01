import { pathToFileURL } from 'node:url';
import { runAutomationEdit } from './bot-handoff-edit.js';
import { currentBotOwner } from './bot-owner.js';
import { isSessionId } from './handoff.js';
import { retargetBotAutomation } from './orca-automation.js';

export interface EditMainInput {
  /** 프로세스 인자에서 앞의 node 경로와 스크립트 경로를 뺀 나머지 */
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}

/** 편집 자식 프로세스의 본문. 인자와 실행 자리가 맞지 않으면 던진다 */
export async function runEditMain({ argv, env }: EditMainInput): Promise<void> {
  const [store, coordinationDir, request, approval, attempt] = argv;
  if (
    !store ||
    !coordinationDir ||
    !isSessionId(request) ||
    !approval ||
    !isSessionId(attempt) ||
    env['GESTALT_CONDUCTOR_WORKER_ID'] ||
    (await currentBotOwner(env))
  )
    throw new Error('Orca 편집은 운영자 인계 요청에서 실행해 주세요');
  await runAutomationEdit({ store, coordinationDir, request, approval, attempt }, (id, chat) =>
    retargetBotAutomation(id, chat, env),
  );
}

/**
 * 편집 자식 프로세스의 진입점. launchAutomationEdit이 이 파일을 띄운다.
 * 프로세스의 인자와 환경 변수, 종료 코드는 이 블록에서만 다룬다
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runEditMain({ argv: process.argv.slice(2), env: process.env }).catch(() => {
    process.exitCode = 1;
  });
}
