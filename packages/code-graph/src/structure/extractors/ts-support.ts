import ts from 'typescript';
import type { RepoSource } from '../repo-source.js';
import {
  dirnameOf,
  findWorkspacePackages,
  isRecord,
  joinRel,
  pickConditionTarget,
  splitPackageSpecifier,
  type WorkspacePackage,
} from './shared.js';

const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts'];
const JS_TO_TS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts'],
};

function scriptKindOf(path: string): ts.ScriptKind {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function isTsSource(path: string): boolean {
  return /\.(?:[cm]?tsx?|d\.[cm]?ts)$/.test(path);
}

export interface TsconfigPaths {
  /** paths를 읽은 tsconfig. 없으면 undefined */
  configPath?: string;
  /** paths 대상의 기준 디렉토리(baseUrl). 레포 루트 기준 */
  baseDir: string;
  aliases: Map<string, string[]>;
}

export const ROOT_TSCONFIGS = ['tsconfig.base.json', 'tsconfig.json'];

/** tsconfig 본문에서 baseUrl과 paths를 읽는다. 주석과 끝 쉼표도 받는다. 둘 다 없으면 undefined */
export function parseTsconfigPaths(configPath: string, text: string): TsconfigPaths | undefined {
  const parsed = ts.parseConfigFileTextToJson(configPath, text).config as unknown;
  const options =
    isRecord(parsed) && isRecord(parsed['compilerOptions']) ? parsed['compilerOptions'] : {};
  const paths = isRecord(options['paths']) ? options['paths'] : undefined;
  const baseUrl = typeof options['baseUrl'] === 'string' ? options['baseUrl'] : undefined;
  if (!paths && baseUrl === undefined) return undefined;
  const aliases = new Map<string, string[]>();
  for (const [alias, targets] of Object.entries(paths ?? {})) {
    if (Array.isArray(targets)) {
      aliases.set(
        alias,
        targets.filter((t): t is string => typeof t === 'string'),
      );
    }
  }
  const dir = dirnameOf(configPath);
  return { configPath, baseDir: joinRel(dir, baseUrl ?? '.') ?? '.', aliases };
}

/** 루트 tsconfig에서 compilerOptions.paths를 읽는다 */
export function readTsconfigPaths(source: RepoSource): TsconfigPaths {
  for (const configPath of ROOT_TSCONFIGS) {
    const text = source.readFile(configPath);
    if (text === undefined) continue;
    const parsed = parseTsconfigPaths(configPath, text);
    if (parsed && parsed.aliases.size > 0) return parsed;
  }
  return { baseDir: '.', aliases: new Map() };
}

/** paths 별칭에 맞는 대상 경로 후보. 정확히 맞는 별칭을 먼저 보고 `*` 별칭은 가장 긴 접두어를 쓴다 */
export function pathAliasCandidates(paths: TsconfigPaths, spec: string): string[] {
  const exact = paths.aliases.get(spec);
  const candidates: string[] = exact ? [...exact] : [];
  if (!exact) {
    let best = -1;
    for (const [alias, targets] of paths.aliases) {
      const star = alias.indexOf('*');
      if (star === -1) continue;
      const prefix = alias.slice(0, star);
      const suffix = alias.slice(star + 1);
      if (!spec.startsWith(prefix) || !spec.endsWith(suffix) || prefix.length <= best) continue;
      best = prefix.length;
      const middle = spec.slice(prefix.length, spec.length - suffix.length);
      candidates.splice(0, candidates.length, ...targets.map((t) => t.replace('*', middle)));
    }
  }
  return candidates.flatMap((t) => joinRel(paths.baseDir, t) ?? []);
}

/**
 * 한 시점의 TS 파일을 읽고 모듈 경로를 푸는 도우미. 추출 한 번 안에서만 쓴다.
 * Program을 만들지 않고 파일마다 구문 트리만 만든다. 타입 검사가 필요 없고 커밋 시점에서도
 * 같은 방식으로 돌아야 해서다
 */
export class TsWorkspace {
  private readonly files: Set<string>;
  private readonly parsed = new Map<string, ts.SourceFile | undefined>();
  readonly packages: WorkspacePackage[];
  private readonly byName: Map<string, WorkspacePackage>;
  /** 루트 tsconfig의 paths. Nx처럼 package.json 없이 별칭으로만 묶인 라이브러리를 푼다 */
  readonly paths: TsconfigPaths;

  constructor(readonly source: RepoSource) {
    this.files = new Set(source.listFiles());
    this.packages = findWorkspacePackages(source);
    this.byName = new Map(this.packages.map((p) => [p.name, p]));
    this.paths = readTsconfigPaths(source);
  }

  exists(path: string): boolean {
    return this.files.has(path);
  }

  parse(path: string): ts.SourceFile | undefined {
    if (this.parsed.has(path)) return this.parsed.get(path);
    const text = this.source.readFile(path);
    const sf =
      text === undefined
        ? undefined
        : ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKindOf(path));
    this.parsed.set(path, sf);
    return sf;
  }

  packageByName(name: string): WorkspacePackage | undefined {
    return this.byName.get(name);
  }

  /** 파일이 속한 가장 가까운 워크스페이스 패키지 */
  packageOf(path: string): WorkspacePackage | undefined {
    return this.packages
      .filter((p) => p.dir === '.' || path.startsWith(`${p.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }

  /**
   * 확장자를 붙여 보거나 JS 확장자를 TS로 바꿔 실제 파일을 찾는다.
   * 디렉토리면 index 파일을 본다
   */
  resolveFile(path: string): string | undefined {
    if (isTsSource(path) && this.exists(path)) return path;
    const ext = /\.[cm]?jsx?$/.exec(path)?.[0];
    if (ext) {
      const stem = path.slice(0, -ext.length);
      for (const to of JS_TO_TS[ext] ?? []) {
        if (this.exists(stem + to)) return stem + to;
      }
      return undefined;
    }
    for (const to of TS_EXTENSIONS) {
      if (this.exists(path + to)) return path + to;
    }
    for (const to of TS_EXTENSIONS) {
      if (this.exists(`${path}/index${to}`)) return `${path}/index${to}`;
    }
    return undefined;
  }

  /**
   * 빌드 산출물 경로(dist/index.js 같은 것)를 소스 파일로 옮긴다. 소스가 레포에 그대로 있으면
   * 그걸 쓴다. 없으면 첫 디렉토리를 src로 바꾸거나 떼어 본다
   */
  resolveEntryTarget(pkgDir: string, target: string): string | undefined {
    const rel = joinRel(pkgDir, target);
    if (!rel) return undefined;
    const direct = this.resolveFile(rel);
    if (direct) return direct;
    const inPkg = pkgDir === '.' ? rel : rel.slice(pkgDir.length + 1);
    const m = /^(dist|build|lib|out|esm|cjs|types)\/(.*)$/.exec(inPkg);
    if (!m) return undefined;
    const rest = m[2]!.replace(/\.d\.([cm]?ts)$/, '.$1').replace(/\.d\.ts$/, '.ts');
    for (const candidate of [rest, `src/${rest}`, rest.replace(/^src\//, '')]) {
      const p = joinRel(pkgDir, candidate);
      const hit = p && this.resolveFile(p);
      if (hit) return hit;
    }
    return undefined;
  }

  /** package.json `imports`(`#` 접두어)를 푼다 */
  private resolveSubpathImport(from: string, spec: string): string | undefined {
    const pkg = this.packageOf(from);
    const imports = pkg && pkg.manifest['imports'];
    if (!pkg || !isRecord(imports)) return undefined;
    for (const [pattern, value] of Object.entries(imports)) {
      const target = pickConditionTarget(value);
      if (!target) continue;
      let mapped: string | undefined;
      if (pattern === spec) mapped = target;
      else if (pattern.endsWith('*') && spec.startsWith(pattern.slice(0, -1))) {
        mapped = target.replace('*', spec.slice(pattern.length - 1));
      }
      if (!mapped) continue;
      if (mapped.startsWith('./') || mapped.startsWith('../')) {
        const rel = joinRel(pkg.dir, mapped);
        return rel ? this.resolveFile(rel) : undefined;
      }
      return this.resolveBare(mapped);
    }
    return undefined;
  }

  /** 워크스페이스 패키지 이름으로 시작하는 지정자. 레포 밖 패키지면 undefined */
  private resolveBare(spec: string): string | undefined {
    const [name, sub] = splitPackageSpecifier(spec);
    const pkg = this.byName.get(name);
    if (!pkg) return this.resolvePathAlias(spec);
    if (sub) {
      const rel = joinRel(pkg.dir, sub);
      return rel ? this.resolveFile(rel) : undefined;
    }
    const target = packageEntryTargets(pkg.manifest)['.'];
    return target ? this.resolveEntryTarget(pkg.dir, target) : undefined;
  }

  /** 루트 tsconfig paths 별칭 */
  resolvePathAlias(spec: string): string | undefined {
    for (const rel of pathAliasCandidates(this.paths, spec)) {
      const hit = this.resolveFile(rel);
      if (hit) return hit;
    }
    return undefined;
  }

  /** import 지정자를 레포 안 파일로 푼다. 레포 밖 모듈이면 undefined */
  resolveModule(from: string, spec: string): string | undefined {
    if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') {
      const rel = joinRel(dirnameOf(from), spec);
      return rel ? this.resolveFile(rel) : undefined;
    }
    if (spec.startsWith('#')) return this.resolveSubpathImport(from, spec);
    return this.resolveBare(spec);
  }
}

/**
 * package.json에서 진입점 subpath와 대상 경로를 뽑는다. `exports`가 있으면 그것만 보고
 * 와일드카드 subpath는 목록을 정할 수 없어 뺀다. 없으면 types, module, main 순으로 `.` 하나를 낸다
 */
export function packageEntryTargets(manifest: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const exportsField = manifest['exports'];
  if (exportsField !== undefined) {
    const isSubpathMap =
      isRecord(exportsField) && Object.keys(exportsField).some((k) => k.startsWith('.'));
    const map: Record<string, unknown> = isSubpathMap
      ? (exportsField as Record<string, unknown>)
      : { '.': exportsField };
    for (const [subpath, value] of Object.entries(map)) {
      if (subpath.includes('*') || subpath.endsWith('/')) continue;
      const target = pickConditionTarget(value);
      if (target && !target.includes('*')) out[subpath] = target;
    }
    return out;
  }
  for (const key of ['types', 'typings', 'module', 'main']) {
    const v = manifest[key];
    if (typeof v === 'string') {
      out['.'] = v.startsWith('.') ? v : `./${v}`;
      break;
    }
  }
  return out;
}

/**
 * 선언 텍스트를 주석 빼고 공백 하나로 접는다. 들여쓰기나 주석만 바뀐 걸 수정으로 안 보려는 것이다
 */
export function normalizeTsText(text: string): string {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  let out = '';
  let pendingSpace = false;
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (
      kind === ts.SyntaxKind.SingleLineCommentTrivia ||
      kind === ts.SyntaxKind.MultiLineCommentTrivia ||
      kind === ts.SyntaxKind.WhitespaceTrivia ||
      kind === ts.SyntaxKind.NewLineTrivia
    ) {
      pendingSpace = out.length > 0;
      continue;
    }
    if (pendingSpace) out += ' ';
    pendingSpace = false;
    out += scanner.getTokenText();
  }
  return out.replace(/;$/, '').trim();
}

/** 표현식을 감싼 괄호, `as const`, `satisfies`, `!`를 벗긴다 */
export function unwrapExpression(expr: ts.Expression): ts.Expression {
  let e = expr;
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) {
      e = e.expression;
    } else if (ts.isSatisfiesExpression(e)) {
      e = e.expression;
    } else {
      return e;
    }
  }
}

/** 파일 최상위 `const 이름 = 값`의 값 */
export function findTopLevelConst(sf: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
        return decl.initializer;
      }
    }
  }
  return undefined;
}

/** 이름을 `import { 이름 } from '지정자'`로 들여온 자리. 들여온 원래 이름을 같이 낸다 */
export function findImportOf(
  sf: ts.SourceFile,
  local: string,
): { spec: string; imported: string } | undefined {
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name?.text === local)
      return { spec: stmt.moduleSpecifier.text, imported: 'default' };
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        if (el.name.text === local) {
          return {
            spec: stmt.moduleSpecifier.text,
            imported: el.propertyName?.text ?? el.name.text,
          };
        }
      }
    }
  }
  return undefined;
}
