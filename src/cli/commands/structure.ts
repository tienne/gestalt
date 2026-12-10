import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  formatCompare,
  formatDeterminism,
  formatReport,
  formatRulesCheck,
  formatSnapshot,
  listStructureExtractors,
  promptingTrust,
  readStructureConfig,
  structureDeterminism,
  structureDiff,
  structureExtract,
  structureRegistry,
  structureRules,
  structureSnapshot,
  type SnapshotMode,
  type TrustPolicy,
  type TrustPrompt,
} from '#code-graph/structure/index.js';

export interface StructureCliOptions {
  repoRoot?: string;
  extractor?: string[];
  json?: boolean;
  /** commander의 `--no-cache`가 cache=false로 들어온다 */
  cache?: boolean;
  /** 툴체인을 돌리는 추출기와 사용자 추출기를 이번 실행에서 전부 믿는다 */
  trust?: boolean;
}

/** 테스트가 터미널과 환경 변수를 바꿔 끼우는 자리 */
export interface TrustTerminal {
  interactive: boolean;
  prompt: TrustPrompt;
}

/**
 * 사람이 터미널 앞에 있는지. 에이전트나 CI가 돌면 묻지 않고 기억한 신뢰로만 판정해서
 * 신뢰 안 된 추출기는 건너뛴다. 에이전트는 대개 TTY 없이 돌지만 TTY를 흉내 내는 하네스도 있어서
 * 알려진 환경 변수도 같이 본다
 */
function isInteractive(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env['CI'] || env['CLAUDECODE'] || env['GESTALT_ACTOR']) return false;
  return Boolean(process.stdin.isTTY && process.stderr.isTTY);
}

const askOnTty: TrustPrompt = async (ex, subject) => {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `추출기 ${ex.id}가 이 레포에서 \`${subject}\`를 돌립니다. 믿고 기억할까요? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
};

const systemTerminal = (): TrustTerminal => ({ interactive: isInteractive(), prompt: askOnTty });

function trustSettings(
  repoRoot: string,
  opts: StructureCliOptions,
  terminal: TrustTerminal,
): { allowToolchain?: boolean; trust?: TrustPolicy } {
  if (opts.trust) return { allowToolchain: true };
  // --json은 에이전트가 파싱하는 출력이라 묻는 글이 섞이면 안 된다
  if (terminal.interactive && !opts.json) {
    return { trust: promptingTrust(repoRoot, terminal.prompt) };
  }
  return {};
}

/** 명령 하나의 결과. 출력과 종료 코드를 돌려줘서 테스트가 process를 안 건드린다 */
export interface StructureCliResult {
  output: string;
  exitCode: number;
}

function common(opts: StructureCliOptions, terminal: TrustTerminal = systemTerminal()) {
  const repoRoot = resolve(opts.repoRoot ?? process.cwd());
  return {
    repoRoot,
    extractors: opts.extractor,
    noCache: opts.cache === false,
    ...trustSettings(repoRoot, opts, terminal),
  };
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function structureListCommand(opts: StructureCliOptions = {}): StructureCliResult {
  const wanted = opts.extractor?.length ? new Set(opts.extractor) : undefined;
  const repoRoot = resolve(opts.repoRoot ?? process.cwd());
  const registry = structureRegistry(readStructureConfig(repoRoot));
  const list = listStructureExtractors(registry).filter((ex) => !wanted || wanted.has(ex.id));
  if (opts.json) return { output: json(list), exitCode: 0 };
  const lines = list.map(
    (ex) =>
      `${ex.id}  ${ex.family}  ${ex.riskTier}  v${ex.version}\n  ${ex.description}\n  sources: ${ex.sources.join(', ')}`,
  );
  return { output: lines.join('\n'), exitCode: 0 };
}

export async function structureExtractCommand(
  opts: StructureCliOptions & { ref?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureExtract(repoRoot, { ...rest, ref: opts.ref });
  const exitCode = result.report.errors.length > 0 ? 1 : 0;
  if (opts.json) return { output: json(result), exitCode };
  return { output: formatReport(result.report), exitCode };
}

export async function structureDiffCommand(
  base: string,
  head: string | undefined,
  opts: StructureCliOptions,
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureDiff(repoRoot, { ...rest, base, head });
  const failed = result.base.report.errors.length + result.head.report.errors.length > 0;
  const exitCode = failed ? 1 : 0;
  if (opts.json) {
    return {
      output: json({
        changedFiles: result.changedFiles,
        diffs: result.diffs,
        base: result.base.report,
        head: result.head.report,
      }),
      exitCode,
    };
  }
  return { output: formatCompare(result), exitCode };
}

export async function structureDeterminismCommand(
  opts: StructureCliOptions & { ref?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureDeterminism(repoRoot, { ...rest, ref: opts.ref });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatDeterminism(result), exitCode };
}

export async function structureSnapshotCommand(
  mode: SnapshotMode,
  opts: StructureCliOptions & { dir?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureSnapshot(repoRoot, mode, { ...rest, dir: opts.dir });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatSnapshot(mode, result), exitCode };
}

export async function structureRulesCommand(
  opts: StructureCliOptions & { ref?: string; base?: string; rules?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureRules(repoRoot, {
    ...rest,
    ref: opts.ref,
    base: opts.base,
    rulesPath: opts.rules,
  });
  const failed = result.violations.length > 0 || result.errors.length > 0;
  const exitCode = failed ? 1 : 0;
  return { output: opts.json ? json(result) : formatRulesCheck(result), exitCode };
}

/** commander action에서 결과를 찍고 종료 코드를 건다 */
export async function printStructure(
  run: Promise<StructureCliResult> | StructureCliResult,
): Promise<void> {
  try {
    const { output, exitCode } = await run;
    console.log(output);
    if (exitCode !== 0) process.exitCode = exitCode;
  } catch (err) {
    console.error(`structure: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
