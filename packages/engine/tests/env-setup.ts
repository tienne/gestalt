import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// 루트 tests/env-setup.ts에서 core 테스트가 쓰는 것만 옮겼다. 루트에서 돌 때는 루트 파일이 대신 걸린다.
// 사용자 홈을 안 건드리게 GESTALT_HOME을 워커 번호별 임시 자리로 돌린다
const home = resolve('.gestalt-test', `home-${process.env['VITEST_POOL_ID'] ?? '0'}`);
mkdirSync(home, { recursive: true });
process.env['GESTALT_HOME'] = home;

// 워커를 재사용하면 두 번째 파일부터 진짜 process.exit이 불려 같은 워커의 테스트가 함께 끊긴다
process.exit = ((code?: number | string | null) => {
  throw new Error(`process.exit unexpectedly called with "${code ?? process.exitCode ?? 0}"`);
}) as typeof process.exit;

process.exitCode = undefined;

// engine의 agent-sync가 Orca 세션 변수를 읽는다. 테스트를 Orca 터미널에서 돌려도 그 값이 새어 들지 않게 지운다
delete process.env['ORCA_TERMINAL_HANDLE'];
delete process.env['ORCA_STRUCTURED_SESSION'];
delete process.env['ORCA_AGENT_SESSION_ID'];
delete process.env['ORCA_AGENT_SESSION_TOOL_TOKEN'];
