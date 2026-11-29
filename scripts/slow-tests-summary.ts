/**
 * vitest JSON 리포터 결과로 느린 테스트 파일을 요약한다 (CI test 잡의 요약 단계).
 *
 * 가장 느린 파일 10개를 마크다운 표로 $GITHUB_STEP_SUMMARY에 붙이고 (없으면 stdout),
 * unit 프로젝트 파일 중 5초를 넘는 파일은 `::warning` 줄로 stdout에 낸다.
 * 러너 상태에 따라 시간이 흔들려서 경고만 달고 늘 종료 코드 0으로 끝난다.
 *
 * 사용: tsx scripts/slow-tests-summary.ts <vitest JSON 리포트 경로>
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOP_COUNT = 10;
export const UNIT_WARN_SECONDS = 5;
const CONTRACT_SUFFIX = '.contract.test.ts';

export interface FileDuration {
  /** 레포 루트 기준 상대 경로 */
  file: string;
  seconds: number;
}

interface JsonTestResult {
  name?: unknown;
  startTime?: unknown;
  endTime?: unknown;
}

/** JSON 리포트의 testResults에서 파일별 실행 시간을 뽑는다. 꼴이 틀린 항목은 건너뛴다 */
export function readFileDurations(report: unknown, root: string): FileDuration[] {
  const results = (report as { testResults?: unknown } | null)?.testResults;
  if (!Array.isArray(results)) return [];
  const out: FileDuration[] = [];
  for (const item of results as JsonTestResult[]) {
    const { name, startTime, endTime } = item ?? {};
    if (typeof name !== 'string' || typeof startTime !== 'number' || typeof endTime !== 'number') {
      continue;
    }
    const file = isAbsolute(name) ? relative(root, name) : name;
    out.push({
      file: file.split('\\').join('/'),
      seconds: Math.max(0, endTime - startTime) / 1000,
    });
  }
  return out;
}

/** 오래 걸린 순으로 정렬한다. 시간이 같으면 경로 순이다 */
export function sortByDuration(files: readonly FileDuration[]): FileDuration[] {
  return [...files].sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
}

/** contract 접미사가 없는 테스트 파일은 unit 프로젝트에 든다 */
export function isUnitFile(file: string): boolean {
  return !file.endsWith(CONTRACT_SUFFIX);
}

/** 기준을 넘는 unit 파일만 오래 걸린 순으로 고른다 */
export function slowUnitFiles(
  files: readonly FileDuration[],
  thresholdSeconds = UNIT_WARN_SECONDS,
): FileDuration[] {
  return sortByDuration(files.filter((f) => isUnitFile(f.file) && f.seconds > thresholdSeconds));
}

function formatSeconds(seconds: number): string {
  return seconds.toFixed(1);
}

export function renderTable(files: readonly FileDuration[], limit = TOP_COUNT): string {
  const top = sortByDuration(files).slice(0, limit);
  if (top.length === 0) return '### 느린 테스트 파일\n\nJSON 리포트에 파일 결과가 없어요.\n';
  const rows = top.map(
    (f, i) =>
      `| ${i + 1} | \`${f.file}\` | ${isUnitFile(f.file) ? 'unit' : 'contract'} | ${formatSeconds(f.seconds)} |`,
  );
  return [
    `### 느린 테스트 파일 상위 ${top.length}개`,
    '',
    '| 순위 | 파일 | 프로젝트 | 시간(초) |',
    '|---:|---|---|---:|',
    ...rows,
    '',
  ].join('\n');
}

// 워크플로 명령의 값과 속성에서 줄바꿈과 구분자가 명령을 깨지 않게 바꾼다
function escapeData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(value: string): string {
  return escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function warningLines(
  files: readonly FileDuration[],
  thresholdSeconds = UNIT_WARN_SECONDS,
): string[] {
  return slowUnitFiles(files, thresholdSeconds).map(
    (f) =>
      `::warning file=${escapeProperty(f.file)},title=${escapeProperty('느린 unit 테스트')}::` +
      escapeData(
        `${f.file}가 ${formatSeconds(f.seconds)}초 걸렸어요 (unit 기준 ${thresholdSeconds}초)`,
      ),
  );
}

export interface SummaryIo {
  root: string;
  summaryPath?: string;
  readText: (path: string) => string | undefined;
  appendSummary: (path: string, text: string) => void;
  stdout: (line: string) => void;
}

/** 요약을 쓰고 경고 줄을 낸다. 어떤 입력이 와도 던지지 않는다 */
export function runSummary(reportPath: string | undefined, io: SummaryIo): void {
  try {
    if (!reportPath) {
      io.stdout('[slow-tests] JSON 리포트 경로가 없어 건너뛰어요');
      return;
    }
    const text = io.readText(reportPath);
    if (text === undefined) {
      io.stdout(`[slow-tests] ${reportPath}가 없어 건너뛰어요`);
      return;
    }
    const files = readFileDurations(JSON.parse(text) as unknown, io.root);
    const table = renderTable(files);
    if (io.summaryPath) io.appendSummary(io.summaryPath, `${table}\n`);
    else io.stdout(table);
    for (const line of warningLines(files)) io.stdout(line);
  } catch (err) {
    io.stdout(`[slow-tests] 요약을 만들지 못했어요: ${(err as Error).message}`);
  }
}

const __filename = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  runSummary(process.argv[2], {
    root: process.cwd(),
    summaryPath: process.env['GITHUB_STEP_SUMMARY'] || undefined,
    readText: (path) => (existsSync(path) ? readFileSync(path, 'utf-8') : undefined),
    appendSummary: (path, text) => appendFileSync(path, text),
    stdout: (line) => console.log(line),
  });
  process.exit(0);
}
