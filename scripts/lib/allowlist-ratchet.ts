/**
 * 허용 목록 ratchet 공용 틀. 검사가 찾은 개수를 허용 목록과 파일 단위로 정확히 맞춘다.
 *
 * 늘어도 실패하고 줄어도 실패한다. 줄었는데 목록을 안 고치면 목록이 코드보다 커진 채로 남아
 * 다음에 그만큼 다시 늘려도 검사를 넘기게 되어서다. 같은 PR 안에서 목록 숫자를 함께 올려 넘기는 길은
 * 기준 ref(origin/main)의 목록 합계와 비교하는 readBaselineList로 막는다.
 * 예외는 목록 파일 하나에서만 받고 항목마다 reason 칸에 이유를 적는다. 코드 안 주석으로 끄는 길은 두지 않는다.
 */
import { execFileSync } from 'node:child_process';

/** 목록 한 줄을 검사용으로 읽은 모양. 파일 단위로만 세는 검사는 key가 빈 문자열이다 */
export interface RatchetEntry {
  file: string;
  key: string;
  count: number;
  reason: string;
}

/** 파일 → 키 → 찾은 개수. 파일 단위로만 세는 검사는 키를 빈 문자열 하나로 둔다 */
export type FoundCounts = Map<string, Map<string, number>>;

export interface RatchetSpec {
  /** 목록 항목에서 키로 읽을 칸 이름(value, rule 등). 없으면 파일 단위로만 센다 */
  keyField?: string;
  /** 중복 메시지에 쓸 키 이름("같은 파일과 값의 항목") */
  keyLabel?: string;
  /** 키에서 와일드카드로 볼 글자. 파일은 늘 /[*?[\]{}]/로 본다 */
  keyWildcard?: RegExp;
  /** 비교 키. hex 대소문자처럼 같은 값을 하나로 맞출 때 쓴다 */
  normalizeKey?: (key: string) => string;
  /** reason 칸 검사. 기본은 빈 문자열만 막는다 */
  checkReason?: (entry: RatchetEntry, where: string) => string[];
  /** 개수 메시지의 주어. 조사까지 붙여 돌려준다("#123456가", "조용히 삼키는 catch가") */
  subject: (key: string) => string;
  /** 목록에 없는 키를 찾았을 때 메시지 */
  unlisted: (file: string, key: string, count: number) => string;
}

const FILE_WILDCARD = /[*?[\]{}]/;

export const FILE_KEY = '';

function fields(spec: RatchetSpec): string {
  return spec.keyField ? `file, ${spec.keyField}, reason` : 'file, reason';
}

function normalize(spec: RatchetSpec, key: string): string {
  return spec.normalizeKey ? spec.normalizeKey(key) : key;
}

function entryKey(spec: RatchetSpec, file: string, key: string): string {
  return `${file}\u0000${normalize(spec, key)}`;
}

function toEntry(spec: RatchetSpec, value: unknown): RatchetEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const key = spec.keyField ? v[spec.keyField] : FILE_KEY;
  if (
    typeof v.file !== 'string' ||
    typeof key !== 'string' ||
    typeof v.count !== 'number' ||
    typeof v.reason !== 'string'
  ) {
    return undefined;
  }
  return { file: v.file, key, count: v.count, reason: v.reason };
}

/** 모양이 맞는 항목만 읽는다. 모양 문제는 findRatchetShapeProblems가 따로 알린다 */
export function readEntries(spec: RatchetSpec, list: unknown): RatchetEntry[] {
  if (!Array.isArray(list)) return [];
  return list.map((value) => toEntry(spec, value)).filter((e): e is RatchetEntry => !!e);
}

function defaultReasonProblems(entry: RatchetEntry, where: string): string[] {
  return entry.reason.trim() === '' ? [`${where}: reason에 이 자리를 남겨 두는 이유를 적는다`] : [];
}

/** 목록 자체의 모양을 본다. 칸의 타입, 와일드카드, reason, 중복, 0 이하 count를 막는다 */
export function findRatchetShapeProblems(spec: RatchetSpec, list: unknown): string[] {
  if (!Array.isArray(list)) return ['허용 목록은 배열이다'];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [i, value] of list.entries()) {
    const entry = toEntry(spec, value);
    if (!entry) {
      problems.push(`허용 목록 ${i}번 항목: ${fields(spec)}은 문자열이고 count는 숫자다`);
      continue;
    }
    const where = `허용 목록 ${i}번 항목(${spec.keyField ? `${entry.file} ${entry.key}` : entry.file})`;
    if (FILE_WILDCARD.test(entry.file) || (spec.keyWildcard?.test(entry.key) ?? false)) {
      const what = spec.keyField ? `파일과 ${spec.keyLabel ?? spec.keyField}을` : '파일을';
      problems.push(`${where}: 와일드카드는 받지 않는다. ${what} 정확히 적는다`);
    }
    problems.push(...(spec.checkReason ?? defaultReasonProblems)(entry, where));
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      problems.push(`${where}: count는 1 이상의 정수다`);
    }
    const key = entryKey(spec, entry.file, entry.key);
    if (seen.has(key)) {
      const what = spec.keyField
        ? `같은 파일과 ${spec.keyLabel ?? spec.keyField}의`
        : '같은 파일의';
      problems.push(`${where}: ${what} 항목이 두 번 있다`);
    }
    seen.add(key);
  }
  return problems;
}

/** 찾은 개수와 목록을 양방향으로 대조한다. 목록 모양 문제도 같이 돌려준다 */
export function findRatchetProblems(
  spec: RatchetSpec,
  found: FoundCounts,
  list: unknown,
): string[] {
  const problems = findRatchetShapeProblems(spec, list);
  const entries = readEntries(spec, list);
  const allowed = new Map<string, RatchetEntry>();
  for (const entry of entries) allowed.set(entryKey(spec, entry.file, entry.key), entry);

  for (const [file, counts] of found) {
    for (const [key, count] of counts) {
      const entry = allowed.get(entryKey(spec, file, key));
      if (!entry) {
        problems.push(spec.unlisted(file, key, count));
      } else if (count > entry.count) {
        problems.push(
          `${file}: ${spec.subject(key)} ${count}개로 허용 목록(${entry.count}개)보다 많다`,
        );
      }
    }
  }
  for (const entry of entries) {
    const count = found.get(entry.file)?.get(normalize(spec, entry.key)) ?? 0;
    if (count < entry.count) {
      problems.push(
        `${entry.file}: ${spec.subject(entry.key)} ${count}개로 줄었다. 허용 목록 count(${entry.count})를 ${count === 0 ? '지운다' : `${count}로 고친다`}`,
      );
    }
  }
  return problems;
}

/** 목록의 count 합계 */
export function sumCounts(spec: RatchetSpec, list: unknown): number {
  return readEntries(spec, list).reduce((sum, entry) => sum + entry.count, 0);
}

/** 키 하나의 개수를 FoundCounts에 더한다 */
export function addFound(found: FoundCounts, file: string, key: string, by = 1): void {
  const counts = found.get(file) ?? new Map<string, number>();
  counts.set(key, (counts.get(key) ?? 0) + by);
  found.set(file, counts);
}

// root는 테스트가 임시 레포를 넘기는 자리다. 남의 체크아웃을 넘겨도 그 레포 설정의 fsmonitor와 훅이 돌지 않게 끈다
function git(root: string, args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

function hasRef(root: string, ref: string): boolean {
  try {
    git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * 기준 ref에 있는 목록 파일을 JSON으로 읽는다. ref에 파일이 없으면 undefined다.
 * ref가 없으면 그 브랜치만 받아 오고 그래도 못 읽으면 빈 목록으로 넘기지 않고 예외를 던진다.
 * main에 push한 빌드에서는 기준 ref가 HEAD와 같아 자기 자신과 비교하므로 합계 증가는 PR 단계에서만 막힌다.
 */
export function readBaselineList(
  root: string,
  ref: string,
  path: string,
  purpose: string,
): unknown {
  if (!hasRef(root, ref)) {
    let fetchError = '';
    const slash = ref.indexOf('/');
    if (slash > 0) {
      const remote = ref.slice(0, slash);
      const branch = ref.slice(slash + 1);
      try {
        // 전체 클론에 --depth를 붙이면 로컬 이력이 얕아지므로 이미 얕은 체크아웃일 때만 붙인다
        const shallow = git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
        git(root, [
          'fetch',
          '--no-tags',
          ...(shallow ? ['--depth=1'] : []),
          remote,
          `${branch}:refs/remotes/${remote}/${branch}`,
        ]);
      } catch (e) {
        // 끝내는 건 아래 확인이 한다. 원격 이름이나 인증 문제를 오프라인과 가르려고 git 메시지만 남긴다
        const stderr = String((e as { stderr?: unknown }).stderr ?? '');
        fetchError =
          stderr
            .split('\n')
            .map((line) => line.trim())
            .find(Boolean) ?? (e instanceof Error ? e.message.split('\n').at(-1)! : String(e));
      }
    }
    if (!hasRef(root, ref)) {
      throw new Error(
        `${purpose}을 읽을 ${ref}가 없다${fetchError ? ` (fetch 실패: ${fetchError})` : ''}. 오프라인이면 받아 올 수 없다. git fetch origin ${ref.slice(ref.indexOf('/') + 1)} 뒤에 다시 돌린다`,
      );
    }
  }
  const tree = git(root, ['ls-tree', '--name-only', ref, '--', path]).trim();
  if (tree === '') return undefined;
  return JSON.parse(git(root, ['show', `${ref}:${path}`])) as unknown;
}

/** 목록 합계가 기준 ref보다 늘었으면 문제로 돌려준다. 새 예외는 목록이 아니라 코드를 고쳐 없앤다 */
export function findTotalIncreaseProblems(
  label: string,
  total: number,
  baseline: number,
  ref: string,
): string[] {
  if (total <= baseline) return [];
  return [
    `${label} 합계가 ${total}개로 ${ref} 기준(${baseline}개)보다 많다. 새로 생긴 자리는 코드를 고친다`,
  ];
}
