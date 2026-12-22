import ts from 'typescript';
import { diagramSchema, type Diagram } from '../diagram-schema.js';
import { numbersIn } from '../lint-lens.js';
import {
  ALLOWED_GLOBALS,
  COMPILE_HELPERS,
  RUNTIME_HELPERS,
  UI_COMPONENTS,
  UI_LIMITS,
  type ComponentSpec,
  type PropSpec,
} from './components.js';
import { collectFormulas, type Formula, type FormulaState } from './formulas.js';
import { provenanceOf, ProvenanceAnalyzer, type Origin } from './provenance.js';
import { MappedText, scanDocument } from './scan.js';
import type { SourceValues } from './source-values.js';

/** 문서의 줄과 칸을 가리키는 진단. 모델에게 그대로 돌려준다 */
export interface UiDiagnostic {
  code: string;
  severity: 'error' | 'warning';
  line: number;
  column: number;
  message: string;
}

export interface UiAssumption {
  value: number;
  reason: string;
  line: number;
}

export interface UiSourceRef {
  address: string;
  value: string | number;
  label: string;
  unit: number;
}

export interface CompiledUi {
  /** `return render`까지 든 함수 본문. 런타임이 허락한 이름만 매개변수로 받는다 */
  code: string;
  diagnostics: UiDiagnostic[];
  assumptions: UiAssumption[];
  sources: UiSourceRef[];
  diagrams: Diagram[];
  /** 화면에 나가는 계산과 조건. 원문과 맞는지 대조할 목록이다 */
  formulas: Formula[];
  states: FormulaState[];
  /** 식마다 입력을 바꿔 다시 돌려 볼 수 있는 본문. 화면은 그리지 않는다 */
  probe: string;
}

const ERROR_TAG = '<$Error/>';
/** 모델이 이어 그렸다고 스스로 밝히는 문장 */
const OWN_ASSUMPTION =
  /(?:원문|영상)에(?:는|서|서는)? (?:[가-힣]+이 )?(?:없|빠져)|이어 그|(?:이해를 돕|이 그림|이 화면|단순화).*가정|가정(?:했|하고|하면)/;
/** 글쓴이가 세운 가정은 원문의 내용이다 */
const AUTHOR = /글쓴이|저자|발표자|논문|연구/;
const PRE = 'const __render = () => {\n';
/** 퍼센트 막대의 끝. 원문 값도 가정도 아니다 */
const PERCENT = 100;
/** 단위를 바꾸거나 제곱, 반으로 나누는 데 쓰는 수. 곱셈과 나눗셈, 거듭제곱 자리에서만 받는다 */
const UNIT_CONSTANTS = new Set([10, 60, 100, 1000, 1024, 10_000, 1e6, 1e8, 1e9, 1e12]);
const MATH_CONSTANTS = new Set([2, 10]);
const DIGIT_METHODS = new Set([
  'toFixed',
  'toPrecision',
  'toString',
  'padStart',
  'padEnd',
  'slice',
  'substring',
  'at',
  'charAt',
]);
const FORBIDDEN_MEMBERS = new Set(['constructor', '__proto__', 'prototype', 'callee', 'caller']);
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);
const SCALING = new Set([
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
]);

type JsxOpening = ts.JsxOpeningLikeElement;
interface TsMessage {
  start: number;
  text: string;
}

function syntaxErrors(text: string): TsMessage[] {
  const { diagnostics } = ts.transpileModule(text, {
    reportDiagnostics: true,
    fileName: 'doc.tsx',
    compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022 },
  });
  return (diagnostics ?? []).map((d) => ({
    start: d.start ?? 0,
    text: ts.flattenDiagnosticMessageText(d.messageText, ' '),
  }));
}

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

/** JSX 규칙대로 줄바꿈 옆 공백을 접는다 */
function jsxText(raw: string): string {
  const lines = raw.split('\n');
  const kept = lines
    .map((l, i) => {
      let t = l.replace(/\t/g, ' ');
      if (i > 0) t = t.trimStart();
      if (i < lines.length - 1) t = t.trimEnd();
      return t;
    })
    .filter(Boolean);
  return decodeEntities(kept.join(' '));
}

class Compiler {
  readonly diagnostics: UiDiagnostic[] = [];
  readonly assumptions: UiAssumption[] = [];
  readonly sources: UiSourceRef[] = [];
  readonly diagrams: Diagram[] = [];
  private readonly doc = new MappedText();
  private readonly lineStarts: number[];
  /** 문법 오류로 비운 요소. 옮긴 글 위치 → 화면에 보일 말 */
  private readonly broken = new Map<number, string>();
  private readonly brokenTags = new Set<ts.Node>();
  private file!: ts.SourceFile;
  private origins!: ProvenanceAnalyzer;
  private site = 0;

  constructor(
    private readonly src: string,
    private readonly values: SourceValues,
  ) {
    this.lineStarts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') this.lineStarts.push(i + 1);
  }

  private report(
    code: string,
    offset: number,
    message: string,
    severity: UiDiagnostic['severity'] = 'error',
  ): void {
    const at = Math.min(Math.max(offset, 0), this.src.length);
    const line = this.lineOf(at);
    const column = at - this.lineStarts[line - 1]! + 1;
    const same = (d: UiDiagnostic) =>
      d.code === code && d.line === line && d.column === column && d.message === message;
    if (this.diagnostics.some(same)) return;
    this.diagnostics.push({ code, severity, line, column, message });
  }

  private lineOf(offset: number): number {
    let line = 1;
    while (line < this.lineStarts.length && this.lineStarts[line]! <= offset) line++;
    return line;
  }

  private offsetOf(n: ts.Node): number {
    return this.doc.toSource(n.getStart(this.file));
  }

  private at(n: ts.Node, code: string, message: string, severity?: UiDiagnostic['severity']): void {
    this.report(code, this.offsetOf(n), message, severity);
  }

  compile(): CompiledUi {
    if (this.src.length > UI_LIMITS.docChars) {
      this.report(
        'doc_too_long',
        0,
        `문서가 ${this.src.length}자다. ${UI_LIMITS.docChars}자까지 받는다`,
      );
    }
    this.assemble();
    this.file = ts.createSourceFile(
      'doc.tsx',
      this.doc.text,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.TSX,
    );
    this.origins = new ProvenanceAnalyzer(
      this.file,
      (call) => this.srcRows(call, false).numericKeys,
      (call) => {
        const found = this.lookup(call);
        return found?.ok === true && typeof found.value === 'number';
      },
    );
    this.check(this.file);
    const { formulas, states, probes } = collectFormulas({
      file: this.file,
      block: this.renderBlock(),
      resolve: (name, from) => this.origins.resolve(name, from),
      at: (n) => this.position(n),
      lookup: (call) => {
        const found = this.lookup(call);
        const address = call.arguments[0];
        if (!found?.ok || !address || !ts.isStringLiteralLike(address)) return null;
        return { address: address.text, value: found.value };
      },
      rows: (call) => this.srcRows(call, false).rows,
      isComputed: (e) => provenanceOf(this.origins.origin(e)).includes('c'),
    });
    const code = this.emit();
    const probe = this.emit(probes);
    this.diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
    return {
      code,
      diagnostics: this.diagnostics,
      assumptions: this.assumptions,
      sources: this.sources,
      diagrams: this.diagrams,
      formulas,
      states,
      probe,
    };
  }

  private position(n: ts.Node): { line: number; column: number } {
    const at = this.offsetOf(n);
    const line = this.lineOf(at);
    return { line, column: at - this.lineStarts[line - 1]! + 1 };
  }

  private renderBlock(): ts.Block {
    const decl = this.renderDecl() as ts.VariableDeclaration;
    return (decl.initializer as ts.ArrowFunction).body as ts.Block;
  }

  /** 조각마다 문법을 먼저 보고 성한 조각만 한 파일로 모은다. 한 자리의 오류가 뒤 조각까지 번지지 않는다 */
  private assemble(): void {
    const { parts, issues } = scanDocument(this.src);
    for (const i of issues) this.report(i.code, i.offset, i.message, i.severity);
    this.doc.add(PRE, 0);
    for (const p of parts.filter((x) => x.kind === 'body')) {
      const bad = syntaxErrors(p.code.text);
      if (bad.length) {
        for (const e of bad.slice(0, 2)) {
          this.report('syntax_error', p.code.toSource(e.start), `{@body}를 읽지 못했다: ${e.text}`);
        }
        continue;
      }
      this.doc.append(p.code);
      this.doc.add('\n;\n', p.offset);
    }
    this.doc.add('return (<>\n', this.src.length);
    for (const p of parts.filter((x) => x.kind === 'view')) {
      const spots = this.isolate(p.code);
      const base = this.doc.text.length;
      spots.forEach((message, at) => this.broken.set(at + base, message));
      this.doc.append(p.code);
      this.doc.add('\n', p.offset);
    }
    this.doc.add('</>);\n};', this.src.length);
  }

  /** 문법 오류가 든 가장 안쪽 요소만 오류 상자로 덮는다 */
  private isolate(code: MappedText): Map<number, string> {
    const spots = new Map<number, string>();
    const shell = '(<>';
    for (let guard = 0; guard < 50; guard++) {
      const bad = syntaxErrors(`${shell}${code.text}</>)`)[0];
      if (!bad) return spots;
      const at = Math.min(Math.max(bad.start - shell.length, 0), code.text.length - 1);
      const line = this.lineOf(code.toSource(at));
      this.report('syntax_error', code.toSource(at), `요소를 읽지 못했다: ${bad.text}`);
      const inside = code.elements
        .filter((e) => e.from <= at && at < e.to && e.to - e.from >= ERROR_TAG.length)
        .sort((a, b) => a.to - a.from - (b.to - b.from))[0];
      const spot = inside ?? { from: 0, to: code.text.length };
      const covered = code.text.slice(spot.from, spot.to);
      const blank = covered.slice(ERROR_TAG.length).replace(/[^\n]/g, ' ');
      if (covered.startsWith(ERROR_TAG) || covered.length < ERROR_TAG.length) {
        code.overwrite(0, code.text.length, ' '.repeat(code.text.length));
        return new Map();
      }
      code.overwrite(spot.from, spot.to, ERROR_TAG + blank);
      code.elements = code.elements.filter(
        (e) => e.to <= spot.from || e.from >= spot.to || e.from < spot.from || e.to > spot.to,
      );
      for (const k of [...spots.keys()]) if (k >= spot.from && k < spot.to) spots.delete(k);
      spots.set(spot.from, `${line}줄을 읽지 못했다`);
    }
    return spots;
  }

  // ── 검사 ────────────────────────────────────────────────

  private check(n: ts.Node): void {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isExportAssignment(n)) {
      return this.at(
        n,
        'forbidden_syntax',
        'import와 export는 쓸 수 없다. 컴포넌트와 함수는 바로 쓴다',
      );
    }
    if (ts.isAwaitExpression(n) || n.kind === ts.SyntaxKind.AsyncKeyword) {
      this.at(n, 'forbidden_syntax', '비동기 코드는 쓸 수 없다. 화면은 한 번에 그린다');
    }
    if (n.kind === ts.SyntaxKind.ThisKeyword || ts.isWithStatement(n)) {
      this.at(n, 'forbidden_syntax', 'this와 with는 쓸 수 없다');
    }
    if (ts.isPropertyAccessExpression(n) && FORBIDDEN_MEMBERS.has(n.name.text)) {
      this.at(n.name, 'forbidden_access', `.${n.name.text}은 쓸 수 없다`);
    }
    if (
      ts.isElementAccessExpression(n) &&
      ts.isStringLiteralLike(n.argumentExpression) &&
      FORBIDDEN_MEMBERS.has(n.argumentExpression.text)
    ) {
      this.at(n, 'forbidden_access', `"${n.argumentExpression.text}"은 쓸 수 없다`);
    }
    if (ts.isIdentifier(n)) this.checkIdentifier(n);
    if (ts.isNumericLiteral(n)) this.checkNumber(n);
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) {
      this.checkProse(n, n.text);
    }
    if (ts.isJsxText(n)) this.checkProse(n, n.text);
    if (ts.isCallExpression(n)) this.checkCall(n);
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) this.checkElement(n);
    ts.forEachChild(n, (c) => this.check(c));
  }

  private checkIdentifier(n: ts.Identifier): void {
    const p = n.parent;
    if (n.text.startsWith('__') && n.text !== '__render') {
      return this.at(n, 'forbidden_name', `${n.text}처럼 밑줄 둘로 시작하는 이름은 쓸 수 없다`);
    }
    const named =
      (ts.isPropertyAccessExpression(p) && p.name === n) ||
      (ts.isPropertyAssignment(p) && p.name === n) ||
      (ts.isBindingElement(p) && (p.propertyName === n || p.name === n)) ||
      ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p)) &&
        p.name === n) ||
      ts.isFunctionExpression(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isJsxAttribute(p) ||
      ts.isJsxOpeningLikeElement(p) ||
      ts.isJsxClosingElement(p) ||
      ts.isLabeledStatement(p) ||
      ts.isBreakOrContinueStatement(p) ||
      ts.isTypeNode(p) ||
      ts.isTypeAliasDeclaration(p) ||
      ts.isPropertySignature(p);
    if (named || this.origins.resolve(n.text, n)) return;
    const known: readonly string[] = [...ALLOWED_GLOBALS, ...RUNTIME_HELPERS, ...COMPILE_HELPERS];
    if (known.includes(n.text)) return;
    const hint = n.text.startsWith('use')
      ? '쓸 수 있는 훅은 useState와 useMemo뿐이다'
      : `쓸 수 있는 함수: ${[...COMPILE_HELPERS, ...RUNTIME_HELPERS].join(', ')}`;
    this.at(
      n,
      'unknown_identifier',
      `${n.text}은(는) 선언하지 않았거나 쓸 수 없는 이름이다. ${hint}`,
    );
  }

  private jsxAttributeOf(n: ts.Node): { spec?: PropSpec; tag: string; prop: string } | null {
    for (let x: ts.Node | undefined = n.parent; x; x = x.parent) {
      if (ts.isJsxAttribute(x)) {
        const tag = (x.parent.parent as JsxOpening).tagName.getText();
        const prop = x.name.getText();
        return { spec: UI_COMPONENTS[tag]?.props[prop], tag, prop };
      }
      if (ts.isJsxElement(x) || ts.isBlock(x)) return null;
    }
    return null;
  }

  private callAround(n: ts.Node): { name: string; index: number; method: boolean } | null {
    let x: ts.Node = n;
    while (
      ts.isPrefixUnaryExpression(x.parent) ||
      ts.isParenthesizedExpression(x.parent) ||
      ts.isAsExpression(x.parent)
    ) {
      x = x.parent;
    }
    const p = x.parent;
    if (!ts.isCallExpression(p)) return null;
    const index = p.arguments.indexOf(x as ts.Expression);
    if (index < 0) return null;
    if (ts.isIdentifier(p.expression)) return { name: p.expression.text, index, method: false };
    if (ts.isPropertyAccessExpression(p.expression)) {
      return { name: p.expression.name.text, index, method: true };
    }
    return null;
  }

  private checkAssumption(tag: JsxOpening): void {
    for (let x = tag.parent; x && x !== this.renderBlock(); x = x.parent) {
      const folded = ts.isJsxElement(x) && x.openingElement.tagName.getText() === 'Details';
      const sometimes =
        ts.isConditionalExpression(x) || ts.isFunctionLike(x) || ts.isBinaryExpression(x);
      if (!folded && !sometimes) continue;
      const where = folded ? '<Details> 안에 두면 접혀서' : '조건이나 함수 안에 두면 때에 따라';
      return this.at(
        tag,
        'hidden_assumption',
        `<Assumption>을 ${where} 안 보인다. 늘 보이는 자리로 뺀다`,
      );
    }
  }

  private checkHiddenAssumption(tag: JsxOpening): void {
    if (/<Assumption[\s>]/.test(this.file.text)) return;
    const texts: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isJsxText(n) || ts.isStringLiteralLike(n)) texts.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(tag.parent);
    const found = texts
      .flatMap((t) => t.split(/(?<=[.!?])\s+/))
      .find((t) => OWN_ASSUMPTION.test(t) && !AUTHOR.test(t));
    if (!found) return;
    this.at(
      tag,
      'hidden_assumption',
      `접힌 설명에서만 가정을 밝힌다("${found.trim()}"). 원문에 없는데 이어 그린 흐름이나 공식은 <Assumption>에 한 문장으로 적어 늘 보이게 둔다`,
    );
  }

  /** 상태의 첫값과 range의 범위는 사용자가 바꿔 보는 값이라 화면에서 늘 가정으로 표시된다 */
  private insideCall(n: ts.Node, names: readonly string[]): boolean {
    for (let x: ts.Node | undefined = n.parent; x; x = x.parent) {
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression)) {
        if (names.includes(x.expression.text)) return true;
      }
      if (ts.isFunctionLike(x) || ts.isJsxElement(x)) return false;
    }
    return false;
  }

  private numberExempt(n: ts.NumericLiteral): boolean {
    const v = Number(n.text);
    if (v === 0 || v === 1) return true;
    if (this.insideCall(n, ['src', 'srcRows', 'assume', 'useState', 'range'])) return true;
    const attr = this.jsxAttributeOf(n);
    if (attr?.spec?.layout || attr?.tag === '$Heading') return true;
    if (attr?.tag === 'Meter' && attr.prop === 'max' && v === PERCENT) return true;
    let x: ts.Node = n;
    while (ts.isPrefixUnaryExpression(x.parent) || ts.isParenthesizedExpression(x.parent)) {
      x = x.parent;
    }
    const p = x.parent;
    if (ts.isElementAccessExpression(p) && p.argumentExpression === x) return true;
    if (ts.isCaseClause(p)) return true;
    if (ts.isPropertyAssignment(p) && ['length', 'digits', 'key'].includes(p.name.getText())) {
      return true;
    }
    if (ts.isBinaryExpression(p)) {
      if (EQUALITY.has(p.operatorToken.kind)) return true;
      if (SCALING.has(p.operatorToken.kind) && UNIT_CONSTANTS.has(v)) return true;
      if (
        v === 2 &&
        SCALING.has(p.operatorToken.kind) &&
        p.operatorToken.kind !== ts.SyntaxKind.AsteriskToken
      ) {
        return true;
      }
    }
    const call = this.callAround(n);
    if (!call) return false;
    if (call.method && DIGIT_METHODS.has(call.name)) return true;
    if (!call.method && ['fmt', 'round'].includes(call.name) && call.index > 0) return true;
    return call.method && MATH_CONSTANTS.has(v) && call.name === 'pow';
  }

  private checkNumber(n: ts.NumericLiteral): void {
    if (this.numberExempt(n)) return;
    const v = Number(n.text);
    const near = [...this.values.suggest(v), ...(v < 1 ? this.values.suggest(v * 100) : [])];
    this.at(
      n,
      'bare_number',
      near.length
        ? `숫자 ${n.text}의 출처가 없다. 원문 값이면 ${near.join(' 또는 ')}로, 가정이면 assume(${n.text}, "이유")로 적는다`
        : `숫자 ${n.text}은(는) 원문에 없다. 가정한 값이면 assume(${n.text}, "이유")로 적는다`,
    );
  }

  private checkProse(n: ts.Node, text: string): void {
    const p = n.parent;
    if (this.insideCall(n, ['src', 'srcRows', 'assume'])) return;
    if (ts.isPropertyAssignment(p) && p.name === n) return;
    if (ts.isElementAccessExpression(p) || ts.isCaseClause(p)) return;
    if (ts.isBinaryExpression(p) && EQUALITY.has(p.operatorToken.kind)) return;
    const attr = this.jsxAttributeOf(n);
    if (attr && ['x', 'key'].includes(attr.prop)) return;
    const unknown = [...new Set(numbersIn(text))].filter(
      (v) => v !== 0 && v !== 1 && !this.values.has(v),
    );
    if (!unknown.length) return;
    this.at(
      n,
      'number_not_in_source',
      `글 속 숫자 ${unknown.join(', ')}이(가) 원문에 없다. 가정이면 {assume(${unknown[0]}, "이유")}로, 계산값이면 {식}으로 적고 순서나 개수면 말로 푼다`,
    );
  }

  private lookup(call: ts.CallExpression) {
    const [a, b] = call.arguments;
    if (!a || !ts.isStringLiteralLike(a)) return null;
    const value = b === undefined ? undefined : this.numeric(b);
    return this.values.lookup(a.text, value ?? undefined);
  }

  private numeric(e: ts.Expression): number | null {
    if (ts.isNumericLiteral(e)) return Number(e.text);
    if (
      ts.isPrefixUnaryExpression(e) &&
      e.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(e.operand)
    ) {
      return -Number(e.operand.text);
    }
    return null;
  }

  private checkCall(n: ts.CallExpression): void {
    if (!ts.isIdentifier(n.expression) || this.origins.resolve(n.expression.text, n)) return;
    const name = n.expression.text;
    if (name === 'src') {
      const found = this.lookup(n);
      if (!found) {
        return this.at(
          n,
          'dynamic_src',
          'src의 주소는 따옴표로 적은 글자여야 한다. 표 여러 줄은 srcRows("t1", { 키: "c열번호" }, 첫줄, 끝줄)로 가져온다',
        );
      }
      if (!found.ok) return this.at(n, 'unknown_source', found.message);
      const address = (n.arguments[0] as ts.StringLiteral).text;
      this.sources.push({ address, value: found.value, label: found.label, unit: found.unit });
    }
    if (name === 'srcRows') this.srcRows(n, true);
    if (name === 'assume') {
      const [v, why] = n.arguments;
      const value = v && this.numeric(v);
      if (value === null || value === undefined) {
        return this.at(n, 'bad_assume', 'assume의 첫 인자는 숫자 하나다: assume(8, "이유")');
      }
      if (!why || !ts.isStringLiteralLike(why) || !why.text.trim()) {
        return this.at(n, 'bad_assume', `가정한 이유를 적는다: assume(${value}, "이유")`);
      }
      this.assumptions.push({ value, reason: why.text, line: this.lineOf(this.offsetOf(n)) });
    }
    if (name === 'useState' || name === 'useMemo') {
      const top =
        ts.isVariableDeclaration(n.parent) &&
        ts.isBlock(n.parent.parent.parent.parent) &&
        n.parent.parent.parent.parent.parent.parent === this.renderDecl();
      if (!top) {
        this.at(
          n,
          'hook_position',
          `${name}은 {@body const ... = ${name}(...)} 맨 바깥에서만 부른다`,
        );
      }
    }
  }

  private renderDecl(): ts.Node {
    return (this.file.statements[0] as ts.VariableStatement).declarationList.declarations[0]!;
  }

  private srcRows(
    n: ts.CallExpression,
    report: boolean,
  ): { rows: Record<string, string | number>[]; numericKeys: Map<string, boolean> } {
    const out = {
      rows: [] as Record<string, string | number>[],
      numericKeys: new Map<string, boolean>(),
    };
    const fail = (message: string) => {
      if (report) this.at(n, 'unknown_source', message);
      return out;
    };
    const [t, cols, a, b] = n.arguments;
    if (!t || !ts.isStringLiteralLike(t) || !cols || !ts.isObjectLiteralExpression(cols)) {
      return fail(
        'srcRows("t1", { name: "c0", value: "c2" }, 1, 5) 꼴로 적는다. 뒤의 두 숫자는 첫 줄과 끝 줄이고 생략할 수 있다',
      );
    }
    const count = this.values.rowCount(t.text);
    if (count === undefined) {
      const found = this.values.lookup(`${t.text}.r0.c0`);
      return fail(found.ok ? '표가 없다' : found.message);
    }
    const from = a ? this.numeric(a) : 1;
    const to = b ? this.numeric(b) : count - 1;
    // 컴파일은 호스트에서 돈다. 표보다 큰 범위를 그대로 돌면 메모리가 바닥난다
    const inTable = (r: number | null): r is number =>
      r !== null && Number.isInteger(r) && r >= 0 && r < count;
    if (!inTable(from) || !inTable(to) || from > to) {
      return fail(`첫 줄과 끝 줄은 0부터 ${count - 1}까지 정수이고 순서대로 적는다`);
    }
    const keys = cols.properties.flatMap((p) => {
      const at = ts.isPropertyAssignment(p) ? p.initializer : undefined;
      const text = at && ts.isStringLiteralLike(at) ? /^c(\d+)$/.exec(at.text)?.[1] : undefined;
      let col = text === undefined ? null : Number(text);
      if (at && col === null) col = this.numeric(at);
      return col === null || !p.name ? [] : [[(p.name as ts.Identifier).text, col] as const];
    });
    if (!cols.properties.length) return fail('열을 하나 이상 적는다. 예: { name: "c0" }');
    if (keys.length !== cols.properties.length)
      return fail('열은 {키: "c열번호"} 꼴로 적는다. 예: { name: "c0", score: "c2" }');
    for (let r = from; r <= to; r++) {
      const row: Record<string, string | number> = {};
      for (const [key, col] of keys) {
        const found = this.values.lookup(`${t.text}.r${r}.c${col}`);
        if (!found.ok) return fail(found.message);
        row[key] = found.value;
        if (typeof found.value === 'number') out.numericKeys.set(key, true);
        else if (!out.numericKeys.has(key)) out.numericKeys.set(key, false);
        if (report) {
          this.sources.push({
            address: `${t.text}.r${r}.c${col}`,
            value: found.value,
            label: found.label,
            unit: found.unit,
          });
        }
      }
      out.rows.push(row);
    }
    return out;
  }

  private specOf(tag: JsxOpening): ComponentSpec | undefined {
    const name = tag.tagName.getText();
    return Object.hasOwn(UI_COMPONENTS, name) ? UI_COMPONENTS[name] : undefined;
  }

  private isLocal(tag: JsxOpening): boolean {
    return ts.isIdentifier(tag.tagName) && !!this.origins.resolve(tag.tagName.text, tag);
  }

  private checkElement(tag: JsxOpening): void {
    const name = tag.tagName.getText();
    if (name.startsWith('$')) {
      // 스캐너가 넣은 내부 태그는 문서 글자와 이어지지 않는다. 문서에 그대로 적힌 것만 막는다
      if (this.src.startsWith(`<${name}`, this.offsetOf(tag))) {
        this.at(tag, 'unknown_component', `<${name}>은 쓸 수 없다`);
        this.brokenTags.add(tag);
      }
      return;
    }
    if (this.isLocal(tag)) return;
    if (name === 'Assumption') this.checkAssumption(tag);
    if (name === 'Details') this.checkHiddenAssumption(tag);
    const spec = this.specOf(tag);
    if (!spec) {
      const html = /^[a-z]/.test(name) ? ' HTML 태그는 쓰지 않는다.' : '';
      this.at(
        tag,
        'unknown_component',
        `<${name}>은 없는 컴포넌트다.${html} 쓸 수 있는 것: ${Object.keys(UI_COMPONENTS).join(', ')}`,
      );
      this.brokenTags.add(tag);
      return;
    }
    const seen = new Set<string>();
    for (const a of tag.attributes.properties) {
      if (ts.isJsxSpreadAttribute(a)) {
        this.at(a, 'forbidden_syntax', 'prop은 하나씩 적는다. {...값}은 받지 않는다');
        continue;
      }
      const prop = a.name.getText();
      seen.add(prop);
      if (prop === 'key') continue;
      const p = Object.hasOwn(spec.props, prop) ? spec.props[prop] : undefined;
      if (!p) {
        this.at(
          a,
          'unknown_prop',
          `<${name}>에 ${prop} prop이 없다. 있는 것: ${Object.keys(spec.props).join(', ')}`,
        );
        continue;
      }
      this.checkLiteral(name, prop, p, a);
    }
    for (const [prop, p] of Object.entries(spec.props)) {
      if (p.required && !seen.has(prop)) {
        this.at(
          tag,
          'missing_prop',
          `<${name}>에 ${prop}이 있어야 한다${p.help ? `(${p.help})` : ''}`,
        );
      }
    }
    if (spec.children === 'none' && ts.isJsxOpeningElement(tag)) {
      const inside = tag.parent.children.some((c) => !ts.isJsxText(c) || c.text.trim());
      if (inside) this.at(tag, 'unexpected_children', `<${name}>은 안에 아무것도 넣지 않는다`);
    }
  }

  private checkLiteral(tag: string, prop: string, p: PropSpec, a: ts.JsxAttribute): void {
    let value: unknown;
    const init = a.initializer;
    if (!init) value = true;
    else if (ts.isStringLiteral(init)) value = init.text;
    else if (ts.isJsxExpression(init) && init.expression) {
      const e = init.expression;
      const num = this.numeric(e);
      if (num !== null) value = num;
      else if (ts.isStringLiteralLike(e)) value = e.text;
      else if (e.kind === ts.SyntaxKind.TrueKeyword) value = true;
      else if (e.kind === ts.SyntaxKind.FalseKeyword) value = false;
      else if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) value = () => {};
      else return;
    } else {
      return this.at(a, 'invalid_literal', `${prop}에 값이 없다`);
    }
    const kind = typeof value;
    const bad = (want: string) =>
      this.at(
        a,
        'invalid_literal',
        `<${tag}>의 ${prop}은 ${want}이어야 한다. 받은 값: ${kind === 'function' ? '함수' : JSON.stringify(value)}`,
      );
    if (p.type === 'enum' && !p.values!.includes(value as never)) {
      return bad(p.values!.map((v) => JSON.stringify(v)).join(' | '));
    }
    if (p.type === 'number' && kind !== 'number') return bad('숫자({8} 꼴)');
    if (p.type === 'boolean' && kind !== 'boolean') return bad('참거짓');
    if (p.type === 'fn' && kind !== 'function') return bad('함수');
    if ((p.type === 'string' || p.type === 'text') && kind !== 'string' && kind !== 'number') {
      return bad('글자');
    }
    if ((p.type === 'columns' || p.type === 'options') && kind !== 'object') return bad('배열');
  }

  // ── 도식의 정적 값 ──────────────────────────────────────

  /** 실행하지 않고 읽을 수 있는 JSON 값. 못 읽으면 undefined */
  private literal(e: ts.Expression): unknown {
    const num = this.numeric(e);
    if (num !== null) return num;
    if (ts.isStringLiteralLike(e)) return e.text;
    if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return this.literal(e.expression);
    if (ts.isArrayLiteralExpression(e)) {
      const out = e.elements.map((x) => this.literal(x));
      return out.includes(undefined) ? undefined : out;
    }
    if (ts.isObjectLiteralExpression(e)) {
      const out: Record<string, unknown> = {};
      for (const p of e.properties) {
        if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name)) return undefined;
        const v = this.literal(p.initializer);
        if (v === undefined) return undefined;
        out[p.name.text] = v;
      }
      return out;
    }
    if (ts.isIdentifier(e)) {
      const d = this.origins.resolve(e.text, e);
      return d && !d.path.length && ts.isVariableDeclaration(d.owner) && d.owner.initializer
        ? this.literal(d.owner.initializer)
        : undefined;
    }
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
      if (e.expression.text === 'src') {
        const found = this.lookup(e);
        return found?.ok ? found.value : undefined;
      }
      if (e.expression.text === 'assume' && e.arguments[0]) return this.literal(e.arguments[0]);
    }
    return undefined;
  }

  private diagram(tag: JsxOpening): number | null {
    const attr = tag.attributes.properties.find(
      (a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === 'data',
    );
    const init = attr?.initializer;
    if (!init || !ts.isJsxExpression(init) || !init.expression) return null;
    const value = this.literal(init.expression);
    if (value === undefined) {
      this.at(
        tag,
        'dynamic_diagram',
        '<Diagram>의 data는 리터럴 JSON이어야 한다. 상태에 따라 바꾸려면 {조건 ? <Diagram .../> : <Diagram .../>}로 나눈다',
      );
      return null;
    }
    const parsed = diagramSchema.safeParse(value);
    if (!parsed.success) {
      const first = parsed.error.issues[0]!;
      this.at(
        tag,
        'invalid_diagram',
        `도식 data가 틀렸다. ${first.path.join('.') || 'data'}: ${first.message}`,
      );
      return null;
    }
    this.diagrams.push(parsed.data);
    return this.diagrams.length - 1;
  }

  // ── 코드 내기 ───────────────────────────────────────────

  private emit(probes?: ReadonlyMap<string, ts.Expression>): string {
    const result = ts.transform(this.file, [
      (ctx) => {
        const visit = (n: ts.Node): ts.Node =>
          (probes && this.probeNode(n, probes, visit)) ?? this.rewrite(n, visit, ctx);
        return (root) => ts.visitEachChild(root, visit, ctx);
      },
    ]);
    const printed = ts.createPrinter({ removeComments: true }).printFile(result.transformed[0]!);
    result.dispose();
    const js = ts.transpileModule(printed, {
      fileName: 'doc.ts',
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText;
    return `${js.replace(/^export \{\};?\s*$/m, '')}\nreturn __render;`;
  }

  /**
   * 화면 대신 식의 값을 돌려주는 본문. 원문 값과 가정, 상태로 시작하는 이름은 `__in`이 넘긴 값으로 바꿀 수 있다.
   * `__in`은 확인할 때만 있고 브라우저로 가는 코드에는 없다
   */
  private probeNode(
    n: ts.Node,
    probes: ReadonlyMap<string, ts.Expression>,
    visit: (n: ts.Node) => ts.Node,
  ): ts.Node | undefined {
    const f = ts.factory;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      return f.createNull();
    }
    if (ts.isReturnStatement(n) && n.parent === this.renderBlock()) {
      const runs = [...probes].map(([id, e]) =>
        f.createPropertyAssignment(id, this.lazy(visit(e) as ts.Expression)),
      );
      return f.createReturnStatement(f.createObjectLiteralExpression(runs));
    }
    if (!ts.isVariableDeclaration(n) || !n.initializer || !ts.isCallExpression(n.initializer)) {
      return undefined;
    }
    if (n.parent.parent.parent !== this.renderBlock()) return undefined;
    const call = n.initializer;
    const kind = ts.isIdentifier(call.expression) ? call.expression.text : '';
    const given = (name: string, start: ts.Expression) =>
      f.createCallExpression(f.createIdentifier('__in'), undefined, [
        f.createStringLiteral(name),
        start,
      ]);
    if (kind === 'useState' && ts.isArrayBindingPattern(n.name)) {
      const first = n.name.elements[0];
      if (!first || ts.isOmittedExpression(first) || !ts.isIdentifier(first.name)) return undefined;
      const start = call.arguments[0]
        ? (visit(call.arguments[0]) as ts.Expression)
        : f.createIdentifier('undefined');
      const pair = f.createArrayLiteralExpression([
        given(first.name.text, start),
        this.lazy(f.createNull()),
      ]);
      return f.updateVariableDeclaration(n, n.name, undefined, undefined, pair);
    }
    if ((kind === 'src' || kind === 'assume') && ts.isIdentifier(n.name)) {
      const value = given(n.name.text, visit(call) as ts.Expression);
      return f.updateVariableDeclaration(n, n.name, undefined, undefined, value);
    }
    return undefined;
  }

  private rewrite(
    n: ts.Node,
    visit: (n: ts.Node) => ts.Node,
    ctx: ts.TransformationContext,
  ): ts.Node {
    const f = ts.factory;
    if (ts.isJsxElement(n)) return this.element(n.openingElement, n.children, visit);
    if (ts.isJsxSelfClosingElement(n)) return this.element(n, [], visit);
    if (ts.isJsxFragment(n)) {
      return f.createCallExpression(f.createIdentifier('__f'), undefined, [
        this.lazy(this.children(n.children, visit)),
      ]);
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const value = this.compileTimeCall(n);
      if (value !== undefined) return this.json(value);
    }
    if (ts.isBlock(n) && n === this.renderBlock()) {
      const marked = n.statements.flatMap((s) => {
        const line = this.lineOf(this.offsetOf(s));
        const mark = f.createExpressionStatement(
          f.createCallExpression(f.createIdentifier('__at'), undefined, [
            f.createNumericLiteral(line),
          ]),
        );
        return [mark, ts.visitNode(s, visit) as ts.Statement];
      });
      return f.updateBlock(n, marked);
    }
    return ts.visitEachChild(n, visit, ctx);
  }

  private compileTimeCall(n: ts.CallExpression): unknown {
    const name = (n.expression as ts.Identifier).text;
    if (this.origins.resolve(name, n)) return undefined;
    if (name === 'src') {
      const found = this.lookup(n);
      // 못 찾은 값을 0으로 두면 틀린 숫자가 그려진다. NaN은 화면에서 오류로 드러난다
      return found?.ok ? found.value : NaN;
    }
    if (name === 'srcRows') return this.srcRows(n, false).rows;
    if (name === 'assume') return (n.arguments[0] && this.numeric(n.arguments[0])) ?? NaN;
    return undefined;
  }

  private json(v: unknown): ts.Expression {
    const f = ts.factory;
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return f.createIdentifier('NaN');
      const lit = f.createNumericLiteral(Math.abs(v));
      return v < 0
        ? f.createParenthesizedExpression(
            f.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, lit),
          )
        : lit;
    }
    if (typeof v === 'string') return f.createStringLiteral(v);
    if (Array.isArray(v)) return f.createArrayLiteralExpression(v.map((x) => this.json(x)));
    return f.createObjectLiteralExpression(
      Object.entries(v as object).map(([k, x]) =>
        f.createPropertyAssignment(f.createStringLiteral(k), this.json(x)),
      ),
    );
  }

  private lazy(body: ts.Expression): ts.Expression {
    const f = ts.factory;
    return f.createArrowFunction(
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      ts.isObjectLiteralExpression(body) ? f.createParenthesizedExpression(body) : body,
    );
  }

  private children(
    list: readonly ts.JsxChild[],
    visit: (n: ts.Node) => ts.Node,
  ): ts.ArrayLiteralExpression {
    const f = ts.factory;
    const out: ts.Expression[] = [];
    for (const c of list) {
      if (ts.isJsxText(c)) {
        const text = jsxText(c.text);
        if (text) out.push(f.createStringLiteral(text));
      } else if (ts.isJsxExpression(c)) {
        if (!c.expression) continue;
        if (ts.isStringLiteralLike(c.expression)) {
          out.push(f.createStringLiteral(c.expression.text));
          continue;
        }
        out.push(
          f.createCallExpression(f.createIdentifier('__e'), undefined, [
            f.createNumericLiteral(++this.site),
            f.createNumericLiteral(this.lineOf(this.offsetOf(c))),
            this.lazy(visit(c.expression) as ts.Expression),
            f.createStringLiteral(provenanceOf(this.origins.origin(c.expression))),
          ]),
        );
      } else {
        out.push(visit(c) as ts.Expression);
      }
    }
    return f.createArrayLiteralExpression(out);
  }

  private errorElement(site: number, line: number, message: string): ts.Expression {
    const f = ts.factory;
    return f.createCallExpression(f.createIdentifier('__h'), undefined, [
      f.createNumericLiteral(site),
      f.createNumericLiteral(line),
      f.createStringLiteral('$Error'),
      this.lazy(this.json({ message })),
      this.lazy(f.createArrayLiteralExpression([])),
      this.json({}),
    ]);
  }

  /** 표와 차트는 행 객체의 키마다 출처가 달라서 키별로 싣는다 */
  private propOrigin(tag: string, prop: string, o: Origin): unknown {
    if ((tag === 'Table' && prop === 'rows') || (tag === 'Chart' && prop === 'data')) {
      const keys = o.el?.props;
      const out: Record<string, string> = { '*': provenanceOf(o) };
      keys?.forEach((v, k) => (out[k] = provenanceOf(v)));
      return out;
    }
    return provenanceOf(o);
  }

  private element(
    tag: JsxOpening,
    kids: readonly ts.JsxChild[],
    visit: (n: ts.Node) => ts.Node,
  ): ts.Expression {
    const f = ts.factory;
    const site = ++this.site;
    const line = this.lineOf(this.offsetOf(tag));
    const name = tag.tagName.getText();
    if (name === '$Error') {
      return this.errorElement(
        site,
        line,
        this.broken.get(tag.getStart(this.file)) ?? '읽지 못했다',
      );
    }
    if (this.brokenTags.has(tag)) {
      return this.errorElement(site, line, `${line}줄의 <${name}>을 그리지 못했다`);
    }
    const local = this.isLocal(tag);
    const spec = this.specOf(tag);
    const props: ts.ObjectLiteralElementLike[] = [];
    const from: Record<string, unknown> = {};
    for (const a of tag.attributes.properties) {
      if (!ts.isJsxAttribute(a)) continue;
      const prop = a.name.getText();
      if (spec && prop !== 'key' && !Object.hasOwn(spec.props, prop)) continue;
      if (name === 'Diagram' && prop === 'data') continue;
      const init = a.initializer;
      let value: ts.Expression = f.createTrue();
      if (init && ts.isStringLiteral(init))
        value = f.createStringLiteral(decodeEntities(init.text));
      else if (init && ts.isJsxExpression(init) && init.expression) {
        value = visit(init.expression) as ts.Expression;
        const origin = this.propOrigin(name, prop, this.origins.origin(init.expression));
        if (origin) from[prop] = origin;
      }
      props.push(f.createPropertyAssignment(f.createStringLiteral(prop), value));
    }
    if (name === 'Diagram') {
      const id = this.diagram(tag);
      if (id === null) return this.errorElement(site, line, `${line}줄의 도식을 그리지 못했다`);
      props.push(f.createPropertyAssignment('data', f.createNumericLiteral(id)));
    }
    return f.createCallExpression(f.createIdentifier(local ? '__c' : '__h'), undefined, [
      f.createNumericLiteral(site),
      f.createNumericLiteral(line),
      local ? this.lazy(f.createIdentifier(name)) : f.createStringLiteral(name),
      this.lazy(f.createObjectLiteralExpression(props)),
      this.lazy(this.children(kids, visit)),
      this.json(from),
    ]);
  }
}

/** 문서를 런타임이 돌릴 JS로 바꾼다. 오류가 있어도 성한 요소는 그대로 내서 어디까지 그려지는지 볼 수 있다 */
export function compileUiDoc(src: string, values: SourceValues): CompiledUi {
  return new Compiler(src.replace(/\r\n/g, '\n'), values).compile();
}
