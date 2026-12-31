import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, vi } from 'vitest';
import { installLegacyZodMessages } from '#core/utils/zod-messages.js';

/**
 * 테스트가 사용자의 진짜 홈을 안 건드리게 한다.
 *
 * 테스트는 임시 레포에서 PR을 만들고 프로필을 쓰고 이벤트 DB를 연다. 격리하지 않으면
 * 돌릴 때마다 곧 사라질 경로와 테스트가 만든 값이 사용자 홈에 쌓인다.
 *
 * `~/.gestalt` 자리를 정하는 건 `packages/core/src/core/home.ts` 하나다. 레포 목록이랑 프로필,
 * 이벤트 DB, 업데이트 캐시가 전부 그 함수를 거치므로 이 한 줄이 넷을 함께 옮긴다.
 *
 * 테스트 파일이 병렬로 돌아서 워커끼리 홈을 같이 쓰면 레포 목록과 프로필을 서로
 * 덮어쓴다. 그래서 워커 번호(`VITEST_POOL_ID`)로 나눈다. 파일마다 새 디렉토리를
 * 만들지 않고 워커 수만큼만 생기게 해서 정리할 자리가 흩어지지 않는다.
 * `.gestalt-test/`는 테스트 DB가 이미 쓰는 칸이다.
 */
const home = resolve('.gestalt-test', `home-${process.env['VITEST_POOL_ID'] ?? '0'}`);
mkdirSync(home, { recursive: true });
process.env['GESTALT_HOME'] = home;

// 테스트가 실제 레포의 memory.json과 outcomes.json에 못 쓰게 막는다. 하위 프로세스도 물려받는다
process.env['GESTALT_TEST_WRITE_GUARD'] = '1';

// 인프라 그림의 벤더 아이콘은 auto면 네트워크로 받으러 간다. 테스트는 캐시만 보고 받지 않는다
process.env['GESTALT_ARCH_ICONS'] = 'offline';

// 테스트는 CLI 진입점을 안 거치므로 zod 기본 문구를 여기서 맞춘다
installLegacyZodMessages();

// vitest는 워커를 띄울 때 process.exit을 예외로 바꿔 두고 파일이 끝나면 원래 함수로 되돌린다.
// 커버리지 없이 돌면 워커를 재사용해서 두 번째 파일부터는 진짜 exit이 불리고 같은 워커의 테스트가 함께 끊긴다
process.exit = ((code?: number | string | null) => {
  throw new Error(`process.exit unexpectedly called with "${code ?? process.exitCode ?? 0}"`);
}) as typeof process.exit;

// 재사용된 워커에서는 앞 파일이 남긴 exitCode가 다음 파일까지 이어진다. 파일마다 비우고 시작한다
process.exitCode = undefined;

// 테스트의 tick이 연결된 Orca 탭을 바꾸거나 현재 봇 채팅의 운영권을 조회하지 않게 한다.
delete process.env['ORCA_TERMINAL_HANDLE'];
delete process.env['ORCA_STRUCTURED_SESSION'];
delete process.env['ORCA_AGENT_SESSION_ID'];
delete process.env['ORCA_AGENT_SESSION_TOOL_TOKEN'];

// 동기 테스트가 이어지면 워커가 60초 넘게 vitest의 응답을 못 읽고 onTaskUpdate 시간 초과로 실행 전체가 실패한다.
// 테스트가 끝날 때마다 이벤트 루프를 한 번 돌려 응답을 읽는다. 가짜 타이머를 켜 둔 테스트에서도 돌게 진짜 함수를 잡아 둔다.
// 재사용된 워커에는 앞 파일이 켠 가짜 타이머가 남을 수 있어 잡기 전에 푼다
vi.useRealTimers();
export const realSetImmediate = globalThis.setImmediate;
afterEach(() => new Promise<void>((done) => void realSetImmediate(done)));
