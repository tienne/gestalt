// tsconfig paths와 package.json imports의 키 고르기 규칙. 코드 그래프 해석기(실제 fs)와
// 구조 추출기(RepoSource)가 같이 쓴다. 파일 읽기와 캐시는 부르는 쪽이 한다.

export interface PathPatternMatch {
  key: string;
  /** `*` 자리에 들어간 부분. `*` 없는 키가 정확히 맞았으면 빈 문자열 */
  matched: string;
}

/** 키 하나에 `*`가 하나 있으면 그 자리에 들어간 부분을, `*` 없는 키면 정확히 같을 때 빈 문자열을 돌려준다 */
export function matchPathPattern(key: string, specifier: string): string | undefined {
  const star = key.indexOf('*');
  if (star < 0) return key === specifier ? '' : undefined;
  const prefix = key.slice(0, star);
  const suffix = key.slice(star + 1);
  // 접두와 접미가 겹치면 TS도 안 맞는다고 본다
  if (specifier.length < prefix.length + suffix.length) return undefined;
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return undefined;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

/**
 * 맞는 키를 고른다. `*` 없는 키가 정확히 맞으면 그것, 아니면 `*` 앞 접두가 가장 긴 키다.
 * 접두 길이가 같으면 먼저 나온 키를 쓴다.
 */
export function pickPathPattern(
  keys: Iterable<string>,
  specifier: string,
): PathPatternMatch | undefined {
  let best: PathPatternMatch | undefined;
  for (const key of keys) {
    if (!key.includes('*')) {
      if (key === specifier) return { key, matched: '' };
      continue;
    }
    const matched = matchPathPattern(key, specifier);
    if (matched === undefined) continue;
    if (!best || key.indexOf('*') > best.key.indexOf('*')) best = { key, matched };
  }
  return best;
}
