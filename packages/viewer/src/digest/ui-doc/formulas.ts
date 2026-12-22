import ts from 'typescript';
import { UI_COMPONENTS } from './components.js';
import type { Decl } from './provenance.js';
import { SCENE_SHAPES } from './scene.js';

/** 식이 받는 값 하나 */
export type FormulaInput =
  | { from: 'src'; name?: string; address: string; value: string | number }
  | { from: 'assume'; name?: string; value: number }
  | { from: 'state'; name: string }
  | { from: 'formula'; name: string; id: string }
  | { from: 'data'; name: string; text: string };

/** 사용자가 바꿔 보는 값. 어느 조작이 바꾸는지 같이 적는다 */
export interface FormulaState {
  name: string;
  start: string;
  control?: string;
}

export interface FormulaPlace {
  line: number;
  /** 식이 놓인 화면 글이나 요소 */
  text: string;
  /** 이 자리가 보이는 조건 */
  when?: string[];
}

/**
 * 화면에 나가는 계산 하나. 모델이 적은 목록이 아니라 화면 트리에서 거꾸로 찾아낸 것이다.
 * value는 계산값, condition은 글이나 색을 가르는 조건, figure는 그림 도형의 위치와 색, update는 조작이 상태를 바꾸는 식
 */
export interface Formula {
  id: string;
  kind: 'value' | 'condition' | 'figure' | 'update';
  line: number;
  column: number;
  name?: string;
  /** 읽는 사람에게 이 계산을 가리킬 때 쓰는 말 */
  label: string;
  text: string;
  /** 식 안에서만 쓰는 이름의 뜻 */
  locals?: string[];
  inputs: FormulaInput[];
  shown: FormulaPlace[];
  /** 원문 예를 넣어 돌려 볼 수 있는지. 함수면 args로 인자를 넘긴다 */
  runs: 'value' | 'function' | false;
}

export interface FormulaHost {
  file: ts.SourceFile;
  /** 문서 본문이 든 블록. 여기 바로 놓인 선언만 이름 있는 식이 된다 */
  block: ts.Block;
  resolve: (name: string, from: ts.Node) => Decl | undefined;
  at: (n: ts.Node) => { line: number; column: number };
  lookup: (call: ts.CallExpression) => { address: string; value: string | number } | null;
  rows: (call: ts.CallExpression) => Record<string, string | number>[];
  /** 추적이 놓친 계산을 잡는 안전망 */
  isComputed: (e: ts.Expression) => boolean;
}

export interface FormulaList {
  formulas: Formula[];
  states: FormulaState[];
  /** id마다 다시 돌릴 식. 문서 맨 바깥에서 뜻이 통하는 것만 있다 */
  probes: Map<string, ts.Expression>;
}

type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
interface Draft extends Omit<Formula, 'id' | 'inputs'> {
  nodes: ts.Node[];
  probe?: ts.Expression;
  /** 문서 안 순서 */
  pos: number;
}
/** 번호로 단계나 줄을 고르는 prop과 그 번호가 가리키는 목록 */
interface Pointer {
  prop: string;
  list: string;
}
interface Refs {
  top: Map<string, Decl>;
  locals: Map<string, string>;
  calls: ts.CallExpression[];
}

const NAMED_BY = ['value', 'data', 'rows', 'items'];
const POINTED_BY = ['active', 'highlight', 'min', 'max'];
const MAX_PLACE = 240;
const MAX_ARM = 160;
const MAX_LABEL = 40;
const MAX_ROWS_TEXT = 1_500;
const MAX_LIST = 1_500;
const PASS_THROUGH = new Set(['fmt', 'round', 'Number', 'String', 'parseFloat', 'range']);
const TEXT_METHODS = new Set(['toFixed', 'toLocaleString', 'toString', 'toPrecision', 'trim']);
const WRITERS = new Set(['push', 'unshift', 'splice', 'set', 'add', 'sort', 'reverse', 'fill']);
/** 뜻이 아니라 배치나 조작 방식만 정하는 prop */
const PLUMBING = new Set(['key', 'disabled', 'open', 'step', 'x-key']);
const NAMING_PROPS = ['label', 'title', 'summary', 'caption'];
const BLOCK_TAGS = new Set([
  '$P',
  '$Li',
  '$Heading',
  'Text',
  'Callout',
  'Details',
  'Label',
  'Value',
]);

const isFn = (n: ts.Node | undefined): n is FunctionNode =>
  !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));
const isJsx = (n: ts.Node): boolean =>
  ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n);
const hasJsx = (n: ts.Node): boolean =>
  isJsx(n) || ts.forEachChild(n, (c) => hasJsx(c) || undefined) === true;
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

function bare(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x)) {
    x = x.expression;
  }
  return x;
}

function calleeName(n: ts.CallExpression): string {
  return ts.isIdentifier(n.expression) ? n.expression.text : '';
}

function tagOf(n: ts.JsxElement | ts.JsxSelfClosingElement): ts.JsxOpeningLikeElement {
  return ts.isJsxElement(n) ? n.openingElement : n;
}

export function collectFormulas(host: FormulaHost): FormulaList {
  return new Collector(host).run();
}

class Collector {
  private readonly drafts = new Map<string, Draft>();
  private readonly byDecl = new Map<ts.Identifier, Draft>();
  private readonly seen = new Set<ts.Node>();
  private readonly writes = new Map<ts.Identifier, ts.Statement[]>();
  private readonly controls = new Map<string, string>();
  /** 번호와 범위. 이름표는 값을 보여 주는 자리에서 먼저 빌려야 해서 맨 뒤에 본다 */
  private readonly later: (() => void)[] = [];

  constructor(private readonly host: FormulaHost) {}

  run(): FormulaList {
    this.collectWrites();
    this.collectControls(this.host.block);
    for (const s of this.host.block.statements) {
      if (ts.isReturnStatement(s) && s.expression) this.show(s.expression, s, []);
    }
    for (const visit of this.later) visit();
    const list = [...this.drafts.values()].sort((a, b) => a.pos - b.pos);
    const ids = new Map(list.map((d, i) => [d, `f${i + 1}`]));
    list.forEach((d) => this.borrowLabel(d));
    const probes = new Map<string, ts.Expression>();
    const formulas = list.map((d): Formula => {
      const id = ids.get(d)!;
      if (d.probe) probes.set(id, d.probe);
      const { nodes, probe: _probe, pos: _pos, ...rest } = d;
      return { id, ...rest, inputs: this.inputs(d, nodes, ids) };
    });
    return { formulas, states: this.states(), probes };
  }

  private states(): FormulaState[] {
    return this.host.block.statements.flatMap((s) => {
      if (!ts.isVariableStatement(s)) return [];
      return s.declarationList.declarations.flatMap((v) => {
        const init = v.initializer;
        if (!init || !ts.isCallExpression(init) || calleeName(init) !== 'useState') return [];
        const first = ts.isArrayBindingPattern(v.name) ? v.name.elements[0] : undefined;
        if (!first || ts.isOmittedExpression(first)) return [];
        const name = first.name.getText();
        const control = this.controls.get(name);
        const start = init.arguments[0] ? this.brief(init.arguments[0]) : 'undefined';
        return [{ name, start, ...(control ? { control } : {}) }];
      });
    });
  }

  /** 화면에 바로 안 나오는 식은 그 값을 쓰는 식의 이름표를 빌린다 */
  private borrowLabel(d: Draft, busy = new Set<Draft>()): string | undefined {
    if (d.label !== d.name) return d.label;
    if (busy.has(d)) return undefined;
    busy.add(d);
    for (const other of this.drafts.values()) {
      const uses = [...this.refs(other.nodes).top.values()];
      if (other === d || !uses.some((x) => this.byDecl.get(x.name) === d)) continue;
      const label = this.borrowLabel(other, busy);
      if (!label) continue;
      d.label = label;
      return label;
    }
    const pointed = d.name && this.labelFor(d.name, POINTED_BY);
    if (pointed) d.label = pointed;
    return pointed;
  }

  // ── 문서 준비 ───────────────────────────────────────────

  /** 선언 뒤에 따로 값을 바꾸는 문장. 선언만 보면 0에서 시작하는 합계가 식 없는 값으로 보인다 */
  private collectWrites(): void {
    for (const s of this.host.block.statements) {
      if (ts.isVariableStatement(s) || ts.isFunctionDeclaration(s) || ts.isReturnStatement(s)) {
        continue;
      }
      const visit = (n: ts.Node): void => {
        const target = this.written(n);
        const decl = target && this.host.resolve(target.text, target);
        if (decl && this.isTop(decl)) {
          const list = this.writes.get(decl.name) ?? [];
          if (!list.includes(s)) list.push(s);
          this.writes.set(decl.name, list);
        }
        ts.forEachChild(n, visit);
      };
      visit(s);
    }
  }

  private written(n: ts.Node): ts.Identifier | undefined {
    const rootOf = (e: ts.Expression): ts.Identifier | undefined => {
      let x = bare(e);
      while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
        x = bare(x.expression);
      }
      return ts.isIdentifier(x) ? x : undefined;
    };
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      return rootOf(n.left);
    }
    if (ts.isPostfixUnaryExpression(n)) return rootOf(n.operand);
    if (
      ts.isPrefixUnaryExpression(n) &&
      (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      return rootOf(n.operand);
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      WRITERS.has(n.expression.name.text)
    ) {
      return rootOf(n.expression.expression);
    }
    return undefined;
  }

  /** 상태마다 화면의 조작 이름을 찾는다. 상태 이름만으로는 무슨 값인지 모를 때가 있다 */
  private collectControls(n: ts.Node): void {
    if (ts.isJsxOpeningLikeElement(n)) {
      const prop = (name: string) =>
        n.attributes.properties.find(
          (a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name,
        )?.initializer;
      const bound = prop('value') ?? prop('checked');
      const label = prop('label');
      // 같은 값을 보여 주기만 하는 막대에도 이름과 최댓값이 있다
      const editable = prop('onChange');
      if (editable && bound && ts.isJsxExpression(bound) && bound.expression && label) {
        const e = bare(bound.expression);
        const unit = prop('unit');
        const extra = ['options', 'min', 'max']
          .map((name) => [name, prop(name)] as const)
          .flatMap(([name, v]) => (v ? [`${name}=${cut(this.brief(v), MAX_ARM * 2)}`] : []));
        const text = [this.brief(label), unit ? `단위 ${this.brief(unit)}` : '', ...extra];
        if (ts.isIdentifier(e)) this.controls.set(e.text, text.filter(Boolean).join(', '));
      }
    }
    ts.forEachChild(n, (c) => this.collectControls(c));
  }

  private isTop(d: Decl): boolean {
    let n: ts.Node = d.owner;
    if (ts.isVariableDeclaration(n)) n = n.parent.parent;
    return n.parent === this.host.block;
  }

  // ── 화면 트리 ───────────────────────────────────────────

  /** 화면에 나가는 식 하나를 조건마다 갈리는 값까지 따라간다 */
  private show(raw: ts.Expression, place: ts.Node, when: string[]): void {
    const e = bare(raw);
    if (isJsx(e)) return this.walk(e, when);
    if (ts.isConditionalExpression(e)) {
      this.condition(e.condition, place, when, [e.whenTrue, e.whenFalse]);
      const test = this.brief(e.condition);
      this.show(e.whenTrue, place, [...when, test]);
      return this.show(e.whenFalse, place, [...when, `!(${test})`]);
    }
    if (ts.isBinaryExpression(e) && hasJsx(e)) {
      this.condition(e.left, place, when, [e.right]);
      return this.show(e.right, place, [...when, this.brief(e.left)]);
    }
    if (ts.isArrayLiteralExpression(e) && hasJsx(e)) {
      return e.elements.forEach((x) => this.show(x, place, when));
    }
    if (ts.isCallExpression(e)) {
      const fn = e.arguments.find((a) => isFn(bare(a)) && hasJsx(a));
      if (fn && ts.isPropertyAccessExpression(e.expression)) {
        const list = e.expression.expression;
        if (hasJsx(list)) this.show(list, place, when);
        else this.leaf(list, e, when);
        return this.body(bare(fn) as FunctionNode, when);
      }
      const made = ts.isIdentifier(e.expression) && this.jsxFunction(e.expression);
      if (made) {
        e.arguments.forEach((a) => this.leaf(a, place, when));
        return this.once(made, () => this.body(made, when));
      }
    }
    if (ts.isIdentifier(e)) {
      const d = this.host.resolve(e.text, e);
      const init = d && ts.isVariableDeclaration(d.owner) ? d.owner.initializer : undefined;
      if (init && hasJsx(init)) return this.once(init, () => this.show(init, init, when));
    }
    this.leaf(e, place, when);
  }

  private once(n: ts.Node, run: () => void): void {
    if (this.seen.has(n)) return;
    this.seen.add(n);
    run();
  }

  /** JSX를 돌려주는 문서 함수 */
  private jsxFunction(name: ts.Identifier): FunctionNode | undefined {
    const owner = this.host.resolve(name.text, name)?.owner;
    const fn =
      owner && ts.isVariableDeclaration(owner) && owner.initializer
        ? bare(owner.initializer)
        : owner;
    return isFn(fn) && hasJsx(fn) ? fn : undefined;
  }

  private body(fn: FunctionNode, when: string[]): void {
    if (!fn.body) return;
    if (!ts.isBlock(fn.body)) return this.show(fn.body, fn.body, when);
    const visit = (n: ts.Node, guards: string[]): void => {
      if (isFn(n)) return;
      if (ts.isReturnStatement(n)) {
        if (n.expression) this.show(n.expression, n, guards);
        return;
      }
      if (ts.isIfStatement(n)) {
        this.condition(n.expression, n, guards, []);
        const test = this.brief(n.expression);
        visit(n.thenStatement, [...guards, test]);
        if (n.elseStatement) visit(n.elseStatement, [...guards, `!(${test})`]);
        return;
      }
      ts.forEachChild(n, (c) => visit(c, guards));
    };
    visit(fn.body, when);
  }

  private walk(n: ts.Node, when: string[]): void {
    if (ts.isJsxFragment(n)) return n.children.forEach((c) => this.child(c, n, when));
    if (!ts.isJsxElement(n) && !ts.isJsxSelfClosingElement(n)) return;
    const tag = tagOf(n);
    const name = tag.tagName.getText();
    if (SCENE_SHAPES.includes(name)) this.figure(n, tag, when);
    for (const a of tag.attributes.properties) {
      if (!ts.isJsxAttribute(a) || !a.initializer || !ts.isJsxExpression(a.initializer)) continue;
      const e = a.initializer.expression;
      const prop = a.name.getText();
      const spec = UI_COMPONENTS[name]?.props[prop];
      if (!e || PLUMBING.has(prop)) continue;
      if (spec?.type === 'fn') this.handler(e, n, when);
      else if (SCENE_SHAPES.includes(name) && !['label', 'note'].includes(prop)) continue;
      else if (spec?.claims) this.later.push(() => this.show(e, n, when));
      else if (!spec?.layout) this.show(e, n, when);
    }
    const local = ts.isIdentifier(tag.tagName) && this.jsxFunction(tag.tagName);
    if (local) this.once(local, () => this.body(local, when));
    if (ts.isJsxElement(n)) n.children.forEach((c) => this.child(c, n, when));
  }

  private child(c: ts.JsxChild, around: ts.Node, when: string[]): void {
    if (ts.isJsxExpression(c)) {
      if (c.expression) this.show(c.expression, around, when);
    } else if (!ts.isJsxText(c)) {
      this.walk(c, when);
    }
  }

  // ── 항목 만들기 ─────────────────────────────────────────

  private leaf(raw: ts.Expression, place: ts.Node, when: string[]): void {
    const e = bare(raw);
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || isFn(e)) return;
    const refs = this.refs([e]);
    const items = [...refs.top.values()].flatMap((d) => this.declared(d) ?? []);
    const shown = this.place(place, e, when);
    const missed = !items.length && this.host.isComputed(e);
    if (this.computes(e) || this.pairs(e) || missed) {
      const locals = [...refs.locals.values()].join(';');
      return this.put(`v:${this.brief(e)}|${locals}`, 'value', e, refs, shown);
    }
    items.forEach((d) => this.addPlace(d, shown));
  }

  private condition(
    raw: ts.Expression,
    place: ts.Node,
    when: string[],
    arms: ts.Expression[],
  ): void {
    let e = bare(raw);
    let flip = false;
    while (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      e = bare(e.operand);
      flip = !flip;
    }
    const refs = this.refs([e]);
    refs.top.forEach((d) => this.declared(d));
    const said = arms.map((a) => cut(this.brief(a), MAX_ARM));
    const [yes, no] = flip ? [said[1], said[0]] : said;
    const pointer = this.pointer(raw);
    const where = this.elementName(place) + (pointer ? `${pointer.prop}: ` : '');
    const branches = [yes ? `참이면 ${yes}` : '', no ? `거짓이면 ${no}` : ''].filter(Boolean);
    const shown: FormulaPlace = {
      line: this.host.at(raw).line,
      text: `${where}${branches.join(' / ')}${pointer?.list ?? ''}`,
      ...(when.length ? { when } : {}),
    };
    const locals = [...refs.locals.values()].join(';');
    this.put(`c:${this.brief(e)}|${locals}`, 'condition', e, refs, shown);
  }

  /** 도형은 자리와 색이 곧 뜻이다. 상태나 원문 값에 따라 움직이는 것만 본다 */
  private figure(n: ts.Node, tag: ts.JsxOpeningLikeElement, when: string[]): void {
    const moving = tag.attributes.properties.flatMap((a) => {
      if (!ts.isJsxAttribute(a) || !a.initializer || !ts.isJsxExpression(a.initializer)) return [];
      const e = a.initializer.expression;
      const skip = ['key', 'label', 'note'].includes(a.name.getText());
      return e && !skip && this.moves([e]) ? [{ prop: a.name.getText(), e }] : [];
    });
    if (!moving.length) return;
    const nodes = moving.map((m) => m.e);
    const refs = this.refs(nodes);
    refs.top.forEach((d) => this.declared(d));
    const name = tag.tagName.getText();
    const text = `<${name} ${moving.map((m) => `${m.prop}={${this.brief(m.e)}}`).join(' ')}>`;
    this.put(`g:${n.pos}`, 'figure', nodes[0]!, refs, this.place(n, nodes[0]!, when), {
      nodes,
      text,
      probe: undefined,
      runs: false,
    });
  }

  /** 조작이 상태에 넣는 값. 받은 값이나 정해진 값을 그대로 넣는 것은 계산이 아니다 */
  private handler(raw: ts.Expression, place: ts.Node, when: string[]): void {
    const e = bare(raw);
    if (ts.isIdentifier(e)) {
      const d = this.host.resolve(e.text, e);
      if (d) this.declared(d);
      return;
    }
    if (!isFn(e) || !e.body || !this.computes(e.body)) return;
    const refs = this.refs([e]);
    refs.top.forEach((d) => this.declared(d));
    this.put(`u:${e.pos}`, 'update', e, refs, this.place(place, e, when), { runs: false });
  }

  private put(
    key: string,
    kind: Formula['kind'],
    e: ts.Expression,
    refs: Refs,
    shown: FormulaPlace,
    over: Partial<Draft> = {},
  ): void {
    const old = this.drafts.get(key);
    if (old) return this.addPlace(old, shown);
    const locals = [...refs.locals.values()];
    const free = !locals.length && !hasJsx(e);
    this.drafts.set(key, {
      kind,
      ...this.host.at(e),
      label: this.labelAround(e),
      text: this.brief(e),
      ...(locals.length ? { locals } : {}),
      shown: [shown],
      runs: free ? 'value' : false,
      nodes: [e],
      ...(free ? { probe: e } : {}),
      pos: e.pos,
      ...over,
    });
  }

  private addPlace(d: Draft, shown: FormulaPlace): void {
    if (d.shown.some((s) => s.line === shown.line && s.text === shown.text)) return;
    d.shown.push(shown);
  }

  /** 이름 있는 식. 계산이 없으면 만들지 않고 그 선언이 기대는 다른 식만 이어서 찾는다 */
  private declared(d: Decl): Draft | undefined {
    const known = this.byDecl.get(d.name);
    if (known || this.seen.has(d.name)) return known;
    this.seen.add(d.name);
    if (this.state(d)) {
      const init = this.stateCall(d)?.arguments[0];
      if (init) this.refs([init]).top.forEach((x) => this.declared(x));
      return undefined;
    }
    const extra = this.writes.get(d.name) ?? [];
    const init = this.initOf(d);
    if (init && hasJsx(init)) {
      this.show(init as ts.Expression, init, []);
      return undefined;
    }
    const nodes = [...(init ? [init] : []), ...extra];
    if (!nodes.length) return undefined;
    const fn = init && isFn(this.unmemo(init)) && !this.isMemo(init);
    let made: Draft | undefined;
    if (extra.length || fn || (init && (this.computes(init) || this.pairs(init)))) {
      const name = d.name.text;
      const refs = this.refs(nodes);
      const text = nodes.map((n) => this.brief(n)).join(' ; ');
      made = {
        kind: 'value',
        ...this.host.at(d.name),
        name,
        label: this.labelFor(name, NAMED_BY) ?? name,
        text,
        ...(refs.locals.size ? { locals: [...refs.locals.values()] } : {}),
        shown: [],
        runs: fn ? 'function' : 'value',
        nodes,
        probe: d.name,
        pos: d.name.pos,
      };
      this.byDecl.set(d.name, made);
      this.drafts.set(`d:${d.name.pos}`, made);
    }
    this.refs(nodes).top.forEach((x) => this.declared(x));
    return made;
  }

  private initOf(d: Decl): ts.Node | undefined {
    return ts.isVariableDeclaration(d.owner) ? d.owner.initializer : d.owner;
  }

  private isMemo(n: ts.Node): boolean {
    return ts.isCallExpression(n) && calleeName(n) === 'useMemo';
  }

  private unmemo(n: ts.Node): ts.Node {
    return this.isMemo(n) ? ((n as ts.CallExpression).arguments[0] ?? n) : bare(n as ts.Expression);
  }

  private stateCall(d: Decl): ts.CallExpression | undefined {
    const init = this.initOf(d);
    return init && ts.isCallExpression(init) && calleeName(init) === 'useState' ? init : undefined;
  }

  private state(d: Decl): boolean {
    return !!this.stateCall(d);
  }

  // ── 식 읽기 ─────────────────────────────────────────────

  /** 값을 옮기기만 하는지, 새 값이나 판단을 만드는지 */
  private computes(n: ts.Node): boolean {
    if (isJsx(n)) return false;
    if (ts.isBinaryExpression(n)) {
      const plus = n.operatorToken.kind === ts.SyntaxKind.PlusToken;
      const text = (x: ts.Expression): boolean => {
        const b = bare(x);
        return (
          ts.isStringLiteralLike(b) ||
          ts.isTemplateExpression(b) ||
          (ts.isBinaryExpression(b) && (text(b.left) || text(b.right)))
        );
      };
      if (!plus || (!text(n.left) && !text(n.right))) return true;
    }
    if (ts.isConditionalExpression(n) || ts.isPostfixUnaryExpression(n)) return true;
    if (ts.isPrefixUnaryExpression(n) && !ts.isNumericLiteral(bare(n.operand))) return true;
    if (ts.isElementAccessExpression(n)) {
      const key = bare(n.argumentExpression);
      if (!ts.isNumericLiteral(key) && !ts.isStringLiteralLike(key)) return true;
    }
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'length') return true;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n);
      if (['src', 'srcRows', 'assume'].includes(name)) return false;
      const passes =
        PASS_THROUGH.has(name) ||
        name === 'useMemo' ||
        (ts.isPropertyAccessExpression(n.expression) && TEXT_METHODS.has(n.expression.name.text)) ||
        this.isSetter(n);
      if (!passes) return true;
    }
    return ts.forEachChild(n, (c) => this.computes(c) || undefined) === true;
  }

  /** 이름표와 원문 값을 손으로 짝지은 자리. 숫자가 맞아도 다른 줄에 붙어 있으면 틀린 화면이 된다 */
  private pairs(n: ts.Node): boolean {
    if (ts.isElementAccessExpression(n) && this.fromSource([n.expression])) return true;
    if (ts.isObjectLiteralExpression(n)) {
      const props = n.properties.filter(ts.isPropertyAssignment);
      const named = props.some(
        (p) => ts.isStringLiteralLike(p.initializer) && !['key', 'id'].includes(p.name.getText()),
      );
      if (named && this.fromSource(props.map((p) => p.initializer))) return true;
    }
    if (ts.isCallExpression(n) && ['src', 'srcRows', 'assume'].includes(calleeName(n))) {
      return false;
    }
    return !isJsx(n) && ts.forEachChild(n, (c) => this.pairs(c) || undefined) === true;
  }

  private fromSource(nodes: ts.Node[], busy = new Set<ts.Node>()): boolean {
    const refs = this.refs(nodes);
    if (refs.calls.some((c) => calleeName(c) !== 'assume')) return true;
    return [...refs.top.values()].some((d) => {
      const init = this.initOf(d);
      if (!init || busy.has(d.name)) return false;
      busy.add(d.name);
      return this.fromSource([init], busy);
    });
  }

  private isSetter(n: ts.CallExpression): boolean {
    if (!ts.isIdentifier(n.expression)) return false;
    const d = this.host.resolve(n.expression.text, n.expression);
    return !!d && this.state(d) && d.path[0] === '1';
  }

  /** 식이 기대는 이름. 콜백 안 이름은 그 자리의 뜻을 적고 바깥 이름까지 따라간다 */
  private refs(nodes: readonly ts.Node[], counters = true): Refs {
    const out: Refs = { top: new Map(), locals: new Map(), calls: [] };
    const inside = (d: ts.Node): boolean => {
      for (let x: ts.Node | undefined = d; x; x = x.parent) if (nodes.includes(x)) return true;
      return false;
    };
    const done = new Set<ts.Node>();
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ['src', 'srcRows', 'assume'].includes(calleeName(n))) {
        if (!out.calls.includes(n)) out.calls.push(n);
        return;
      }
      if (ts.isIdentifier(n) && this.isUse(n)) {
        const d = this.host.resolve(n.text, n);
        if (d && this.isTop(d)) {
          if (!(this.state(d) && d.path[0] === '1')) out.top.set(n.text, d);
        } else if (d && !done.has(d.name) && !inside(d.name)) {
          done.add(d.name);
          const from = this.localSource(d);
          if (from) {
            out.locals.set(n.text, from.text);
            if (counters || !from.counter) from.nodes.forEach(visit);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    nodes.forEach(visit);
    return out;
  }

  private isUse(n: ts.Identifier): boolean {
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p)) return p.name !== n;
    if (ts.isPropertyAssignment(p)) return p.name !== n;
    if (ts.isJsxAttribute(p) || ts.isBindingElement(p)) return false;
    if (ts.isVariableDeclaration(p) || ts.isParameter(p)) return p.name !== n;
    return true;
  }

  /** counter는 몇 번째인지만 세는 이름 */
  private localSource(d: Decl): { text: string; nodes: ts.Node[]; counter?: boolean } | undefined {
    const path = d.path.map((k) => (k === null ? '' : `.${k}`)).join('');
    if (ts.isVariableDeclaration(d.owner)) {
      const init = d.owner.initializer;
      if (init) return { text: `${d.name.text} = ${this.brief(init)}${path}`, nodes: [init] };
      const loop = d.owner.parent.parent;
      if (!ts.isForOfStatement(loop)) return undefined;
      return {
        text: `${d.name.text}: ${this.brief(loop.expression)}의 원소마다${path}`,
        nodes: [loop.expression],
      };
    }
    if (!ts.isParameter(d.owner)) return undefined;
    const fn = d.owner.parent;
    const call = fn.parent;
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) {
      return { text: `${d.name.text}: 문서 안 컴포넌트가 받은 값${path}`, nodes: [] };
    }
    const list = call.expression.expression;
    const second = fn.parameters.indexOf(d.owner) === 1;
    return {
      text: `${d.name.text}: ${this.brief(list)}의 ${second ? '순번(0부터)' : '원소마다'}${path}`,
      nodes: [list],
      counter: second || (ts.isCallExpression(list) && calleeName(list) === 'range'),
    };
  }

  /** 상태나 원문 값에 따라 달라지는지. 배치용 상수와 순번만으로 정한 자리는 뜻이 없다 */
  private moves(nodes: ts.Node[], busy = new Set<ts.Node>()): boolean {
    const refs = this.refs(nodes, false);
    if (refs.calls.some((c) => calleeName(c) !== 'assume')) return true;
    return [...refs.top.values()].some((d) => {
      if (this.state(d)) return true;
      if (busy.has(d.name)) return false;
      busy.add(d.name);
      const init = this.initOf(d);
      return this.moves([...(init ? [init] : []), ...(this.writes.get(d.name) ?? [])], busy);
    });
  }

  private inputs(d: Draft, nodes: ts.Node[], ids: Map<Draft, string>): FormulaInput[] {
    const seen = new Set<ts.Identifier>();
    const collect = (list: ts.Node[]): FormulaInput[] => {
      const refs = this.refs(list);
      const out = refs.calls.flatMap((c) => this.callInput(c));
      for (const [name, decl] of refs.top) {
        const item = this.byDecl.get(decl.name);
        if (item === d || seen.has(decl.name)) continue;
        seen.add(decl.name);
        if (item) {
          out.push({ from: 'formula', name, id: ids.get(item)! });
          continue;
        }
        const plain = this.plainInput(name, decl);
        out.push(plain);
        const init = this.initOf(decl);
        // 표 줄을 옮겨 담기만 한 값도 어느 칸인지 끝까지 보여야 짝이 맞는지 안다
        if (plain.from === 'data' && init) {
          out.push(...collect([init]).filter((x) => 'name' in x && x.name !== undefined));
        }
      }
      return out;
    };
    return collect(nodes);
  }

  private callInput(c: ts.CallExpression, name?: string): FormulaInput[] {
    const named = name ? { name } : {};
    if (calleeName(c) === 'src') {
      const found = this.host.lookup(c);
      return found ? [{ from: 'src', ...named, ...found }] : [];
    }
    if (calleeName(c) === 'assume') {
      return [{ from: 'assume', ...named, value: Number(this.brief(c.arguments[0]!)) }];
    }
    return [{ from: 'data', name: name ?? '표', text: this.rowsText(c) }];
  }

  private plainInput(name: string, d: Decl): FormulaInput {
    if (this.state(d)) return { from: 'state', name };
    const init = this.initOf(d);
    const e = init && !isFn(init) ? bare(init as ts.Expression) : init;
    if (e && ts.isCallExpression(e) && ['src', 'srcRows', 'assume'].includes(calleeName(e))) {
      const [first] = this.callInput(e, name);
      if (first) return first;
    }
    return { from: 'data', name, text: e ? this.brief(e) : '' };
  }

  private rowsText(c: ts.CallExpression): string {
    return cut(`${this.plain(c)} = ${JSON.stringify(this.host.rows(c))}`, MAX_ROWS_TEXT);
  }

  // ── 글로 옮기기 ─────────────────────────────────────────

  private plain(n: ts.Node): string {
    return n.getText(this.host.file).replace(/\s+/g, ' ').trim();
  }

  /** 식을 한 줄로 옮긴다. assume의 이유는 문서를 쓴 쪽의 설명이라 판정하는 쪽에 넘기지 않는다 */
  brief(n: ts.Node): string {
    const start = n.getStart(this.host.file);
    const text = n.getText(this.host.file);
    const edits: { from: number; to: number; text: string }[] = [];
    const visit = (x: ts.Node): void => {
      if (ts.isCallExpression(x) && calleeName(x) === 'assume' && x.arguments[1]) {
        const value = x.arguments[0]!.getText(this.host.file);
        edits.push({ from: x.getStart(this.host.file), to: x.end, text: `assume(${value})` });
        return;
      }
      if (ts.isCallExpression(x) && calleeName(x) === 'src' && x.arguments.length === 1) {
        const found = this.host.lookup(x);
        edits.push({ from: x.end, to: x.end, text: `(=${found?.value ?? '?'})` });
        return;
      }
      ts.forEachChild(x, visit);
    };
    visit(n);
    let out = text;
    for (const e of edits.reverse()) {
      out = out.slice(0, e.from - start) + e.text + out.slice(e.to - start);
    }
    return out
      .replace(/<\/?\$[A-Za-z]+[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 글이 길면 식이 놓인 곳 둘레만 남긴다 */
  private place(n: ts.Node, e: ts.Expression, when: string[]): FormulaPlace {
    let around = n;
    for (let x: ts.Node = e; x && x !== this.host.block; x = x.parent) {
      if (!ts.isJsxElement(x) && !ts.isJsxSelfClosingElement(x)) continue;
      const name = tagOf(x).tagName.getText();
      if (name === 'Value') continue;
      around = x;
      break;
    }
    const whole = this.brief(around);
    let text = whole;
    if (whole.length > MAX_PLACE) {
      const at = Math.max(0, whole.indexOf(this.brief(e)));
      const from = Math.max(0, at - MAX_PLACE / 2);
      text = `${from ? '…' : ''}${cut(whole.slice(from), MAX_PLACE)}`;
    }
    text += this.pointer(e)?.list ?? '';
    return { line: this.host.at(e).line, text, ...(when.length ? { when } : {}) };
  }

  /** 번호만 봐서는 어느 단계나 줄이 답이라는 말인지 모른다. 가리키는 목록을 같이 보여 준다 */
  private pointer(e: ts.Node): Pointer | undefined {
    let x = e;
    while (!ts.isJsxAttribute(x)) {
      if (x === this.host.block || isJsx(x)) return undefined;
      x = x.parent;
    }
    const tag = x.parent.parent;
    const prop = x.name.getText();
    if (!UI_COMPONENTS[tag.tagName.getText()]?.props[prop]?.claims) return undefined;
    for (const a of x.parent.properties) {
      if (!ts.isJsxAttribute(a) || !['items', 'rows'].includes(a.name.getText())) continue;
      const raw = a.initializer && ts.isJsxExpression(a.initializer) && a.initializer.expression;
      if (!raw) continue;
      const d = ts.isIdentifier(raw) ? this.host.resolve(raw.text, raw) : undefined;
      const list = this.brief((d && this.initOf(d)) ?? raw);
      return { prop, list: ` ; ${a.name.getText()} = ${cut(list, MAX_LIST)}` };
    }
    return { prop, list: '' };
  }

  private elementName(n: ts.Node): string {
    for (let x: ts.Node = n; x && x !== this.host.block; x = x.parent) {
      if (!ts.isJsxElement(x) && !ts.isJsxSelfClosingElement(x)) continue;
      const tag = tagOf(x);
      const name = tag.tagName.getText();
      if (name.startsWith('$')) return '';
      const label = this.naming(tag);
      return `<${name}${label ? ` "${label}"` : ''}> `;
    }
    return '';
  }

  private naming(tag: ts.JsxOpeningLikeElement): string | undefined {
    for (const prop of NAMING_PROPS) {
      const a = tag.attributes.properties.find(
        (x): x is ts.JsxAttribute => ts.isJsxAttribute(x) && x.name.getText() === prop,
      );
      if (!a?.initializer) continue;
      if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
      const said: string[] = [];
      const visit = (n: ts.Node): void => {
        if (ts.isStringLiteralLike(n)) said.push(n.text);
        ts.forEachChild(n, visit);
      };
      visit(a.initializer);
      if (said.length) return said.join(' / ');
    }
    return undefined;
  }

  /** 식을 감싼 요소의 이름표나 글. 읽는 사람은 변수 이름을 모른다 */
  private labelAround(e: ts.Node): string {
    for (let x: ts.Node = e; x && x !== this.host.block; x = x.parent) {
      if (!ts.isJsxElement(x) && !ts.isJsxSelfClosingElement(x)) continue;
      const tag = tagOf(x);
      const named = this.naming(tag);
      if (named) return cut(named, MAX_LABEL);
      if (ts.isJsxElement(x) && BLOCK_TAGS.has(tag.tagName.getText())) {
        const said = x.children.map((c) => (ts.isJsxText(c) ? c.text : '…')).join('');
        const text = said.replace(/\s+/g, ' ').trim();
        if (text.replace(/…/g, '').trim()) return cut(text, MAX_LABEL);
      }
    }
    return '화면의 조건';
  }

  /** 이름 있는 식은 그 값을 바로 보여 주는 요소의 이름표로 부른다 */
  private labelFor(name: string, props: string[]): string | undefined {
    let found: string | undefined;
    const visit = (n: ts.Node): void => {
      if (found) return;
      if (ts.isJsxOpeningLikeElement(n)) {
        const shows = n.attributes.properties.some(
          (a) =>
            ts.isJsxAttribute(a) &&
            props.includes(a.name.getText()) &&
            a.initializer &&
            ts.isJsxExpression(a.initializer) &&
            a.initializer.expression?.getText(this.host.file) === name,
        );
        if (shows) found = this.naming(n);
      }
      ts.forEachChild(n, visit);
    };
    visit(this.host.block);
    return found && cut(found, MAX_LABEL);
  }
}
