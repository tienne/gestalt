import ts from 'typescript';
import { dirnameOf, joinRel } from './shared.js';
import {
  findImportOf,
  parseTsconfigPaths,
  pathAliasCandidates,
  type TsconfigPaths,
  type TsWorkspace,
  unwrapExpression,
} from './ts-support.js';

/**
 * 프론트 추출기 둘(라우트, 컴포넌트)이 같이 쓰는 모듈 해석. 이름 하나를 import와 re-export를 따라
 * 최상위 선언까지 찾아간 뒤 그 선언이 컴포넌트인지와 문자열 상수 값을 정적으로 읽는다.
 * 타입 검사기 없이 구문 트리만 보므로 실행해야 정해지는 값은 못 읽는다
 */

export type DeclNode =
  | ts.FunctionDeclaration
  | ts.ClassDeclaration
  | ts.EnumDeclaration
  | ts.VariableDeclaration
  | ts.ExportAssignment;

export interface Decl {
  file: string;
  /** 최상위 이름. 이름 없는 default export면 'default' */
  name: string;
  node: DeclNode;
}

export interface ComponentRef {
  file: string;
  name: string;
}

export type ComponentDeclaration = 'function' | 'class' | 'arrow' | 'wrapped';

interface ModuleIndex {
  sf: ts.SourceFile;
  locals: Map<string, DeclNode>;
  /** 내보낸 이름 → 파일 안 이름 */
  exports: Map<string, string>;
  /** `export default <식>`처럼 이름 없이 내보낸 default */
  defaultNode?: DeclNode;
  reexports: { from: string; imported: string; exported: string }[];
  stars: string[];
}

const MAX_DEPTH = 12;

export const isComponentName = (name: string): boolean => /^[A-Z]/.test(name);

export function containsJsx(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

const isFunctionLike = (e: ts.Expression): e is ts.ArrowFunction | ts.FunctionExpression =>
  ts.isArrowFunction(e) || ts.isFunctionExpression(e);

/** `lazy(() => import('./x'))`처럼 인자 안의 동적 import 지정자 */
export function dynamicImportSpec(call: ts.CallExpression): string | undefined {
  let spec: string | undefined;
  const visit = (n: ts.Node): void => {
    if (spec !== undefined) return;
    if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments[0] &&
      ts.isStringLiteralLike(n.arguments[0])
    ) {
      spec = n.arguments[0].text;
      return;
    }
    ts.forEachChild(n, visit);
  };
  for (const arg of call.arguments) visit(arg);
  return spec;
}

export class ModuleGraph {
  private readonly indexes = new Map<string, ModuleIndex | undefined>();
  private readonly tsconfigs = new Map<string, TsconfigPaths | undefined>();

  constructor(readonly ws: TsWorkspace) {}

  /**
   * import 지정자를 레포 안 파일로 푼다. 루트 tsconfig로 못 풀면 파일에서 가장 가까운 tsconfig의
   * baseUrl과 paths를 본다. 앱마다 `src/pages/...`처럼 baseUrl 기준으로 들여오는 모노레포가 있어서다
   */
  resolve(from: string, spec: string): string | undefined {
    const hit = this.ws.resolveModule(from, spec);
    if (hit || spec.startsWith('.') || spec.startsWith('#')) return hit;
    const cfg = this.nearestTsconfig(from);
    if (!cfg) return undefined;
    const base = joinRel(cfg.baseDir, spec);
    for (const rel of [...pathAliasCandidates(cfg, spec), ...(base ? [base] : [])]) {
      const file = this.ws.resolveFile(rel);
      if (file) return file;
    }
    return undefined;
  }

  private nearestTsconfig(file: string): TsconfigPaths | undefined {
    let dir = dirnameOf(file);
    for (;;) {
      if (!this.tsconfigs.has(dir)) {
        const path = joinRel(dir, 'tsconfig.json');
        const text = path === undefined ? undefined : this.ws.source.readFile(path);
        const cfg =
          path !== undefined && text !== undefined ? parseTsconfigPaths(path, text) : undefined;
        this.tsconfigs.set(dir, cfg);
      }
      const cfg = this.tsconfigs.get(dir);
      if (cfg) return cfg;
      if (dir === '.') return undefined;
      dir = dirnameOf(dir);
    }
  }

  sourceFile(file: string): ts.SourceFile | undefined {
    return this.index(file)?.sf;
  }

  index(file: string): ModuleIndex | undefined {
    if (this.indexes.has(file)) return this.indexes.get(file);
    const sf = this.ws.parse(file);
    const idx = sf ? buildIndex(sf) : undefined;
    this.indexes.set(file, idx);
    return idx;
  }

  /** 파일의 최상위 선언. 이름 없는 default export도 'default'로 낸다 */
  declarations(file: string): Decl[] {
    const idx = this.index(file);
    if (!idx) return [];
    const out: Decl[] = [...idx.locals].map(([name, node]) => ({ file, name, node }));
    if (idx.defaultNode) out.push({ file, name: 'default', node: idx.defaultNode });
    return out;
  }

  exportedNames(file: string): Set<string> {
    const idx = this.index(file);
    const names = new Set<string>();
    if (!idx) return names;
    for (const [exported, local] of idx.exports) if (exported !== local) names.add(exported);
    for (const local of idx.exports.values()) names.add(local);
    if (idx.defaultNode) names.add('default');
    return names;
  }

  /** 파일 안에서 보이는 이름. 최상위 선언이 없으면 import를 따라간다 */
  local(file: string, name: string, depth = 0): Decl | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const idx = this.index(file);
    if (!idx) return undefined;
    const node = idx.locals.get(name);
    if (node) return { file, name, node };
    const imp = findImportOf(idx.sf, name);
    if (!imp) return undefined;
    const target = this.resolve(file, imp.spec);
    return target ? this.exported(target, imp.imported, depth + 1) : undefined;
  }

  /** 파일이 밖으로 내보낸 이름. re-export와 `export *`를 따라간다 */
  exported(file: string, name: string, depth = 0): Decl | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const idx = this.index(file);
    if (!idx) return undefined;
    if (name === 'default' && idx.defaultNode) {
      return { file, name: 'default', node: idx.defaultNode };
    }
    const local = idx.exports.get(name);
    if (local !== undefined) return this.local(file, local, depth + 1);
    for (const r of idx.reexports) {
      if (r.exported !== name) continue;
      const target = this.resolve(file, r.from);
      return target ? this.exported(target, r.imported, depth + 1) : undefined;
    }
    if (name === 'default') return undefined;
    for (const from of idx.stars) {
      const target = this.resolve(file, from);
      const hit = target && this.exported(target, name, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }

  /** `import { X } from '지정자'`의 지정자. 레포 밖 패키지를 가리키는지 볼 때 쓴다 */
  importSpec(file: string, name: string): string | undefined {
    const idx = this.index(file);
    return idx ? findImportOf(idx.sf, name)?.spec : undefined;
  }

  /** 선언 자체가 컴포넌트를 정의하면 그 꼴. 다른 컴포넌트를 가리키기만 하면 undefined */
  ownComponent(decl: Decl): { declaration: ComponentDeclaration; body: ts.Node } | undefined {
    const { node, name } = decl;
    if (name !== 'default' && !isComponentName(name)) return undefined;
    if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
      if (!containsJsx(node)) return undefined;
      return { declaration: ts.isClassDeclaration(node) ? 'class' : 'function', body: node };
    }
    const init = initializerOf(node);
    if (!init) return undefined;
    if (isFunctionLike(init)) {
      return containsJsx(init) ? { declaration: 'arrow', body: init } : undefined;
    }
    if (ts.isClassExpression(init)) {
      return containsJsx(init) ? { declaration: 'class', body: init } : undefined;
    }
    if (ts.isCallExpression(init) && !dynamicImportSpec(init)) {
      const fn = init.arguments.map(unwrapExpression).find(isFunctionLike);
      if (fn && containsJsx(fn)) return { declaration: 'wrapped', body: fn };
    }
    return undefined;
  }

  /** 선언이 가리키는 컴포넌트. `memo(X)`, `lazy(() => import(...))`, 다른 이름으로 옮긴 것을 따라간다 */
  componentOf(decl: Decl, depth = 0): ComponentRef | undefined {
    if (depth > MAX_DEPTH) return undefined;
    if (this.ownComponent(decl)) return { file: decl.file, name: decl.name };
    const init = initializerOf(decl.node);
    return init ? this.componentOfExpr(decl.file, init, depth + 1) : undefined;
  }

  componentOfExpr(file: string, expr: ts.Expression, depth = 0): ComponentRef | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const e = unwrapExpression(expr);
    if (ts.isIdentifier(e)) {
      const decl = this.local(file, e.text, depth + 1);
      return decl ? this.componentOf(decl, depth + 1) : undefined;
    }
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
      const target = this.namespaceTarget(file, e.expression.text);
      const decl = target ? this.exported(target, e.name.text, depth + 1) : undefined;
      return decl ? this.componentOf(decl, depth + 1) : undefined;
    }
    if (!ts.isCallExpression(e)) return undefined;
    const spec = dynamicImportSpec(e);
    if (spec !== undefined) {
      const target = this.resolve(file, spec);
      const decl = target ? this.exported(target, 'default', depth + 1) : undefined;
      return decl ? this.componentOf(decl, depth + 1) : undefined;
    }
    const first = e.arguments[0];
    return first ? this.componentOfExpr(file, first, depth + 1) : undefined;
  }

  /** `import * as UI from './ui'`의 지정자 */
  namespaceSpec(file: string, name: string): string | undefined {
    for (const stmt of this.index(file)?.sf.statements ?? []) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const nb = stmt.importClause?.namedBindings;
      if (nb && ts.isNamespaceImport(nb) && nb.name.text === name) return stmt.moduleSpecifier.text;
    }
    return undefined;
  }

  namespaceTarget(file: string, name: string): string | undefined {
    const spec = this.namespaceSpec(file, name);
    return spec === undefined ? undefined : this.resolve(file, spec);
  }

  /**
   * 식을 정적 문자열로 읽는다. 문자열과 템플릿, `+` 연결, 최상위 상수, 객체 상수의 속성,
   * enum 멤버를 따라간다. 읽을 수 없으면 undefined
   */
  staticString(file: string, expr: ts.Expression, depth = 0): string | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const e = unwrapExpression(expr);
    if (ts.isStringLiteralLike(e)) return e.text;
    if (ts.isTemplateExpression(e)) {
      let out = e.head.text;
      for (const span of e.templateSpans) {
        const v = this.staticString(file, span.expression, depth + 1);
        if (v === undefined) return undefined;
        out += v + span.literal.text;
      }
      return out;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = this.staticString(file, e.left, depth + 1);
      const r = l === undefined ? undefined : this.staticString(file, e.right, depth + 1);
      return l === undefined || r === undefined ? undefined : l + r;
    }
    const chain = accessChain(e);
    if (!chain) return undefined;
    const [root, ...path] = chain;
    const decl = this.local(file, root!, depth + 1);
    return decl ? this.declString(decl, path, depth + 1) : undefined;
  }

  /** 식이 파일 최상위 이름(선언이나 import)에서 시작하는지. 함수 안 지역 변수면 false */
  rootsAtModule(file: string, expr: ts.Expression): boolean {
    const chain = accessChain(unwrapExpression(expr));
    const root = chain?.[0];
    if (root === undefined) return false;
    const idx = this.index(file);
    return Boolean(idx && (idx.locals.has(root) || findImportOf(idx.sf, root)));
  }

  private declString(decl: Decl, path: string[], depth: number): string | undefined {
    const { node } = decl;
    if (ts.isEnumDeclaration(node)) {
      if (path.length !== 1) return undefined;
      const member = node.members.find((m) => propName(m.name) === path[0]);
      return member?.initializer && ts.isStringLiteralLike(member.initializer)
        ? member.initializer.text
        : undefined;
    }
    const init = initializerOf(node);
    return init ? this.pathString(decl.file, init, path, depth + 1) : undefined;
  }

  private pathString(
    file: string,
    expr: ts.Expression,
    path: string[],
    depth: number,
  ): string | undefined {
    if (depth > MAX_DEPTH) return undefined;
    if (path.length === 0) return this.staticString(file, expr, depth + 1);
    const e = unwrapExpression(expr);
    if (ts.isIdentifier(e)) {
      const decl = this.local(file, e.text, depth + 1);
      return decl ? this.declString(decl, path, depth + 1) : undefined;
    }
    if (!ts.isObjectLiteralExpression(e)) return undefined;
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p) && propName(p.name) === path[0]) {
        return this.pathString(file, p.initializer, path.slice(1), depth + 1);
      }
      if (ts.isShorthandPropertyAssignment(p) && p.name.text === path[0]) {
        return this.pathString(file, p.name, path.slice(1), depth + 1);
      }
    }
    return undefined;
  }
}

function buildIndex(sf: ts.SourceFile): ModuleIndex {
  const idx: ModuleIndex = { sf, locals: new Map(), exports: new Map(), reexports: [], stars: [] };
  for (const stmt of sf.statements) {
    const exported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);
    if (
      ts.isFunctionDeclaration(stmt) ||
      ts.isClassDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt)
    ) {
      const name = stmt.name?.text;
      if (name === undefined) {
        if (isDefault) idx.defaultNode = stmt;
        continue;
      }
      idx.locals.set(name, stmt);
      if (exported) idx.exports.set(isDefault ? 'default' : name, name);
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        idx.locals.set(d.name.text, d);
        if (exported) idx.exports.set(d.name.text, d.name.text);
      }
    } else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const e = unwrapExpression(stmt.expression);
      if (ts.isIdentifier(e)) idx.exports.set('default', e.text);
      else idx.defaultNode = stmt;
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
      const from =
        stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
          ? stmt.moduleSpecifier.text
          : undefined;
      const clause = stmt.exportClause;
      if (!clause) {
        if (from !== undefined) idx.stars.push(from);
        continue;
      }
      if (!ts.isNamedExports(clause)) continue;
      for (const el of clause.elements) {
        const imported = el.propertyName?.text ?? el.name.text;
        if (from !== undefined) idx.reexports.push({ from, imported, exported: el.name.text });
        else idx.exports.set(el.name.text, imported);
      }
    }
  }
  return idx;
}

function initializerOf(node: DeclNode): ts.Expression | undefined {
  if (ts.isVariableDeclaration(node)) return node.initializer;
  if (ts.isExportAssignment(node)) return node.expression;
  return undefined;
}

function propName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return undefined;
}

/** `A`, `A.b.c`, `A['b']`를 이름 목록으로. 다른 꼴이면 undefined */
function accessChain(e: ts.Expression): string[] | undefined {
  if (ts.isIdentifier(e)) return [e.text];
  if (ts.isPropertyAccessExpression(e)) {
    const base = accessChain(unwrapExpression(e.expression));
    return base && [...base, e.name.text];
  }
  if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) {
    const base = accessChain(unwrapExpression(e.expression));
    return base && [...base, e.argumentExpression.text];
  }
  return undefined;
}

/** JSX 태그 이름 식. `<Foo>`는 Foo, `<UI.Button>`은 UI.Button, 소문자 DOM 태그는 undefined */
export function jsxTagExpr(tag: ts.JsxTagNameExpression): ts.Expression | undefined {
  if (ts.isIdentifier(tag)) return isComponentName(tag.text) ? tag : undefined;
  if (ts.isPropertyAccessExpression(tag)) return tag;
  return undefined;
}

export const jsxTagText = (tag: ts.JsxTagNameExpression): string => tag.getText();

/** 파일이 속한 앱 디렉토리. package.json이나 project.json이 있는 가장 가까운 디렉토리이고 루트면 undefined */
export function appDirOf(ws: TsWorkspace, file: string): string | undefined {
  let dir = dirnameOf(file);
  while (dir !== '.' && dir !== '') {
    if (ws.exists(`${dir}/package.json`) || ws.exists(`${dir}/project.json`)) return dir;
    dir = dirnameOf(dir);
  }
  return undefined;
}
