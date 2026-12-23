import type { QuickJSContext, QuickJSWASMModule } from 'quickjs-emscripten';
import { errorMessage } from '#core/core/errors.js';
import type { UiDiagnostic } from './compile.js';
import { UI_LIMITS } from './components.js';
import { programExpression, UI_RUNTIME_JS } from './runtime-js.js';
import { sceneIssues } from './scene.js';
import { uiTree, type UiPropIssue, type UiTreeNode } from './tree-js.js';

const MIB = 1024 * 1024;
const MEMORY_BYTES = 64 * MIB;
/** 한 번 그리는 데 줄 시간. QuickJS가 브라우저보다 느려서 브라우저 상한보다 길게 둔다 */
const RUN_TIMEOUT_SEC = 3;
const RUN_TIMEOUT_MS = RUN_TIMEOUT_SEC * 1_000;
const MAX_EVENTS = 60;
/** 단계를 넘기는 그림은 끝 단계까지 눌러 봐야 겹침이 드러난다 */
const BUTTON_CLICKS = 8;

interface RuntimeIssue {
  code: string;
  line: number;
  where: string;
  message: string;
}

export interface UiRunResult {
  /** 첫 화면 트리 JSON. 끝까지 못 그렸으면 null */
  first: string | null;
  diagnostics: UiDiagnostic[];
}

let modulePromise: Promise<QuickJSWASMModule> | undefined;
function quickjs(): Promise<QuickJSWASMModule> {
  modulePromise ??= import('quickjs-emscripten').then((m) => m.getQuickJS());
  return modulePromise;
}

function dumpError(value: unknown): string {
  const message =
    value && typeof value === 'object' && 'message' in value
      ? String((value as { message: unknown }).message)
      : String(value);
  return message.includes('interrupted')
    ? `${RUN_TIMEOUT_SEC}초 안에 끝나지 않았다. 끝나지 않는 반복이 있는지 본다`
    : message;
}

interface Control {
  id: string;
  line: number;
  name: string;
  /** 조작마다 넘길 값. 마지막은 처음 값으로 되돌린다 */
  args: unknown[];
}

function controlsOf(nodes: UiTreeNode[], out: Control[] = []): Control[] {
  for (const n of nodes) {
    const p = (n.p ?? {}) as Record<string, unknown>;
    const fnId = (prop: string) => (p[prop] as { $fn?: string } | undefined)?.$fn;
    const line = n.l ?? 0;
    const add = (id: string | undefined, args: unknown[]) => {
      if (id && n.c) out.push({ id, line, name: n.c, args });
    };
    if (n.c === 'Slider') add(fnId('onChange'), [p.min, p.max, p.value]);
    else if (n.c === 'Switch') add(fnId('onChange'), [!p.checked, Boolean(p.checked)]);
    else if (n.c === 'Button' && !p.disabled)
      add(fnId('onClick'), Array<undefined>(BUTTON_CLICKS).fill(undefined));
    else if (n.c === 'Choice') {
      const values = ((p.options ?? []) as { value: string }[]).map((o) => o.value);
      add(fnId('onChange'), [...values, p.value]);
    }
    if (n.ch) controlsOf(n.ch, out);
  }
  return out;
}

/** 조작은 브라우저가 그리는 것과 같은 검증한 트리에서 찾는다. 원래 트리에서 읽으면 다른 값을 넣게 된다 */
function readTree(raw: string): { nodes: UiTreeNode[] | null; errors: RuntimeIssue[] } {
  const props: UiPropIssue[] = [];
  const nodes = uiTree.uiCheckTree(raw, props);
  const got = JSON.parse(raw) as { tree: UiTreeNode[] | null; errors: RuntimeIssue[] };
  const at = (x: RuntimeIssue) => `${x.line}:${x.where}`;
  // NaN은 트리에서 null이 되므로 같은 자리가 빠진 값으로 또 걸린다
  const known = new Set(got.errors.map(at));
  return {
    nodes,
    errors: [
      ...got.errors,
      ...props.filter((x) => !known.has(at(x))),
      ...sceneIssues(got.tree ?? []),
    ],
  };
}

/**
 * 컴파일한 문서를 QuickJS에서 한 번 그리고 조작마다 양 끝 값을 넣어 본다.
 * 브라우저를 열기 전에 실행 오류와 NaN, 끝나지 않는 반복을 줄 번호와 함께 돌려준다
 */
export async function runUiDoc(code: string): Promise<UiRunResult> {
  const box = await openSandbox();
  const seen = new Set<string>();
  const diagnostics: UiDiagnostic[] = [];
  const report = (issue: RuntimeIssue, during: string, severity: UiDiagnostic['severity']) => {
    const key = `${issue.code}:${issue.line}:${issue.where}`;
    if (seen.has(key)) return;
    seen.add(key);
    const at = issue.where ? `${issue.where}: ` : '';
    diagnostics.push({
      code: issue.code,
      severity,
      line: Math.max(1, issue.line),
      column: 1,
      message: `${at}${issue.message}${during ? ` (${during})` : ''}`,
    });
  };
  const step = (js: string, during: string, line: number): UiTreeNode[] | null => {
    try {
      const raw = box.run(js);
      const got = readTree(raw);
      got.errors.forEach((x) => report({ ...x, line: x.line || line }, during, 'error'));
      lastRaw = raw;
      return got.nodes;
    } catch (e) {
      report({ code: 'runtime_error', line, where: '', message: errorMessage(e) }, during, 'error');
      return null;
    }
  };
  let lastRaw: string | null = null;
  const fire = (control: Control, arg: unknown): UiTreeNode[] | null => {
    const during = `<${control.name}>에 ${arg === undefined ? '클릭' : JSON.stringify(arg)}을 넣었을 때`;
    const call = `__ui.fire(${JSON.stringify(control.id)}, ${JSON.stringify(arg) ?? 'undefined'})`;
    return step(call, during, control.line);
  };
  /** 처음 값으로 되돌리는 버튼은 다른 조작을 옮겨 놓아야 바뀌는 게 보인다 */
  const wakes = (button: Control, others: Control[]): boolean => {
    for (const other of others) {
      const start = other.args.at(-1);
      if (
        !fire(
          other,
          other.args.find((x) => x !== start),
        )
      )
        return false;
    }
    const before: string | null = lastRaw;
    return fire(button, undefined) !== null && lastRaw !== before;
  };
  try {
    const boot = `${UI_RUNTIME_JS}\nvar __ui = createUiRuntime(${programExpression(code)});`;
    const nodes = step(`${boot}\n__ui.paint()`, '', 1);
    if (!nodes) return { first: null, diagnostics };
    const first = lastRaw;

    const done = new Set<string>();
    const still: Control[] = [];
    const movable: Control[] = [];
    let events = 0;
    let queue = controlsOf(nodes);
    // 조작하고 나서야 나타나는 컨트롤이 있어 한 바퀴 더 돈다
    for (let pass = 0; pass < 2; pass++) {
      const later: UiTreeNode[] = [];
      for (const control of queue) {
        if (done.has(control.id)) continue;
        done.add(control.id);
        let moved = false;
        for (const arg of control.args) {
          if (events++ >= MAX_EVENTS) return { first, diagnostics };
          const before: string | null = lastRaw;
          const next = fire(control, arg);
          if (!next) return { first, diagnostics };
          if (lastRaw !== before) moved = true;
          later.push(...next);
        }
        if (!moved) still.push(control);
        else if (control.args.some((x) => x !== undefined)) movable.push(control);
      }
      queue = controlsOf(later);
    }
    for (const control of still) {
      if (control.name === 'Button' && wakes(control, movable)) continue;
      const where = `<${control.name}>`;
      const message = '조작해도 화면이 바뀌지 않는다. 상태를 화면에 이었는지 본다';
      report({ code: 'dead_control', line: control.line, where, message }, '', 'error');
    }
    return { first, diagnostics };
  } finally {
    box.close();
  }
}

export interface Sandbox {
  /** 마지막 식이 글자여야 한다 */
  run(js: string): string;
  close(): void;
}

/** 파일이나 네트워크에 닿지 못하는 QuickJS 하나. 메모리와 시간에 상한이 있다 */
export async function openSandbox(): Promise<Sandbox> {
  const QuickJS = await quickjs();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(MIB);
  let deadline = 0;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const context = runtime.newContext();
  return {
    run(js) {
      deadline = Date.now() + RUN_TIMEOUT_MS;
      return evaluate(context, js);
    },
    close() {
      context.dispose();
      runtime.dispose();
    },
  };
}

function evaluate(context: QuickJSContext, js: string): string {
  const result = context.evalCode(js, 'ui-doc.js');
  if (result.error) {
    const message = dumpError(context.dump(result.error));
    result.error.dispose();
    throw new Error(message);
  }
  const out: unknown = context.dump(result.value);
  result.value.dispose();
  if (typeof out !== 'string') throw new Error('트리를 받지 못했다');
  if (out.length > UI_LIMITS.treeChars) {
    throw new Error(`화면이 너무 크다. 트리가 ${UI_LIMITS.treeChars}자를 넘는다`);
  }
  return out;
}
