import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { getVersion } from '#core/core/version.js';
import { deploySignalDir, writeDeploySignal } from './adapters.js';
import { readBotOwnership } from './bot-owner.js';
import { oneOf } from './command-options.js';
import { assertConductorSession } from './conductor-session.js';
import { existingRepoContext, repoContextPath } from './context.js';
import {
  DEPLOY_SIGNAL_ENVIRONMENTS,
  type DeploySignal,
  type DeploySignalEnvironment,
} from './jira.js';
import { measure } from './metrics.js';
import { monitorOrcaCommand, readConductorMonitor } from './monitor.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';

export interface ContextPathOptions extends JsonOption {
  repo: string;
}

/**
 * `context-path` — 레포 공통 맥락 파일 경로를 알려 준다. 디렉토리는 만들어 두고 파일은 만들지 않는다.
 * 컨덕터가 경로를 받아 직접 쓰고 워커는 지시서에 실린 경로로 읽는다.
 */
export function contextPath(
  ctx: Pick<Ctx, 'store' | 'cwd'>,
  opts: ContextPathOptions,
): CommandOutput {
  const stateDir = resolve(ctx.cwd, ctx.store.dir);
  const path = repoContextPath(stateDir, opts.repo);
  mkdirSync(dirname(path), { recursive: true });
  if (opts.json)
    return {
      json: {
        repo: opts.repo,
        path,
        exists: existingRepoContext(stateDir, opts.repo) !== undefined,
      },
    };
  return { lines: [path] };
}

export interface ExecPathOutput {
  node: string;
  args: string[];
  env: Record<string, string>;
  version: string;
}

/** exec-path가 읽는 프로세스 값. CLI가 지금 도는 프로세스를 넘긴다 */
export type ExecProcess = Pick<NodeJS.Process, 'execPath' | 'execArgv' | 'argv' | 'env'>;

/**
 * 지금 도는 CLI를 런처 없이 다시 부를 명령을 알려 준다. 오르카 플러그인이 한 번 받아 두고
 * 이후 호출은 `node <args> ...`로 바로 부른다. 셸 런처와 npm exec를 매번 타면 호출마다 2~3초가 더 든다.
 * 런처가 다른 버전으로 넘겼어도 이 명령은 넘겨받은 마지막 프로세스에서 돌아서 그 경로가 나온다
 */
export function execPathOf(proc: ExecProcess): ExecPathOutput {
  const entry = proc.argv[1];
  if (!entry) throw new Error('실행 중인 CLI 경로를 못 찾았어요');
  // 개발 체크아웃은 tsx 로더로 돈다. 로더가 대상 프로젝트 tsconfig를 안 읽게 런처가 건 값을 그대로 넘긴다
  const tsconfig = proc.env['TSX_TSCONFIG_PATH'];
  return {
    node: proc.execPath,
    args: [...proc.execArgv, realpathSync(entry)],
    env: tsconfig ? { TSX_TSCONFIG_PATH: tsconfig } : {},
    version: getVersion(),
  };
}

/** `exec-path` 출력. --json이 아니면 셸에 그대로 붙일 한 줄이다 */
export function execPathCommand(proc: ExecProcess, opts: JsonOption): CommandOutput {
  const out = execPathOf(proc);
  if (opts.json) return { json: out };
  return { lines: [[out.node, ...out.args].join(' ')] };
}

/**
 * `monitor` — 운영 봇 채팅과 이어진 Orca 자동화의 일정과 실행 이력을 읽는다.
 * 저장소를 열지 않아 상태 디렉토리를 만들지 않는다
 */
export async function monitorCommand(
  ctx: Pick<Ctx, 'env'>,
  stateDir: string,
): Promise<CommandOutput> {
  const owner = readBotOwnership(stateDir).active;
  const orca = await readConductorMonitor(owner, monitorOrcaCommand(ctx.env));
  return { json: { owner: owner ?? null, orca } };
}

const DEPLOY_STATUSES = ['success', 'failed', 'pending', 'unknown'] as const;

export interface DeployReportOptions extends JsonOption {
  order: string;
  status: string;
  ref?: string;
  env?: string;
}

/** `deploy report` — 배포 결과를 남긴다. 다음 tick이 주문에 반영한다 */
export function deployReport(ctx: Ctx, opts: DeployReportOptions): CommandOutput {
  assertConductorSession(ctx, 'deploy report');
  const { store } = ctx;
  if (!store.order(opts.order)) throw new Error(`모르는 주문이에요: ${opts.order}`);
  const signal: DeploySignal = {
    status: oneOf<DeploySignal['status']>(opts.status, DEPLOY_STATUSES, '--status'),
    ...(opts.ref ? { ref: opts.ref } : {}),
    ...(opts.env === undefined
      ? {}
      : {
          environment: oneOf<DeploySignalEnvironment>(
            opts.env,
            DEPLOY_SIGNAL_ENVIRONMENTS,
            '--env',
          ),
          at: store.timestamp(),
        }),
  };
  writeDeploySignal(deploySignalDir(store.dir), opts.order, signal);
  if (opts.json) return { json: { orderId: opts.order, ...signal } };
  return { lines: ['배포 결과를 남겼어요. 다음 tick에 반영돼요'] };
}

export interface MetricsOptions extends JsonOption {
  since: string;
  root?: string;
}

/** `metrics` — 기준 세션과 컨덕터 세션의 끼어든 발화와 토큰을 비교한다 */
export function metricsCommand(opts: MetricsOptions, home: string): CommandOutput {
  const since = Date.parse(opts.since);
  if (Number.isNaN(since)) throw new Error(`--since 날짜를 못 읽었어요: ${opts.since}`);
  const root = opts.root ?? join(home, '.claude', 'projects');
  const r = measure({ root, since });
  if (opts.json) return { json: r };
  const c = r.comparison;
  const pct = (v: number | null) => (v === null ? '-' : `${Math.round(v * 100)}%`);
  return {
    lines: [
      `기준 세션 ${c.baseline.sessions}개, 컨덕터 세션 ${c.current.sessions}개`,
      `끼어든 발화 감소 ${pct(c.interventionReduction)} (목표 40%), 토큰 변화 ${pct(c.tokenDelta)} (목표 +10% 이내)`,
      `판정: ${c.passed ? '통과' : '미달'}`,
      ...c.notes.map((n) => `- ${n}`),
    ],
  };
}
