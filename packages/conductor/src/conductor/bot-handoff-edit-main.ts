import { pathToFileURL } from 'node:url';
import { runAutomationEdit } from './bot-handoff-edit.js';
import { currentBotOwner } from './bot-owner.js';
import { isSessionId } from './handoff.js';
import { retargetBotAutomation } from './orca-automation.js';

/**
 * 편집 자식 프로세스의 진입점. launchAutomationEdit이 이 파일을 띄운다.
 * 프로세스의 인자와 환경 변수, 종료 코드는 이 파일에서만 다룬다
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [store, coordinationDir, request, approval, attempt] = process.argv.slice(2);
  const env = process.env;
  void (async () => {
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
  })().catch(() => {
    process.exitCode = 1;
  });
}
