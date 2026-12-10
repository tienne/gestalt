import ts from 'typescript';
import type { ExtractorContext } from '../extractor.js';
import { optionStrings } from '../families/define.js';
import {
  emptyRoutes,
  type GroupRef,
  joinUrl,
  type RouteModel,
  routesKind,
} from '../families/route-model.js';
import type { JsonValue } from '../types.js';
import { FRONTEND_EXCLUDE } from './frontend-components.js';
import {
  appDirOf,
  type ComponentRef,
  isComponentName,
  jsxTagExpr,
  ModuleGraph,
} from './frontend-support.js';
import { TsWorkspace, unwrapExpression } from './ts-support.js';

/**
 * 프론트 라우트. JSX `<Route path element>` 중첩과 `{ path, element, children }` 꼴의 라우트 객체를
 * 읽어 화면 경로를 항목으로 낸다. 자식이 있는 라우트의 element는 레이아웃 묶음이 되고 그 아래
 * 화면이 uses로 레이아웃을 가리킨다. 경로가 `/*`로 끝나고 element 컴포넌트 안에 다시 `<Route>`가
 * 있으면(하위 라우트) 이어 붙인다. 태그 이름과 객체 키는 프레임워크마다 달라서 옵션으로 받는다.
 * 경로 상수는 따라가 읽고 못 읽으면 `{PATH.X}`처럼 식을 남긴다. 함수 안 값으로 만든 경로는
 * unresolved로 남긴다
 */

interface RouteKeys {
  tags: string[];
  path: string[];
  children: string[];
  element: string[];
}

interface PathValue {
  text: string;
  dynamic: boolean;
}

interface ElementInfo {
  handler: string;
  component?: ComponentRef;
  wrappers: string[];
  redirect?: string;
}

interface Scope {
  app?: string;
  path: string;
  dynamic: boolean;
  layouts: GroupRef[];
  stack: ReadonlySet<ts.Node>;
}

/** 라우트 정의 하나의 공통 꼴. JSX와 객체가 여기로 모인다 */
interface RouteNode {
  node: ts.Node;
  file: string;
  /** null이면 path가 없다 */
  path: ts.Expression | null;
  element?: ts.Expression;
  index: boolean;
  children: RouteNode[];
  /** 경로 식이나 호출 글자. unresolved에 남길 때 쓴다 */
  call: string;
}

const REDIRECT_TAGS = new Set(['Navigate', 'Redirect']);
const UNRESOLVED_REASON = '경로가 함수 안의 값이라 정적으로 못 읽습니다';

/** 식 글자를 공백 하나로 접는다. 템플릿 문자열 안까지 그대로 남긴다 */
const exprText = (e: ts.Node) => e.getText().replace(/\s+/g, ' ');

const refText = (ref: ComponentRef | undefined) => (ref ? `${ref.file}#${ref.name}` : undefined);

/**
 * 자식 경로를 부모 아래로 잇는다. `/`로 시작해도 부모 경로로 시작하지 않으면 잇는다.
 * React Router의 절대 자식 경로는 부모 경로를 포함하는데 직접 만든 라우트 표는 `/`로 시작하는
 * 조각을 부모에 이어 붙이는 경우가 있어서다
 */
function joinPath(parent: string, child: string): string {
  const absolute =
    child.startsWith('/') && (parent === '/' || child === parent || child.startsWith(`${parent}/`));
  return absolute ? joinUrl(child) : joinUrl(parent, child);
}

type JsxRouteElement = ts.JsxElement | ts.JsxSelfClosingElement;

const openingOf = (el: JsxRouteElement) => (ts.isJsxElement(el) ? el.openingElement : el);

function jsxTagOf(n: ts.Node): ts.JsxTagNameExpression | undefined {
  if (ts.isJsxElement(n)) return n.openingElement.tagName;
  return ts.isJsxSelfClosingElement(n) ? n.tagName : undefined;
}

function jsxAttributes(
  opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
): Map<string, ts.Expression | true> {
  const out = new Map<string, ts.Expression | true>();
  for (const p of opening.attributes.properties) {
    if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name)) continue;
    const init = p.initializer;
    if (!init) out.set(p.name.text, true);
    else if (ts.isStringLiteral(init)) out.set(p.name.text, init);
    else if (ts.isJsxExpression(init) && init.expression) out.set(p.name.text, init.expression);
  }
  return out;
}

function propertyMap(obj: ts.ObjectLiteralExpression): Map<string, ts.Expression> {
  const out = new Map<string, ts.Expression>();
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
      out.set(p.name.text, p.initializer);
    } else if (ts.isShorthandPropertyAssignment(p)) {
      out.set(p.name.text, p.name);
    }
  }
  return out;
}

const firstOf = (props: Map<string, ts.Expression>, keys: readonly string[]) =>
  keys.map((k) => props.get(k)).find((v) => v !== undefined);

/**
 * element 값이 화면을 가리킬 수 있는 꼴인지. JSX, 화면을 돌려주는 함수, 컴포넌트 이름, lazy 같은
 * 호출, 조건식이다. 연산식이나 배열, 글자 리터럴은 화면이 아니다
 */
function isElementLike(expr: ts.Expression): boolean {
  const e = unwrapExpression(expr);
  if (ts.isConditionalExpression(e)) return isElementLike(e.whenTrue) || isElementLike(e.whenFalse);
  return (
    ts.isJsxElement(e) ||
    ts.isJsxSelfClosingElement(e) ||
    ts.isJsxFragment(e) ||
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    ts.isIdentifier(e) ||
    ts.isPropertyAccessExpression(e) ||
    ts.isCallExpression(e)
  );
}

function elementChildren(children: ts.NodeArray<ts.JsxChild>): {
  elements: (ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment)[];
  other: boolean;
} {
  const elements: (ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment)[] = [];
  let other = false;
  for (const c of children) {
    if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c) || ts.isJsxFragment(c)) {
      elements.push(c);
    } else if (ts.isJsxText(c)) {
      if (!c.containsOnlyTriviaWhiteSpaces) other = true;
    } else if (c.expression) {
      const e = unwrapExpression(c.expression);
      if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) {
        elements.push(e);
      } else {
        other = true;
      }
    }
  }
  return { elements, other };
}

class RouteReader {
  /** 다른 라우트의 자식이나 하위 라우트로 읽힌 노드. 따로 읽은 결과는 버린다 */
  readonly claimed = new Set<ts.Node>();

  constructor(
    private readonly graph: ModuleGraph,
    private readonly keys: RouteKeys,
  ) {}

  private isRouteJsx(n: ts.Node): n is JsxRouteElement {
    const tag = jsxTagOf(n);
    return tag !== undefined && this.keys.tags.includes(tag.getText());
  }

  /**
   * 라우트 객체인지. 키 이름만 보면 라우트를 다루는 코드의 `{ path, children }` 같은 값 객체까지
   * 잡혀서 element는 화면을 가리킬 수 있는 꼴이고 children은 배열이어야 라우트로 본다
   */
  private isRouteObject(n: ts.Node): n is ts.ObjectLiteralExpression {
    if (!ts.isObjectLiteralExpression(n)) return false;
    const props = propertyMap(n);
    const childrenExpr = firstOf(props, this.keys.children);
    const elementExpr = firstOf(props, this.keys.element);
    const children = childrenExpr !== undefined && this.isRouteList(n, childrenExpr);
    const element = elementExpr !== undefined && isElementLike(elementExpr);
    if (firstOf(props, this.keys.path) !== undefined) return element || children;
    const index = props.get('index')?.kind === ts.SyntaxKind.TrueKeyword;
    return element && (children || index);
  }

  /** children 값이 배열 리터럴이거나 배열로 초기화한 모듈 상수(import 포함)인지 */
  private isRouteList(at: ts.Node, expr: ts.Expression): boolean {
    const e = unwrapExpression(expr);
    if (ts.isArrayLiteralExpression(e)) return true;
    if (!ts.isIdentifier(e)) return false;
    const decl = this.graph.local(at.getSourceFile().fileName, e.text);
    const init = decl && ts.isVariableDeclaration(decl.node) ? decl.node.initializer : undefined;
    return init !== undefined && ts.isArrayLiteralExpression(unwrapExpression(init));
  }

  /** 노드 아래에서 가장 바깥의 라우트 정의들 */
  roots(node: ts.Node): ts.Node[] {
    const out: ts.Node[] = [];
    const visit = (n: ts.Node): void => {
      if (this.isRouteJsx(n) || this.isRouteObject(n)) {
        out.push(n);
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
  }

  toRouteNode(file: string, n: ts.Node): RouteNode | undefined {
    if (this.isRouteJsx(n)) return this.fromJsx(file, n);
    if (this.isRouteObject(n)) return this.fromObject(file, n);
    return undefined;
  }

  private fromJsx(file: string, el: JsxRouteElement): RouteNode {
    const attrs = jsxAttributes(openingOf(el));
    const path = attrs.get('path');
    const element = [attrs.get('element'), attrs.get('component'), attrs.get('Component')].find(
      (v): v is ts.Expression => v !== undefined && v !== true,
    );
    // `{list.map(r => <Route .../>)}`처럼 중괄호 안에 둔 자식 라우트도 찾는다
    const children = ts.isJsxElement(el)
      ? el.children
          .flatMap((c) => this.roots(c))
          .filter((c): c is JsxRouteElement => this.isRouteJsx(c))
          .map((c) => this.fromJsx(file, c))
      : [];
    const tag = openingOf(el).tagName;
    return {
      node: el,
      file,
      path: path === undefined || path === true ? null : path,
      ...(element ? { element } : {}),
      index: attrs.has('index'),
      children,
      call: `<${tag.getText()} path={${path === undefined || path === true ? '' : exprText(path)}}>`,
    };
  }

  private fromObject(file: string, obj: ts.ObjectLiteralExpression): RouteNode {
    const props = propertyMap(obj);
    const path = firstOf(props, this.keys.path);
    const element = firstOf(props, this.keys.element);
    const childExpr = firstOf(props, this.keys.children);
    const children = childExpr
      ? this.routeObjects(file, childExpr, 0).map(({ file: f, obj: o }) => {
          this.claimed.add(o);
          return this.fromObject(f, o);
        })
      : [];
    const index = props.get('index');
    return {
      node: obj,
      file,
      path: path ?? null,
      ...(element ? { element } : {}),
      index: index?.kind === ts.SyntaxKind.TrueKeyword,
      children,
      call: path ? exprText(path) : '',
    };
  }

  /** children 값을 라우트 객체 목록으로. 다른 파일의 배열 상수와 펼침(`...`)도 따라간다 */
  private routeObjects(
    file: string,
    expr: ts.Expression,
    depth: number,
  ): { file: string; obj: ts.ObjectLiteralExpression }[] {
    if (depth > 8) return [];
    const e = unwrapExpression(expr);
    if (ts.isArrayLiteralExpression(e)) {
      return e.elements.flatMap((el) =>
        ts.isSpreadElement(el)
          ? this.routeObjects(file, el.expression, depth + 1)
          : this.routeObjects(file, el, depth + 1),
      );
    }
    if (ts.isObjectLiteralExpression(e)) return this.isRouteObject(e) ? [{ file, obj: e }] : [];
    if (!ts.isIdentifier(e)) return [];
    const decl = this.graph.local(file, e.text);
    if (!decl || !ts.isVariableDeclaration(decl.node) || !decl.node.initializer) return [];
    return this.routeObjects(decl.file, decl.node.initializer, depth + 1);
  }

  pathValue(file: string, expr: ts.Expression): PathValue | undefined {
    const text = this.graph.staticString(file, expr);
    if (text !== undefined) return { text, dynamic: false };
    const e = unwrapExpression(expr);
    if (ts.isTemplateExpression(e)) {
      let out = e.head.text;
      for (const span of e.templateSpans) {
        const part = this.pathValue(file, span.expression);
        if (!part) return undefined;
        out += part.text + span.literal.text;
      }
      return { text: out, dynamic: true };
    }
    if (this.graph.rootsAtModule(file, e)) {
      return { text: `{${exprText(e)}}`, dynamic: true };
    }
    return undefined;
  }

  elementInfo(file: string, expr: ts.Expression): ElementInfo | undefined {
    const e = unwrapExpression(expr);
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) {
      return this.jsxChain(file, e);
    }
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
      if (!ts.isBlock(e.body)) return this.elementInfo(file, e.body);
      const ret = e.body.statements.find(ts.isReturnStatement);
      return ret?.expression ? this.elementInfo(file, ret.expression) : undefined;
    }
    const component = this.graph.componentOfExpr(file, e);
    const handler = ts.isCallExpression(e) && component ? component.name : exprText(e);
    return { handler, wrappers: [], ...(component ? { component } : {}) };
  }

  /** 자식이 하나뿐인 감싸개(Suspense, 권한 확인)를 벗겨 안쪽 화면 컴포넌트를 찾는다 */
  private jsxChain(
    file: string,
    root: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment,
  ): ElementInfo | undefined {
    const tags: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
    let cur: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment | undefined = root;
    while (cur) {
      if (!ts.isJsxFragment(cur)) tags.push(ts.isJsxElement(cur) ? cur.openingElement : cur);
      if (ts.isJsxSelfClosingElement(cur)) break;
      const { elements, other } = elementChildren(cur.children);
      cur = elements.length === 1 && !other ? elements[0] : undefined;
    }
    const leaf = tags.at(-1);
    if (!leaf) return undefined;
    const handler = leaf.tagName.getText();
    const tagExpr = jsxTagExpr(leaf.tagName);
    const component = tagExpr ? this.graph.componentOfExpr(file, tagExpr) : undefined;
    let redirect: string | undefined;
    if (REDIRECT_TAGS.has(handler)) {
      const to = jsxAttributes(leaf).get('to');
      redirect = to && to !== true ? this.pathValue(file, to)?.text : undefined;
    }
    return {
      handler,
      wrappers: tags.slice(0, -1).map((t) => t.tagName.getText()),
      ...(component ? { component } : {}),
      ...(redirect !== undefined ? { redirect } : {}),
    };
  }

  /** 컴포넌트 안의 `<Route>`. 경로가 `/*`로 끝나는 라우트 아래로 이어 붙인다 */
  private descendants(ref: ComponentRef): RouteNode[] {
    const decl =
      ref.name === 'default'
        ? this.graph.exported(ref.file, 'default')
        : this.graph.local(ref.file, ref.name);
    const body = decl && this.graph.ownComponent(decl)?.body;
    if (!body) return [];
    return this.roots(body)
      .filter((n): n is JsxRouteElement => this.isRouteJsx(n))
      .map((n) => {
        this.claimed.add(n);
        return this.fromJsx(ref.file, n);
      });
  }

  read(route: RouteNode, scope: Scope, model: RouteModel): void {
    if (scope.stack.has(route.node)) return;
    const stack = new Set(scope.stack).add(route.node);
    let path: PathValue | undefined;
    if (route.path) {
      path = this.pathValue(route.file, route.path);
      if (!path) {
        model.unresolved.push({
          ...(scope.app ? { app: scope.app } : {}),
          file: route.file,
          call: route.call,
          reason: UNRESOLVED_REASON,
        });
        return;
      }
    }
    const full = path ? joinPath(scope.path, path.text) : scope.path;
    const dynamic = scope.dynamic || Boolean(path?.dynamic);
    const info = route.element ? this.elementInfo(route.file, route.element) : undefined;
    const app = scope.app ? { app: scope.app } : {};

    if (route.children.length > 0) {
      let layouts = scope.layouts;
      // element가 함수 안 변수면(`element={layout}`) 레이아웃 이름이 아니라서 묶음을 안 만든다
      if (info && (info.component || isComponentName(info.handler))) {
        const group: GroupRef = { kind: 'layout', name: info.handler, ...app };
        model.groups.push({
          ...group,
          attrs: { component: refText(info.component), wrappers: listOrUndefined(info.wrappers) },
          file: route.file,
        });
        layouts = [...layouts, group];
      }
      for (const child of route.children) {
        this.read(child, { ...scope, path: full, dynamic, layouts, stack }, model);
      }
      return;
    }
    // 경로도 index도 자식도 없는 라우트는 어느 화면에도 안 걸린다
    if (!info || (!route.path && !route.index)) return;

    const mountPath = /\/?\*$/.test(full) ? full.replace(/\/?\*$/, '') : undefined;
    const nested =
      mountPath !== undefined && info.component ? this.descendants(info.component) : [];
    const attrs: Record<string, JsonValue | undefined> = {
      component: refText(info.component),
      wrappers: listOrUndefined(info.wrappers),
      redirect: info.redirect,
      index: route.index || undefined,
      dynamic: dynamic || undefined,
    };
    model.entries.push({
      kind: nested.length > 0 ? 'mount' : 'page',
      ...app,
      path: full,
      handler: info.handler,
      attrs,
      ...(scope.layouts.length > 0 ? { uses: scope.layouts } : {}),
      file: route.file,
    });
    for (const child of nested) {
      this.read(child, { ...scope, path: mountPath ?? full, dynamic, stack }, model);
    }
  }
}

const listOrUndefined = (list: string[]) => (list.length > 0 ? list : undefined);

function readFrontendRoutes(ctx: ExtractorContext): RouteModel {
  const ws = new TsWorkspace(ctx.source);
  const graph = new ModuleGraph(ws);
  const reader = new RouteReader(graph, {
    tags: optionStrings(ctx, 'routeTags') ?? ['Route'],
    path: optionStrings(ctx, 'pathKeys') ?? ['path'],
    children: optionStrings(ctx, 'childrenKeys') ?? ['children'],
    element: optionStrings(ctx, 'elementKeys') ?? ['element', 'Component', 'component'],
  });
  const outputs: { node: ts.Node; model: RouteModel }[] = [];
  for (const file of ctx.files) {
    const sf = graph.sourceFile(file);
    if (!sf) continue;
    const app = appDirOf(ws, file);
    for (const root of reader.roots(sf)) {
      const route = reader.toRouteNode(file, root);
      if (!route) continue;
      const model = emptyRoutes();
      const scope: Scope = {
        ...(app ? { app } : {}),
        path: '/',
        dynamic: false,
        layouts: [],
        stack: new Set(),
      };
      reader.read(route, scope, model);
      outputs.push({ node: root, model });
    }
  }
  const merged = emptyRoutes();
  for (const { node, model } of outputs) {
    if (reader.claimed.has(node)) continue;
    merged.entries.push(...model.entries);
    merged.groups.push(...model.groups);
    merged.unresolved.push(...model.unresolved);
  }
  return merged;
}

export const frontendRoutesExtractor = routesKind({
  id: 'frontend-routes',
  description: 'React Router 꼴의 JSX 라우트와 라우트 객체에서 읽은 화면 경로와 화면 컴포넌트',
  // 라우트 객체만 담은 .ts 파일은 이름에 route나 router가 들어간 것만 읽는다. 모든 .ts를 읽으면
  // 백엔드 코드의 { path, children } 설정까지 라우트로 잡혀서다
  sources: ['**/*.{tsx,jsx}', '**/*{route,Route,router,Router}*.{ts,js}'],
  exclude: FRONTEND_EXCLUDE,
  version: 2,
  read: readFrontendRoutes,
});
