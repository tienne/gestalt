import ts from 'typescript';
import type { Provenance } from './components.js';

/**
 * 값이 원문에서 왔는지, 가정인지, 계산한 것인지를 식의 모양만 보고 가린다.
 * 모델이 붙이는 딱지가 아니라 컴파일러가 정하는 값이라 화면의 출처 표시를 모델이 속일 수 없다.
 * 모르는 식은 계산값으로 둔다. 원문 숫자라는 표시는 src()까지 되짚을 수 있을 때만 붙는다
 */
export interface Origin {
  flags: ReadonlySet<string>;
  /** 배열 원소 */
  el?: Origin;
  /** 객체 키나 튜플 자리 */
  props?: ReadonlyMap<string, Origin>;
  /** 배열 길이를 정한 값들. 가정값으로 거르면 원소가 원문이어도 개수는 가정을 탄다 */
  size?: Origin;
}

const NONE: Origin = { flags: new Set() };
const of = (...flags: string[]): Origin => ({ flags: new Set(flags) });

function join(...all: (Origin | undefined)[]): Origin {
  const list = all.filter((o): o is Origin => o !== undefined);
  if (list.length === 1) return list[0]!;
  const flags = new Set(list.flatMap((o) => [...o.flags]));
  const els = list.flatMap((o) => (o.el ? [o.el] : []));
  const keys = new Set(list.flatMap((o) => (o.props ? [...o.props.keys()] : [])));
  const sizes = list.flatMap((o) => (o.size ? [o.size] : []));
  return {
    flags,
    ...(sizes.length ? { size: join(...sizes) } : {}),
    ...(els.length ? { el: join(...els) } : {}),
    ...(keys.size
      ? { props: new Map([...keys].map((k) => [k, join(...list.map((o) => o.props?.get(k)))])) }
      : {}),
  };
}

/** 안쪽 값까지 모두 모은 출처 */
export function flat(o: Origin): Set<string> {
  const out = new Set(o.flags);
  if (o.el) flat(o.el).forEach((f) => out.add(f));
  o.props?.forEach((p) => flat(p).forEach((f) => out.add(f)));
  return out;
}

export const provenanceOf = (o: Origin): Provenance => [...flat(o)].sort().join('');

const computed = (...from: Origin[]): Origin => of('c', ...from.flatMap((o) => [...flat(o)]));

type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
const isFn = (n: ts.Node | undefined): n is FunctionNode =>
  !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));

const isNumber = (n: ts.Expression): boolean =>
  ts.isNumericLiteral(ts.isParenthesizedExpression(n) ? n.expression : n);

/** 이 자리가 도는지를 정하는 조건들. 함수 밖으로는 안 나간다 */
function conditionsAround(node: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  for (let n = node.parent; n && !isFn(n) && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isIfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n))
      out.push(n.expression);
    else if (ts.isForStatement(n) && n.condition) out.push(n.condition);
  }
  return out;
}

export interface Decl {
  name: ts.Identifier;
  /** 이 이름을 만든 변수 선언, 매개변수, 함수 */
  owner: ts.VariableDeclaration | ts.ParameterDeclaration | ts.FunctionDeclaration | ts.Node;
  /** 구조 분해로 들어간 길. 배열은 번호, 객체는 키 */
  path: (string | null)[];
  fallback?: ts.Expression;
}

const KEEPS_ELEMENTS = new Set(['sort', 'reverse', 'toSorted', 'toReversed']);
const CUTS_ELEMENTS = new Set(['filter', 'slice']);
const PICKS_ELEMENT = new Set(['find', 'at', 'pop', 'shift', 'findLast']);
const TAKES_ELEMENT = new Set([
  'map',
  'flatMap',
  'filter',
  'forEach',
  'find',
  'findLast',
  'findIndex',
  'some',
  'every',
]);
const KEEPS_VALUE = new Set([
  'toFixed',
  'toLocaleString',
  'toString',
  'toPrecision',
  'trim',
  'padStart',
  'padEnd',
  'replace',
  'join',
]);
const KEEPS_FIRST_ARG = new Set(['fmt', 'round', 'Number', 'String', 'parseFloat', 'parseInt']);
const COMPARES = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);

export class ProvenanceAnalyzer {
  private readonly scopes = new WeakMap<ts.Node, Map<string, Decl>>();
  private readonly memo = new Map<ts.Node, Origin>();
  private readonly busy = new Set<ts.Node>();
  private readonly assigned = new Map<Decl, ts.Node[]>();
  private readonly grown = new Map<Decl, ts.Expression[]>();
  private readonly calls = new Map<Decl, ts.CallExpression[]>();
  private readonly tags = new Map<Decl, ts.JsxOpeningLikeElement[]>();

  constructor(
    file: ts.SourceFile,
    /** srcRows 결과의 키마다 숫자 칸이 있는지 */
    private readonly rowKeys: (call: ts.CallExpression) => Map<string, boolean>,
    /** src()가 숫자를 돌려주는지 */
    private readonly isNumericSrc: (call: ts.CallExpression) => boolean,
  ) {
    this.collect(file);
  }

  resolve(name: string, from: ts.Node): Decl | undefined {
    for (let n: ts.Node | undefined = from; n; n = n.parent) {
      const found = this.scopeOf(n)?.get(name);
      if (found) return found;
    }
    return undefined;
  }

  origin(node: ts.Expression): Origin {
    const known = this.memo.get(node);
    if (known) return known;
    if (this.busy.has(node)) return NONE;
    this.busy.add(node);
    const out = this.evaluate(node);
    this.busy.delete(node);
    this.memo.set(node, out);
    return out;
  }

  private scopeOf(n: ts.Node): Map<string, Decl> | undefined {
    const scoped =
      ts.isSourceFile(n) ||
      ts.isBlock(n) ||
      ts.isCaseBlock(n) ||
      isFn(n) ||
      ts.isForStatement(n) ||
      ts.isForOfStatement(n) ||
      ts.isForInStatement(n) ||
      ts.isCatchClause(n);
    if (!scoped) return undefined;
    const cached = this.scopes.get(n);
    if (cached) return cached;
    const map = new Map<string, Decl>();
    const bind = (
      name: ts.BindingName,
      owner: Decl['owner'],
      path: Decl['path'],
      fallback?: ts.Expression,
    ) => {
      if (ts.isIdentifier(name)) {
        map.set(name.text, { name, owner, path, fallback });
        return;
      }
      name.elements.forEach((el, i) => {
        if (ts.isOmittedExpression(el)) return;
        const key = ts.isArrayBindingPattern(name)
          ? String(i)
          : (el.propertyName ?? el.name).getText();
        bind(el.name, owner, [...path, el.dotDotDotToken ? null : key], el.initializer);
      });
    };
    const list = (l: ts.VariableDeclarationList) =>
      l.declarations.forEach((d) => bind(d.name, d, []));
    if (isFn(n)) n.parameters.forEach((p) => bind(p.name, p, [], p.initializer));
    if (
      (ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n)) &&
      n.initializer &&
      ts.isVariableDeclarationList(n.initializer)
    ) {
      list(n.initializer);
    }
    if (ts.isCatchClause(n) && n.variableDeclaration) {
      bind(n.variableDeclaration.name, n.variableDeclaration, []);
    }
    let statements: readonly ts.Statement[] = [];
    if (ts.isSourceFile(n) || ts.isBlock(n)) statements = n.statements;
    else if (ts.isCaseBlock(n)) statements = n.clauses.flatMap((c) => [...c.statements]);
    for (const s of statements) {
      if (ts.isVariableStatement(s)) list(s.declarationList);
      if (ts.isFunctionDeclaration(s) && s.name) bind(s.name, s, []);
    }
    this.scopes.set(n, map);
    return map;
  }

  /** 다시 대입하거나 원소를 더하는 자리, 함수를 부르는 자리를 미리 모은다 */
  private collect(root: ts.Node): void {
    const push = <T>(map: Map<Decl, T[]>, d: Decl | undefined, v: T) => {
      if (d) map.set(d, [...(map.get(d) ?? []), v]);
    };
    const rootIdent = (e: ts.Expression): ts.Identifier | undefined => {
      let x = e;
      while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = x.expression;
      return ts.isIdentifier(x) ? x : undefined;
    };
    const walk = (n: ts.Node): void => {
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        const id = rootIdent(n.left);
        const d = id && this.resolve(id.text, id);
        [n.right, ...conditionsAround(n)].forEach((e) => push(this.assigned, d, e));
      }
      if (
        (ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
      ) {
        const id = rootIdent(n.operand);
        const d = id && this.resolve(id.text, id);
        [n.operand, ...conditionsAround(n)].forEach((e) => push(this.assigned, d, e));
      }
      if (ts.isCallExpression(n)) {
        if (ts.isIdentifier(n.expression)) {
          push(this.calls, this.resolve(n.expression.text, n), n);
        } else if (
          ts.isPropertyAccessExpression(n.expression) &&
          ['push', 'unshift', 'splice', 'set', 'add'].includes(n.expression.name.text)
        ) {
          const id = rootIdent(n.expression.expression);
          const d = id && this.resolve(id.text, id);
          n.arguments.forEach((a) => push(this.grown, d, a));
        }
      }
      if (ts.isJsxOpeningLikeElement(n) && ts.isIdentifier(n.tagName)) {
        push(this.tags, this.resolve(n.tagName.text, n), n);
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
  }

  /** 식이 읽는 값을 모두 모은다. 견주는 식처럼 결과에 숫자가 안 남는 자리에서 쓴다 */
  private reads(node: ts.Node | undefined): Origin {
    const out: Origin[] = [];
    const walk = (n: ts.Node): void => {
      if (ts.isPropertyAccessExpression(n) || ts.isCallExpression(n) || ts.isIdentifier(n)) {
        out.push({ flags: flat(this.origin(n)) });
      }
      if (ts.isPropertyAccessExpression(n)) {
        if (!ts.isIdentifier(n.expression)) walk(n.expression);
      } else if (isFn(n)) {
        if (n.body) walk(n.body);
      } else ts.forEachChild(n, walk);
    };
    if (node) walk(node);
    return join(NONE, ...out);
  }

  private member(o: Origin, key: string | null): Origin {
    if (key === null) return o;
    const direct = o.props?.get(key);
    if (direct) return direct;
    if (/^\d+$/.test(key) && o.el) return o.el;
    if (o.props || o.el) return join(NONE, { flags: o.flags });
    return o;
  }

  private declared(d: Decl): Origin {
    const owner = d.owner;
    let base = NONE;
    if (ts.isVariableDeclaration(owner)) {
      const loop = owner.parent.parent;
      if (owner.initializer) base = this.origin(owner.initializer);
      else if (loop && ts.isForOfStatement(loop)) {
        const it = this.origin(loop.expression);
        base = it.el ?? it;
      }
    } else if (ts.isParameter(owner)) {
      base = this.param(owner);
    }
    let out = d.path.reduce<Origin>((o, key) => this.member(o, key), base);
    if (d.fallback) out = join(out, this.origin(d.fallback));
    const again = this.assigned.get(d);
    if (again) out = join(out, computed(...again.map((e) => this.reads(e))));
    const more = this.grown.get(d);
    if (more) out = join(out, { flags: new Set(), el: join(...more.map((e) => this.origin(e))) });
    return out;
  }

  private param(p: ts.ParameterDeclaration): Origin {
    const fn = p.parent as FunctionNode;
    const at = fn.parameters.indexOf(p);
    const holder = fn.parent;
    if (ts.isCallExpression(holder) && ts.isPropertyAccessExpression(holder.expression)) {
      const method = holder.expression.name.text;
      const list = holder.expression.expression;
      if (TAKES_ELEMENT.has(method)) {
        const o = this.origin(list);
        if (at === 0) return o.el ?? o;
        return at === 1 ? of('c') : o;
      }
      if (method === 'reduce') {
        const o = this.origin(list);
        if (at === 0) return computed(o, ...holder.arguments.slice(1).map((a) => this.origin(a)));
        return at === 1 ? (o.el ?? o) : of('c');
      }
      if (method === 'sort' || method === 'toSorted') {
        const o = this.origin(list);
        return o.el ?? o;
      }
      return of('c');
    }
    let name: ts.Identifier | undefined;
    if (ts.isFunctionDeclaration(fn)) name = fn.name;
    else if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) name = holder.name;
    const d = name && this.resolve(name.text, fn);
    if (!d) return of('a');
    const args = (this.calls.get(d) ?? []).flatMap((c) =>
      c.arguments[at] ? [this.origin(c.arguments[at])] : [],
    );
    const attrs =
      at === 0
        ? (this.tags.get(d) ?? []).map(
            (t): Origin => ({
              flags: new Set(),
              props: new Map(
                t.attributes.properties.flatMap((a) =>
                  ts.isJsxAttribute(a) &&
                  a.initializer &&
                  ts.isJsxExpression(a.initializer) &&
                  a.initializer.expression
                    ? [[a.name.getText(), this.origin(a.initializer.expression)] as const]
                    : [],
                ),
              ),
            }),
          )
        : [];
    return args.length + attrs.length ? join(...args, ...attrs) : NONE;
  }

  /** 함수가 돌려주는 값 */
  private returned(fn: ts.Node | undefined): Origin {
    if (!isFn(fn) || !fn.body) return of('c');
    if (!ts.isBlock(fn.body)) return this.origin(fn.body);
    const out: Origin[] = [];
    const walk = (n: ts.Node): void => {
      if (isFn(n)) return;
      if (ts.isReturnStatement(n) && n.expression) {
        out.push(this.origin(n.expression));
        if (isNumber(n.expression)) {
          out.push(computed(...conditionsAround(n).map((c) => this.reads(c))));
        }
      }
      ts.forEachChild(n, walk);
    };
    ts.forEachChild(fn.body, walk);
    return out.length ? join(...out) : NONE;
  }

  private call(n: ts.CallExpression): Origin {
    const args = n.arguments;
    const first = args[0];
    if (ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      const d = this.resolve(name, n);
      if (d) {
        const owner = d.owner;
        const fn = ts.isVariableDeclaration(owner) ? owner.initializer : owner;
        return isFn(fn) ? this.returned(fn) : computed(...args.map((a) => this.origin(a)));
      }
      if (name === 'src') return this.isNumericSrc(n) ? of('s') : NONE;
      if (name === 'srcRows') {
        const props = new Map(
          [...this.rowKeys(n)].map(([k, numeric]) => [k, numeric ? of('s') : NONE]),
        );
        return { flags: new Set(), el: { flags: new Set(), props } };
      }
      if (name === 'assume') return of('a');
      if (name === 'range') {
        return { flags: new Set(), el: of('a'), size: join(...args.map((a) => this.reads(a))) };
      }
      if (name === 'useMemo') return this.returned(first);
      if (name === 'useState') {
        const text =
          !first ||
          ts.isStringLiteralLike(first) ||
          first.kind === ts.SyntaxKind.TrueKeyword ||
          first.kind === ts.SyntaxKind.FalseKeyword;
        return {
          flags: new Set(),
          props: new Map([
            ['0', text ? NONE : of('a')],
            ['1', NONE],
          ]),
        };
      }
      if (KEEPS_FIRST_ARG.has(name) && first) return this.origin(first);
    }
    if (ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text;
      const on = n.expression.expression;
      if (ts.isIdentifier(on) && !this.resolve(on.text, on)) {
        if (on.text === 'Object' && first) {
          const o = this.origin(first);
          const all = join(NONE, ...(o.props ? [...o.props.values()] : []), o.el);
          if (method === 'keys') return NONE;
          if (method === 'values') return { flags: new Set(), el: all };
          if (method === 'entries') {
            const pair = new Map([
              ['0', NONE],
              ['1', all],
            ]);
            return { flags: new Set(), el: { flags: new Set(), props: pair } };
          }
        }
        if (on.text === 'Array' && method === 'from') {
          return { flags: new Set(), el: args[1] ? this.returned(args[1]) : of('c') };
        }
        return computed(...args.map((a) => this.origin(a)));
      }
      const o = this.origin(on);
      if (method === 'map') {
        return {
          flags: new Set(),
          el: this.returned(first),
          ...(o.size ? { size: o.size } : {}),
        };
      }
      if (CUTS_ELEMENTS.has(method)) {
        return { ...o, size: join(o.size, ...args.map((a) => this.reads(a))) };
      }
      if (method === 'findIndex') return computed(o, this.reads(first));
      if (method === 'flatMap') return this.returned(first);
      if (method === 'concat') return join(o, ...args.map((a) => this.origin(a)));
      if (KEEPS_ELEMENTS.has(method)) return o;
      if (PICKS_ELEMENT.has(method)) return o.el ?? o;
      if (method === 'join') return { flags: flat(o) };
      if (KEEPS_VALUE.has(method)) return o;
      if (method === 'reduce') return computed(o, this.returned(first));
      if (method === 'get') return join(o, o.el);
      return computed(o, ...args.map((a) => this.origin(a)));
    }
    return computed(...args.map((a) => this.origin(a)));
  }

  private evaluate(n: ts.Expression): Origin {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) {
      return this.origin(n.expression);
    }
    if (ts.isIdentifier(n)) {
      const d = this.resolve(n.text, n);
      return d ? this.declared(d) : NONE;
    }
    if (ts.isCallExpression(n)) return this.call(n);
    if (ts.isSpreadElement(n)) {
      const o = this.origin(n.expression);
      return o.el ?? o;
    }
    if (ts.isConditionalExpression(n)) {
      const picked = join(this.origin(n.whenTrue), this.origin(n.whenFalse));
      // 숫자를 바로 적어 고르면 그 숫자는 조건으로 계산한 값이다
      return isNumber(n.whenTrue) || isNumber(n.whenFalse)
        ? join(picked, computed(this.reads(n.condition)))
        : picked;
    }
    if (ts.isTemplateExpression(n)) {
      return {
        flags: new Set(n.templateSpans.flatMap((s) => [...flat(this.origin(s.expression))])),
      };
    }
    if (ts.isPrefixUnaryExpression(n)) {
      return n.operator === ts.SyntaxKind.ExclamationToken ? NONE : this.origin(n.operand);
    }
    if (ts.isBinaryExpression(n)) {
      const kind = n.operatorToken.kind;
      if (COMPARES.has(kind)) return NONE;
      const [l, r] = [this.origin(n.left), this.origin(n.right)];
      if (
        kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken
      ) {
        return join(l, r);
      }
      const texty = (e: ts.Expression): boolean =>
        ts.isStringLiteralLike(e) ||
        ts.isTemplateExpression(e) ||
        (ts.isBinaryExpression(e) && (texty(e.left) || texty(e.right)));
      if (kind === ts.SyntaxKind.PlusToken && (texty(n.left) || texty(n.right))) {
        return { flags: new Set([...flat(l), ...flat(r)]) };
      }
      return computed(l, r);
    }
    if (ts.isPropertyAccessExpression(n)) {
      if (n.name.text === 'length') return computed(this.origin(n.expression).size ?? NONE);
      return this.member(this.origin(n.expression), n.name.text);
    }
    if (ts.isElementAccessExpression(n)) {
      const o = this.origin(n.expression);
      const key = n.argumentExpression;
      if (ts.isStringLiteralLike(key) || ts.isNumericLiteral(key)) return this.member(o, key.text);
      const inside = [...(o.props?.values() ?? []), ...(o.el ? [o.el] : [])];
      return inside.length ? join(...inside) : o;
    }
    if (ts.isArrayLiteralExpression(n)) {
      const each = n.elements.map((e) => {
        if (!ts.isSpreadElement(e)) return this.origin(e);
        const o = this.origin(e.expression);
        return o.el ?? o;
      });
      const spread = n.elements.some(ts.isSpreadElement);
      return {
        flags: new Set(),
        ...(each.length ? { el: join(...each) } : {}),
        ...(spread ? {} : { props: new Map(each.map((o, i) => [String(i), o])) }),
      };
    }
    if (ts.isObjectLiteralExpression(n)) {
      const props = new Map<string, Origin>();
      for (const p of n.properties) {
        if (ts.isPropertyAssignment(p)) {
          const name = ts.isComputedPropertyName(p.name) ? '*' : p.name.text;
          props.set(name, join(this.origin(p.initializer), props.get('*')));
        } else if (ts.isShorthandPropertyAssignment(p)) {
          const d = this.resolve(p.name.text, n);
          props.set(p.name.text, d ? this.declared(d) : NONE);
        } else if (ts.isSpreadAssignment(p)) {
          this.origin(p.expression).props?.forEach((o, k) => props.set(k, o));
        }
      }
      return { flags: new Set(), props };
    }
    if (ts.isNewExpression(n)) {
      return computed(...(n.arguments ?? []).map((a) => this.origin(a)));
    }
    return NONE;
  }
}
