/**
 * 파일이 레포가 직접 쓴 코드(own)인지, 다른 프로젝트에서 복사해 온 코드(vendored)인지,
 * 도구가 만든 코드(generated)인지 경로만 보고 가른다. 파일 내용은 읽지 않는다.
 *
 * 규칙은 Bento(https://github.com/lhz56/bento, MIT)의 electron/atlas-core.cjs에 있는
 * VENDOR_D, MADE_BY_TOOL, SOFT_VENDOR_D, TESTY, DOCSY, NOT_MAIN, ownCodeOf를 옮겼다.
 * 고지는 THIRD_PARTY_NOTICES에 있다.
 */
import { getPluginForFile } from './plugins/index.js';

export type FileOrigin = 'own' | 'vendored' | 'generated';

/**
 * 판정에 걸린 규칙.
 * - `vendor-dir`: 경로에 third_party/, deps/ 같은 복사해 온 코드 폴더가 있다
 * - `library-copy`: wrappers/나 contrib/ 아래 라이브러리 폴더에 레포 주 언어가 아닌 파일이 있다
 * - `generated-dir`: 경로에 generated/나 __generated__/ 폴더가 있다
 * - `made-by-tool`: 파일 이름이 .min.js, .pb.go, _pb2.py처럼 도구가 만든 꼴이다
 */
export type ClassificationRule = 'vendor-dir' | 'library-copy' | 'generated-dir' | 'made-by-tool';

export interface FileClassification {
  origin: FileOrigin;
  /** own이면 없다. vendored 경로인데 절반 경계 때문에 own이 된 파일도 없다 */
  rule?: ClassificationRule;
  /** 규칙에 걸린 폴더 이름이나 파일 이름 */
  matched?: string;
}

export interface FileClassificationStats {
  own: number;
  vendored: number;
  generated: number;
  /** vendored 경로 규칙에 걸린 파일 수. 표시를 껐을 때도 세고 테스트와 문서 폴더 파일도 센다 */
  vendoredCandidates: number;
  /**
   * vendored 표시를 냈는지. 테스트와 문서, 생성 파일을 뺀 코드 파일 가운데 복사해 온 코드로
   * 보이는 파일이 절반 이상이면 그 폴더가 레포 자기 코드라고 보고 표시를 끈다.
   * 이때 그 파일들은 own으로 남는다
   */
  vendoredMarked: boolean;
  /**
   * 테스트와 문서, 생성 파일, vendored 후보를 뺀 코드에서 가장 많은 언어. 자기 코드에서 셀
   * 언어가 안 나오면 vendored 후보까지 넣어 센다. html, css, shell, sql은 세지 않는다. 셀 코드가
   * 없으면 빈 문자열
   */
  mainLanguage: string;
}

export interface RepoClassification {
  /** 넘겨받은 상대 경로 그대로 → 판정 */
  files: Map<string, FileClassification>;
  stats: FileClassificationStats;
}

export type LanguageOf = (relPath: string) => string | null;

const VENDOR_DIRS = new Set([
  'vendor',
  'vendored',
  'third_party',
  'third-party',
  'thirdparty',
  '3rdparty',
  '3rd_party',
  'extern',
  'external',
  'externals',
  'deps',
  'submodules',
  'bundled',
]);

const GENERATED_DIRS = new Set(['generated', '__generated__']);

const MADE_BY_TOOL =
  /\.(min|bundle|generated|pb)\.[a-z]+$|_pb2(_grpc)?\.py$|\.g\.dart$|\.freezed\.dart$|_generated\.[a-z]+$/i;

// wrappers/와 contrib/에는 레포 자기 코드(바인딩, 확장)도 자주 있다. 그 아래 라이브러리 폴더 하나
// (wrappers/linenoise/)에 레포 주 언어가 아닌 파일이 있을 때만 복사해 온 코드로 본다
const SOFT_VENDOR_DIRS = new Set(['wrappers', 'contrib']);

// 테스트와 문서, 예제는 레포마다 양이 크게 달라 절반 경계와 주 언어를 흔든다. 개수에서만 빼고
// 판정은 다른 파일과 같게 한다.
// "테스트 파일인가"를 가리는 규칙은 아니다. fixtures/, stories/, testdata/처럼 테스트 러너가 안
// 돌리는 자리까지 넓게 잡아 세지 않을 뿐이다. 그래프 노드의 isTest(언어 플러그인)나 blast-radius의
// isTestFile과 결과가 다른 게 맞다. hot spot과 투어는 이 규칙이 아니라 노드의 isTest를 본다
const UNCOUNTED_TEST_LIKE =
  /(^|\/)(__tests__|tests?|spec|specs|e2e|fixtures?|__mocks__|mocks?|testing|stories|__snapshots__|testdata|expected)(\/|$)|\.(test|spec|stories)\.[a-z]+$/i;
const DOCSY = /(^|\/)(docs?|examples?|demos?|samples?|benchmarks?)(\/|$)/i;

const NOT_MAIN = new Set(['html', 'css', 'shell', 'sql']);

const defaultLanguageOf: LanguageOf = (relPath) => getPluginForFile(relPath)?.language ?? null;

function toPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/');
}

interface SplitPath {
  path: string;
  name: string;
  /** 소문자로 바꾼 폴더 이름들. 파일 이름은 빠진다 */
  dirs: string[];
}

function splitPath(relPath: string): SplitPath {
  const path = toPosix(relPath);
  return {
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    dirs: path.toLowerCase().split('/').slice(0, -1),
  };
}

/** wrappers/나 contrib/ 아래 라이브러리 폴더에 든 파일인지. 주 언어에 따라 판정이 바뀌는 건 이 경로뿐이다 */
function softVendorIndex(dirs: readonly string[]): number {
  const soft = dirs.findIndex((d) => SOFT_VENDOR_DIRS.has(d));
  return soft >= 0 && soft < dirs.length - 1 ? soft : -1;
}

function classifySplit(
  { path, name, dirs }: SplitPath,
  mainLanguage: string | undefined,
  languageOf: LanguageOf,
): FileClassification {
  if (MADE_BY_TOOL.test(name)) return { origin: 'generated', rule: 'made-by-tool', matched: name };

  const generatedDir = dirs.find((d) => GENERATED_DIRS.has(d));
  if (generatedDir) return { origin: 'generated', rule: 'generated-dir', matched: generatedDir };

  const vendorDir = dirs.find((d) => VENDOR_DIRS.has(d));
  if (vendorDir) return { origin: 'vendored', rule: 'vendor-dir', matched: vendorDir };

  const soft = softVendorIndex(dirs);
  if (soft >= 0 && mainLanguage) {
    const lang = languageOf(path);
    if (lang && lang !== mainLanguage) {
      return {
        origin: 'vendored',
        rule: 'library-copy',
        matched: `${dirs[soft]!}/${dirs[soft + 1]!}`,
      };
    }
  }
  return { origin: 'own' };
}

/**
 * 경로 하나를 판정한다. 절반 경계는 레포 전체를 봐야 해서 여기서는 따지지 않는다.
 * `mainLanguage`를 안 주면 `library-copy` 규칙은 걸리지 않는다.
 */
export function classifyPath(
  relPath: string,
  mainLanguage?: string,
  languageOf: LanguageOf = defaultLanguageOf,
): FileClassification {
  return classifySplit(splitPath(relPath), mainLanguage, languageOf);
}

function topLanguage(paths: string[], languageOf: LanguageOf): string {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const lang = languageOf(p);
    if (lang && !NOT_MAIN.has(lang.toLowerCase())) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [lang, n] of counts) {
    if (n > bestCount) {
      best = lang;
      bestCount = n;
    }
  }
  return best;
}

/**
 * 레포의 코드 파일 목록 전체를 판정한다. 생성 파일은 늘 generated다. vendored는 복사해 온
 * 코드로 보이는 파일이 코드 파일(테스트와 문서, 생성 파일 제외) 절반보다 적을 때만 표시한다.
 * 절반 이상이면 그 폴더에 레포 자기 코드가 있다고 보고 own으로 둔다.
 */
export function classifyRepoFiles(
  relPaths: string[],
  rawLanguageOf: LanguageOf = defaultLanguageOf,
): RepoClassification {
  // refresh가 질의마다 이 함수를 부른다. 경로 쪼개기와 규칙 판정, 언어 찾기는 경로마다 한 번만 한다
  const languages = new Map<string, string | null>();
  const languageOf: LanguageOf = (p) => {
    let lang = languages.get(p);
    if (lang === undefined) {
      lang = rawLanguageOf(p);
      languages.set(p, lang);
    }
    return lang;
  };
  const splits = relPaths.map(splitPath);
  const counted = splits.map(({ path }) => !UNCOUNTED_TEST_LIKE.test(path) && !DOCSY.test(path));
  const firstPass = splits.map((sp) => classifySplit(sp, undefined, languageOf));
  const codeIdx = firstPass.flatMap((c, i) => (c.origin !== 'generated' && counted[i]! ? [i] : []));
  // Bento ownCodeOf와 같은 폴백. 자기 코드에서 셀 언어가 안 나오면 vendored 후보까지 넣어 센다
  const mainLanguage =
    topLanguage(
      codeIdx.filter((i) => firstPass[i]!.origin === 'own').map((i) => splits[i]!.path),
      languageOf,
    ) ||
    topLanguage(
      codeIdx.map((i) => splits[i]!.path),
      languageOf,
    );

  // 주 언어를 넣어 다시 봐야 하는 건 첫 판정이 own이면서 wrappers/나 contrib/ 아래인 경로뿐이다
  const pathResults = firstPass.map((c, i) =>
    c.origin === 'own' && mainLanguage && softVendorIndex(splits[i]!.dirs) >= 0
      ? classifySplit(splits[i]!, mainLanguage, languageOf)
      : c,
  );
  let vendoredCandidates = 0;
  let countedVendored = 0;
  pathResults.forEach((c, i) => {
    if (c.origin !== 'vendored') return;
    vendoredCandidates++;
    if (counted[i]) countedVendored++;
  });
  const vendoredMarked = countedVendored > 0 && countedVendored * 2 < codeIdx.length;

  const files = new Map<string, FileClassification>();
  const stats: FileClassificationStats = {
    own: 0,
    vendored: 0,
    generated: 0,
    vendoredCandidates,
    vendoredMarked,
    mainLanguage,
  };
  pathResults.forEach((c, i) => {
    const result: FileClassification =
      c.origin === 'vendored' && !vendoredMarked ? { origin: 'own' } : c;
    files.set(relPaths[i]!, result);
    stats[result.origin]++;
  });
  return { files, stats };
}
