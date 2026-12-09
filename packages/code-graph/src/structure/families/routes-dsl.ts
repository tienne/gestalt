import type { ExtractorContext } from '../extractor.js';
import { DEFAULT_EXCLUDE, dirnameOf } from '../extractors/shared.js';
import { pluralize, singularize, snakeCase } from './db-model.js';
import { optionStrings, readRequired } from './define.js';
import {
  labeledArgs,
  matchBracket,
  rubyList,
  rubyValue,
  splitTopLevel,
  stringValue,
  stripHashComments,
} from './parsers.js';
import { emptyRoutes, type GroupRef, joinUrl, type RouteModel, routesKind } from './route-model.js';

/**
 * `do ... end` 블록으로 라우트를 쌓는 DSL(Rails config/routes.rb, Phoenix router)을 실행하지 않고
 * 펼친다. 자주 쓰는 매크로만 프레임워크 규칙대로 풀고, 젬이나 라이브러리 매크로와 계산한
 * 경로는 unresolved로 남긴다
 */

export interface DslNode {
  text: string;
  children?: DslNode[];
}

/** 따옴표 밖 열린 괄호 수 */
function openDepth(text: string): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
  }
  return depth;
}

const BLOCK_OPEN = /\s+do(?:\s*\|[^|]*\|)?$/;
const RUBY_CONTROL = /^(?:if|unless|case|while|until|begin)\b/;

/** 문장을 `do ... end` 나무로 묶는다. 쉼표나 열린 괄호로 끝나는 줄은 다음 줄과 합친다 */
export function dslTree(text: string): DslNode[] {
  const lines = stripHashComments(text).split('\n');
  const root: DslNode[] = [];
  const stack: DslNode[][] = [root];
  let pending = '';
  for (const raw of lines) {
    pending = pending ? `${pending} ${raw.trim()}` : raw.trim();
    if (!pending) continue;
    if (openDepth(pending) > 0 || /(?:,|\\|=>|\|\|)$/.test(pending)) continue;
    const stmt = pending;
    pending = '';
    if (/^end\b/.test(stmt)) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const opens = BLOCK_OPEN.test(stmt) || RUBY_CONTROL.test(stmt);
    const node: DslNode = { text: stmt.replace(BLOCK_OPEN, '') };
    stack[stack.length - 1]!.push(node);
    if (opens) {
      node.children = [];
      stack.push(node.children);
    }
  }
  return root;
}

/** `name args`나 `name(args)` 꼴 호출 */
export function dslCall(text: string): { name: string; args: string } | undefined {
  const m = /^([a-z_][\w.]*[?!]?)/.exec(text);
  if (!m) return undefined;
  let rest = text.slice(m[0].length);
  if (rest.startsWith('(')) {
    const close = matchBracket(rest, 0);
    if (close === rest.trimEnd().length - 1) rest = rest.slice(1, close);
  }
  return { name: m[1]!, args: rest.trim() };
}

/** 첫 인자의 `a => b` 꼴을 가른다 */
function rocket(arg: string | undefined): [string, string] | undefined {
  const parts = arg ? splitTopLevel(arg.replace(/=>/g, ''), '') : [];
  return parts.length === 2 ? [parts[0]!.trim(), parts[1]!.trim()] : undefined;
}

const joinName = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('_');
const joinModule = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('/');
const appOf = (dir: string) => (dir === '.' || dir === '' ? undefined : dir);

// ── Rails ──

interface RailsResource {
  controller: string;
  collectionPath: string;
  memberPath: string;
  nestedPath: string;
  collectionName: string;
  memberName: string;
}

interface RailsFrame {
  path: string;
  module?: string;
  as?: string;
  controller?: string;
  res?: RailsResource;
  mode?: string;
  constraints: string[];
  condition?: string;
}

const RAILS_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'match']);
const RAILS_TRANSPARENT = new Set(['shallow', 'defaults', 'constraints']);
const RESOURCES_ACTIONS = ['index', 'create', 'new', 'edit', 'show', 'update', 'destroy'];
const RESOURCE_ACTIONS = ['create', 'new', 'edit', 'show', 'update', 'destroy'];

class RailsRoutes {
  private readonly concerns = new Map<string, DslNode[]>();
  private file: string;

  constructor(
    private readonly ctx: ExtractorContext,
    private readonly model: RouteModel,
    private readonly app: string | undefined,
    file: string,
    private readonly apiOnly: boolean,
    private readonly uncountable: Set<string>,
  ) {
    this.file = file;
  }

  run(nodes: DslNode[], frame: RailsFrame): void {
    for (const n of nodes) this.node(n, frame);
  }

  private unresolved(call: string, reason: string): void {
    this.model.unresolved.push({ app: this.app, file: this.file, call, reason });
  }

  private node(n: DslNode, f: RailsFrame): void {
    if (/\.routes\.draw$/.test(n.text)) {
      this.run(n.children ?? [], f);
      return;
    }
    const call = dslCall(n.text);
    if (!call) {
      this.unresolved(n.text, '루비 코드라 펼치지 않았습니다');
      return;
    }
    const a = labeledArgs(call.args);
    const first = rubyValue(a.get('0'));
    const kids = n.children ?? [];
    const name = call.name;
    if (name === 'if' || name === 'unless') {
      this.run(kids, { ...f, condition: n.text });
    } else if (name === 'draw') {
      this.draw(first, f);
    } else if (RAILS_VERBS.has(name)) {
      this.verb(name, a, f);
    } else if (name === 'root') {
      const to = rubyValue(a.get('to')) ?? first;
      this.add(f, ['GET'], f.path, this.handler(f, to), joinName(f.as, 'root'));
    } else if (name === 'resources' || name === 'resource') {
      for (const r of splitTopLevel(call.args).filter((x) => /^:\w+$|^["']/.test(x.trim()))) {
        this.resource(rubyValue(r)!, a, f, kids, name === 'resource');
      }
    } else if (name === 'namespace' && first) {
      const path = rubyValue(a.get('path')) ?? first;
      this.run(kids, {
        ...f,
        path: joinUrl(f.path, path),
        module: joinModule(f.module, rubyValue(a.get('module')) ?? first),
        as: joinName(f.as, rubyValue(a.get('as')) ?? first),
        constraints: [...f.constraints],
      });
    } else if (name === 'scope') {
      const path = rubyValue(a.get('path')) ?? (a.has('0') ? first : undefined);
      this.run(kids, {
        ...f,
        path: joinUrl(f.path, path),
        module: joinModule(f.module, rubyValue(a.get('module'))),
        as: joinName(f.as, rubyValue(a.get('as'))),
        controller: rubyValue(a.get('controller')) ?? f.controller,
        constraints: a.has('constraints')
          ? [...f.constraints, a.get('constraints')!]
          : f.constraints,
      });
    } else if (name === 'controller' && first) {
      this.run(kids, { ...f, controller: first });
    } else if (['member', 'collection', 'new'].includes(name) && f.res) {
      this.run(kids, { ...f, mode: name });
    } else if (RAILS_TRANSPARENT.has(name)) {
      this.run(kids, name === 'shallow' ? f : { ...f, constraints: [...f.constraints, n.text] });
    } else if (name === 'concern' && first) {
      this.concerns.set(first, kids);
    } else if (name === 'concerns') {
      const names = [...a.entries()]
        .filter(([k]) => /^\d+$/.test(k))
        .flatMap(([, v]) => rubyList(v));
      for (const c of names) this.run(this.concerns.get(c) ?? [], f);
    } else if (name === 'mount') {
      this.mount(a, f);
    } else {
      this.unresolved(n.text, '라우팅 DSL 밖의 호출이라 펼치지 않았습니다');
    }
  }

  private draw(name: string | undefined, f: RailsFrame): void {
    const path = `${this.app ? `${this.app}/` : ''}config/routes/${name}.rb`;
    const text = this.ctx.source.readFile(path);
    if (!name || text === undefined) {
      this.unresolved(`draw :${name}`, `${path}가 없습니다`);
      return;
    }
    const saved = this.file;
    this.file = path;
    this.run(dslTree(text), f);
    this.file = saved;
  }

  /** `to:`나 프레임 컨트롤러로 `controller#action`. 리다이렉트와 Rack 앱은 글자 그대로 */
  private handler(
    f: RailsFrame,
    to: string | undefined,
    controller?: string,
    action?: string,
  ): string {
    if (to && to.includes('#')) {
      const [c, act] = to.split('#') as [string, string];
      return `${joinModule(f.module, c)}#${act}`;
    }
    if (to) return to;
    const c = controller ?? f.res?.controller ?? f.controller;
    return c && action ? `${f.res && !controller ? c : joinModule(f.module, c)}#${action}` : '';
  }

  private verb(name: string, a: Map<string, string>, f: RailsFrame): void {
    const pair = rocket(a.get('0'));
    const rawPath = pair ? rubyValue(pair[0])! : rubyValue(a.get('0'));
    const toRaw = a.get('to')?.trim();
    const to = pair ? rubyValue(pair[1]) : toRaw && (stringValue(toRaw) ?? toRaw);
    const verbs =
      name === 'match'
        ? rubyList(a.get('via')).map((v) => (v === 'all' ? 'ANY' : v.toUpperCase()))
        : [name.toUpperCase()];
    if (!rawPath || verbs.length === 0) {
      this.unresolved(`${name} ${[...a.values()].join(', ')}`, '경로나 via가 없습니다');
      return;
    }
    const mode = rubyValue(a.get('on')) ?? f.mode;
    const segment = rawPath.replace(/^\//, '');
    const action = rubyValue(a.get('action')) ?? segment.split('/').pop()!.replace(/\W.*$/, '');
    const as = rubyValue(a.get('as'));
    let path: string;
    let routeName: string | undefined;
    const res = f.res;
    if (res && mode === 'member') {
      path = joinUrl(res.memberPath, segment);
      routeName = joinName(as ?? action, res.memberName);
    } else if (res && mode === 'collection') {
      path = joinUrl(res.collectionPath, segment);
      routeName = joinName(as ?? action, res.collectionName);
    } else if (res && mode === 'new') {
      path = joinUrl(res.collectionPath, 'new', segment);
      routeName = joinName(as ?? action, 'new', res.memberName);
    } else if (res) {
      path = joinUrl(res.nestedPath, segment);
      routeName = joinName(res.memberName, as ?? action);
    } else {
      path = joinUrl(f.path, segment);
      const staticPath = !/[:*(]/.test(segment);
      routeName = as ? joinName(f.as, as) : undefined;
      if (!as && staticPath) routeName = joinName(f.as, segment.replace(/\W+/g, '_'));
    }
    let controller = rubyValue(a.get('controller'));
    let act = action;
    if (!to && !controller && !res && !f.controller) {
      const parts = segment.split('/');
      if (parts.length < 2 || /[:*(]/.test(segment)) {
        this.unresolved(`${name} ${a.get('0')}`, '컨트롤러를 정할 수 없습니다');
        return;
      }
      act = parts.pop()!;
      controller = parts.join('/');
    }
    const handler = this.handler(f, to, controller, rubyValue(a.get('action')) ?? act);
    this.add(f, verbs, path, handler, routeName, a.get('constraints'));
  }

  private add(
    f: RailsFrame,
    verbs: string[],
    path: string,
    handler: string,
    name: string | undefined,
    constraint?: string,
  ): void {
    const constraints = constraint ? [...f.constraints, constraint] : f.constraints;
    for (const verb of verbs) {
      this.model.entries.push({
        kind: 'route',
        app: this.app,
        verb,
        path,
        handler,
        name: name || undefined,
        attrs: {
          constraints: constraints.length > 0 ? constraints : undefined,
          condition: f.condition,
        },
        file: this.file,
      });
    }
  }

  private resource(
    name: string,
    a: Map<string, string>,
    f: RailsFrame,
    kids: DslNode[],
    singular: boolean,
  ): void {
    const as = rubyValue(a.get('as')) ?? name;
    const param = rubyValue(a.get('param')) ?? 'id';
    const base = f.res ? f.res.nestedPath : f.path;
    const prefix = f.res ? f.res.memberName : f.as;
    const collectionPath = joinUrl(base, rubyValue(a.get('path')) ?? name);
    const uncountable = this.uncountable.has(as);
    const memberWord = singular || uncountable ? as : singularize(as);
    const res: RailsResource = {
      controller: joinModule(
        f.module,
        rubyValue(a.get('module')),
        rubyValue(a.get('controller')) ?? (singular ? pluralize(name) : name),
      ),
      collectionPath,
      memberPath: singular ? collectionPath : joinUrl(collectionPath, `:${param}`),
      nestedPath: singular
        ? collectionPath
        : joinUrl(collectionPath, `:${singularize(name)}_${param}`),
      collectionName: joinName(prefix, uncountable && !singular ? `${as}_index` : as),
      memberName: joinName(prefix, memberWord),
    };
    const inner: RailsFrame = { ...f, res, mode: undefined };
    this.run(kids, inner);
    for (const c of rubyList(a.get('concerns'))) this.run(this.concerns.get(c) ?? [], inner);
    const only = a.has('only') ? new Set(rubyList(a.get('only'))) : undefined;
    const except = new Set(rubyList(a.get('except')));
    const wanted = (singular ? RESOURCE_ACTIONS : RESOURCES_ACTIONS).filter(
      (act) =>
        (!only || only.has(act)) &&
        !except.has(act) &&
        !(this.apiOnly && (act === 'new' || act === 'edit')),
    );
    const h = (act: string) => `${res.controller}#${act}`;
    const plain: RailsFrame = { ...f, res: undefined };
    const routes: Record<string, () => void> = {
      index: () => this.add(plain, ['GET'], collectionPath, h('index'), res.collectionName),
      create: () => this.add(plain, ['POST'], collectionPath, h('create'), undefined),
      new: () =>
        this.add(plain, ['GET'], joinUrl(collectionPath, 'new'), h('new'), `new_${res.memberName}`),
      edit: () =>
        this.add(
          plain,
          ['GET'],
          joinUrl(res.memberPath, 'edit'),
          h('edit'),
          `edit_${res.memberName}`,
        ),
      show: () => this.add(plain, ['GET'], res.memberPath, h('show'), res.memberName),
      update: () => this.add(plain, ['PATCH', 'PUT'], res.memberPath, h('update'), undefined),
      destroy: () => this.add(plain, ['DELETE'], res.memberPath, h('destroy'), undefined),
    };
    for (const act of wanted) routes[act]!();
  }

  private mount(a: Map<string, string>, f: RailsFrame): void {
    const pair = rocket(a.get('0'));
    const app = pair ? pair[0] : a.get('0')?.trim();
    const at = pair ? rubyValue(pair[1]) : rubyValue(a.get('at'));
    if (!app || !at) {
      this.unresolved(`mount ${[...a.values()].join(', ')}`, '마운트 경로가 없습니다');
      return;
    }
    const derived = /^[A-Z][\w:]*$/.test(app)
      ? snakeCase(app.replace(/::/g, '_')).replace(/__/g, '_')
      : undefined;
    this.model.entries.push({
      kind: 'mount',
      app: this.app,
      path: joinUrl(f.path, at),
      handler: `mount ${app}`,
      name: joinName(f.as, rubyValue(a.get('as')) ?? derived) || undefined,
      attrs: { condition: f.condition },
      file: this.file,
    });
  }
}

function railsRoutes(ctx: ExtractorContext): RouteModel {
  const model = emptyRoutes();
  const chosen =
    optionStrings(ctx, 'routes') ?? ctx.files.filter((f) => /(^|\/)config\/routes\.rb$/.test(f));
  for (const file of chosen) {
    const dir = dirnameOf(dirnameOf(file));
    const app = appOf(dir);
    const under = (p: string) => (app ? `${app}/${p}` : p);
    const application = ctx.source.readFile(under('config/application.rb')) ?? '';
    const inflectionsPath =
      optionStrings(ctx, 'inflections')?.[0] ?? under('config/initializers/inflections.rb');
    const inflections = ctx.source.readFile(inflectionsPath) ?? '';
    const uncountable = new Set(
      [...inflections.matchAll(/\buncountable\s*\(?\s*([^\n)]*)/g)].flatMap((m) =>
        splitTopLevel(m[1]!).flatMap((x) => rubyList(x)),
      ),
    );
    const runner = new RailsRoutes(
      ctx,
      model,
      app,
      file,
      /config\.api_only\s*=\s*true/.test(application),
      uncountable,
    );
    runner.run(dslTree(readRequired(ctx, file, 'Rails 라우트')), { path: '/', constraints: [] });
  }
  return model;
}

export const railsRoutesExtractor = routesKind({
  id: 'rails-routes',
  description: 'Rails config/routes.rb의 라우트별 verb, 경로, 컨트롤러 액션, 이름',
  sources: [
    '**/config/routes.rb',
    '**/config/routes/*.rb',
    '**/config/application.rb',
    '**/config/initializers/inflections.rb',
  ],
  exclude: [...DEFAULT_EXCLUDE, '**/spec/**', '**/vendor/**'],
  version: 1,
  read: railsRoutes,
});

// ── Phoenix ──

interface PhoenixFrame {
  path: string;
  alias?: string;
  as?: string;
  host?: string;
  pipes: string[];
  liveSession?: string;
  condition?: string;
}

const PHOENIX_VERBS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'connect',
  'trace',
]);
const PHOENIX_SKIP = new Set(['use', 'import', 'alias', 'require', 'def', 'defp', 'plug']);
const PHOENIX_RESOURCE_ACTIONS = ['index', 'edit', 'new', 'show', 'create', 'update', 'delete'];

const exValue = rubyValue;

class PhoenixRoutes {
  constructor(
    private readonly model: RouteModel,
    private readonly app: string | undefined,
    private readonly file: string,
  ) {}

  run(nodes: DslNode[], f: PhoenixFrame): void {
    for (const n of nodes) this.node(n, f);
  }

  private unresolved(call: string, reason: string): void {
    this.model.unresolved.push({ app: this.app, file: this.file, call, reason });
  }

  private alias(f: PhoenixFrame, mod: string): string {
    return f.alias ? `${f.alias}.${mod}` : mod;
  }

  private node(n: DslNode, f: PhoenixFrame): void {
    if (n.text.startsWith('@')) return;
    const call = dslCall(n.text);
    const kids = n.children ?? [];
    if (!call) {
      this.unresolved(n.text, '엘릭서 코드라 펼치지 않았습니다');
      return;
    }
    const a = labeledArgs(call.args);
    const name = call.name;
    if (name === 'defmodule') this.run(kids, f);
    else if (PHOENIX_SKIP.has(name)) return;
    else if (name === 'if' || name === 'unless') this.run(kids, { ...f, condition: n.text });
    else if (name === 'pipeline') this.pipeline(exValue(a.get('0'))!, kids);
    else if (name === 'pipe_through') f.pipes.push(...rubyList(a.get('0')));
    else if (name === 'scope') this.scope(a, f, kids);
    else if (PHOENIX_VERBS.has(name) || name === 'match') this.verb(name, a, f);
    else if (name === 'live') this.live(a, f);
    else if (name === 'live_session') this.liveSession(a, f, kids);
    else if (name === 'resources') this.resources(a, f, kids);
    else if (name === 'forward') this.forward(a, f);
    else this.unresolved(n.text, '라우터 DSL 밖의 매크로라 펼치지 않았습니다');
  }

  private pipeline(name: string, kids: DslNode[]): void {
    const plugs = kids.map((k) => k.text.replace(/^plug\s+/, '')).filter(Boolean);
    this.model.groups.push({
      kind: 'pipeline',
      app: this.app,
      name,
      attrs: { plugs },
      file: this.file,
    });
  }

  private scope(a: Map<string, string>, f: PhoenixFrame, kids: DslNode[]): void {
    const positional = [a.get('0'), a.get('1')].filter((x): x is string => x !== undefined);
    const pathArg = positional.find((x) => /^["']/.test(x.trim()));
    const aliasArg = positional.find((x) => /^[A-Z]/.test(x.trim()));
    const path = exValue(a.get('path')) ?? (pathArg ? exValue(pathArg) : undefined);
    const aliasOpt = a.get('alias')?.trim();
    let alias = f.alias;
    if (aliasOpt === 'false') alias = undefined;
    else if (aliasOpt ?? aliasArg) alias = this.alias(f, (aliasOpt ?? aliasArg)!.trim());
    const asOpt = exValue(a.get('as'));
    this.run(kids, {
      ...f,
      path: joinUrl(f.path, path),
      alias,
      as: asOpt === 'false' ? undefined : joinName(f.as, asOpt) || undefined,
      host: exValue(a.get('host')) ?? f.host,
      pipes: [...f.pipes],
    });
  }

  private uses(f: PhoenixFrame): GroupRef[] {
    const refs: GroupRef[] = f.pipes
      .filter((p) => /^[a-z_]\w*$/.test(p))
      .map((p) => ({ kind: 'pipeline', app: this.app, name: p }));
    if (f.liveSession) refs.push({ kind: 'live-session', app: this.app, name: f.liveSession });
    return refs;
  }

  private push(
    f: PhoenixFrame,
    verb: string,
    path: string,
    handler: string,
    name: string | undefined,
  ): void {
    this.model.entries.push({
      kind: 'route',
      app: this.app,
      verb,
      path,
      handler,
      name,
      attrs: {
        pipeThrough: f.pipes.length > 0 ? [...f.pipes] : undefined,
        liveSession: f.liveSession,
        host: f.host,
        condition: f.condition,
      },
      uses: this.uses(f),
      file: this.file,
    });
  }

  private helper(f: PhoenixFrame, a: Map<string, string>, controller: string): string | undefined {
    const as = a.get('as')?.trim();
    if (as === 'false' || a.get('alias')?.trim() === 'false') return undefined;
    const base =
      exValue(as) ?? snakeCase(controller.split('.').pop()!).replace(/_(controller|live)$/, '');
    return joinName(f.as, base);
  }

  private verb(name: string, a: Map<string, string>, f: PhoenixFrame): void {
    const shift = name === 'match' ? 1 : 0;
    const path = exValue(a.get(String(shift)));
    const controller = a.get(String(shift + 1))?.trim();
    const action = exValue(a.get(String(shift + 2)));
    if (!path || !controller || !action || !/^["']/.test(a.get(String(shift))!.trim())) {
      this.unresolved(
        `${name} ${[...a.values()].join(', ')}`,
        '경로가 계산한 값이라 펼치지 않았습니다',
      );
      return;
    }
    const verbs =
      name === 'match'
        ? rubyList(a.get('0')).map((v) => (v === '*' ? 'ANY' : v.toUpperCase()))
        : [name.toUpperCase()];
    for (const verb of verbs) {
      this.push(
        f,
        verb,
        joinUrl(f.path, path),
        `${this.alias(f, controller)} :${action}`,
        this.helper(f, a, controller),
      );
    }
  }

  private live(a: Map<string, string>, f: PhoenixFrame): void {
    const path = exValue(a.get('0'));
    const mod = a.get('1')?.trim();
    if (!path || !mod) {
      this.unresolved(
        `live ${[...a.values()].join(', ')}`,
        '경로가 계산한 값이라 펼치지 않았습니다',
      );
      return;
    }
    const action = exValue(a.get('2'));
    const as = exValue(a.get('as'));
    this.push(
      f,
      'GET',
      joinUrl(f.path, path),
      `live ${this.alias(f, mod)}${action ? ` :${action}` : ''}`,
      as ? joinName(f.as, as) : undefined,
    );
  }

  private liveSession(a: Map<string, string>, f: PhoenixFrame, kids: DslNode[]): void {
    const name = exValue(a.get('0'))!;
    const options = [...a.entries()]
      .filter(([k]) => k !== '0')
      .map(([k, v]) => `${k}: ${v.trim()}`);
    this.model.groups.push({
      kind: 'live-session',
      app: this.app,
      name,
      attrs: { options: options.length > 0 ? options : undefined },
      file: this.file,
    });
    this.run(kids, { ...f, liveSession: name, pipes: [...f.pipes] });
  }

  private resources(a: Map<string, string>, f: PhoenixFrame, kids: DslNode[]): void {
    const path = exValue(a.get('0'));
    const controller = a.get('1')?.trim();
    if (!path || !controller) {
      this.unresolved(
        `resources ${[...a.values()].join(', ')}`,
        '경로가 계산한 값이라 펼치지 않았습니다',
      );
      return;
    }
    const singleton = a.get('singleton')?.trim() === 'true';
    const param = exValue(a.get('param')) ?? 'id';
    const resourceName = exValue(a.get('name')) ?? singularize(path.split('/').pop()!);
    const helperBase = exValue(a.get('as')) ?? resourceName;
    const collection = joinUrl(f.path, path);
    const member = singleton ? collection : joinUrl(collection, `:${param}`);
    const only = a.has('only') ? new Set(rubyList(a.get('only'))) : undefined;
    const except = new Set(rubyList(a.get('except')));
    const handler = (act: string) => `${this.alias(f, controller)} :${act}`;
    const name = joinName(f.as, helperBase);
    const routes: Record<string, [string, string][]> = {
      index: [['GET', collection]],
      edit: [['GET', joinUrl(member, 'edit')]],
      new: [['GET', joinUrl(collection, 'new')]],
      show: [['GET', member]],
      create: [['POST', collection]],
      update: [
        ['PATCH', member],
        ['PUT', member],
      ],
      delete: [['DELETE', member]],
    };
    for (const act of PHOENIX_RESOURCE_ACTIONS) {
      if ((only && !only.has(act)) || except.has(act) || (singleton && act === 'index')) continue;
      for (const [verb, p] of routes[act]!) this.push(f, verb, p, handler(act), name);
    }
    const nested = singleton ? collection : joinUrl(collection, `:${resourceName}_${param}`);
    this.run(kids, { ...f, path: nested, as: name, pipes: [...f.pipes] });
  }

  private forward(a: Map<string, string>, f: PhoenixFrame): void {
    const path = exValue(a.get('0'));
    const plug = a.get('1')?.trim();
    if (!path || !plug) {
      this.unresolved(
        `forward ${[...a.values()].join(', ')}`,
        '경로가 계산한 값이라 펼치지 않았습니다',
      );
      return;
    }
    this.model.entries.push({
      kind: 'forward',
      app: this.app,
      path: joinUrl(f.path, path),
      handler: `forward ${plug}`,
      attrs: { pipeThrough: f.pipes.length > 0 ? [...f.pipes] : undefined, condition: f.condition },
      uses: this.uses(f),
      file: this.file,
    });
  }
}

function phoenixRoutes(ctx: ExtractorContext): RouteModel {
  const model = emptyRoutes();
  const chosen = optionStrings(ctx, 'router') ?? ctx.files;
  for (const file of chosen) {
    const text = readRequired(ctx, file, 'Phoenix 라우터');
    if (!/Phoenix\.Router\b|,\s*:router\b/.test(text)) continue;
    const libAt = file.lastIndexOf('lib/');
    const app = appOf(libAt <= 0 ? '' : file.slice(0, libAt - 1));
    new PhoenixRoutes(model, app, file).run(dslTree(text), { path: '/', pipes: [] });
  }
  return model;
}

export const phoenixRoutesExtractor = routesKind({
  id: 'phoenix-routes',
  description: 'Phoenix 라우터의 라우트별 verb, 경로, 컨트롤러나 LiveView 액션과 파이프라인',
  sources: ['**/lib/**/router.ex'],
  exclude: [...DEFAULT_EXCLUDE, '**/deps/**', '**/_build/**'],
  version: 1,
  read: phoenixRoutes,
});
