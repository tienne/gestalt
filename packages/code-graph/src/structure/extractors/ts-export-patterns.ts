import { compareCodeUnits } from '../serialize.js';
import { isRecord, joinRel, type WorkspacePackage } from './shared.js';
import { isTsSource, type TsWorkspace } from './ts-support.js';
import { matchPathPattern } from '../../code-graph/ts-path-pattern.js';

/** 와일드카드 exports 항목 하나가 실제로 내보내는 파일 */
export interface PatternEntry {
  /** 소비자가 import하는 subpath. `./src/llm/llm-json.ts`처럼 `*` 자리를 채운 꼴 */
  subpath: string;
  /** 이 진입점을 낸 exports 키. `./src/*` 같은 것 */
  pattern: string;
  /** `*` 자리를 채운 대상 경로 */
  target: string;
  /** 대상이 가리키는 레포 안 소스 파일 */
  resolved: string;
}

const BUILD_DIRS = /^(dist|build|lib|out|esm|cjs|types)\/(.*)$/;
const TS_EXTS = ['.d.mts', '.d.cts', '.d.ts', '.tsx', '.mts', '.cts', '.ts'];
const SCRIPT_EXT = /(?:\.d)?\.[cm]?[jt]sx?$/;
/**
 * 테스트와 목, 타입 테스트, 스토리 파일은 exports 패턴에 맞아도 소비자가 import할 자리가 아니다.
 * file-classification의 테스트 판정은 `testing/`, `mocks/` 디렉토리까지 걸러서 가져오지 않는다
 */
const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__)\/|\.(?:test|spec|test-d|stories)\.[^/]+$/;
const CONDITION_ORDER = ['types', 'import', 'module', 'node', 'default', 'require'];

function isPatternKey(key: string): boolean {
  const star = key.indexOf('*');
  return star !== -1 && star === key.lastIndexOf('*');
}

/** `*` 자리에 문자열을 넣는다. `replaceAll`은 파일 이름의 `$&`, `$$`를 치환 패턴으로 읽는다 */
function fillStar(template: string, s: string): string {
  return template.split('*').join(s);
}

/** Node 규칙대로 `*` 자리가 한 글자 이상일 때만 맞는다. matchPathPattern은 빈 자리도 받는다 */
function matchesNonEmpty(key: string, subpath: string): boolean {
  const star = matchPathPattern(key, subpath);
  return star !== undefined && star.length > 0;
}

/**
 * 패턴 키의 대상. 조건부 대상은 와일드카드 없는 항목과 같은 순서로 고른다. 공유 pickConditionTarget과
 * 달리 `./`로 시작하지 않는 문자열은 잘못된 대상이라 배열의 다음 원소로 넘어가고 고른 조건의 값이
 * `null`이면 그 키가 막힌 것이라 `null`을 돌려준다. 배열은 `null`과 잘못된 대상을 건너뛰고 다음 원소를
 * 본다. 빈 배열은 막힌 것이라 `null`을 돌려준다. 배열에서 고를 대상을 못 찾았는데 `null`이 있었다면
 * 그때도 막힌 것이라 `null`을 돌려준다. 막힌 배열을 `undefined`로 돌려주면 호출한 조건 루프가 `default` 같은
 * 다음 조건으로 넘어가 막힌 subpath를 진입점으로 낸다
 */
function pickPatternTarget(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value.startsWith('./') ? value : undefined;
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    let blocked = false;
    for (const v of value) {
      const t = pickPatternTarget(v);
      if (t === null) blocked = true;
      else if (t !== undefined) return t;
    }
    return blocked ? null : undefined;
  }
  if (!isRecord(value)) return undefined;
  const keys = [...CONDITION_ORDER.filter((k) => k in value), ...Object.keys(value)];
  for (const key of keys) {
    const t = pickPatternTarget(value[key]);
    if (t !== undefined) return t;
  }
  return undefined;
}

/** Node의 PATTERN_KEY_COMPARE. `*` 앞이 긴 키가 먼저고 같으면 전체가 긴 키가 먼저다 */
function comparePatternKeys(a: string, b: string): number {
  const baseA = a.indexOf('*') + 1;
  const baseB = b.indexOf('*') + 1;
  if (baseA !== baseB) return baseB - baseA;
  if (a.length !== b.length) return b.length - a.length;
  return compareCodeUnits(a, b);
}

/**
 * subpath 하나에 Node가 고르는 exports 키. `*` 없는 키가 그대로 맞으면 그걸 쓰고 아니면
 * 패턴 키를 PATTERN_KEY_COMPARE 순으로 보아 처음 맞는 걸 쓴다. tsconfig paths와 달리 `*` 자리가
 * 비면 안 맞고 접두 길이가 같으면 긴 키가 이겨서 pickPathPattern을 그대로 못 쓴다
 */
function matchKey(
  exactKeys: ReadonlySet<string>,
  sortedPatternKeys: readonly string[],
  subpath: string,
): string | undefined {
  if (exactKeys.has(subpath)) return subpath;
  return sortedPatternKeys.find((key) => matchesNonEmpty(key, subpath));
}

/**
 * 대상 패턴의 `*` 앞부분이 가리킬 수 있는 소스 디렉토리 접두. 그대로인 경로와 함께
 * dist 같은 빌드 디렉토리를 src로 바꾸거나 떼어 낸 경로도 낸다. 후보는 resolveEntryTarget과 같다.
 * 패키지에 `src/`가 있으면 빌드 디렉토리 후보는 그 아래만 남긴다. 패키지 루트를 후보로 두면
 * `vitest.config.ts` 같은 설정 파일이 진입점이 된다
 */
function sourcePrefixes(pkgDir: string, targetPrefix: string, hasSrc: boolean): string[] {
  const joined = joinRel(pkgDir, targetPrefix);
  if (joined === undefined) return [];
  const base = joined === '.' ? '' : joined;
  // joinRel이 끝 `/`를 지우므로 디렉토리 접두면 다시 붙인다
  const direct = base !== '' && targetPrefix.endsWith('/') ? `${base}/` : base;
  const out = [direct];
  const inPkg = pkgDir === '.' ? direct : direct.slice(pkgDir.length + 1);
  const m = BUILD_DIRS.exec(inPkg);
  if (m) {
    const rest = m[2]!;
    const candidates = [rest, `src/${rest}`, rest.replace(/^src\//, '')];
    for (const candidate of hasSrc ? candidates.filter((c) => c.startsWith('src/')) : candidates) {
      out.push(pkgDir === '.' ? candidate : `${pkgDir}/${candidate}`);
    }
  }
  // `./dist/*`가 `src/a.ts`를 `a`로도 `src/a`로도 풀 수 있다. 긴 접두가 빌드 출력과 맞는 쪽이라 먼저 본다
  return [...new Set(out)].sort((a, b) => b.length - a.length);
}

/**
 * 파일 경로의 나머지(`*` 앞 접두를 뗀 부분)에서 `*` 자리 후보를 낸다. 글자 그대로를 먼저 보고
 * 그다음 TS 확장자와 대상 접미(`.js`, `/index.js` 같은 것)를 뗀 꼴을 본다
 */
function starCandidates(rest: string, targetSuffix: string): string[] {
  const out: string[] = [];
  if (targetSuffix === '' || rest.endsWith(targetSuffix)) {
    out.push(rest.slice(0, rest.length - targetSuffix.length));
  }
  const ext = TS_EXTS.find((e) => rest.endsWith(e));
  if (ext) {
    const base = rest.slice(0, -ext.length);
    const stem = targetSuffix.replace(SCRIPT_EXT, '');
    if (base.endsWith(stem)) out.push(base.slice(0, base.length - stem.length));
  }
  return [...new Set(out)].filter((s) => s.length > 0);
}

/**
 * package.json exports의 와일드카드 항목이 내보내는 소스 파일을 진입점으로 편다.
 *
 * - `*`는 Node 규칙대로 subpath와 대상에 같은 문자열로 들어간다. 대상에 `*`가 둘 이상인 항목은
 *   지원하지 않는다. 첫 `*` 뒤를 글자 그대로 맞추므로 그런 항목에서는 진입점이 안 나온다
 * - 조건부 대상은 와일드카드 없는 항목과 같은 우선순위(`types`, `import`, `default` …)로 고른다.
 *   고른 조건이 `null`이면 그 키는 막힌 것으로 본다. 배열이 막히는 경우는 pickPatternTarget을 따른다
 * - 파일마다 그 subpath에 Node가 실제로 고르는 키가 이 패턴일 때만 넣는다. 더 구체적인 키나
 *   `null`로 막은 키가 먼저 맞으면 소비자는 이 패턴으로 그 파일을 못 부른다
 * - 후보 subpath를 대상에 넣어 와일드카드 없는 진입점과 같은 방법으로 풀었을 때 그 파일로
 *   돌아오는 것만 넣는다. 패턴 밖 파일과 확장자가 안 맞는 파일은 이 단계에서 빠진다
 * - 테스트와 목, 스토리 파일은 빼고 TS 소스(`.d.ts` 포함)만 본다. 내보내는 이름이 없는 파일은 호출하는 쪽에서 뺀다
 */
export function patternEntries(
  ws: TsWorkspace,
  pkg: WorkspacePackage,
  files: readonly string[],
): PatternEntry[] {
  const exportsField = pkg.manifest['exports'];
  if (!isRecord(exportsField)) return [];
  const keys = Object.keys(exportsField).filter((k) => k.startsWith('.'));
  const exactKeys = new Set(keys.filter((k) => !k.includes('*')));
  const patternKeys = keys.filter(isPatternKey).sort(comparePatternKeys);
  if (patternKeys.length === 0) return [];
  const pkgFiles = files.filter(
    (f) => (pkg.dir === '.' || f.startsWith(`${pkg.dir}/`)) && isTsSource(f) && !TEST_FILE.test(f),
  );
  const srcDir = pkg.dir === '.' ? 'src/' : `${pkg.dir}/src/`;
  const hasSrc = pkgFiles.some((f) => f.startsWith(srcDir));

  const bySubpath = new Map<string, PatternEntry>();
  for (const key of patternKeys) {
    // Node는 `./`로 시작하지 않는 패턴 대상을 잘못된 대상으로 보고 거절한다
    const target = pickPatternTarget(exportsField[key]);
    if (!target?.includes('*')) continue;
    const star = target.indexOf('*');
    const targetPrefix = target.slice(0, star);
    const targetSuffix = target.slice(star + 1);
    const prefixes = sourcePrefixes(pkg.dir, targetPrefix, hasSrc);
    for (const file of pkgFiles) {
      // 다른 워크스페이스 패키지 안 파일은 그 패키지의 것이다
      if (ws.packageOf(file) !== pkg) continue;
      // 파일이 놓인 가장 구체적인 소스 디렉토리 하나만 본다. 거기서 막힌 파일을 짧은 접두로
      // 다시 풀면 `./dist/src/internal/x.js`처럼 빌드에 없는 경로가 진입점이 된다
      const prefix = prefixes.find((p) => file.startsWith(p));
      if (prefix === undefined) continue;
      const hit = starCandidates(file.slice(prefix.length), targetSuffix).find((s) => {
        if (matchKey(exactKeys, patternKeys, fillStar(key, s)) !== key) return false;
        return ws.resolveEntryTarget(pkg.dir, fillStar(target, s)) === file;
      });
      if (hit === undefined) continue;
      const subpath = fillStar(key, hit);
      if (!bySubpath.has(subpath)) {
        bySubpath.set(subpath, {
          subpath,
          pattern: key,
          target: fillStar(target, hit),
          resolved: file,
        });
      }
    }
  }
  return [...bySubpath.values()].sort((a, b) => compareCodeUnits(a.subpath, b.subpath));
}
