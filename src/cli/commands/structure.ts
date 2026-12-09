import { resolve } from 'node:path';
import {
  formatCompare,
  formatDeterminism,
  formatReport,
  formatRulesCheck,
  formatSnapshot,
  listStructureExtractors,
  structureDeterminism,
  structureDiff,
  structureExtract,
  structureRules,
  structureSnapshot,
  type SnapshotMode,
} from '#code-graph/structure/index.js';

export interface StructureCliOptions {
  repoRoot?: string;
  extractor?: string[];
  json?: boolean;
  /** commander의 `--no-cache`가 cache=false로 들어온다 */
  cache?: boolean;
}

/** 명령 하나의 결과. 출력과 종료 코드를 돌려줘서 테스트가 process를 안 건드린다 */
export interface StructureCliResult {
  output: string;
  exitCode: number;
}

function common(opts: StructureCliOptions) {
  return {
    repoRoot: resolve(opts.repoRoot ?? process.cwd()),
    extractors: opts.extractor,
    noCache: opts.cache === false,
  };
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function structureListCommand(opts: StructureCliOptions = {}): StructureCliResult {
  const wanted = opts.extractor?.length ? new Set(opts.extractor) : undefined;
  const list = listStructureExtractors().filter((ex) => !wanted || wanted.has(ex.id));
  if (opts.json) return { output: json(list), exitCode: 0 };
  const lines = list.map(
    (ex) =>
      `${ex.id}  ${ex.family}  ${ex.riskTier}  v${ex.version}\n  ${ex.description}\n  sources: ${ex.sources.join(', ')}`,
  );
  return { output: lines.join('\n'), exitCode: 0 };
}

export async function structureExtractCommand(
  opts: StructureCliOptions & { ref?: string },
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts);
  const result = await structureExtract(repoRoot, { ...rest, ref: opts.ref });
  const exitCode = result.report.errors.length > 0 ? 1 : 0;
  if (opts.json) return { output: json(result), exitCode };
  return { output: formatReport(result.report), exitCode };
}

export async function structureDiffCommand(
  base: string,
  head: string | undefined,
  opts: StructureCliOptions,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts);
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
): Promise<StructureCliResult> {
  const { repoRoot, extractors } = common(opts);
  const result = await structureDeterminism(repoRoot, { extractors, ref: opts.ref });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatDeterminism(result), exitCode };
}

export async function structureSnapshotCommand(
  mode: SnapshotMode,
  opts: StructureCliOptions & { dir?: string },
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts);
  const result = await structureSnapshot(repoRoot, mode, { ...rest, dir: opts.dir });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatSnapshot(mode, result), exitCode };
}

export async function structureRulesCommand(
  opts: StructureCliOptions & { ref?: string; base?: string; rules?: string },
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts);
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
