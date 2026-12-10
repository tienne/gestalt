#!/usr/bin/env tsx
/**
 * 토큰 없이 적은 글자 크기, 굵기, 모서리, 그림자, 모션 시간과 옛 토큰 이름 참조를 파일별로 세어
 * scripts/design-hardcode-ratchet.json의 기록과 대조한다.
 *
 * 기록은 내려가기만 한다. 늘면 실패하고 줄었는데 기록을 안 내려도 실패한다.
 * 기록은 기준 ref(PR이면 그 PR의 base, 아니면 origin/main)의 기록과 파일별, 종류별로 한 번 더 비교한다.
 * 같은 PR 안의 기록과만 비교하면 그 기록을 함께 올리는 것으로 검사를 넘길 수 있어서다.
 * 기준에 없던 파일은 기준을 0으로 본다. 파일을 옮기거나 이름을 바꿔 새로 생긴 경로도 같다.
 * 코드 안 주석으로 끄는 방법은 두지 않는다.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const RATCHET_PATH = 'scripts/design-hardcode-ratchet.json';
export const BASELINE_REF = 'origin/main';

/**
 * PR CI에서는 GitHub이 넣어 주는 base 브랜치로 비교한다. CI는 main을 base로 둔 PR에만 돌아서 이 값은 대개 main이다.
 * 앞 PR 브랜치 위에 쌓은 PR은 CI가 안 돌고 로컬 gate에는 GITHUB_BASE_REF가 없어 origin/main과 비교한다.
 * 브랜치 이름으로 못 쓰는 값이면 origin/main으로 돌아간다
 */
export function baselineRef(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.GITHUB_BASE_REF?.trim() ?? '';
  return /^[\w.][\w./-]*$/.test(base) && !base.includes('..') ? `origin/${base}` : BASELINE_REF;
}

export const KINDS = [
  'font-size',
  'font-weight',
  'radius',
  'shadow',
  'motion',
  'legacy-token',
] as const;
export type HardcodeKind = (typeof KINDS)[number];
export type KindCounts = Record<HardcodeKind, number>;
/** 파일별 종류 개수. 0인 종류는 기록에서 뺀다 */
export type Ratchet = Record<string, Partial<KindCounts>>;
export type FoundHardcode = Map<string, KindCounts>;

/** 토큰을 정의하는 파일이라 값이 적혀 있는 게 맞다 */
export const EXCLUDED_FILES: readonly string[] = [
  'packages/design-system/src/theme/tokens.ts',
  'packages/design-system/src/theme/motion.ts',
];

/**
 * PR6에서 지울 옛 토큰 이름. 새 값과 같거나 새 값에 대응하는 자리가 없어 이름을 그대로 쓰는 토큰은 뺀다.
 * --gestalt-radius-pill(999px)과 --gestalt-weight-regular(400)는 새 값과 같고 --gestalt-motion-stagger,
 * --gestalt-motion-activity, --gestalt-ease-linear는 전환이 아니라 순서 지연과 반복 회전이라 새 모션 단계에 없다.
 * 뒤에 글자나 -가 붙으면 다른 이름(--gestalt-shadow-tab-active, --gestalt-radius-prompt-card)이라 끊는다
 */
const LEGACY_TOKEN =
  /--gestalt-(?:radius-(?:sm|md|lg|full|control|card|badge)|weight-(?:medium|strong)|font-size-\d+|text-(?:caption|body|title|headline|display)|tracking-(?:display|title|body)|shadow-(?:overlay|edge|active)|motion-(?:fast|base|slow)|ease-(?:enter|move))(?![\w-])/g;

// 템플릿 보간(${…})은 줄을 넘겨도 한 덩어리로 읽는다. 보간 안의 중괄호는 한 단계(fn({a:1}))까지 읽는다.
// 아래 세 정규식이 이 패턴 하나를 같이 써서 한 곳만 고쳐 셈이 어긋나는 일을 막는다
const INTERPOLATION_SRC = String.raw`\$\{(?:[^{}]|\{[^{}]*\})*\}`;

// 속성 이름 앞에 글자나 -가 붙으면 커스텀 속성(--x-font-size)이나 벤더 접두어라 뺀다.
// 값은 선언 끝(; })과 문자열 끝 따옴표에서 끊는다. 줄에서 끊으면 값을 다음 줄로 넘겨 세기를 피할 수 있다.
// 보간은 한 덩어리로 값에 남긴다
const VALUE = String.raw`\s*:\s*((?:${INTERPOLATION_SRC}|[^;{}"'${'`'}])*)`;
const decl = (prop: string) => new RegExp(String.raw`(?<![\w-])(?:${prop})${VALUE}`, 'gi');
const FONT_SIZE_DECL = decl('font-size');
const FONT_WEIGHT_DECL = decl('font-weight');
const FONT_SHORTHAND_DECL = decl('font');
const RADIUS_DECL = decl(String.raw`border(?:-(?:top|bottom)-(?:left|right))?-radius`);
const SHADOW_DECL = decl('box-shadow');
const MOTION_DECL = decl(String.raw`(?:transition|animation)(?:-duration|-delay)?`);
// SVG 속성은 단위 없는 숫자도 px다. 템플릿 보간 안에 숫자를 적은 것(\${i === 0 ? 15 : 13})도 직접 값이다
const FONT_SIZE_ATTR = /(?<![\w-])font-size=["']?(?:\d|\$\{[^}]*\d)/gi;
const FONT_WEIGHT_ATTR = /(?<![\w-])font-weight=["']?(?:\d|\$\{[^}]*\d)/gi;

const PX = /\d(?:px)\b/i;
const TIME = /\d(?:ms|s)\b/i;
// 보간 바로 뒤에 단위를 붙인 값(${size}px, ${ms}ms)은 숫자를 적은 것과 같게 센다.
// 보간 안에 단위까지 적은 리터럴(${big ? '15px' : '13px'})은 그 리터럴만 값에 남기고 나머지 보간은 값에서 뺀다
const UNIT_AFTER_INTERPOLATION = new RegExp(
  String.raw`${INTERPOLATION_SRC}(?=\s*(?:px|ms|s)\b)`,
  'gi',
);
const INTERPOLATION = new RegExp(INTERPOLATION_SRC, 'g');
const UNIT_LITERAL = /\d(?:px|ms|s)\b/gi;
const SHORTHAND_WEIGHT = /^(?:(?:italic|oblique|normal)\s+)?\d{3}\b/i;
// 그림자 값에서 토큰을 걷어 낸 뒤 이 낱말만 남으면 직접 값이 아니다
const SHADOW_KEYWORDS = /!important|\b(?:none|inherit|initial|unset|revert|inset)\b|[,\s$]/gi;

/** var(…)를 안긴 괄호까지 지운다. 남은 글자가 토큰 밖에 직접 적은 값이다 */
export function stripVars(value: string): string {
  let out = '';
  let i = 0;
  while (i < value.length) {
    if (value.startsWith('var(', i)) {
      let depth = 1;
      i += 4;
      for (; i < value.length && depth > 0; i++) {
        if (value[i] === '(') depth++;
        else if (value[i] === ')') depth--;
      }
      continue;
    }
    out += value[i];
    i++;
  }
  return out;
}

function emptyCounts(): KindCounts {
  return { 'font-size': 0, 'font-weight': 0, radius: 0, shadow: 0, motion: 0, 'legacy-token': 0 };
}

function declValues(text: string, re: RegExp): string[] {
  return [...text.matchAll(re)].map((m) =>
    stripVars(
      m[1]!
        .replace(UNIT_AFTER_INTERPOLATION, '0')
        .replace(INTERPOLATION, (part) => (part.match(UNIT_LITERAL) ?? []).join(' ')),
    ),
  );
}

function countDecls(text: string, re: RegExp, hit: (value: string) => boolean): number {
  return countValues(declValues(text, re), hit);
}

function countValues(values: string[], hit: (value: string) => boolean): number {
  return values.filter(hit).length;
}

/** 소스 문자열 하나에서 종류별 개수를 센다. 선언 하나를 한 번으로 센다 */
export function scanSource(text: string): KindCounts {
  const counts = emptyCounts();
  const shorthand = declValues(text, FONT_SHORTHAND_DECL);
  counts['font-size'] =
    countDecls(text, FONT_SIZE_DECL, (v) => PX.test(v)) +
    countValues(shorthand, (v) => PX.test(v)) +
    [...text.matchAll(FONT_SIZE_ATTR)].length;
  counts['font-weight'] =
    countDecls(text, FONT_WEIGHT_DECL, (v) => /\d/.test(v)) +
    countValues(shorthand, (v) => SHORTHAND_WEIGHT.test(v.trim())) +
    [...text.matchAll(FONT_WEIGHT_ATTR)].length;
  counts.radius = countDecls(text, RADIUS_DECL, (v) => PX.test(v));
  counts.shadow = countDecls(text, SHADOW_DECL, (v) => v.replace(SHADOW_KEYWORDS, '') !== '');
  counts.motion = countDecls(text, MOTION_DECL, (v) => TIME.test(v));
  counts['legacy-token'] = [...text.matchAll(LEGACY_TOKEN)].length;
  return counts;
}

/** 검사 범위 파일을 레포 기준 상대 경로(슬래시 구분)로 모은다 */
export function collectFiles(root: string = ROOT): string[] {
  const files: string[] = [];
  // 심링크로 레포 밖을 가리키는 파일과 디렉토리는 범위에 넣지 않는다
  const realRoot = realpathSync(root);
  const bases = [join(root, 'src')];
  for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (entry.isDirectory()) bases.push(join(root, 'packages', entry.name, 'src'));
  }
  for (const base of bases) {
    let entries;
    try {
      entries = readdirSync(base, { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.ts')) continue;
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const full = join(entry.parentPath, entry.name);
      let real: string;
      try {
        real = realpathSync(full);
      } catch {
        continue;
      }
      if (!real.startsWith(realRoot + sep)) continue;
      const rel = relative(root, full).split(sep).join('/');
      if (EXCLUDED_FILES.includes(rel)) continue;
      files.push(rel);
    }
  }
  return files.sort();
}

export function scanFiles(files: string[], read: (file: string) => string): FoundHardcode {
  const found: FoundHardcode = new Map();
  for (const file of files) {
    const counts = scanSource(read(file));
    if (KINDS.some((kind) => counts[kind] > 0)) found.set(file, counts);
  }
  return found;
}

/** 찾은 개수를 기록 모양으로 바꾼다. 파일과 종류를 정렬하고 0은 뺀다 */
export function toRatchet(found: FoundHardcode): Ratchet {
  const out: Ratchet = {};
  for (const file of [...found.keys()].sort()) {
    const counts = found.get(file)!;
    const entry: Partial<KindCounts> = {};
    for (const kind of KINDS) if (counts[kind] > 0) entry[kind] = counts[kind];
    out[file] = entry;
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 기록 자체의 모양을 본다. 와일드카드, 모르는 종류, 0 이하 개수를 막는다 */
export function findRatchetShapeProblems(ratchet: unknown): string[] {
  if (!isPlainObject(ratchet)) return ['래칫 기록은 파일 경로를 키로 둔 객체다'];
  const problems: string[] = [];
  for (const [file, entry] of Object.entries(ratchet)) {
    if (/[*?[\]{}]/.test(file)) {
      problems.push(`${file}: 와일드카드는 받지 않는다. 파일을 정확히 적는다`);
    }
    if (!isPlainObject(entry)) {
      problems.push(`${file}: 값은 종류별 개수를 담은 객체다`);
      continue;
    }
    for (const [kind, count] of Object.entries(entry)) {
      if (!(KINDS as readonly string[]).includes(kind)) {
        problems.push(`${file}: 종류는 ${KINDS.join(', ')} 중 하나다 (받은 값: ${kind})`);
      }
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
        problems.push(`${file} ${kind}: 개수는 1 이상의 정수다. 0이 되면 항목을 지운다`);
      }
    }
  }
  return problems;
}

function recorded(ratchet: unknown, file: string, kind: HardcodeKind): number {
  if (!isPlainObject(ratchet) || !Object.hasOwn(ratchet, file)) return 0;
  const entry = ratchet[file];
  if (!isPlainObject(entry) || !Object.hasOwn(entry, kind)) return 0;
  const count = entry[kind];
  return typeof count === 'number' ? count : 0;
}

/** 찾은 개수와 기록을 양방향으로 대조한다 */
export function findRatchetProblems(found: FoundHardcode, ratchet: unknown): string[] {
  const problems = findRatchetShapeProblems(ratchet);
  const files = new Set([...found.keys(), ...(isPlainObject(ratchet) ? Object.keys(ratchet) : [])]);
  for (const file of [...files].sort()) {
    for (const kind of KINDS) {
      const count = found.get(file)?.[kind] ?? 0;
      const limit = recorded(ratchet, file, kind);
      if (count > limit) {
        problems.push(
          `${file}: ${kind} 개수가 ${count}개로 기록(${limit}개)보다 많다. 새로 적은 값은 토큰으로 바꾼다`,
        );
      } else if (count < limit) {
        problems.push(
          `${file}: ${kind} 개수가 ${count}개로 줄었다. ${RATCHET_PATH}의 기록(${limit})을 ${count === 0 ? '지운다' : `${count}로 내린다`}`,
        );
      }
    }
  }
  return problems;
}

export function sumByKind(ratchet: unknown): KindCounts {
  const sums = emptyCounts();
  if (!isPlainObject(ratchet)) return sums;
  for (const file of Object.keys(ratchet)) {
    for (const kind of KINDS) sums[kind] += recorded(ratchet, file, kind);
  }
  return sums;
}

/** 모양은 findRatchetShapeProblems가 본다. 여기서는 JSON으로 읽기만 한다 */
export function readRatchet(root: string = ROOT): unknown {
  return JSON.parse(readFileSync(join(root, RATCHET_PATH), 'utf8')) as unknown;
}

// --root는 테스트가 임시 레포를 넘기는 자리다. 남의 체크아웃을 넘겨도 그 레포 설정의 fsmonitor와 훅이 돌지 않게 끈다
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
 * 기준 ref의 기록을 읽는다. ref에 기록 파일이 없으면 null이다. PR1, 그리고 PR1이 main에 머지되기 전에 그 위에 쌓은 PR이 그렇다.
 * ref가 없으면 그 브랜치만 받아 오고 그래도 못 읽으면 예외를 던진다.
 */
export function readBaseline(root: string = ROOT, ref: string = BASELINE_REF): unknown {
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
        `래칫 기준 ref(${ref})를 읽지 못했다${fetchError ? ` (fetch 실패: ${fetchError})` : ''}. 오프라인이면 네트워크가 되는 곳에서 git fetch origin ${ref.slice(ref.indexOf('/') + 1)} 뒤에 다시 돌린다`,
      );
    }
  }
  const tree = git(root, ['ls-tree', '--name-only', ref, '--', RATCHET_PATH]).trim();
  if (tree === '') return null;
  return JSON.parse(git(root, ['show', `${ref}:${RATCHET_PATH}`])) as unknown;
}

/** 기록을 기준 기록과 파일별, 종류별로 비교한다. 기준에 없는 파일과 종류는 0으로 본다 */
export function findBaselineProblems(
  ratchet: unknown,
  baseline: unknown,
  ref: string = BASELINE_REF,
): string[] {
  if (baseline === null) return [];
  if (!isPlainObject(ratchet)) return [];
  const problems: string[] = [];
  for (const file of Object.keys(ratchet).sort()) {
    for (const kind of KINDS) {
      const now = recorded(ratchet, file, kind);
      const base = recorded(baseline, file, kind);
      if (now > base) {
        problems.push(
          `${file}: ${kind} 기록이 ${now}개로 ${ref} 기준(${base}개)보다 많다. 기록을 올리지 말고 토큰으로 바꾼다`,
        );
      }
    }
  }
  return problems;
}

/** 검사를 돌려 종료 코드를 돌려준다. 테스트가 임시 레포로 부를 수 있게 root를 받는다 */
export function run(root: string = ROOT, ref: string = BASELINE_REF): number {
  const ratchet = readRatchet(root);
  const found = scanFiles(collectFiles(root), (file) => readFileSync(join(root, file), 'utf8'));
  const problems = findRatchetProblems(found, ratchet);
  try {
    problems.push(...findBaselineProblems(ratchet, readBaseline(root, ref), ref));
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  if (problems.length > 0) {
    process.stderr.write(`verify:design-hardcode 실패 ${problems.length}건\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  const sums = sumByKind(ratchet);
  const detail = KINDS.map((kind) => `${kind} ${sums[kind]}`).join(', ');
  process.stdout.write(
    `verify:design-hardcode 통과: 파일 ${Object.keys(ratchet as object).length}개 (${detail})\n`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = rootArg === -1 ? ROOT : resolve(args[rootArg + 1] ?? ROOT);
  if (args.includes('--print')) {
    // 기록을 처음 만들거나 내릴 때 쓴다. 이 출력으로 어느 파일의 기록을 올려도 run의 기준 기록 비교에 걸린다.
    // 기준 ref에 기록 파일이 없을 때만 그 비교를 건너뛴다. PR1, 그리고 PR1이 main에 머지되기 전에 그 위에 쌓은 PR이 그렇다
    const found = scanFiles(collectFiles(root), (file) => readFileSync(join(root, file), 'utf8'));
    process.stdout.write(`${JSON.stringify(toRatchet(found), null, 2)}\n`);
    process.exit(0);
  }
  process.exit(run(root, baselineRef()));
}
