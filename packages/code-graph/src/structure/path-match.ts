/**
 * 추출기 sources에 쓰는 작은 글롭. `**`(디렉토리 0개 이상), `*`(슬래시 빼고 아무거나),
 * `?`, `{a,b}`만 안다. 레포 규칙상 glob 패키지를 안 쓴다.
 */

const cache = new Map<string, RegExp>();

function escapeRegex(ch: string): string {
  return /[.+^$()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

function translate(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const atSegmentStart = i === 0 || pattern[i - 1] === '/';
        const atSegmentEnd = pattern[i + 2] === '/' || i + 2 === pattern.length;
        if (atSegmentStart && atSegmentEnd) {
          // `**/`는 디렉토리가 하나도 없는 경우까지 맞춘다
          if (pattern[i + 2] === '/') {
            out += '(?:.*/)?';
            i += 2;
          } else {
            out += '.*';
            i += 1;
          }
          continue;
        }
      }
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      const close = pattern.indexOf('}', i);
      if (close === -1) {
        out += '\\{';
        continue;
      }
      const alternatives = pattern
        .slice(i + 1, close)
        .split(',')
        .map(translate);
      out += `(?:${alternatives.join('|')})`;
      i = close;
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

/** 글롭을 정규식으로 바꾼다. 경로 전체가 맞아야 한다 */
export function globToRegExp(pattern: string): RegExp {
  const hit = cache.get(pattern);
  if (hit) return hit;
  const re = new RegExp(`^${translate(pattern.replace(/^\.\//, ''))}$`);
  cache.set(pattern, re);
  return re;
}

/** 경로가 패턴 하나라도 맞는지. 경로는 레포 루트 기준이고 `/`로 구분한다 */
export function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(path));
}

/** include에 맞고 exclude에 안 맞는 경로만 남긴다 */
export function filterPaths(
  paths: readonly string[],
  include: readonly string[],
  exclude: readonly string[] = [],
): string[] {
  return paths.filter((p) => matchesAny(p, include) && !matchesAny(p, exclude));
}
