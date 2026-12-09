/**
 * 추출 리포트. 한 시점에서 추출기마다 무슨 일이 있었는지 남긴다.
 * 소요 시간은 기록만 한다. 시간으로 통과와 실패를 가르지 않는다.
 * 리포트는 실행마다 달라지는 값(시간)을 담아서 구조 문서와 따로 둔다. determinism check와
 * 스냅샷은 문서만 비교한다
 */

/** 돈 추출기 하나의 기록 */
export interface ExtractorRun {
  id: string;
  durationMs: number;
  /** 캐시에서 꺼냈으면 true. 이때 durationMs는 캐시를 읽은 시간이다 */
  cacheHit: boolean;
  itemCount: number;
  relationCount: number;
}

/** 건너뛴 까닭. untrusted와 toolchain-missing은 신뢰 장치가 채운다 */
export type SkipReason = 'untrusted' | 'toolchain-missing';

export interface SkippedExtractor {
  id: string;
  reason: SkipReason;
  detail?: string;
}

/** 툴체인 경고 한 줄. 툴체인이 없거나 버전이 안 맞을 때 남기고 추출은 계속한다 */
export interface ExtractorWarning {
  id: string;
  message: string;
}

export interface ExtractorError {
  id: string;
  message: string;
}

export interface ExtractionReport {
  /** `worktree` 또는 커밋 sha */
  point: string;
  /** 돌아서 문서를 낸 추출기 */
  ran: ExtractorRun[];
  /** 레포에 sources 파일이 없어 안 돈 추출기 */
  notApplicable: string[];
  /** 두 시점 비교에서 바뀐 파일이 sources에 안 걸려 안 돈 추출기 */
  notAffected: string[];
  /** 신뢰가 없거나 툴체인이 없어 건너뛴 추출기 */
  skipped: SkippedExtractor[];
  /** 툴체인 경고 */
  warnings: ExtractorWarning[];
  /** 추출하다 던진 추출기. 다른 추출기는 계속 돈다 */
  errors: ExtractorError[];
  /** 추출기 전체를 도는 데 걸린 시간 */
  totalDurationMs: number;
}

export function emptyReport(point: string): ExtractionReport {
  return {
    point,
    ran: [],
    notApplicable: [],
    notAffected: [],
    skipped: [],
    warnings: [],
    errors: [],
    totalDurationMs: 0,
  };
}

/** 캐시에서 꺼낸 추출기 ID */
export function cacheHits(report: ExtractionReport): string[] {
  return report.ran.filter((r) => r.cacheHit).map((r) => r.id);
}

/** 추출기별 시간 표. CLI 출력과 MCP 응답이 같이 쓴다 */
export function formatTimings(report: ExtractionReport): string[] {
  const lines = report.ran.map(
    (r) =>
      `${r.id}  항목 ${r.itemCount}  관계 ${r.relationCount}  ${r.durationMs}ms${r.cacheHit ? ' (캐시)' : ''}`,
  );
  for (const e of report.errors) lines.push(`${e.id}  오류: ${e.message}`);
  for (const s of report.skipped) {
    lines.push(`${s.id}  건너뜀(${s.reason})${s.detail ? `: ${s.detail}` : ''}`);
  }
  for (const w of report.warnings) lines.push(`${w.id}  경고: ${w.message}`);
  return lines;
}
