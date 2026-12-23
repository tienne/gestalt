import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeLastRun } from '#conductor/conductor/archive.js';
import { runCli, type CliResult } from './cli.js';

/**
 * 계약 테스트가 쓰는 주문과 워커 픽스처. 테스트 파일마다 패키지 경로를 적지 않고 여기서만 가져온다.
 * 픽스처 자리가 바뀌면 이 줄만 고치므로 계약 테스트 diff에는 기대값 변경만 남는다
 */
export { order, worker } from '../../packages/conductor/tests/unit/conductor/fixtures.js';

/**
 * 컨덕터 CLI 계약 테스트의 공용 자리. 명령을 `gestalt conductor ...` 그대로 돌리고
 * 사용자 홈과 셸 환경이 끼지 않게 임시 홈, 상태 저장소, 가짜 오르카를 한 디렉토리 아래 둔다.
 */
export interface ContractEnv {
  base: string;
  home: string;
  /** 명령을 돌리는 작업 디렉토리. 레포 gestalt.json을 안 읽게 비워 둔다 */
  cwd: string;
  stateDir: string;
  bin: string;
}

const made: string[] = [];

export function contractEnv(): ContractEnv {
  const base = resolve('.gestalt-test', `conductor-contract-${randomUUID()}`);
  const env = {
    base,
    home: join(base, 'home'),
    cwd: join(base, 'cwd'),
    stateDir: join(base, 'state'),
    bin: join(base, 'bin'),
  };
  for (const dir of [env.home, env.cwd, env.stateDir, env.bin]) mkdirSync(dir, { recursive: true });
  made.push(base);
  return env;
}

export function cleanupContractEnvs(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** 일일 보관을 `at`에 이미 돈 것으로 적어 둔다. 새 저장소의 첫 tick은 보관 뒤 1초를 기다리는데 그걸 건너뛴다 */
export function skipDailyArchive(env: ContractEnv, at: Date): void {
  writeLastRun(env.stateDir, { at: at.toISOString() });
}

/** `~/.gestalt/conductor.json` 자리에 사용자 컨덕터 설정을 둔다 */
export function writeUserConductorConfig(env: ContractEnv, config: Record<string, unknown>): void {
  mkdirSync(join(env.home, '.gestalt'), { recursive: true });
  writeFileSync(join(env.home, '.gestalt', 'conductor.json'), JSON.stringify(config));
}

/**
 * 셸에서 물려받으면 판정이 바뀌는 값을 모두 비우고 임시 홈을 가리킨다.
 * PATH에서 진짜 orca를 빼야 detectOrca가 가짜만 본다.
 */
function isolatedEnv(env: ContractEnv): Record<string, string | undefined> {
  return {
    GESTALT_HOME: env.home,
    CLAUDE_CONFIG_DIR: join(env.base, 'claude'),
    PATH: `${env.bin}:/usr/bin:/bin`,
    CLAUDE_CODE_SESSION_ID: undefined,
    GESTALT_CONDUCTOR_WORKER_ID: undefined,
    GESTALT_CONDUCTOR_STATE_DIR: undefined,
    GESTALT_CONDUCTOR_MAX_WORKERS: undefined,
    ORCA_CLI_COMMAND: undefined,
    ORCA_AGENT_SESSION_ID: undefined,
    ORCA_AGENT_SESSION_TOOL_TOKEN: undefined,
    ORCA_TERMINAL_HANDLE: undefined,
    ORCA_STRUCTURED_SESSION: undefined,
  };
}

/** `gestalt conductor <args> --state-dir <임시 저장소>`를 테스트 프로세스 안에서 돌린다 */
export function conductor(
  env: ContractEnv,
  args: string[],
  extraEnv: Record<string, string | undefined> = {},
): Promise<CliResult> {
  return gestalt(env, ['conductor', ...args, '--state-dir', env.stateDir], extraEnv);
}

/** `gestalt <args>`를 같은 임시 홈과 환경에서 돌린다. 상태 저장소 플래그는 안 붙인다 */
export function gestalt(
  env: ContractEnv,
  args: string[],
  extraEnv: Record<string, string | undefined> = {},
): Promise<CliResult> {
  return runCli(args, { cwd: env.cwd, env: { ...isolatedEnv(env), ...extraEnv } });
}

export interface BotChat {
  botId: string;
  name: string;
  chatId: string;
}

export interface FakeOrcaOptions {
  /** `bot chats`가 돌려줄 지금 채팅. 없으면 봇 채팅이 아니라고 답한다 */
  caller?: BotChat;
  /** `bot list`가 돌려줄 봇 */
  bots?: BotChat[];
  /** terminal rename, chat rename의 종료 코드 */
  renameExit?: number;
  /** terminal close의 종료 코드 */
  closeExit?: number;
  /** agent launch가 돌려줄 응답 */
  launchReply?: unknown;
  /** `bot item show`가 돌려줄 항목(result 자리). 없으면 못 찾았다고 답한다 */
  item?: unknown;
}

/** 오르카 CLI 자리에 둘 셸 스크립트를 만들고 그걸 가리키는 환경 변수를 돌려준다 */
export function fakeOrca(
  env: ContractEnv,
  options: FakeOrcaOptions = {},
): { vars: Record<string, string> } {
  const exe = join(env.bin, 'orca');
  const chats = options.caller
    ? {
        ok: true,
        result: {
          bot: options.caller.name,
          chats: [{ id: options.caller.chatId, self: true, closed: false }],
        },
      }
    : {
        ok: false,
        error: {
          code: 'invalid_argument',
          message: 'Name the bot with --bot, or run this from the bot’s chat.',
        },
      };
  const roster = {
    ok: true,
    result: {
      bots: (options.bots ?? (options.caller ? [options.caller] : [])).map((b) => ({
        id: b.botId,
        name: b.name,
        paused: false,
      })),
    },
  };
  // 응답은 스크립트에 박지 않고 파일로 둔다. 셸 인용이 값 속 따옴표나 백슬래시에 안 깨지게 한다
  const reply = (name: string, body: unknown) => {
    const file = join(env.base, name);
    writeFileSync(file, JSON.stringify(body));
    return file;
  };
  const chatsFile = reply('orca-chats.json', chats);
  const rosterFile = reply('orca-bots.json', roster);
  const launchFile = reply('orca-launch-reply.json', options.launchReply ?? {});
  const itemFile = reply(
    'orca-item.json',
    options.item === undefined
      ? { ok: false, error: { code: 'not_found', message: 'item not found' } }
      : { ok: true, result: options.item },
  );
  writeFileSync(
    exe,
    [
      '#!/bin/sh',
      'case "$1 $2" in',
      `"bot chats") cat '${chatsFile}'; exit ${options.caller ? 0 : 1} ;;`,
      `"bot list") cat '${rosterFile}' ;;`,
      `"terminal rename"|"chat rename") exit ${options.renameExit ?? 0} ;;`,
      `"terminal close") exit ${options.closeExit ?? 0} ;;`,
      `"agent launch") cat '${launchFile}' ;;`,
      `"bot item") cat '${itemFile}'; exit ${options.item === undefined ? 1 : 0} ;;`,
      '*) exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(exe, 0o755);
  return { vars: { ORCA_CLI_COMMAND: exe } };
}

/** gh 자리에 늘 실패하는 스크립트를 둔다. CI 러너에는 진짜 gh가 /usr/bin에 있어서 막아 둬야 한다 */
export function failingGh(env: ContractEnv, stderr = 'gh unavailable'): void {
  const exe = join(env.bin, 'gh');
  writeFileSync(exe, `#!/bin/sh\nprintf '%s\\n' '${stderr}' >&2\nexit 1\n`);
  chmodSync(exe, 0o755);
}

const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export interface NormalizeOptions {
  /** ISO 시각을 `<time>`으로 덮는다. 시계를 멈춘 테스트는 끄고 값까지 본다 */
  time?: boolean;
  /** 이 테스트만의 추가 치환. 문자열은 그대로, 정규식은 replace로 바꾼다 */
  extra?: [RegExp | string, string][];
}

/**
 * 실행마다 바뀌는 값을 자리 표시로 바꾼다. 임시 디렉토리 경로, UUID, pid는 늘 덮고 ISO 시각은 고를 수 있다.
 * 경로는 저장소를 먼저 바꿔야 `<base>/state`가 `<state>`로 남는다.
 */
export function normalize(text: string, env: ContractEnv, options: NormalizeOptions = {}) {
  let out = text.split(env.stateDir).join('<state>').split(env.base).join('<base>');
  for (const [from, to] of options.extra ?? [])
    out = typeof from === 'string' ? out.split(from).join(to) : out.replace(from, to);
  if (options.time !== false) out = out.replace(ISO, '<time>');
  return out.replace(UUID, '<uuid>').replace(/pid \d+/g, 'pid <pid>');
}

/** 종료 코드와 stdout, stderr 줄을 한 값으로 묶는다. 줄 순서까지 한 번에 고정한다 */
export function shot(r: CliResult, env: ContractEnv, options?: NormalizeOptions) {
  return {
    status: r.status,
    stdout: lines(r.stdout, env, options),
    stderr: lines(r.stderr, env, options),
  };
}

/** 출력을 줄 단위로 나누고 정규화한다. 끝의 빈 줄은 뺀다 */
export function lines(text: string, env: ContractEnv, options?: NormalizeOptions) {
  const body = normalize(text, env, options);
  return body === '' ? [] : body.replace(/\n$/, '').split('\n');
}
