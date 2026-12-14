import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import type { ExtractedStructure } from '../types.js';
import { basenameOf, DEFAULT_EXCLUDE, dirnameOf, isRecord } from '../extractors/shared.js';
import {
  defineFamily,
  optionString,
  optionStrings,
  readRequired,
  requireToolchain,
  runTool,
  StructureBuilder,
} from './define.js';
import { bracketDepth, matchBracket, splitTopLevel, stripCComments } from './parsers.js';

/**
 * 공개 API 묶음. 진입점(크레이트, Go 패키지, Swift 모듈, .NET 프로젝트)과 거기서 밖으로 보이는
 * 심볼, 심볼 시그니처를 낸다. 항목은 `api-entry`와 `api-symbol`, 관계는 진입점이 최상위
 * 심볼을 내보내는 `exports`와 타입이 멤버를 품는 `declares`다. 본문은 빼고 시그니처만 담아
 * 구현만 바뀐 건 수정으로 안 나온다. ts-public-api는 PR 1의 항목 종류(ts-entry, ts-export)를 그대로 쓴다
 */
export interface PublicApiModel {
  entries: { name: string; path?: string; language: string }[];
  symbols: PublicSymbol[];
}

export interface PublicSymbol {
  entry: string;
  /** 진입점 안에서 겹치지 않는 이름. 멤버는 `타입.멤버` */
  name: string;
  kind: string;
  signature: string;
  path?: string;
  /** 품고 있는 타입 심볼 이름 */
  parent?: string;
}

function toStructure(model: PublicApiModel): ExtractedStructure {
  const b = new StructureBuilder();
  for (const e of model.entries)
    b.item('api-entry', [e.name], e.name, { language: e.language }, e.path);
  for (const s of model.symbols) {
    b.item(
      'api-symbol',
      [s.entry, s.name],
      `${s.entry}#${s.name}`,
      { kind: s.kind, signature: s.signature },
      s.path,
    );
  }
  for (const s of model.symbols) {
    const id = `api-symbol:${s.entry}#${s.name}`;
    const parentId = s.parent ? `api-symbol:${s.entry}#${s.parent}` : undefined;
    if (parentId && b.has(parentId)) b.relation('declares', parentId, id);
    else b.relation('exports', `api-entry:${s.entry}`, id);
  }
  return b.build();
}

const publicApiKind = defineFamily<PublicApiModel>('public-api', toStructure);

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

// ── Rust (rustdoc JSON) ──

type RustItem = {
  name?: string | null;
  visibility?: unknown;
  span?: { filename?: string } | null;
  inner?: Record<string, unknown>;
};

/** rustdoc JSON 타입 표현을 소스 꼴 글자로 */
export function rustType(t: unknown): string {
  if (t === null || t === undefined) return '()';
  if (!isRecord(t)) return String(t);
  const [kind, v] = Object.entries(t)[0] ?? ['', undefined];
  const val = isRecord(v) ? v : {};
  switch (kind) {
    case 'primitive':
    case 'generic':
      return String(v);
    case 'resolved_path': {
      const name = String(val['path'] ?? val['name'] ?? '');
      const args =
        isRecord(val['args']) && isRecord(val['args']['angle_bracketed'])
          ? val['args']['angle_bracketed']['args']
          : undefined;
      const rendered = Array.isArray(args) ? args.map(rustGenericArg) : [];
      return rendered.length > 0 ? `${name}<${rendered.join(', ')}>` : name;
    }
    case 'borrowed_ref': {
      const life = typeof val['lifetime'] === 'string' ? `${val['lifetime']} ` : '';
      const mut = val['is_mutable'] === true || val['mutable'] === true ? 'mut ' : '';
      return `&${life}${mut}${rustType(val['type'])}`;
    }
    case 'tuple':
      return `(${(Array.isArray(v) ? v : []).map(rustType).join(', ')})`;
    case 'slice':
      return `[${rustType(v)}]`;
    case 'array':
      return `[${rustType(val['type'])}; ${String(val['len'])}]`;
    case 'raw_pointer':
      return `*${val['is_mutable'] === true || val['mutable'] === true ? 'mut' : 'const'} ${rustType(val['type'])}`;
    case 'impl_trait':
      return `impl ${rustBounds(v)}`;
    case 'dyn_trait':
      return `dyn ${(isRecord(v) && Array.isArray(v['traits']) ? v['traits'] : []).map((p) => (isRecord(p) ? rustType({ resolved_path: p['trait'] }) : '')).join(' + ')}`;
    case 'qualified_path':
      return `<${rustType(val['self_type'])} as ${isRecord(val['trait']) ? String(val['trait']['path'] ?? val['trait']['name']) : '_'}>::${String(val['name'])}`;
    default:
      return kind;
  }
}

function rustGenericArg(a: unknown): string {
  if (!isRecord(a)) return String(a);
  return 'type' in a ? rustType(a['type']) : String(a['lifetime'] ?? '_');
}

function rustBounds(bounds: unknown): string {
  return (Array.isArray(bounds) ? bounds : [])
    .map((b) =>
      isRecord(b) && isRecord(b['trait_bound'])
        ? rustType({ resolved_path: b['trait_bound']['trait'] })
        : '',
    )
    .filter(Boolean)
    .join(' + ');
}

function rustGenerics(g: unknown): string {
  const params = isRecord(g) && Array.isArray(g['params']) ? g['params'] : [];
  const names = params
    .map((p) => (isRecord(p) ? String(p['name']) : ''))
    .filter((n) => n && !n.startsWith('impl '));
  return names.length > 0 ? `<${names.join(', ')}>` : '';
}

function rustFnSignature(name: string, f: Record<string, unknown>): string {
  // rustdoc 형식 버전에 따라 시그니처 자리가 sig이거나 decl이다
  const raw = f['sig'] ?? f['decl'];
  const sig = isRecord(raw) ? raw : {};
  const inputs = Array.isArray(sig['inputs']) ? sig['inputs'] : [];
  const params = inputs.map((p) => {
    const [pname, ptype] = Array.isArray(p) ? p : [];
    return pname === 'self'
      ? rustType(ptype).replace(/Self$/, 'self')
      : `${String(pname)}: ${rustType(ptype)}`;
  });
  const header = isRecord(f['header']) ? f['header'] : {};
  const asyncKw = header['is_async'] === true || header['async'] === true ? 'async ' : '';
  const out =
    sig['output'] === null || sig['output'] === undefined ? '' : ` -> ${rustType(sig['output'])}`;
  return `${asyncKw}fn ${name}${rustGenerics(f['generics'])}(${params.join(', ')})${out}`;
}

/** rustdoc JSON 한 크레이트 */
export function rustdocModel(doc: Record<string, unknown>, docPath: string): PublicApiModel {
  const index = isRecord(doc['index']) ? (doc['index'] as Record<string, RustItem>) : {};
  const rootItem = index[String(doc['root'])];
  const crate = rootItem?.name ?? basenameOf(docPath).replace(/\.json$/, '');
  const model: PublicApiModel = {
    entries: [{ name: crate, path: docPath, language: 'rust' }],
    symbols: [],
  };
  const isPublic = (it: RustItem | undefined) => it?.visibility === 'public';
  const kindOf = (it: RustItem) => Object.keys(it.inner ?? {})[0] ?? 'unknown';
  const innerOf = (it: RustItem): Record<string, unknown> => {
    const v = it.inner?.[kindOf(it)];
    return isRecord(v) ? v : {};
  };
  const seenModules = new Set<string>();

  const describe = (it: RustItem, name: string): string => {
    const kind = kindOf(it);
    const inner = innerOf(it);
    switch (kind) {
      case 'function':
        return rustFnSignature(name, inner);
      case 'struct': {
        const k = inner['kind'];
        const fields =
          isRecord(k) && isRecord(k['plain']) && Array.isArray(k['plain']['fields'])
            ? k['plain']['fields']
            : [];
        const shown = fields
          .map((id) => index[String(id)])
          .filter(isPublic)
          .map((f) => `${f!.name}: ${rustType(f!.inner?.['struct_field'])}`);
        return `struct ${name}${rustGenerics(inner['generics'])}${shown.length > 0 ? ` { ${shown.join(', ')} }` : ''}`;
      }
      case 'enum': {
        const variants = (Array.isArray(inner['variants']) ? inner['variants'] : []).map(
          (id) => index[String(id)]?.name ?? '',
        );
        return `enum ${name}${rustGenerics(inner['generics'])} { ${variants.join(', ')} }`;
      }
      case 'trait': {
        const items = (Array.isArray(inner['items']) ? inner['items'] : [])
          .map((id) => index[String(id)]?.name ?? '')
          .sort(compareCodeUnits);
        return `trait ${name}${rustGenerics(inner['generics'])} { ${items.join(', ')} }`;
      }
      case 'type_alias':
      case 'typedef':
        return `type ${name}${rustGenerics(inner['generics'])} = ${rustType(inner['type'])}`;
      case 'constant':
        return `const ${name}: ${rustType(inner['type'])}`;
      case 'static':
        return `static ${name}: ${rustType(inner['type'])}`;
      default:
        return `${kind} ${name}`;
    }
  };

  const record = (it: RustItem, name: string, path: string | undefined) => {
    model.symbols.push({
      entry: crate,
      name,
      kind: kindOf(it),
      signature: describe(it, name.split('::').pop()!),
      path,
    });
    const inner = innerOf(it);
    // 고유 impl의 pub 메서드는 타입의 멤버로 담는다. 트레이트 impl은 트레이트 쪽 계약이라 뺀다
    for (const implId of Array.isArray(inner['impls']) ? inner['impls'] : []) {
      const impl = index[String(implId)];
      const implInner = impl ? innerOf(impl) : {};
      if (
        !impl ||
        implInner['trait'] ||
        implInner['is_synthetic'] === true ||
        implInner['synthetic'] === true ||
        implInner['blanket_impl']
      )
        continue;
      for (const mid of Array.isArray(implInner['items']) ? implInner['items'] : []) {
        const m = index[String(mid)];
        if (!m || !isPublic(m) || !m.name) continue;
        model.symbols.push({
          entry: crate,
          name: `${name}::${m.name}`,
          kind: kindOf(m) === 'function' ? 'method' : kindOf(m),
          signature: describe(m, m.name),
          path: m.span?.filename ?? path,
          parent: name,
        });
      }
    }
  };

  const walk = (moduleId: string, prefix: string) => {
    if (seenModules.has(moduleId)) return;
    seenModules.add(moduleId);
    const mod = index[moduleId];
    const items = mod ? innerOf(mod)['items'] : undefined;
    for (const id of Array.isArray(items) ? items : []) {
      const it = index[String(id)];
      if (!it || !isPublic(it)) continue;
      const kind = kindOf(it);
      if (kind === 'impl') continue;
      if (kind === 'module') {
        walk(String(id), `${prefix}${it.name}::`);
        continue;
      }
      if (kind === 'use' || kind === 'import') {
        const use = innerOf(it);
        const target =
          use['id'] === null || use['id'] === undefined ? undefined : index[String(use['id'])];
        if (use['is_glob'] === true || use['glob'] === true) {
          if (target && kindOf(target) === 'module') walk(String(use['id']), prefix);
          continue;
        }
        const name = `${prefix}${String(use['name'])}`;
        if (target) record(target, name, target.span?.filename ?? undefined);
        else
          model.symbols.push({
            entry: crate,
            name,
            kind: 're-export',
            signature: `pub use ${String(use['source'])}`,
          });
        continue;
      }
      if (!it.name) continue;
      record(it, `${prefix}${it.name}`, it.span?.filename ?? undefined);
    }
  };
  walk(String(doc['root']), '');
  return model;
}

function mergeApi(models: PublicApiModel[]): PublicApiModel {
  return { entries: models.flatMap((m) => m.entries), symbols: models.flatMap((m) => m.symbols) };
}

const rustPublicApi = publicApiKind({
  id: 'rust-public-api',
  description: 'rustdoc JSON에서 크레이트 밖으로 보이는 아이템과 시그니처',
  sources: ['Cargo.toml', '**/Cargo.toml', '**/*.rs'],
  exclude: [...DEFAULT_EXCLUDE, '**/target/**', '**/benches/**', '**/examples/**'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'cargo',
  outputOption: 'rustdocJson',
  toolchainCommand: (o) => (typeof o['cargoPath'] === 'string' ? o['cargoPath'] : 'cargo'),
  read(ctx) {
    const pre = optionStrings(ctx, 'rustdocJson');
    if (pre) {
      return mergeApi(
        pre.map((p) =>
          rustdocModel(
            JSON.parse(readRequired(ctx, p, 'rustdocJson')) as Record<string, unknown>,
            p,
          ),
        ),
      );
    }
    const cargo = optionString(ctx, 'cargoPath', 'cargo')!;
    const toolchain = optionString(ctx, 'rustToolchain', 'nightly')!;
    const packages = optionStrings(ctx, 'packages') ?? [];
    const workdir = requireToolchain(ctx).workdir();
    const targets = packages.length > 0 ? packages.map((p) => ['-p', p]) : [[]];
    for (const target of targets) {
      runTool(ctx, cargo, [
        `+${toolchain}`,
        'rustdoc',
        '--lib',
        ...target,
        '--',
        '-Z',
        'unstable-options',
        '--output-format',
        'json',
      ]);
    }
    const docDir = join(workdir, 'target', 'doc');
    const files = readdirSync(docDir)
      .filter((f) => f.endsWith('.json'))
      .sort(compareCodeUnits);
    return mergeApi(
      files.map((f) =>
        rustdocModel(
          JSON.parse(readFileSync(join(docDir, f), 'utf-8')) as Record<string, unknown>,
          `target/doc/${f}`,
        ),
      ),
    );
  },
});

// ── Go ──

const isExported = (name: string) => /^[A-Z]/.test(name);

/** Go 파일 하나의 최상위 선언에서 밖으로 보이는 것 */
export function goFileSymbols(text: string, entry: string, path: string): PublicSymbol[] {
  const src = stripCComments(text).replace(/`[^`]*`/g, '``');
  const out: PublicSymbol[] = [];
  const push = (name: string, kind: string, signature: string, parent?: string) =>
    out.push({
      entry,
      name,
      kind,
      signature: squash(signature),
      path,
      ...(parent ? { parent } : {}),
    });
  const typeBody = (decl: string): string => {
    // struct와 interface는 밖으로 보이는 필드와 메서드만 남긴다
    const open = decl.indexOf('{');
    if (open === -1) return decl;
    const close = matchBracket(decl, open);
    const members = decl
      .slice(open + 1, close === -1 ? decl.length : close)
      .split(/[\n;]/)
      .map((l) => squash(l.replace(/"[^"]*"$/, '').replace(/``$/, '')))
      .filter((l) => l && (isExported(l) || /^\*?[A-Za-z_][\w.]*$/.test(l)));
    return `${decl.slice(0, open).trim()} { ${members.join('; ')} }`;
  };
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fn =
      /^func\s+(?:\(\s*\w*\s*\*?\s*([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\)\s*)?([A-Za-z_]\w*)/.exec(
        line,
      );
    if (fn) {
      const [, recv, name] = fn;
      const brace = line.lastIndexOf('{');
      const sig = brace === -1 ? line : line.slice(0, brace);
      if (recv) {
        if (isExported(recv) && isExported(name!)) push(`${recv}.${name}`, 'method', sig, recv);
      } else if (isExported(name!)) push(name!, 'func', sig);
      continue;
    }
    const block = /^(type|const|var)\s*\($/.exec(line.trim());
    const single = /^(type|const|var)\s+([A-Za-z_]\w*)/.exec(line);
    if (block) {
      const keyword = block[1]!;
      for (i++; i < lines.length && lines[i]!.trim() !== ')'; i++) {
        const l = lines[i]!;
        const m = /^\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\b(.*)$/.exec(l);
        if (!m || /^\s/.test(l) === false) continue;
        if (keyword === 'type') {
          const name = m[1]!;
          let decl = `type ${l.trim()}`;
          if (decl.includes('{') && !decl.includes('}')) {
            const braced = braceBlock(lines, i, decl);
            decl = braced.decl;
            i = braced.end ?? i;
          }
          if (isExported(name)) push(name, 'type', typeBody(decl));
        } else {
          const rest = m[2]!.split('=')[0]!.trim();
          for (const name of m[1]!.split(',').map((n) => n.trim())) {
            if (isExported(name))
              push(name, keyword, `${keyword} ${name}${rest ? ` ${rest}` : ''}`);
          }
        }
      }
      continue;
    }
    if (single) {
      const [, keyword, name] = single;
      if (!isExported(name!)) continue;
      let decl = line;
      if (keyword === 'type' && line.includes('{') && !line.includes('}')) {
        const block = braceBlock(lines, i, decl);
        decl = block.decl;
        i = block.end ?? i;
      }
      if (keyword === 'type') push(name!, 'type', typeBody(decl));
      else push(name!, keyword!, decl.split('=')[0]!);
    }
  }
  return out;
}

/** `go list -json` 출력. 객체가 이어 붙어 나오므로 괄호 짝으로 나눈다 */
export function parseGoList(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = text.indexOf('{'); i !== -1; ) {
    const close = matchBracket(text, i);
    if (close === -1) break;
    out.push(JSON.parse(text.slice(i, close + 1)) as Record<string, unknown>);
    i = text.indexOf('{', close + 1);
  }
  return out;
}

/**
 * start 줄에서 연 중괄호가 닫히는 줄까지 head 뒤에 붙인다. 따옴표는 안 본다.
 * 안 닫히면 끝까지 붙이고 end는 undefined
 */
function braceBlock(
  lines: string[],
  start: number,
  head: string,
): { decl: string; end: number | undefined } {
  let decl = head;
  let depth = 0;
  for (let j = start; j < lines.length; j++) {
    depth += bracketDepth(lines[j]!, { quotes: '', open: '{' });
    if (j > start) decl += `\n${lines[j]}`;
    if (depth <= 0) return { decl, end: j };
  }
  return { decl, end: undefined };
}

function goModulePath(ctx: ExtractorContext, dir: string): string | undefined {
  const text = ctx.source.readFile(dir === '.' ? 'go.mod' : `${dir}/go.mod`);
  return text ? /^module\s+(\S+)/m.exec(text)?.[1] : undefined;
}

const goPublicApi = publicApiKind({
  id: 'go-public-api',
  description: 'go list가 고른 패키지에서 밖으로 보이는 함수, 타입, 상수, 변수',
  sources: ['go.mod', '**/*.go'],
  exclude: [
    '**/vendor/**',
    '**/testdata/**',
    '**/*_test.go',
    '**/fixtures/**',
    '**/node_modules/**',
  ],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'go',
  outputOption: 'goListJsonPath',
  toolchainCommand: (o) => (typeof o['goPath'] === 'string' ? o['goPath'] : 'go'),
  read(ctx) {
    const moduleDir = optionString(ctx, 'module', '.')!;
    const modulePath = goModulePath(ctx, moduleDir);
    const pre = optionString(ctx, 'goListJsonPath');
    const listing = pre
      ? readRequired(ctx, pre, 'goListJsonPath')
      : runTool(
          ctx,
          optionString(ctx, 'goPath', 'go')!,
          ['list', '-json', ...(optionStrings(ctx, 'packages') ?? ['./...'])],
          {
            cwd: join(requireToolchain(ctx).workdir(), moduleDir),
          },
        );
    const model: PublicApiModel = { entries: [], symbols: [] };
    for (const pkg of parseGoList(listing)) {
      const importPath = String(pkg['ImportPath'] ?? '');
      if (
        !importPath ||
        pkg['Name'] === 'main' ||
        importPath.includes('/internal/') ||
        importPath.endsWith('/internal')
      )
        continue;
      // 디렉토리는 모듈 경로를 뗀 import 경로로 찾는다. go list의 Dir은 돌린 머신의 절대 경로라 안 쓴다
      const rel =
        modulePath && importPath.startsWith(modulePath)
          ? importPath.slice(modulePath.length).replace(/^\//, '')
          : '';
      const dir = [moduleDir, rel].filter((p) => p && p !== '.').join('/') || '.';
      const files = (Array.isArray(pkg['GoFiles']) ? pkg['GoFiles'] : []).map((f) =>
        dir === '.' ? String(f) : `${dir}/${String(f)}`,
      );
      model.entries.push({ name: importPath, path: dir, language: 'go' });
      for (const f of files) {
        const text = ctx.source.readFile(f);
        if (text !== undefined) model.symbols.push(...goFileSymbols(text, importPath, f));
      }
    }
    return model;
  },
});

// ── Swift (symbol graph) ──

const SWIFT_PUBLIC = new Set(['public', 'open']);

/** symbol graph 파일 하나 */
export function symbolGraphModel(
  graph: Record<string, unknown>,
  path: string,
  repoFiles: readonly string[] = [],
): PublicApiModel {
  const module = isRecord(graph['module'])
    ? String(graph['module']['name'])
    : basenameOf(path).split('.')[0]!;
  const model: PublicApiModel = {
    entries: [{ name: module, path, language: 'swift' }],
    symbols: [],
  };
  for (const sym of Array.isArray(graph['symbols']) ? graph['symbols'] : []) {
    if (!isRecord(sym) || !SWIFT_PUBLIC.has(String(sym['accessLevel']))) continue;
    const components = Array.isArray(sym['pathComponents'])
      ? sym['pathComponents'].map(String)
      : [];
    if (components.length === 0) continue;
    const fragments = Array.isArray(sym['declarationFragments']) ? sym['declarationFragments'] : [];
    const signature = squash(
      fragments.map((f) => (isRecord(f) ? String(f['spelling'] ?? '') : '')).join(''),
    );
    const kind = isRecord(sym['kind'])
      ? String(sym['kind']['identifier']).replace(/^swift\./, '')
      : 'unknown';
    const title = components.join('.');
    const name = title;
    const uri = isRecord(sym['location']) ? String(sym['location']['uri'] ?? '') : '';
    // uri는 그래프를 뽑은 머신의 절대 경로라 레포 파일 중 꼬리가 같은 것으로 바꾼다
    const location = uri
      ? repoFiles.filter((f) => uri.endsWith(`/${f}`)).sort((a, b) => b.length - a.length)[0]
      : undefined;
    model.symbols.push({
      entry: module,
      name,
      kind,
      signature,
      ...(location ? { path: location } : {}),
      ...(components.length > 1 ? { parent: components.slice(0, -1).join('.') } : {}),
    });
  }
  // 오버로드는 pathComponents가 같아서 겹칠 때만 시그니처를 붙여 나눈다
  const counts = new Map<string, number>();
  for (const s of model.symbols) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
  for (const s of model.symbols) if (counts.get(s.name)! > 1) s.name = `${s.name} (${s.signature})`;
  return model;
}

function listFilesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => join(d.parentPath, d.name));
  } catch {
    // 산출물 디렉토리가 없으면 읽을 그래프가 없다
    return [];
  }
}

const swiftPublicApi = publicApiKind({
  id: 'swift-public-api',
  description: 'Swift symbol graph에서 public과 open 심볼의 선언',
  sources: ['Package.swift', '**/*.swift'],
  exclude: [...DEFAULT_EXCLUDE, '**/.build/**', '**/Tests/**'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'swift',
  outputOption: 'symbolGraphPath',
  toolchainCommand: (o) => (typeof o['swiftPath'] === 'string' ? o['swiftPath'] : 'swift'),
  read(ctx) {
    const pre = optionStrings(ctx, 'symbolGraphPath');
    if (pre) {
      const files = ctx.source
        .listFiles()
        .filter(
          (f) =>
            f.endsWith('.symbols.json') &&
            pre.some((p) => f === p || f.startsWith(`${p.replace(/\/$/, '')}/`)),
        )
        .sort(compareCodeUnits);
      return mergeApi(
        files.map((f) =>
          symbolGraphModel(
            JSON.parse(readRequired(ctx, f, 'symbolGraphPath')) as Record<string, unknown>,
            f,
            ctx.files,
          ),
        ),
      );
    }
    const workdir = requireToolchain(ctx).workdir();
    runTool(ctx, optionString(ctx, 'swiftPath', 'swift')!, [
      'package',
      'dump-symbol-graph',
      '--minimum-access-level',
      'public',
    ]);
    const files = listFilesUnder(join(workdir, '.build'))
      .filter((f) => f.endsWith('.symbols.json'))
      .sort(compareCodeUnits);
    return mergeApi(
      files.map((f) => {
        const rel = relative(workdir, f).split('\\').join('/');
        return symbolGraphModel(
          JSON.parse(readFileSync(f, 'utf-8')) as Record<string, unknown>,
          rel,
          ctx.files,
        );
      }),
    );
  },
});

// ── .NET (C# 정적 읽기) ──

type CsContext =
  | { type: 'ns'; name: string }
  | {
      type: 'type';
      name: string;
      full: string;
      kind: string;
      visible: boolean;
      symbolIndex: number;
    }
  | { type: 'skip' };

/** 깊이 0에서 대입 `=` 위치. `==`, `=>`, `<=`, `>=`, `!=`는 안 본다 */
function topLevelAssign(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '(' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || (ch === '>' && text[i - 1] !== '='))
      depth = Math.max(0, depth - 1);
    else if (
      ch === '=' &&
      depth === 0 &&
      !'=!<>'.includes(text[i - 1] ?? '') &&
      !'=>'.includes(text[i + 1] ?? '')
    )
      return i;
  }
  return -1;
}

function csParamTypes(params: string): string {
  return splitTopLevel(params)
    .map((p) => {
      const noDefault = p
        .split(/\s=\s/)[0]!
        .replace(/^\[[^\]]*\]\s*/, '')
        .trim();
      const words = noDefault.split(/\s+/);
      return words.length > 1 ? words.slice(0, -1).join(' ') : noDefault;
    })
    .join(', ');
}

const CS_TYPE =
  /^(.*?)\b(class|interface|struct|enum|record(?:\s+class|\s+struct)?|delegate)\s+(?:[\w<>[\],.?\s]+?\s+)?([A-Za-z_]\w*(?:\s*<[^<>()]*>)?)/;

const CS_FIELD_KINDS: [RegExp, string][] = [
  [/\bevent\b/, 'event'],
  [/\bconst\b/, 'const'],
];

/** C# 파일 하나에서 밖으로 보이는 타입과 멤버 */
export function csharpFileSymbols(text: string, entry: string, path: string): PublicSymbol[] {
  // 문자열 안의 중괄호와 세미콜론이 스캔을 흐리지 않게 자리표로 바꿨다가 시그니처에서 되돌린다
  const literals: string[] = [];
  const src = stripCComments(text)
    .replace(/@"(?:[^"]|"")*"|\$?"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (lit) => {
      literals.push(lit);
      return `\uE000${literals.length - 1}\uE000`;
    })
    .replace(/^\s*#.*$/gm, '');
  const restore = (sig: string) =>
    sig.replace(/\uE000(\d+)\uE000/g, (_, i: string) => literals[Number(i)]!);
  const out: PublicSymbol[] = [];
  const stack: CsContext[] = [];
  let fileNs = '';
  let buf = '';

  const namespace = () =>
    [
      fileNs,
      ...stack.filter((c): c is { type: 'ns'; name: string } => c.type === 'ns').map((c) => c.name),
    ]
      .filter(Boolean)
      .join('.');
  const currentType = () => {
    const top = stack[stack.length - 1];
    return top?.type === 'type' ? top : undefined;
  };
  const isVisible = (mods: string, parent: { kind: string } | undefined) => {
    if (/\bprivate\b/.test(mods)) return false;
    if (parent?.kind === 'interface') return true;
    return /\bpublic\b|\bprotected\b/.test(mods);
  };
  const clean = (header: string) => squash(header.replace(/^(\s*\[[^\]]*\]\s*)+/, ''));

  const typeHeader = (header: string) => {
    const m = CS_TYPE.exec(header);
    if (!m) return undefined;
    const paren = header.indexOf('(');
    if (paren !== -1 && paren < (m.index ?? 0) + m[1]!.length) return undefined;
    return { mods: m[1]!, kind: squash(m[2]!), name: m[3]!.replace(/\s+/g, '') };
  };

  const member = (header: string, parent: Extract<CsContext, { type: 'type' }>) => {
    const arrow = header.indexOf('=>');
    let sig = arrow === -1 ? header : header.slice(0, arrow);
    const assign = topLevelAssign(sig);
    if (assign !== -1) sig = sig.slice(0, assign);
    // 생성자의 base(...) 호출은 구현이라 시그니처에서 뺀다
    sig = clean(sig).replace(/\)\s*:\s*(?:base|this)\s*\(.*$/, ')');
    if (!sig || !parent.visible) return;
    const paren = sig.indexOf('(');
    const mods = paren === -1 ? sig : sig.slice(0, paren);
    if (!isVisible(mods, parent)) return;
    let name: string;
    let kind: string;
    if (paren !== -1) {
      const close = matchBracket(sig, paren);
      const callee = /(operator\s*\S+|[A-Za-z_]\w*)\s*(<[^()]*>)?\s*$/.exec(sig.slice(0, paren));
      if (!callee) return;
      name = `${callee[1]}${callee[2] ?? ''}(${csParamTypes(sig.slice(paren + 1, close === -1 ? undefined : close))})`;
      kind = callee[1] === parent.name.replace(/<.*$/, '') ? 'constructor' : 'method';
    } else if (/\bthis\s*\[/.test(sig)) {
      name = `this[${csParamTypes(sig.slice(sig.indexOf('[') + 1, sig.lastIndexOf(']')))}]`;
      kind = 'indexer';
    } else {
      const last = /([A-Za-z_]\w*)\s*$/.exec(sig);
      if (!last) return;
      name = last[1]!;
      kind = CS_FIELD_KINDS.find(([re]) => re.test(sig))?.[1] ?? 'member';
    }
    out.push({
      entry,
      name: `${parent.full}.${name}`,
      kind,
      signature: sig,
      path,
      parent: parent.full,
    });
  };

  const open = (raw: string) => {
    const header = clean(raw);
    const parent = currentType();
    const top = stack[stack.length - 1];
    if (top?.type === 'skip') return stack.push({ type: 'skip' });
    const ns = /^namespace\s+([\w.]+)$/.exec(header);
    if (ns) return stack.push({ type: 'ns', name: ns[1]! });
    const t = typeHeader(header);
    if (t && t.kind !== 'delegate') {
      const full = parent
        ? `${parent.full}.${t.name}`
        : [namespace(), t.name].filter(Boolean).join('.');
      const visible = (parent ? parent.visible : true) && isVisible(t.mods, parent);
      const signature = squash(header.replace(/\bpartial\s+/, ''));
      if (visible)
        out.push({
          entry,
          name: full,
          kind: t.kind,
          signature,
          path,
          ...(parent ? { parent: parent.full } : {}),
        });
      return stack.push({
        type: 'type',
        name: t.name,
        full,
        kind: t.kind,
        visible,
        symbolIndex: visible ? out.length - 1 : -1,
      });
    }
    // 메서드나 속성 본문. 선언만 담고 안쪽은 건너뛴다
    if (parent && header) member(header, parent);
    return stack.push({ type: 'skip' });
  };

  const statement = (raw: string) => {
    const header = clean(raw);
    if (!header) return;
    const top = stack[stack.length - 1];
    if (top?.type === 'skip') return;
    const fileScoped = /^namespace\s+([\w.]+)$/.exec(header);
    if (fileScoped && stack.length === 0) {
      fileNs = fileScoped[1]!;
      return;
    }
    if (/^(using|global using|extern)\b/.test(header) || header.startsWith('=')) return;
    const parent = currentType();
    const t = typeHeader(header);
    if (t) {
      // 본문 없는 선언(record Point(int X); delegate)
      const full = parent
        ? `${parent.full}.${t.name}`
        : [namespace(), t.name].filter(Boolean).join('.');
      const visible = (parent ? parent.visible : true) && isVisible(t.mods, parent);
      if (visible)
        out.push({
          entry,
          name: full,
          kind: t.kind,
          signature: header,
          path,
          ...(parent ? { parent: parent.full } : {}),
        });
      return;
    }
    if (parent) member(header, parent);
  };

  for (const ch of src) {
    if (ch === '{') {
      open(buf);
      buf = '';
    } else if (ch === '}') {
      const top = stack.pop();
      if (top?.type === 'type' && top.kind === 'enum' && top.symbolIndex !== -1) {
        const members = splitTopLevel(buf)
          .map((m) =>
            m
              .split('=')[0]!
              .replace(/^\[[^\]]*\]\s*/, '')
              .trim(),
          )
          .filter(Boolean);
        const sym = out[top.symbolIndex]!;
        sym.signature = `${sym.signature} { ${members.join(', ')} }`;
      }
      buf = '';
    } else if (ch === ';') {
      statement(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  for (const sym of out) sym.signature = restore(sym.signature);
  return out;
}

const dotnetPublicApi = publicApiKind({
  id: 'dotnet-public-api',
  description: 'C# 소스에서 프로젝트 밖으로 보이는 타입과 멤버 선언',
  sources: ['**/*.csproj', '**/*.cs'],
  exclude: [...DEFAULT_EXCLUDE, '**/bin/**', '**/obj/**'],
  version: 1,
  read(ctx) {
    const projects = ctx.files
      .filter((f) => f.endsWith('.csproj'))
      .sort((a, b) => b.length - a.length || compareCodeUnits(a, b));
    const wanted = optionStrings(ctx, 'projects');
    const model: PublicApiModel = { entries: [], symbols: [] };
    const entryOf = (file: string) => {
      const proj = projects.find((p) => {
        const dir = dirnameOf(p);
        return dir === '.' || file.startsWith(`${dir}/`);
      });
      return proj ? basenameOf(proj).replace(/\.csproj$/, '') : undefined;
    };
    for (const p of projects) {
      const name = basenameOf(p).replace(/\.csproj$/, '');
      if (!wanted || wanted.includes(name))
        model.entries.push({ name, path: p, language: 'csharp' });
    }
    for (const f of ctx.files.filter((x) => x.endsWith('.cs'))) {
      const entry = entryOf(f);
      if (!entry || (wanted && !wanted.includes(entry))) continue;
      model.symbols.push(...csharpFileSymbols(readRequired(ctx, f, 'C# 소스'), entry, f));
    }
    return model;
  },
});

/** 공개 API 묶음 추출기. ts-public-api는 PR 1 것을 그대로 쓴다 */
export const publicApiExtractors = [dotnetPublicApi, goPublicApi, rustPublicApi, swiftPublicApi];
