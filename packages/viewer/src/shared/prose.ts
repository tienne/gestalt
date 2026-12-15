import { createHash } from 'node:crypto';

/** 원문 sha256 앞 12자. apply가 extract 이후 원문이 바뀌었는지 이걸로 본다 */
export function proseHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

export interface ProseEdit {
  path: string;
  text: string;
  hash: string;
}

/** 윤문을 되돌려 넣을 때 digest와 research가 같이 내는 경고 */
export type ProseBaseWarningCode =
  | 'UNKNOWN_PATH'
  | 'STALE'
  | 'MARKER_MISMATCH'
  | 'EMPTY'
  | 'DUPLICATE_PATH';

export interface ProseWarning<Code extends string = ProseBaseWarningCode> {
  path: string;
  code: Code;
  missing?: string[];
  added?: string[];
}

export function countOf(list: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of list) counts.set(m, (counts.get(m) ?? 0) + 1);
  return counts;
}

/** 위치는 보지 않고 표식별 개수만 맞춘다. 같으면 null */
export function diffMarkersBy(
  extractMarkers: (text: string) => string[],
  before: string,
  after: string,
): { missing: string[]; added: string[] } | null {
  const a = countOf(extractMarkers(before));
  const b = countOf(extractMarkers(after));
  const missing: string[] = [];
  const added: string[] = [];
  for (const [m, n] of a) for (let k = b.get(m) ?? 0; k < n; k++) missing.push(m);
  for (const [m, n] of b) for (let k = a.get(m) ?? 0; k < n; k++) added.push(m);
  return missing.length || added.length ? { missing, added } : null;
}

export interface ProseTarget {
  path: string;
  text: string;
  hash: string;
}

export interface ApplyProseOptions<T extends ProseTarget, Extra extends string> {
  diffMarkers: (before: string, after: string) => { missing: string[]; added: string[] } | null;
  /** 표식 검사 뒤에 더 볼 규칙. 걸리면 경고 코드를 돌려준다 */
  reject?: (target: T, text: string) => Extra | null;
  set: (target: T, text: string) => void;
}

export interface ApplyProseCounts<Code extends string> {
  applied: number;
  unchanged: number;
  warnings: ProseWarning<Code>[];
}

/** 윤문된 문장을 path로 찾아 넣는다. 검사에 걸린 항목은 원문을 두고 경고만 남긴다 */
export function applyProseEdits<T extends ProseTarget, Extra extends string = never>(
  current: ReadonlyMap<string, T>,
  edits: readonly ProseEdit[],
  opts: ApplyProseOptions<T, Extra>,
): ApplyProseCounts<ProseBaseWarningCode | Extra> {
  const pathCounts = countOf(edits.map((e) => e.path));
  const warnings: ProseWarning<ProseBaseWarningCode | Extra>[] = [];
  const reported = new Set<string>();
  let applied = 0;
  let unchanged = 0;

  for (const edit of edits) {
    const { path } = edit;
    // 같은 path가 둘 이상이면 어느 쪽이 맞는지 모르니 전부 원문을 둔다
    if ((pathCounts.get(path) ?? 0) > 1) {
      if (!reported.has(path)) warnings.push({ path, code: 'DUPLICATE_PATH' });
      reported.add(path);
      continue;
    }
    const target = current.get(path);
    if (!target) {
      warnings.push({ path, code: 'UNKNOWN_PATH' });
      continue;
    }
    if (target.hash !== edit.hash) {
      warnings.push({ path, code: 'STALE' });
      continue;
    }
    if (!edit.text.trim()) {
      warnings.push({ path, code: 'EMPTY' });
      continue;
    }
    const diff = opts.diffMarkers(target.text, edit.text);
    if (diff) {
      warnings.push({ path, code: 'MARKER_MISMATCH', ...diff });
      continue;
    }
    const rejected = opts.reject?.(target, edit.text);
    if (rejected) {
      warnings.push({ path, code: rejected });
      continue;
    }
    if (edit.text === target.text) {
      unchanged++;
      continue;
    }
    opts.set(target, edit.text);
    applied++;
  }

  return { applied, unchanged, warnings };
}
