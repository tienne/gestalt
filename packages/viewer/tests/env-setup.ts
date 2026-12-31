import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { installLegacyZodMessages } from '#core/utils/zod-messages.js';

// 패키지만 따로 돌 때도 테스트가 사용자 홈을 안 건드리게 GESTALT_HOME을 임시 자리로 돌린다.
// 파일이 병렬로 돌면 워커끼리 홈을 같이 쓰다 서로 덮어써서 워커 번호로 나눈다
const home = resolve('.gestalt-test', `home-${process.env['VITEST_POOL_ID'] ?? '0'}`);
mkdirSync(home, { recursive: true });
process.env['GESTALT_HOME'] = home;

// 테스트가 실제 레포의 memory.json과 outcomes.json에 못 쓰게 막는다. 하위 프로세스도 물려받는다
process.env['GESTALT_TEST_WRITE_GUARD'] = '1';

// 인프라 그림의 벤더 아이콘은 auto면 네트워크로 받으러 간다. 테스트는 캐시만 보고 받지 않는다
process.env['GESTALT_ARCH_ICONS'] = 'offline';

// 테스트는 CLI 진입점을 안 거치므로 zod 기본 문구를 여기서 맞춘다
installLegacyZodMessages();

// 워커를 재사용하면 두 번째 파일부터 진짜 process.exit이 불려 같은 워커의 테스트가 함께 끊긴다
process.exit = ((code?: number | string | null) => {
  throw new Error(`process.exit unexpectedly called with "${code ?? process.exitCode ?? 0}"`);
}) as typeof process.exit;

process.exitCode = undefined;

// Orca 터미널에서 테스트를 돌려도 Orca 세션 변수가 새어 들지 않게 지운다. 루트 tests/env-setup.ts와 같다
delete process.env['ORCA_TERMINAL_HANDLE'];
delete process.env['ORCA_STRUCTURED_SESSION'];
delete process.env['ORCA_AGENT_SESSION_ID'];
delete process.env['ORCA_AGENT_SESSION_TOOL_TOKEN'];
