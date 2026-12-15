import { compareCodeUnits } from '../serialize.js';
import { isRecord, joinRel, pickConditionTarget, type WorkspacePackage } from './shared.js';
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
/** 테스트 파일은 exports 패턴에 맞아도 소비자가 import할 자리가 아니다 */
const TEST_FILE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^/]+$/;

function isPatternKey(key: string): boolean {
  const star = key.indexOf('*');
  return star !== -1 && star === key.lastIndexOf('*');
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
  return sortedPatternKeys.find((key) => (matchPathPattern(key, subpath) ?? '').length > 0);
}

/**
 * 대상 패턴의 `*` 앞부분이 가리킬 수 있는 소스 디렉토리 접두. 그대로인 경로와 함께
 * dist 같은 빌드 디렉토리를 src로 바꾸거나 떼어 낸 경로도 낸다(resolveEntryTarget과 같은 규칙)
 */
function sourcePrefixes(pkgDir: string, targetPrefix: string): string[] {
  // joinRel이 끝 `/`를 지우므로 표식 한 글자를 붙여 풀고 다시 뗀다
  const joined = joinRel(pkgDir, `${targetPrefix}\0`);
  if (joined === undefined) return [];
  const direct = joined.slice(0, -1);
  const out = [direct];
  const inPkg = pkgDir === '.' ? direct : direct.slice(pkgDir.length + 1);
  const m = BUILD_DIRS.exec(inPkg);
  if (m) {
    const rest = m[2]!;
    for (const candidate of [rest, `src/${rest}`, rest.replace(/^src\//, '')]) {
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
 * - `*`는 Node 규칙대로 subpath와 대상에 같은 문자열로 들어간다. 대상의 `*`는 전부 바꾼다
 * - 조건부 대상은 와일드카드 없는 항목과 같은 우선순위(`types`, `import`, `default` …)로 고른다
 * - 파일마다 그 subpath에 Node가 실제로 고르는 키가 이 패턴일 때만 넣는다. 더 구체적인 키나
 *   `null`로 막은 키가 먼저 맞으면 소비자는 이 패턴으로 그 파일을 못 부른다
 * - 후보 subpath를 대상에 넣어 와일드카드 없는 진입점과 같은 방법으로 풀었을 때 그 파일로
 *   돌아오는 것만 넣는다. 패턴 밖 파일과 확장자가 안 맞는 파일은 이 단계에서 빠진다
 * - 테스트 파일은 빼고 TS 소스(`.d.ts` 포함)만 본다. 내보내는 이름이 없는 파일은 호출하는 쪽에서 뺀다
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

  const bySubpath = new Map<string, PatternEntry>();
  for (const key of patternKeys) {
    const target = pickConditionTarget(exportsField[key]);
    // Node는 `./`로 시작하지 않는 패턴 대상을 잘못된 대상으로 보고 거절한다
    if (!target?.startsWith('./') || !target.includes('*')) continue;
    const star = target.indexOf('*');
    const targetPrefix = target.slice(0, star);
    const targetSuffix = target.slice(star + 1);
    const keyStar = key.indexOf('*');
    const prefixes = sourcePrefixes(pkg.dir, targetPrefix);
    for (const file of pkgFiles) {
      // 다른 워크스페이스 패키지 안 파일은 그 패키지의 것이다
      if (ws.packageOf(file) !== pkg) continue;
      // 파일이 놓인 가장 구체적인 소스 디렉토리 하나만 본다. 거기서 막힌 파일을 짧은 접두로
      // 다시 풀면 `./dist/src/internal/x.js`처럼 빌드에 없는 경로가 진입점이 된다
      const prefix = prefixes.find((p) => file.startsWith(p));
      if (prefix === undefined) continue;
      const hit = starCandidates(file.slice(prefix.length), targetSuffix).find((s) => {
        const subpath = key.slice(0, keyStar) + s + key.slice(keyStar + 1);
        if (matchKey(exactKeys, patternKeys, subpath) !== key) return false;
        return ws.resolveEntryTarget(pkg.dir, target.replaceAll('*', s)) === file;
      });
      if (hit === undefined) continue;
      const subpath = key.slice(0, keyStar) + hit + key.slice(keyStar + 1);
      if (!bySubpath.has(subpath)) {
        bySubpath.set(subpath, {
          subpath,
          pattern: key,
          target: target.replaceAll('*', hit),
          resolved: file,
        });
      }
    }
  }
  return [...bySubpath.values()].sort((a, b) => compareCodeUnits(a.subpath, b.subpath));
}
