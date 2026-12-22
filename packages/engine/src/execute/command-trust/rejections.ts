import { splitCommand, startsWithTokens } from './shell-split.js';
import { matchesEntry, type TrustedEntry } from './sources/entry.js';

/**
 * 거절한 명령을 표기만 바꿔 다시 믿게 만들지 못하게, 거절이 어디까지 덮는지 정한다.
 *
 * 승인이 앞부분 일치로 넓게 통하니 거절도 같은 규칙으로 넓힌다. `pnpm ship`을 거절하면 `pnpm 'ship'`,
 * `pnpm run ship`, `pnpm ship --prod`, `pnpm ship && pnpm test`를 함께 막는다.
 */

/** 따옴표와 공백만 다른 명령이면 같은 값이 나온다 */
function notationKey(command: string): string {
  const { fragments, unsplittable } = splitCommand(command);
  if (unsplittable || fragments.length === 0) {
    return `raw:${command.replace(/[ \t\n]+/g, ' ').trim()}`;
  }
  const last = fragments.length - 1;
  return JSON.stringify(fragments.map((f, i) => [f.tokens, i === last ? null : f.separator]));
}

/** 따옴표와 공백만 다른 같은 명령인가 */
export function isSameCommand(a: string, b: string): boolean {
  return a === b || notationKey(a) === notationKey(b);
}

interface TargetCall {
  target: string;
  /** 부르는 꼴을 뺀 나머지 인자 */
  args: string[];
}

function targetCalls(tokens: readonly string[], entries: readonly TrustedEntry[]): TargetCall[] {
  return entries.flatMap((e) =>
    e.target !== undefined && matchesEntry(tokens, e)
      ? [{ target: e.target, args: tokens.slice(e.tokens.length) }]
      : [],
  );
}

function coversFragment(
  rejected: readonly string[],
  tokens: readonly string[],
  entries: readonly TrustedEntry[],
): boolean {
  if (startsWithTokens(tokens, rejected)) return true;
  const calls = targetCalls(tokens, entries);
  if (calls.length === 0) return false;
  return targetCalls(rejected, entries).some((r) =>
    calls.some(
      (c) => c.target === r.target && (r.args.length === 0 || startsWithTokens(c.args, r.args)),
    ),
  );
}

/** 따옴표와 셸 문법 문자를 전부 경계로 본 단어들. 조각으로 못 나누는 명령에만 쓴다 */
function looseWords(command: string): string[] {
  return command.split(/[\s;&|()<>{}"'`\\]+/).filter((w) => w !== '');
}

/**
 * 거절한 명령이 이 명령까지 덮는가. 이어 붙인 명령을 거절했으면 그 조각들이 같은 순서로 붙어 있을 때만 덮는다.
 * `pnpm test && git push`를 거절했다고 `pnpm test`까지 막지 않는다.
 *
 * 단순하지 않은 명령은 경계를 모르니 거절한 조각이 단어로 다 들어 있기만 하면 덮는다. 넓게 덮어도 사람이
 * 다시 승인하면 되고 좁게 덮으면 `pnpm ship 2>&1`을 승인해 둔 기록이 나중에 한 거절을 피한다.
 *
 * @param entries 같은 스크립트를 부르는 다른 꼴을 알아보는 데 쓴다. 비우면 토큰만 비교한다
 */
export function rejectionCovers(
  rejected: string,
  command: string,
  entries: readonly TrustedEntry[],
): boolean {
  if (isSameCommand(rejected, command)) return true;
  const r = splitCommand(rejected);
  if (r.unsplittable || r.fragments.length === 0) return false;
  const { fragments, unsplittable } = splitCommand(command);
  if (unsplittable) {
    const words = looseWords(command);
    return r.fragments.every((f) =>
      words.some((_, start) => coversFragment(f.tokens, words.slice(start), entries)),
    );
  }
  return fragments.some(
    (_, start) =>
      start + r.fragments.length <= fragments.length &&
      r.fragments.every((f, i) => coversFragment(f.tokens, fragments[start + i]!.tokens, entries)),
  );
}
