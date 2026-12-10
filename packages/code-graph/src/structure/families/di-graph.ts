import { posix } from 'node:path';
import type { ExtractorContext } from '../extractor.js';
import { DEFAULT_EXCLUDE, dirnameOf } from '../extractors/shared.js';
import { arrayItems, bracketBody, labeledArgs, stringValue, stripCComments } from './parsers.js';
import {
  angleBody,
  type DiDependency,
  diKind,
  type DiModel,
  emptyDi,
  genericParts,
  type Lifetime,
  splitParams,
  typeText,
} from './di-model.js';
import { springDiExtractor } from './di-spring.js';

const SNAPSHOT = 'snapshot';

// ── NestJS ──

const NEST_LIFETIMES: Record<string, Lifetime> = {
  DEFAULT: 'singleton',
  REQUEST: 'scoped',
  TRANSIENT: 'transient',
};
/** 토큰을 바꾸지 않는 파라미터 데코레이터 */
const NEST_PLAIN_PARAM_DECORATORS = new Set(['Optional', 'Self', 'SkipSelf', 'Host']);

interface TsFile {
  path: string;
  text: string;
  imports: Map<string, string>;
}

interface NestToken {
  token: string;
  tokenKind: 'class' | 'string' | 'constant' | 'custom';
}

interface NestProvider extends NestToken {
  kind: 'class' | 'value' | 'factory' | 'alias';
  role: 'provider' | 'controller';
  impl?: string;
  factory?: string;
  inject: string[];
  existing?: NestToken;
  scope?: string;
}

interface NestModule {
  name: string;
  file: TsFile;
  providers: Map<string, NestProvider>;
  imports: string[];
  exports: string[];
  global: boolean;
}

interface NestParam {
  parameter: string;
  token: NestToken;
  injection: 'constructor' | 'property';
  optional?: boolean;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
const CLASS_DECL = /(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/g;

/** `forwardRef(() => X)`, `X.forRoot(...)`, `X`에서 이름. 못 읽으면 undefined */
function nestRef(item: string): string | undefined {
  const t = item.trim();
  const fwd = /^forwardRef\(\s*\(\)\s*=>\s*(\w+)\s*\)$/.exec(t);
  if (fwd) return fwd[1];
  const dyn = /^(\w+)\s*\.\s*\w+\s*\(/.exec(t);
  if (dyn) return dyn[1];
  return IDENT.test(t) ? t : undefined;
}

class NestReader {
  private readonly files = new Map<string, TsFile | undefined>();
  private readonly classes = new Map<string, TsFile[]>();
  readonly modules = new Map<string, NestModule>();
  readonly model = emptyDi();

  constructor(private readonly ctx: ExtractorContext) {}

  load(path: string): TsFile | undefined {
    if (this.files.has(path)) return this.files.get(path);
    const raw = this.ctx.source.readFile(path);
    const file = raw === undefined ? undefined : this.parse(path, stripCComments(raw));
    this.files.set(path, file);
    return file;
  }

  private parse(path: string, text: string): TsFile {
    const imports = new Map<string, string>();
    for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = this.resolveImport(path, m[2]!);
      if (!target) continue;
      for (const spec of m[1]!.split(',')) {
        const local = spec
          .trim()
          .split(/\s+as\s+/)
          .pop()
          ?.trim();
        if (local) imports.set(local, target);
      }
    }
    const file = { path, text, imports };
    for (const m of text.matchAll(CLASS_DECL)) {
      const list = this.classes.get(m[1]!) ?? [];
      list.push(file);
      this.classes.set(m[1]!, list);
    }
    return file;
  }

  private resolveImport(from: string, spec: string): string | undefined {
    if (!spec.startsWith('.')) return undefined;
    const base = posix.normalize(posix.join(dirnameOf(from), spec)).replace(/\.js$/, '');
    for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
      if (this.ctx.source.readFile(candidate) !== undefined) return candidate;
    }
    return undefined;
  }

  /** 클래스가 선언된 파일. import를 먼저 따라가고 없으면 이름이 하나뿐일 때만 쓴다 */
  findClass(name: string, from?: TsFile): TsFile | undefined {
    if (from && new RegExp(`\\bclass\\s+${name}\\b`).test(from.text)) return from;
    const via = from?.imports.get(name);
    const viaFile = via ? this.load(via) : undefined;
    if (viaFile && new RegExp(`\\bclass\\s+${name}\\b`).test(viaFile.text)) return viaFile;
    const all = this.classes.get(name);
    return all?.length === 1 ? all[0] : undefined;
  }

  tokenOf(v: string, from: TsFile): NestToken {
    const s = stringValue(v);
    if (s !== undefined) return { token: s, tokenKind: 'string' };
    const ref = nestRef(v) ?? v.trim();
    return { token: ref, tokenKind: this.findClass(ref, from) ? 'class' : 'constant' };
  }

  readModules(file: TsFile): void {
    for (const m of file.text.matchAll(/@Module\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const cls = /\bclass\s+(\w+)/.exec(file.text.slice(open));
      if (!cls) continue;
      const name = cls[1]!;
      const meta = bracketBody(file.text, open).trim();
      const head = file.text.slice(Math.max(0, m.index - 200), m.index);
      const between = file.text.slice(open, open + cls.index);
      const mod: NestModule = {
        name,
        file,
        providers: new Map(),
        imports: [],
        exports: [],
        global: /@Global\s*\(\s*\)\s*$/.test(head) || /@Global\s*\(\s*\)/.test(between),
      };
      this.modules.set(name, mod);
      if (meta && !meta.startsWith('{')) {
        this.unresolved(file, `@Module(${meta})`, '모듈 메타데이터가 객체 리터럴이 아닙니다');
        continue;
      }
      const props = labeledArgs(meta ? bracketBody(meta, 0) : '');
      for (const item of arrayItems(props.get('imports'))) {
        const ref = nestRef(item);
        if (ref) mod.imports.push(ref);
        else this.unresolved(file, `${name} imports ${item}`, '정적으로 못 읽는 import입니다');
      }
      for (const item of arrayItems(props.get('exports'))) {
        mod.exports.push(this.tokenOf(item, file).token);
      }
      for (const [key, role] of [
        ['controllers', 'controller'],
        ['providers', 'provider'],
      ] as const) {
        for (const item of arrayItems(props.get(key))) {
          const p = this.provider(item, role, file);
          if (p) mod.providers.set(p.token, p);
          else this.unresolved(file, `${name} ${key} ${item}`, '정적으로 못 읽는 provider입니다');
        }
      }
    }
  }

  private provider(
    item: string,
    role: NestProvider['role'],
    file: TsFile,
  ): NestProvider | undefined {
    const t = item.trim();
    if (IDENT.test(t))
      return { ...this.tokenOf(t, file), kind: 'class', role, impl: t, inject: [] };
    if (!t.startsWith('{')) return undefined;
    const props = labeledArgs(bracketBody(t, 0));
    const provide = props.get('provide');
    if (!provide) return undefined;
    const base = { ...this.tokenOf(provide, file), role, inject: [] as string[] };
    const scope = /Scope\.(\w+)/.exec(props.get('scope') ?? '')?.[1];
    const useClass = props.get('useClass');
    if (useClass)
      return { ...base, kind: 'class', impl: nestRef(useClass) ?? useClass.trim(), scope };
    const useExisting = props.get('useExisting');
    if (useExisting) return { ...base, kind: 'alias', existing: this.tokenOf(useExisting, file) };
    const useFactory = props.get('useFactory');
    if (useFactory) {
      const named = nestRef(useFactory);
      return {
        ...base,
        kind: 'factory',
        factory: named ?? `${base.token} factory`,
        inject: arrayItems(props.get('inject')),
        scope,
      };
    }
    const useValue = props.get('useValue');
    if (useValue !== undefined) {
      return { ...base, kind: 'value', impl: /^new\s+(\w+)/.exec(useValue.trim())?.[1] };
    }
    return undefined;
  }

  /** 클래스의 `@Injectable` 수명과 주입받는 것들. 생성자가 없으면 부모 클래스 생성자를 쓴다 */
  classInfo(name: string, from: TsFile, depth = 0): { scope?: string; params: NestParam[] } {
    const file = this.findClass(name, from);
    if (!file || depth > 5) return { params: [] };
    const decl = new RegExp(`\\bclass\\s+${name}\\b[^{]*\\{`).exec(file.text);
    if (!decl) return { params: [] };
    const before = file.text.slice(0, decl.index);
    const cut = Math.max(before.lastIndexOf('\n}\n'), before.lastIndexOf(';\n'));
    const decorators = before.slice(cut + 1);
    const scope = /@Injectable\s*\(\s*\{[^}]*\bscope\s*:\s*Scope\.(\w+)/.exec(decorators)?.[1];
    const body = bracketBody(file.text, decl.index + decl[0].length - 1);
    const ctor = /\bconstructor\s*\(/.exec(body);
    const params: NestParam[] = [];
    let rest = body;
    if (ctor) {
      const argsText = bracketBody(body, ctor.index + ctor[0].length - 1);
      rest = body.replace(argsText, '');
      for (const p of splitParams(argsText)) {
        const param = this.param(p, file);
        if (param) params.push(param);
      }
    } else {
      const parent = /\bextends\s+(\w+)/.exec(decl[0])?.[1];
      if (parent) params.push(...this.classInfo(parent, file, depth + 1).params);
    }
    const prop =
      /@Inject\s*\(([^)]*)\)\s*(?:@(\w+)\([^)]*\)\s*)*(?:(?:private|protected|public|readonly)\s+)*(\w+)([?!]?)\s*:/g;
    for (const m of rest.matchAll(prop)) {
      params.push({
        parameter: m[3]!,
        token: this.tokenOf(m[1]!, file),
        injection: 'property',
        optional: m[4] === '?' || /@Optional\s*\(/.test(m[0]) ? true : undefined,
      });
    }
    return { scope, params };
  }

  private param(p: string, file: TsFile): NestParam | undefined {
    const decorators = [...p.matchAll(/@(\w+)\s*\(([^)]*)\)/g)];
    const rest = p.replace(/@\w+\s*\([^)]*\)/g, '').trim();
    const m =
      /^(?:(?:private|protected|public|readonly|override)\s+)*(\w+)(\?)?\s*:\s*([^=]+?)\s*(?:=.*)?$/.exec(
        rest,
      );
    if (!m) return undefined;
    const optional = m[2] === '?' || decorators.some((d) => d[1] === 'Optional') ? true : undefined;
    const inject = decorators.find((d) => d[1] === 'Inject');
    const custom = decorators.find(
      (d) => d[1] !== 'Inject' && !NEST_PLAIN_PARAM_DECORATORS.has(d[1]!),
    );
    let token: NestToken;
    if (inject) token = this.tokenOf(inject[2]!, file);
    else if (custom) token = { token: `${custom[1]}(${custom[2]!.trim()})`, tokenKind: 'custom' };
    else token = this.tokenOf(genericParts(typeText(m[3]!)).base, file);
    return { parameter: m[1]!, token, injection: 'constructor', optional };
  }

  /** 모듈에서 보이는 토큰을 주는 모듈. Nest처럼 자기 provider, imports의 exports, 전역 모듈 순으로 찾는다 */
  resolve(moduleName: string, token: string): string | undefined {
    const mod = this.modules.get(moduleName);
    if (!mod) return undefined;
    if (mod.providers.has(token)) return moduleName;
    for (const imp of mod.imports) {
      const hit = this.exported(imp, token, new Set());
      if (hit) return hit;
    }
    for (const g of this.modules.values()) {
      if (!g.global || g.name === moduleName) continue;
      const hit = this.exported(g.name, token, new Set());
      if (hit) return hit;
    }
    return undefined;
  }

  private exported(moduleName: string, token: string, seen: Set<string>): string | undefined {
    const mod = this.modules.get(moduleName);
    if (!mod || seen.has(moduleName)) return undefined;
    seen.add(moduleName);
    if (mod.exports.includes(token)) {
      if (mod.providers.has(token)) return moduleName;
      for (const imp of mod.imports) {
        const hit = this.exported(imp, token, seen);
        if (hit) return hit;
      }
    }
    for (const e of mod.exports) {
      if (!mod.imports.includes(e)) continue;
      const hit = this.exported(e, token, seen);
      if (hit) return hit;
    }
    return undefined;
  }

  target(moduleName: string, token: string): string[] {
    const owner = this.resolve(moduleName, token);
    return owner ? [owner, token] : [token];
  }

  unresolved(file: TsFile, call: string, reason: string): void {
    this.model.unresolved.push({ file: file.path, call: call.replace(/\s+/g, ' '), reason });
  }
}

function nestDi(ctx: ExtractorContext): DiModel {
  const reader = new NestReader(ctx);
  const files = ctx.files.map((f) => reader.load(f)).filter((f): f is TsFile => f !== undefined);
  for (const f of files) if (f.text.includes('@Module')) reader.readModules(f);
  const { model } = reader;
  const lifetimes = new Map<string, { lifetime: Lifetime; deps: string[][] }>();
  for (const mod of reader.modules.values()) {
    model.modules.push({
      name: mod.name,
      imports: mod.imports,
      provides: [...mod.providers.keys()].map((t) => [mod.name, t]),
      attrs: { global: mod.global || undefined },
      file: mod.file.path,
    });
    for (const p of mod.providers.values()) {
      const keys = [mod.name, p.token];
      model.services.push({
        keys,
        name: p.token,
        attrs: {
          type: p.tokenKind === 'class' ? p.token : undefined,
          token: p.token,
          tokenKind: p.tokenKind,
          module: mod.name,
          exported: mod.exports.includes(p.token) || undefined,
        },
        file: mod.file.path,
      });
      const info = p.kind === 'class' && p.impl ? reader.classInfo(p.impl, mod.file) : undefined;
      const scope = p.scope ?? info?.scope ?? 'DEFAULT';
      const deps: DiDependency[] = (info?.params ?? []).map((q) => ({
        target: reader.target(mod.name, q.token.token),
        injection: q.injection,
        parameter: q.parameter,
        token: q.token.token,
        optional: q.optional,
      }));
      p.inject.forEach((item, index) => {
        const isObject = item.trim().startsWith('{');
        const raw = isObject ? labeledArgs(bracketBody(item.trim(), 0)) : undefined;
        const tok = reader.tokenOf(raw?.get('token') ?? item, mod.file);
        deps.push({
          target: reader.target(mod.name, tok.token),
          injection: 'factory',
          parameter: String(index),
          token: tok.token,
          optional: raw?.get('optional')?.trim() === 'true' || undefined,
        });
      });
      const implKeys = p.kind === 'alias' || (p.kind === 'value' && !p.impl) ? undefined : keys;
      if (implKeys) {
        model.implementations.push({
          keys: implKeys,
          name: p.factory ?? p.impl ?? p.token,
          type: p.kind === 'factory' ? undefined : p.impl,
          factory: p.factory,
          deps,
          file: mod.file.path,
        });
      }
      model.registrations.push({
        keys,
        service: keys,
        registrationKind: p.kind,
        lifetime: NEST_LIFETIMES[scope],
        scope,
        implementation: implKeys,
        aliasOf: p.existing ? reader.target(mod.name, p.existing.token) : undefined,
        attrs: { role: p.role === 'controller' ? 'controller' : undefined },
        file: mod.file.path,
      });
      lifetimes.set(keys.join('#'), {
        lifetime: NEST_LIFETIMES[scope] ?? 'singleton',
        deps: deps.map((d) => d.target),
      });
    }
  }
  bubbleRequestScope(model, lifetimes);
  return model;
}

/**
 * Nest는 REQUEST 수명 provider를 주입받는 기본 수명 provider도 요청마다 만든다.
 * 그렇게 바뀐 등록에는 적힌 수명을 declaredLifetime으로 남긴다
 */
function bubbleRequestScope(
  model: DiModel,
  lifetimes: Map<string, { lifetime: Lifetime; deps: string[][] }>,
): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of model.registrations) {
      const entry = lifetimes.get(r.keys.join('#'));
      if (!entry || entry.lifetime !== 'singleton') continue;
      const scopedDep = entry.deps.some((d) => lifetimes.get(d.join('#'))?.lifetime === 'scoped');
      if (!scopedDep) continue;
      entry.lifetime = 'scoped';
      r.declaredLifetime = r.lifetime;
      r.lifetime = 'scoped';
      changed = true;
    }
  }
}

export const nestjsDiExtractor = diKind({
  id: 'nestjs-di',
  description: 'NestJS 모듈과 provider, 모듈 imports를 따라 찾은 주입 관계(정적 추정)',
  // provider 파일 관례. 모듈이 import로 가리키는 다른 파일도 따라가 읽는다
  sources: [
    '**/*.module.ts',
    '**/*.{service,controller,provider,providers,repository,guard,resolver,gateway,factory,strategy,interceptor}.ts',
  ],
  exclude: [...DEFAULT_EXCLUDE, '**/test/**', '**/*.spec.ts'],
  version: 1,
  snapshotOption: SNAPSHOT,
  read: nestDi,
});

// ── .NET ──

const DOTNET_LIFETIMES: Record<string, Lifetime> = {
  Singleton: 'singleton',
  Scoped: 'scoped',
  Transient: 'transient',
};
const DOTNET_CALL =
  /\.\s*(?:(TryAdd|Add)(Keyed)?(Singleton|Scoped|Transient)|(AddDbContext|AddDbContextPool|AddHttpClient|AddHostedService))\b/g;
const DOTNET_OTHER_ADD = /\b(\w*[sS]ervices)\s*\.\s*(Add\w+)\s*(?=[<(])/g;
const DOTNET_KNOWN_ADD =
  /^(?:TryAdd|Add)(?:Keyed)?(?:Singleton|Scoped|Transient)$|^Add(?:DbContext|DbContextPool|HttpClient|HostedService)$/;
const DOTNET_COLLECTIONS = new Set([
  'IEnumerable',
  'IList',
  'IReadOnlyList',
  'IReadOnlyCollection',
  'ICollection',
]);

interface DotnetCall {
  service: string;
  key?: string;
  kind: 'class' | 'value' | 'factory';
  impl?: string;
  lifetime: Lifetime;
  method: string;
  tryAdd?: boolean;
  file: string;
}

const isLambda = (arg: string) => /^(?:static\s+)?(?:\([^)]*\)|\w+)\s*=>/.test(arg.trim());
const typeofArg = (arg: string) => /^typeof\s*\((.+)\)$/.exec(arg.trim())?.[1];
const newType = (arg: string) => /^new\s+([\w.<>,\s]+?)\s*[({]/.exec(arg.trim())?.[1];
const shortType = (t: string) => typeText(t).replace(/^global::/, '');

function dotnetCall(text: string, m: RegExpMatchArray, file: string): DotnetCall | undefined {
  let p = m.index! + m[0].length;
  while (text[p] === ' ') p++;
  let generics: string[] = [];
  if (text[p] === '<') {
    const angle = angleBody(text, p);
    if (!angle) return undefined;
    generics = splitParams(angle.body).map(shortType);
    p = angle.end + 1;
  }
  while (/\s/.test(text[p] ?? '')) p++;
  if (text[p] !== '(') return undefined;
  const args = splitParams(bracketBody(text, p));
  const method = m[0].replace(/^\.\s*/, '');
  if (m[4]) {
    const [service, impl] = generics;
    if (!service) return undefined;
    if (m[4] === 'AddHostedService') {
      return {
        service: 'IHostedService',
        kind: 'class',
        impl: service,
        lifetime: 'singleton',
        method,
        file,
      };
    }
    const lifetime = m[4] === 'AddHttpClient' ? 'transient' : 'scoped';
    return { service, kind: 'class', impl: impl ?? service, lifetime, method, file };
  }
  const lifetime = DOTNET_LIFETIMES[m[3]!]!;
  const key = m[2] ? args.shift() : undefined;
  const base = {
    key: key === undefined ? undefined : (stringValue(key) ?? key.trim()),
    lifetime,
    method,
    tryAdd: m[1] === 'TryAdd' || undefined,
    file,
  };
  const [first, second] = generics.length > 0 ? generics : args.map((a) => typeofArg(a) ?? '');
  const rest = generics.length > 0 ? args : args.filter((a) => !typeofArg(a));
  if (generics.length === 0 && !first) {
    const created = args[0] ? newType(args[0]) : undefined;
    return created
      ? { ...base, service: shortType(created), kind: 'value', impl: shortType(created) }
      : undefined;
  }
  const service = shortType(first!);
  const extra = rest[0];
  if (extra && isLambda(extra)) return { ...base, service, kind: 'factory' };
  if (extra) {
    const created = newType(extra);
    return { ...base, service, kind: 'value', impl: created ? shortType(created) : undefined };
  }
  return { ...base, service, kind: 'class', impl: second ? shortType(second) : service };
}

interface DotnetCtorParam {
  name: string;
  type: string;
  key?: string;
  optional?: boolean;
}

/** 클래스 이름(제네릭 인자 뺀 것)마다 공개 생성자 중 파라미터가 가장 많은 것 */
function dotnetConstructors(
  texts: readonly (readonly [string, string])[],
): Map<string, { file: string; params: DotnetCtorParam[] }> {
  const out = new Map<string, { file: string; params: DotnetCtorParam[] }>();
  const decl = /\b(?:class|record(?:\s+class)?)\s+(\w+)\s*(<[^>{(]*>)?\s*(\()?/g;
  for (const [file, text] of texts) {
    for (const m of text.matchAll(decl)) {
      const name = m[1]!;
      const lists: string[] = [];
      let after = m.index + m[0].length;
      if (m[3]) {
        const primary = bracketBody(text, after - 1);
        lists.push(primary);
        after += primary.length;
      }
      const brace = text.indexOf('{', after);
      const semi = text.indexOf(';', after);
      if (brace !== -1 && (semi === -1 || brace < semi)) {
        const body = bracketBody(text, brace);
        const ctor = new RegExp(`(?:public|internal|protected\\s+internal)\\s+${name}\\s*\\(`, 'g');
        for (const c of body.matchAll(ctor))
          lists.push(bracketBody(body, c.index + c[0].length - 1));
      }
      if (lists.length === 0 || out.has(name)) continue;
      const params = lists
        .map((l) =>
          splitParams(l)
            .map(dotnetParam)
            .filter((p): p is DotnetCtorParam => p !== undefined),
        )
        .sort((a, b) => b.length - a.length)[0]!;
      out.set(name, { file, params });
    }
  }
  return out;
}

function dotnetParam(p: string): DotnetCtorParam | undefined {
  const key = /\[\s*FromKeyedServices\s*\(([^)]*)\)\s*\]/.exec(p)?.[1];
  const rest = p.replace(/\[[^\]]*\]/g, '').trim();
  const m = /^(?:(?:this|in|ref|params)\s+)?(.+?)\s+(@?\w+)\s*(?:=\s*(.+))?$/.exec(rest);
  if (!m) return undefined;
  return {
    name: m[2]!,
    type: shortType(m[1]!),
    key: key === undefined ? undefined : (stringValue(key) ?? key.trim()),
    optional: m[3] !== undefined || m[1]!.trim().endsWith('?') ? true : undefined,
  };
}

function dotnetDi(ctx: ExtractorContext): DiModel {
  const model = emptyDi();
  const texts = ctx.files
    .map((f) => [f, stripCComments(ctx.source.readFile(f) ?? '')] as const)
    .filter(([, t]) => t.length > 0);
  // 레포 안 확장 메서드는 본문의 등록을 직접 읽으므로 unresolved로 안 남긴다
  const ownExtensions = new Set(
    texts.flatMap(([, t]) =>
      [...t.matchAll(/\bstatic\s+[\w.<>]+\s+(Add\w+)\s*\(\s*this\s+IServiceCollection\b/g)].map(
        (m) => m[1]!,
      ),
    ),
  );
  const calls: DotnetCall[] = [];
  for (const [file, text] of texts) {
    for (const m of text.matchAll(DOTNET_CALL)) {
      const call = dotnetCall(text, m, file);
      if (call) calls.push(call);
      else
        model.unresolved.push({
          file,
          call: m[0].replace(/^\.\s*/, ''),
          reason: '인자를 정적으로 못 읽었습니다',
        });
    }
    for (const m of text.matchAll(DOTNET_OTHER_ADD)) {
      if (DOTNET_KNOWN_ADD.test(m[2]!) || ownExtensions.has(m[2]!)) continue;
      model.unresolved.push({
        file,
        call: `${m[1]}.${m[2]}`,
        reason: '레포 밖 확장 메서드라 무엇을 등록하는지 안 보입니다',
      });
    }
  }
  const ctors = dotnetConstructors(texts);
  const serviceKey = (type: string, key?: string) => (key === undefined ? [type] : [type, key]);
  const registered = new Set(calls.map((c) => serviceKey(c.service, c.key).join('#')));
  const resolveTarget = (type: string, key?: string): string[] => {
    const exact = serviceKey(type, key);
    if (registered.has(exact.join('#'))) return exact;
    const { base, args } = genericParts(type);
    const open = `${base}<${','.repeat(Math.max(0, args.length - 1))}>`;
    return args.length > 0 && registered.has(serviceKey(open, key).join('#'))
      ? serviceKey(open, key)
      : exact;
  };
  const ordinals = new Map<string, number>();
  const implemented = new Set<string>();
  for (const c of calls) {
    const sKeys = serviceKey(c.service, c.key);
    const ordinal = ordinals.get(sKeys.join('#')) ?? 0;
    ordinals.set(sKeys.join('#'), ordinal + 1);
    if (ordinal === 0) {
      model.services.push({
        keys: sKeys,
        name: c.service,
        attrs: { type: c.service, key: c.key },
        file: c.file,
      });
    }
    model.registrations.push({
      keys: [...sKeys, String(ordinal)],
      service: sKeys,
      registrationKind: c.kind,
      lifetime: c.lifetime,
      scope: c.lifetime.charAt(0).toUpperCase() + c.lifetime.slice(1),
      implementation: c.impl ? [c.impl] : undefined,
      attrs: { ordinal, method: c.method, tryAdd: c.tryAdd },
      file: c.file,
    });
    if (!c.impl || implemented.has(c.impl)) continue;
    implemented.add(c.impl);
    const ctor = c.kind === 'class' ? ctors.get(genericParts(c.impl).base) : undefined;
    const deps: DiDependency[] = (ctor?.params ?? []).map((p) => {
      const { base, args } = genericParts(p.type);
      const collection = DOTNET_COLLECTIONS.has(base) && args.length === 1;
      const requested = collection ? args[0]! : p.type;
      return {
        target: resolveTarget(requested, p.key),
        injection: 'constructor',
        parameter: p.name,
        requestedType: p.type,
        optional: p.optional,
        collection: collection || undefined,
      };
    });
    model.implementations.push({
      keys: [c.impl],
      name: c.impl,
      type: c.impl,
      deps,
      file: ctor?.file,
    });
  }
  return model;
}

export const dotnetDiExtractor = diKind({
  id: 'dotnet-di',
  description: '.NET IServiceCollection 등록과 생성자가 요청하는 서비스(정적 추정)',
  sources: ['**/*.cs'],
  exclude: [
    ...DEFAULT_EXCLUDE,
    '**/obj/**',
    '**/bin/**',
    '**/*.Tests/**',
    '**/*.Test/**',
    '**/tests/**',
    '**/test/**',
  ],
  version: 1,
  snapshotOption: SNAPSHOT,
  read: dotnetDi,
});

export { springDiExtractor };

export const diGraphExtractors = [dotnetDiExtractor, nestjsDiExtractor, springDiExtractor];
