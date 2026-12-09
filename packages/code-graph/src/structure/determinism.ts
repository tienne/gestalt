import type { Extractor, ExtractorOverride } from './extractor.js';
import { openRepoSource, type RepoSource } from './repo-source.js';
import type { ExtractionReport } from './report.js';
import { runExtractors } from './runner.js';
import { compareCodeUnits, serializeDocument } from './serialize.js';

/** 추출기 하나의 두 번 돌린 결과 비교 */
export interface DeterminismResult {
  extractor: string;
  ok: boolean;
  /** 첫 번째 출력 바이트 수 */
  bytes: number;
  /** 처음 어긋난 자리. 같으면 없다 */
  firstDifference?: { offset: number; first: string; second: string };
  /** 한 번이라도 오류가 났거나 한쪽만 돌았을 때 */
  error?: string;
}

export interface DeterminismReport {
  point: string;
  /** 돈 추출기가 전부 같았는지 */
  ok: boolean;
  results: DeterminismResult[];
  /** 첫 번째 실행의 리포트. 추출기별 시간이 여기 남는다 */
  report: ExtractionReport;
}

export interface DeterminismOptions {
  extractors: readonly Extractor[];
  overrides?: Readonly<Record<string, ExtractorOverride>>;
  allowToolchain?: boolean;
}

/** 앞뒤로 40자씩 잘라 어긋난 자리를 보여준다 */
function firstDifference(a: string, b: string): DeterminismResult['firstDifference'] {
  const len = Math.min(a.length, b.length);
  let i = 0;
  while (i < len && a[i] === b[i]) i++;
  if (i === len && a.length === b.length) return undefined;
  const from = Math.max(0, i - 40);
  return { offset: i, first: a.slice(from, i + 40), second: b.slice(from, i + 40) };
}

/**
 * 같은 시점에서 같은 추출기를 두 번 돌려 직렬화 결과를 바이트 단위로 비교한다.
 * 캐시를 안 쓰고 시점 객체도 매번 새로 열어서 두 실행이 읽은 내용을 서로 나눠 갖지 않는다.
 * 순서가 Map이나 파일 시스템 순서에 기대는 추출기를 여기서 잡는다
 */
export async function checkDeterminism(
  openSource: () => RepoSource,
  opts: DeterminismOptions,
): Promise<DeterminismReport> {
  const first = await runExtractors(openSource(), opts);
  const second = await runExtractors(openSource(), opts);
  const secondDocs = new Map(second.documents.map((d) => [d.extractor, serializeDocument(d)]));
  const firstDocs = new Map(first.documents.map((d) => [d.extractor, serializeDocument(d)]));
  const errors = new Map(
    [...first.report.errors, ...second.report.errors].map((e) => [e.id, e.message]),
  );
  const ids = [...new Set([...firstDocs.keys(), ...secondDocs.keys(), ...errors.keys()])].sort(
    compareCodeUnits,
  );

  const results: DeterminismResult[] = ids.map((id) => {
    const a = firstDocs.get(id);
    const b = secondDocs.get(id);
    const error = errors.get(id);
    if (error !== undefined || a === undefined || b === undefined) {
      return {
        extractor: id,
        ok: false,
        bytes: Buffer.byteLength(a ?? ''),
        error: error ?? '두 실행 중 한 번만 돌았습니다',
      };
    }
    const diff = firstDifference(a, b);
    return {
      extractor: id,
      ok: diff === undefined,
      bytes: Buffer.byteLength(a),
      ...(diff ? { firstDifference: diff } : {}),
    };
  });

  return {
    point: first.report.point,
    ok: results.every((r) => r.ok),
    results,
    report: first.report,
  };
}

/** 레포의 한 시점(비우면 작업 트리)에서 determinism check를 돈다 */
export function checkDeterminismAt(
  repoRoot: string,
  opts: DeterminismOptions & { ref?: string },
): Promise<DeterminismReport> {
  return checkDeterminism(() => openRepoSource(repoRoot, opts.ref), opts);
}
