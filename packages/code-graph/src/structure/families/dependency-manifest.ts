import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtractorContext } from '../extractor.js';
import { filterPaths } from '../path-match.js';
import { compareCodeUnits } from '../serialize.js';
import type { ExtractedStructure, JsonValue } from '../types.js';
import { basenameOf, dirnameOf, isRecord, joinRel } from '../extractors/shared.js';
import {
  defineFamily,
  optionString,
  optionStrings,
  readRequired,
  requireToolchain,
  runTool,
  StructureBuilder,
} from './define.js';
import {
  arrayItems,
  bracketBody,
  labeledArgs,
  parseCsv,
  parseOpenStepPlist,
  parseToml,
  splitTopLevel,
  stringLiterals,
  stripCComments,
  stripHashComments,
  stringValue,
  type PlistValue,
  type TomlTable,
  type TomlValue,
} from './parsers.js';

/**
 * 의존 매니페스트 묶음. 레포 안 프로젝트(패키지, 크레이트, 타깃, 앱)와 레포 밖 패키지,
 * 그 사이 의존을 낸다. 항목은 `dep-project`와 `dep-package`, 관계는 `depends-on` 하나다.
 * 버전은 속성으로만 담아 버전이 올라가면 수정으로 나온다
 */
export interface DependencyModel {
  projects: { name: string; path: string; attributes?: Record<string, JsonValue | undefined> }[];
  packages: { name: string; version?: string; source?: string; path?: string }[];
  edges: {
    from: NodeRef;
    to: NodeRef;
    /** dev, test, build, optional 같은 의존 범위 */
    scope?: string;
    /** 선언한 버전 범위 */
    range?: string;
  }[];
}

export interface NodeRef {
  type: 'project' | 'package';
  name: string;
}

export const project = (name: string): NodeRef => ({ type: 'project', name });
export const pkg = (name: string): NodeRef => ({ type: 'package', name });

/** 값이 하나면 단수 칸, 여럿이면 복수 칸에 담는다 */
function oneOrMany(single: string, plural: string, values: string[]): Record<string, JsonValue> {
  if (values.length === 0) return {};
  if (values.length === 1) return { [single]: values[0]! };
  return { [plural]: values };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

const refId = (r: NodeRef) => `${r.type === 'project' ? 'dep-project' : 'dep-package'}:${r.name}`;

function toStructure(model: DependencyModel): ExtractedStructure {
  const b = new StructureBuilder();
  for (const p of model.projects)
    b.item('dep-project', [p.name], p.name, p.attributes ?? {}, p.path);
  const versions = new Map<string, Set<string>>();
  for (const p of model.packages) {
    if (p.version) {
      let set = versions.get(p.name);
      if (!set) versions.set(p.name, (set = new Set()));
      set.add(p.version);
    }
  }
  for (const p of model.packages) {
    if (b.has(`dep-project:${p.name}`)) continue;
    const vs = [...(versions.get(p.name) ?? [])].sort(compareCodeUnits);
    b.item(
      'dep-package',
      [p.name],
      p.name,
      {
        ...oneOrMany('version', 'versions', vs),
        source: p.source,
      },
      p.path,
    );
  }
  // lock에 없는 선언 의존(선택 의존, 다른 플랫폼 전용)도 끝 항목이 있어야 관계가 남는다
  for (const e of model.edges) {
    for (const r of [e.from, e.to]) {
      if (r.type === 'package' && !b.has(refId(r)) && !b.has(`dep-project:${r.name}`)) {
        b.item('dep-package', [r.name], r.name, {});
      }
    }
  }
  // 같은 양 끝의 의존이 여러 범위로 나오면 범위를 모은다
  const merged = new Map<
    string,
    { from: string; to: string; scopes: Set<string>; ranges: Set<string> }
  >();
  for (const e of model.edges) {
    let from = refId(e.from);
    let to = refId(e.to);
    // 패키지로 가리켰지만 레포 안 프로젝트면 프로젝트로 잇는다
    if (e.to.type === 'package' && b.has(`dep-project:${e.to.name}`))
      to = `dep-project:${e.to.name}`;
    if (e.from.type === 'package' && b.has(`dep-project:${e.from.name}`))
      from = `dep-project:${e.from.name}`;
    if (from === to) continue;
    const key = `${from}\0${to}`;
    let m = merged.get(key);
    if (!m) merged.set(key, (m = { from, to, scopes: new Set(), ranges: new Set() }));
    m.scopes.add(e.scope ?? 'normal');
    if (e.range) m.ranges.add(e.range);
  }
  for (const m of merged.values()) {
    const ranges = [...m.ranges].sort(compareCodeUnits);
    b.relation('depends-on', m.from, m.to, {
      scopes: [...m.scopes].sort(compareCodeUnits),
      ...oneOrMany('range', 'ranges', ranges),
    });
  }
  return b.build();
}

const dependencyKind = defineFamily<DependencyModel>('dependency-manifest', toStructure);

function emptyModel(): DependencyModel {
  return { projects: [], packages: [], edges: [] };
}

// ── cargo ──

interface CargoMetadata {
  packages?: {
    id: string;
    name: string;
    version: string;
    source?: string | null;
    manifest_path?: string;
    dependencies?: { name: string; req?: string; kind?: string | null; rename?: string | null }[];
  }[];
  workspace_members?: string[];
  workspace_root?: string;
  resolve?: {
    nodes?: { id: string; deps?: { pkg: string; dep_kinds?: { kind?: string | null }[] }[] }[];
  } | null;
}

/** `cargo metadata` 출력을 읽는다 */
export function cargoModel(meta: CargoMetadata): DependencyModel {
  const model = emptyModel();
  const members = new Set(meta.workspace_members ?? []);
  const byId = new Map((meta.packages ?? []).map((p) => [p.id, p]));
  const root = (meta.workspace_root ?? '').replace(/\\/g, '/').replace(/\/?$/, '/');
  const refOf = (id: string): NodeRef | undefined => {
    const p = byId.get(id);
    if (!p) return undefined;
    return members.has(id) ? project(p.name) : pkg(p.name);
  };
  for (const p of meta.packages ?? []) {
    if (members.has(p.id)) {
      const manifest = (p.manifest_path ?? '').replace(/\\/g, '/');
      model.projects.push({
        name: p.name,
        path: manifest.startsWith(root) ? manifest.slice(root.length) : basenameOf(manifest),
      });
      for (const d of p.dependencies ?? []) {
        model.edges.push({
          from: project(p.name),
          to: pkg(d.name),
          scope: d.kind ?? 'normal',
          range: d.req,
        });
      }
    } else {
      model.packages.push({ name: p.name, version: p.version, source: sourceKind(p.source) });
    }
  }
  for (const node of meta.resolve?.nodes ?? []) {
    const from = refOf(node.id);
    if (!from || from.type === 'project') continue;
    for (const d of node.deps ?? []) {
      const to = refOf(d.pkg);
      if (!to) continue;
      const kinds = (d.dep_kinds ?? []).map((k) => k.kind ?? 'normal');
      for (const scope of kinds.length > 0 ? kinds : ['normal'])
        model.edges.push({ from, to, scope });
    }
  }
  return model;
}

function sourceKind(source: string | null | undefined): string | undefined {
  if (!source) return undefined;
  if (source.startsWith('registry+')) return 'registry';
  if (source.startsWith('git+')) return source.slice(4).split('?')[0];
  return source;
}

const cargoDependencies = dependencyKind({
  id: 'cargo-dependencies',
  description: 'cargo metadata가 푼 크레이트와 의존',
  sources: ['Cargo.toml', '**/Cargo.toml', 'Cargo.lock'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'cargo',
  outputOption: 'metadataPath',
  toolchainCommand: (o) => (typeof o['cargoPath'] === 'string' ? o['cargoPath'] : 'cargo'),
  read(ctx) {
    const pre = optionString(ctx, 'metadataPath');
    const text = pre
      ? readRequired(ctx, pre, 'metadataPath')
      : runTool(ctx, optionString(ctx, 'cargoPath', 'cargo')!, [
          'metadata',
          '--format-version',
          '1',
          '--manifest-path',
          optionString(ctx, 'manifestPath', 'Cargo.toml')!,
        ]);
    return cargoModel(JSON.parse(text) as CargoMetadata);
  },
});

// ── Swift Package Manager ──

function swiftPackageIdentity(url: string): string {
  return basenameOf(url.replace(/\/+$/, ''))
    .replace(/\.git$/, '')
    .toLowerCase();
}

/** Package.resolved의 버전 */
function swiftResolved(text: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!text) return out;
  const raw = JSON.parse(text) as unknown;
  if (!isRecord(raw)) return out;
  // 버전 1 형식은 pins를 object 아래에 둔다
  const holder = isRecord(raw['object']) ? raw['object'] : raw;
  const pins = Array.isArray(holder['pins']) ? (holder['pins'] as unknown[]) : [];
  for (const pin of pins) {
    if (!isRecord(pin)) continue;
    const url = str(pin['repositoryURL']);
    const identity = str(pin['identity']) ?? (url ? swiftPackageIdentity(url) : undefined);
    const state = isRecord(pin['state']) ? pin['state'] : {};
    const version = state['version'] ?? state['revision'] ?? state['branch'];
    if (identity && typeof version === 'string') out.set(identity, version);
  }
  return out;
}

/** `.name(...)` 호출의 이름과 최상위 인자 */
function swiftCall(text: string): { callee: string; args: Map<string, string> } | undefined {
  const m = /^\.?(\w+)\s*\(/.exec(text.trim());
  if (!m) return undefined;
  return { callee: m[1]!, args: labeledArgs(bracketBody(text.trim(), m[0].length - 1)) };
}

/** Package.swift를 실행하지 않고 읽는다. 적힌 리터럴만 본다 */
export function swiftManifestModel(
  manifest: string,
  path: string,
  resolved: Map<string, string>,
): DependencyModel {
  const model = emptyModel();
  const text = stripCComments(manifest);
  const packageCall = /Package\s*\(/.exec(text);
  const args = labeledArgs(
    packageCall ? bracketBody(text, packageCall.index + packageCall[0].length - 1) : '',
  );
  const known = new Map<string, string>();
  for (const dep of arrayItems(args.get('dependencies'))) {
    const call = swiftCall(dep);
    if (!call) continue;
    const url = stringValue(call.args.get('url'));
    const local = stringValue(call.args.get('path'));
    const identity =
      stringValue(call.args.get('name')) ?? swiftPackageIdentity(url ?? local ?? dep);
    // from:, exact:, branch: 처럼 위치 말고 나머지 이름표 인자가 버전 요구다
    const range = [...call.args]
      .filter(([k]) => !['url', 'path', 'name', 'id'].includes(k))
      .map(([k, v]) => `${k}: ${stringValue(v) ?? v}`)
      .join(', ');
    known.set(identity.toLowerCase(), identity);
    model.packages.push({
      name: identity,
      version: resolved.get(identity.toLowerCase()),
      source: url ?? (local ? `path:${local}` : undefined),
    });
    model.edges.push({ from: project('package'), to: pkg(identity), range: range || undefined });
  }
  model.projects.push({
    name: 'package',
    path,
    attributes: { name: stringValue(args.get('name')) },
  });
  for (const t of arrayItems(args.get('targets'))) {
    const call = swiftCall(t);
    const name = stringValue(call?.args.get('name'));
    if (!call || !name) continue;
    model.projects.push({ name, path, attributes: { type: call.callee } });
    const scope = call.callee === 'testTarget' ? 'test' : undefined;
    for (const d of arrayItems(call.args.get('dependencies'))) {
      const plain = stringValue(d);
      const depCall = plain === undefined ? swiftCall(d) : undefined;
      const depName = plain ?? stringValue(depCall?.args.get('name'));
      if (!depName) continue;
      if (depCall?.callee === 'product') {
        const pkgName = stringValue(depCall.args.get('package')) ?? depName;
        const to = pkg(known.get(pkgName.toLowerCase()) ?? pkgName);
        model.edges.push({ from: project(name), to, scope });
      } else {
        model.edges.push({ from: project(name), to: project(depName), scope });
      }
    }
  }
  for (const p of arrayItems(args.get('products'))) {
    const call = swiftCall(p);
    const name = stringValue(call?.args.get('name'));
    if (!call || !name) continue;
    model.projects.push({ name: `product:${name}`, path, attributes: { type: call.callee } });
    for (const t of arrayItems(call.args.get('targets'))) {
      const target = stringValue(t);
      if (target) model.edges.push({ from: project(`product:${name}`), to: project(target) });
    }
  }
  return model;
}

/** `swift package dump-package` 출력 */
export function swiftDumpModel(
  dump: Record<string, unknown>,
  path: string,
  resolved: Map<string, string>,
): DependencyModel {
  const model = emptyModel();
  model.projects.push({ name: 'package', path, attributes: { name: dump['name'] as string } });
  for (const dep of (dump['dependencies'] as unknown[]) ?? []) {
    if (!isRecord(dep)) continue;
    for (const kind of ['sourceControl', 'fileSystem', 'registry'] as const) {
      const entry = Array.isArray(dep[kind]) ? (dep[kind] as unknown[])[0] : undefined;
      if (!isRecord(entry) || typeof entry['identity'] !== 'string') continue;
      const identity = entry['identity'];
      model.packages.push({ name: identity, version: resolved.get(identity), source: kind });
      model.edges.push({ from: project('package'), to: pkg(identity) });
    }
  }
  for (const t of (dump['targets'] as unknown[]) ?? []) {
    if (!isRecord(t) || typeof t['name'] !== 'string') continue;
    const name = t['name'];
    model.projects.push({ name, path, attributes: { type: t['type'] as string } });
    const scope = t['type'] === 'test' ? 'test' : undefined;
    for (const d of (t['dependencies'] as unknown[]) ?? []) {
      if (!isRecord(d)) continue;
      const product = d['product'];
      const target = d['byName'] ?? d['target'];
      if (Array.isArray(product)) {
        model.edges.push({ from: project(name), to: pkg(String(product[1] ?? product[0])), scope });
      } else if (Array.isArray(target)) {
        model.edges.push({ from: project(name), to: project(String(target[0])), scope });
      }
    }
  }
  return model;
}

const swiftPackageDependencies = dependencyKind({
  id: 'swift-package-dependencies',
  description: 'Swift 패키지의 타깃과 제품, 패키지 의존과 Package.resolved 버전',
  sources: ['Package.swift', '**/Package.swift', 'Package.resolved', '**/Package.resolved'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'swift',
  outputOption: 'manifestJsonPath',
  executes: (o) => o['manifest'] === 'dump-package',
  toolchainCommand: (o) => (typeof o['swiftPath'] === 'string' ? o['swiftPath'] : 'swift'),
  read(ctx) {
    const root = optionString(ctx, 'root', '.')!;
    const manifestPath = joinRel(root, 'Package.swift')!;
    const resolved = swiftResolved(ctx.source.readFile(joinRel(root, 'Package.resolved')!));
    const pre = optionString(ctx, 'manifestJsonPath');
    if (pre || ctx.options['manifest'] === 'dump-package') {
      const text = pre
        ? readRequired(ctx, pre, 'manifestJsonPath')
        : runTool(ctx, optionString(ctx, 'swiftPath', 'swift')!, ['package', 'dump-package'], {
            cwd: join(requireToolchain(ctx).workdir(), root),
          });
      return swiftDumpModel(JSON.parse(text) as Record<string, unknown>, manifestPath, resolved);
    }
    return swiftManifestModel(
      readRequired(ctx, manifestPath, 'Package.swift'),
      manifestPath,
      resolved,
    );
  },
});

// ── Xcode ──

function plistDict(v: PlistValue | undefined): Record<string, PlistValue> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function plistList(v: PlistValue | undefined): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** project.pbxproj의 타깃과 타깃 의존, 패키지 제품 의존 */
export function xcodeModel(text: string, path: string): DependencyModel {
  const model = emptyModel();
  const objects = plistDict(plistDict(parseOpenStepPlist(text))['objects']);
  const obj = (id: string) => plistDict(objects[id]);
  const targetName = (id: string) => {
    const name = obj(id)['name'];
    return typeof name === 'string' ? name : undefined;
  };
  for (const [id, raw] of Object.entries(objects)) {
    const o = plistDict(raw);
    if (o['isa'] !== 'PBXNativeTarget') continue;
    const name = targetName(id);
    if (!name) continue;
    model.projects.push({
      name,
      path,
      attributes: {
        productType: typeof o['productType'] === 'string' ? o['productType'] : undefined,
        module: typeof o['productName'] === 'string' ? o['productName'] : undefined,
      },
    });
    for (const depId of plistList(o['dependencies'])) {
      const target = obj(depId)['target'];
      const depName = typeof target === 'string' ? targetName(target) : undefined;
      if (depName) model.edges.push({ from: project(name), to: project(depName) });
    }
    for (const prodId of plistList(o['packageProductDependencies'])) {
      const prod = obj(prodId);
      const productName = typeof prod['productName'] === 'string' ? prod['productName'] : undefined;
      if (!productName) continue;
      const ref = typeof prod['package'] === 'string' ? obj(prod['package']) : {};
      const url = typeof ref['repositoryURL'] === 'string' ? ref['repositoryURL'] : undefined;
      const req = plistDict(ref['requirement']);
      model.packages.push({ name: productName, source: url });
      model.edges.push({
        from: project(name),
        to: pkg(productName),
        range: typeof req['minimumVersion'] === 'string' ? req['minimumVersion'] : undefined,
      });
    }
  }
  return model;
}

function mergeModels(models: DependencyModel[]): DependencyModel {
  return {
    projects: models.flatMap((m) => m.projects),
    packages: models.flatMap((m) => m.packages),
    edges: models.flatMap((m) => m.edges),
  };
}

const xcodeModules = dependencyKind({
  id: 'xcode-modules',
  description: 'Xcode 타깃과 모듈 이름, 타깃 의존과 Swift 패키지 제품 의존',
  sources: ['**/*.xcodeproj/project.pbxproj'],
  version: 1,
  read(ctx) {
    const wanted = optionStrings(ctx, 'projects');
    const files = ctx.files.filter(
      (f) => !wanted || wanted.some((p) => f.startsWith(`${p.replace(/\/$/, '')}/`)),
    );
    return mergeModels(files.map((f) => xcodeModel(readRequired(ctx, f, 'pbxproj'), f)));
  },
});

// ── NuGet ──

/** 참조한 프로젝트 파일 경로. libraries의 상대 경로를 레포 기준으로 바꾼다 */
function projectRefPath(assets: Record<string, unknown>, key: string, assetsPath: string): string {
  const libraries = isRecord(assets['libraries']) ? assets['libraries'] : {};
  const lib = libraries[key];
  const rel = isRecord(lib) ? str(lib['path']) : undefined;
  if (!rel) return assetsPath;
  // assets는 <프로젝트>/obj/project.assets.json에 있다
  return joinRel(dirnameOf(dirnameOf(assetsPath)), rel.replace(/\\/g, '/')) ?? assetsPath;
}

/** obj/project.assets.json */
export function nugetAssetsModel(assets: Record<string, unknown>, path: string): DependencyModel {
  const model = emptyModel();
  const projectInfo = isRecord(assets['project']) ? assets['project'] : {};
  const restore = isRecord(projectInfo['restore']) ? projectInfo['restore'] : {};
  const name =
    typeof restore['projectName'] === 'string'
      ? restore['projectName']
      : dirnameOf(dirnameOf(path));
  model.projects.push({ name, path });
  const frameworks = isRecord(projectInfo['frameworks']) ? projectInfo['frameworks'] : {};
  for (const [tfm, fw] of Object.entries(frameworks)) {
    const deps = isRecord(fw) && isRecord(fw['dependencies']) ? fw['dependencies'] : {};
    for (const [dep, spec] of Object.entries(deps)) {
      const range =
        isRecord(spec) && typeof spec['version'] === 'string' ? spec['version'] : undefined;
      model.edges.push({ from: project(name), to: pkg(dep), scope: tfm, range });
    }
  }
  const targets = isRecord(assets['targets']) ? assets['targets'] : {};
  for (const libs of Object.values(targets)) {
    if (!isRecord(libs)) continue;
    for (const [key, lib] of Object.entries(libs)) {
      const [libName, version] = key.split('/');
      if (!libName || !isRecord(lib)) continue;
      if (lib['type'] === 'project') {
        model.projects.push({ name: libName, path: projectRefPath(assets, key, path) });
        model.edges.push({ from: project(name), to: project(libName) });
        continue;
      }
      model.packages.push({ name: libName, version });
      const deps = isRecord(lib['dependencies']) ? lib['dependencies'] : {};
      for (const [dep, range] of Object.entries(deps)) {
        model.edges.push({
          from: pkg(libName),
          to: pkg(dep),
          range: typeof range === 'string' ? range : undefined,
        });
      }
    }
  }
  return model;
}

const nugetDependencies = dependencyKind({
  id: 'nuget-dependencies',
  description: 'dotnet restore가 푼 NuGet 의존 (project.assets.json)',
  sources: ['**/*.csproj', '**/*.fsproj', '**/*.vbproj', '**/obj/project.assets.json'],
  exclude: ['**/node_modules/**', '**/bin/**', '**/tests/**', '**/test/**', '**/fixtures/**'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'dotnet',
  outputOption: 'assetsPaths',
  toolchainCommand: (o) => (typeof o['dotnet'] === 'string' ? o['dotnet'] : 'dotnet'),
  read(ctx) {
    const pre = optionStrings(ctx, 'assetsPaths');
    if (pre) {
      return mergeModels(
        pre.map((p) =>
          nugetAssetsModel(
            JSON.parse(readRequired(ctx, p, 'assetsPaths')) as Record<string, unknown>,
            p,
          ),
        ),
      );
    }
    const dotnet = optionString(ctx, 'dotnet', 'dotnet')!;
    const projects =
      optionStrings(ctx, 'projects') ?? ctx.files.filter((f) => /\.(cs|fs|vb)proj$/.test(f));
    const workdir = requireToolchain(ctx).workdir();
    return mergeModels(
      projects.map((p) => {
        runTool(ctx, dotnet, ['restore', p]);
        const assets = joinRel(dirnameOf(p), 'obj/project.assets.json')!;
        return nugetAssetsModel(
          JSON.parse(readFileSync(join(workdir, assets), 'utf-8')) as Record<string, unknown>,
          assets,
        );
      }),
    );
  },
});

// ── Python ──

function tomlTable(v: TomlValue | undefined): TomlTable {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function tomlTables(v: TomlValue | undefined): TomlTable[] {
  return Array.isArray(v)
    ? v.filter((x): x is TomlTable => typeof x === 'object' && !Array.isArray(x))
    : [];
}

/** PEP 503 정규화. 이름 표기가 달라도 같은 패키지로 본다 */
function pyName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/** PEP 508 요구 문자열에서 이름과 범위 */
function pep508(spec: string): { name: string; range?: string } | undefined {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(?:\(([^)]*)\)|([^;@#]*))?/.exec(
    spec,
  );
  if (!m) return undefined;
  const range = (m[3] ?? m[4] ?? '').trim();
  return { name: pyName(m[1]!), ...(range ? { range } : {}) };
}

function pyprojectDeps(py: TomlTable): { name: string; range?: string; scope?: string }[] {
  const out: { name: string; range?: string; scope?: string }[] = [];
  const projectTable = tomlTable(py['project']);
  for (const d of (projectTable['dependencies'] as TomlValue[]) ?? []) {
    const p = typeof d === 'string' ? pep508(d) : undefined;
    if (p) out.push(p);
  }
  for (const [group, list] of Object.entries(tomlTable(projectTable['optional-dependencies']))) {
    for (const d of Array.isArray(list) ? list : []) {
      const p = typeof d === 'string' ? pep508(d) : undefined;
      if (p) out.push({ ...p, scope: `optional:${group}` });
    }
  }
  for (const [group, list] of Object.entries(tomlTable(py['dependency-groups']))) {
    for (const d of Array.isArray(list) ? list : []) {
      const p = typeof d === 'string' ? pep508(d) : undefined;
      if (p) out.push({ ...p, scope: group });
    }
  }
  const poetry = tomlTable(tomlTable(py['tool'])['poetry']);
  const poetryDeps: [string, TomlTable][] = [['normal', tomlTable(poetry['dependencies'])]];
  poetryDeps.push(['dev', tomlTable(poetry['dev-dependencies'])]);
  for (const [group, g] of Object.entries(tomlTable(poetry['group']))) {
    poetryDeps.push([group, tomlTable(tomlTable(g)['dependencies'])]);
  }
  for (const [scope, deps] of poetryDeps) {
    for (const [name, spec] of Object.entries(deps)) {
      if (name === 'python') continue;
      const range = str(spec) ?? str(tomlTable(spec)['version']);
      out.push({ name: pyName(name), range, scope: scope === 'normal' ? undefined : scope });
    }
  }
  return out;
}

function lockDepName(d: TomlTable): { name: string; range?: string } | undefined {
  const name = str(d['name']);
  return name ? { name: pyName(name) } : undefined;
}

function pythonModel(ctx: ExtractorContext): DependencyModel {
  const root = optionString(ctx, 'root', '.')!;
  const at = (p: string) => joinRel(root, p)!;
  const model = emptyModel();
  const pyText = ctx.source.readFile(at('pyproject.toml'));
  const py = pyText ? parseToml(pyText) : {};
  const rootName =
    (tomlTable(py['project'])['name'] as string | undefined) ??
    (tomlTable(tomlTable(py['tool'])['poetry'])['name'] as string | undefined) ??
    (root === '.' ? 'root' : basenameOf(root));
  const rootProject = pyName(rootName);
  model.projects.push({ name: rootProject, path: pyText ? at('pyproject.toml') : root });
  for (const d of pyprojectDeps(py))
    model.edges.push({
      from: project(rootProject),
      to: pkg(d.name),
      range: d.range,
      scope: d.scope,
    });

  const manager =
    optionString(ctx, 'manager') ??
    (['uv', 'poetry', 'pdm'] as const).find(
      (m) => ctx.source.readFile(at(`${m}.lock`)) !== undefined,
    ) ??
    'requirements';

  if (manager === 'requirements') {
    const reqFiles =
      optionStrings(ctx, 'requirements')?.map(at) ??
      filterPaths(ctx.files, [at('requirements*.txt'), at('requirements/*.txt')]);
    for (const file of reqFiles) {
      const scope =
        basenameOf(file)
          .replace(/^requirements[-_.]?/, '')
          .replace(/\.txt$/, '') || undefined;
      for (const line of (ctx.source.readFile(file) ?? '').split('\n')) {
        const clean = line.replace(/#.*/, '').trim();
        if (!clean || clean.startsWith('-')) continue;
        const p = pep508(clean);
        if (!p) continue;
        const pinned = /^==\s*([^,\s]+)$/.exec(p.range ?? '')?.[1];
        model.packages.push({ name: p.name, version: pinned, path: file });
        model.edges.push({ from: project(rootProject), to: pkg(p.name), range: p.range, scope });
      }
    }
    return model;
  }

  const lock = parseToml(readRequired(ctx, at(`${manager}.lock`), `${manager}.lock`));
  for (const entry of tomlTables(lock['package'])) {
    const name = typeof entry['name'] === 'string' ? pyName(entry['name']) : undefined;
    if (!name) continue;
    const source = tomlTable(entry['source']);
    const local = 'editable' in source || 'virtual' in source || 'directory' in source;
    if (local && name !== rootProject) model.projects.push({ name, path: at(`${manager}.lock`) });
    else if (!local) {
      model.packages.push({
        name,
        version: typeof entry['version'] === 'string' ? entry['version'] : undefined,
        source: typeof source['registry'] === 'string' ? 'registry' : str(source['git']),
      });
    }
    const from = local ? project(name) : pkg(name);
    const deps = entry['dependencies'];
    if (Array.isArray(deps)) {
      for (const d of deps) {
        const target = typeof d === 'string' ? pep508(d) : lockDepName(tomlTable(d));
        if (target) model.edges.push({ from, to: pkg(target.name), range: target.range });
      }
    } else {
      for (const [dep, spec] of Object.entries(tomlTable(deps))) {
        model.edges.push({
          from,
          to: pkg(pyName(dep)),
          range: typeof spec === 'string' ? spec : undefined,
        });
      }
    }
    const groups: [string, TomlValue | undefined][] = [
      ['', entry['dev-dependencies']],
      ['optional:', entry['optional-dependencies']],
    ];
    for (const [prefix, table] of groups) {
      for (const [group, list] of Object.entries(tomlTable(table))) {
        for (const d of Array.isArray(list) ? list : []) {
          const n = str(tomlTable(d)['name']);
          if (n) model.edges.push({ from, to: pkg(pyName(n)), scope: `${prefix}${group}` });
        }
      }
    }
  }
  return model;
}

const pythonDependencies = dependencyKind({
  id: 'python-dependencies',
  description: 'Python 프로젝트와 uv, poetry, pdm lock이나 requirements 파일이 고정한 패키지',
  sources: [
    'pyproject.toml',
    'uv.lock',
    'poetry.lock',
    'pdm.lock',
    'requirements*.txt',
    'requirements/*.txt',
    '**/pyproject.toml',
  ],
  version: 1,
  read: pythonModel,
});

// ── Bundler ──

/** Gemfile.lock */
export function gemfileLockModel(text: string, path: string, appName: string): DependencyModel {
  const model = emptyModel();
  model.projects.push({ name: appName, path });
  let section = '';
  let currentGem: string | undefined;
  let source: string | undefined;
  for (const line of text.split('\n')) {
    if (/^[A-Z]/.test(line)) {
      section = line.trim();
      source = undefined;
      continue;
    }
    const remote = /^ {2}remote: (.+)$/.exec(line);
    if (remote) source = section === 'GEM' ? 'rubygems' : remote[1];
    if (section === 'GEM' || section === 'GIT' || section === 'PATH') {
      const spec = /^ {4}([^ ]+) \(([^)]+)\)$/.exec(line);
      if (spec) {
        currentGem = spec[1]!;
        const version = spec[2]!.replace(/-[a-z0-9_]+(-[a-z0-9_]+)*$/, '');
        if (section === 'PATH') model.projects.push({ name: currentGem, path });
        else model.packages.push({ name: currentGem, version, source });
        continue;
      }
      const dep = /^ {6}([^ ]+)(?: \(([^)]+)\))?$/.exec(line);
      if (dep && currentGem) {
        model.edges.push({ from: pkg(currentGem), to: pkg(dep[1]!), range: dep[2] });
      }
    } else if (section === 'DEPENDENCIES') {
      const dep = /^ {2}([^ !]+)!?(?: \(([^)]+)\))?$/.exec(line);
      if (dep) model.edges.push({ from: project(appName), to: pkg(dep[1]!), range: dep[2] });
    }
  }
  return model;
}

/** .gemspec의 add_dependency 줄 */
export function gemspecModel(text: string, path: string): DependencyModel {
  const model = emptyModel();
  const src = stripHashComments(text);
  const name =
    /\.name\s*=\s*["']([^"']+)["']/.exec(src)?.[1] ?? basenameOf(path).replace(/\.gemspec$/, '');
  model.projects.push({ name, path });
  for (const m of src.matchAll(
    /\.add_(runtime_|development_)?dependency\s*\(?\s*["']([^"']+)["']((?:\s*,\s*["'][^"']+["'])*)/g,
  )) {
    const ranges = stringLiterals(m[3] ?? '');
    model.edges.push({
      from: project(name),
      to: pkg(m[2]!),
      scope: m[1] === 'development_' ? 'development' : undefined,
      range: ranges.length > 0 ? ranges.join(', ') : undefined,
    });
  }
  return model;
}

const bundlerDependencies = dependencyKind({
  id: 'bundler-dependencies',
  description: 'Gemfile.lock이 고정한 gem과 의존, lock이 없으면 gemspec 선언',
  sources: ['Gemfile.lock', 'gems.locked', '**/Gemfile.lock', '*.gemspec'],
  version: 1,
  read(ctx) {
    const gemspec =
      optionString(ctx, 'gemspec') ??
      ctx.files.find((f) => f.endsWith('.gemspec') && !f.includes('/'));
    const dir = gemspec ? dirnameOf(gemspec) : '.';
    const lockfile =
      optionString(ctx, 'lockfile') ??
      ['Gemfile.lock', 'gems.locked']
        .map((f) => joinRel(dir, f)!)
        .find((f) => ctx.source.readFile(f) !== undefined);
    if (lockfile) {
      const app = gemspec
        ? gemspecModel(readRequired(ctx, gemspec, 'gemspec'), gemspec).projects[0]!.name
        : 'app';
      return gemfileLockModel(readRequired(ctx, lockfile, 'lockfile'), lockfile, app);
    }
    if (!gemspec) throw new Error('Gemfile.lock도 gemspec도 없습니다');
    return gemspecModel(readRequired(ctx, gemspec, 'gemspec'), gemspec);
  },
});

// ── Go modules ──

/** go.mod */
export function goModModel(text: string, path: string): DependencyModel {
  const model = emptyModel();
  const src = text.replace(/\r/g, '');
  const moduleName = /^module\s+(\S+)/m.exec(src)?.[1] ?? dirnameOf(path);
  model.projects.push({
    name: moduleName,
    path,
    attributes: { go: /^go\s+(\S+)/m.exec(src)?.[1] },
  });
  const directive = (name: string): string[] => {
    const out: string[] = [];
    for (const m of src.matchAll(new RegExp(`^${name}\\s*\\(([\\s\\S]*?)^\\)`, 'gm')))
      out.push(...m[1]!.split('\n'));
    for (const m of src.matchAll(new RegExp(`^${name}\\s+([^(\\n].*)$`, 'gm'))) out.push(m[1]!);
    return out.map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
  };
  const replaced = new Map<string, string>();
  for (const line of directive('replace')) {
    const m = /^(\S+)(?:\s+\S+)?\s*=>\s*(\S+)(?:\s+(\S+))?/.exec(line);
    if (m) replaced.set(m[1]!, m[3] ? `${m[2]} ${m[3]}` : m[2]!);
  }
  const excluded = new Set(directive('exclude').map((l) => l.split(/\s+/).join('@')));
  for (const line of directive('require')) {
    const m = /^(\S+)\s+(\S+)(\s*\/\/\s*indirect)?/.exec(line);
    if (!m) continue;
    const [, mod, version, indirect] = m;
    model.packages.push({
      name: mod!,
      version,
      source: replaced.get(mod!) ? `replace:${replaced.get(mod!)}` : undefined,
    });
    model.edges.push({
      from: project(moduleName),
      to: pkg(mod!),
      scope: indirect ? 'indirect' : 'direct',
      range: version,
    });
  }
  for (const ex of [...excluded].sort(compareCodeUnits)) {
    const [mod, version] = ex.split('@');
    model.edges.push({
      from: project(moduleName),
      to: pkg(mod!),
      scope: 'exclude',
      range: version,
    });
    model.packages.push({ name: mod! });
  }
  return model;
}

const goDependencies = dependencyKind({
  id: 'go-dependencies',
  description: 'go.mod가 요구하는 모듈과 버전, replace와 exclude',
  sources: ['go.mod', '**/go.mod'],
  exclude: ['**/vendor/**', '**/testdata/**', '**/fixtures/**'],
  version: 1,
  read(ctx) {
    const module = optionString(ctx, 'module', '.')!;
    const path = joinRel(module, 'go.mod')!;
    return goModModel(readRequired(ctx, path, 'go.mod'), path);
  },
});

// ── Mix ──

/** mix.lock */
export function mixLockModel(text: string): DependencyModel {
  const model = emptyModel();
  for (const m of text.matchAll(/"([^"]+)":\s*\{:(hex|git|path),/g)) {
    const name = m[1]!;
    const body = bracketBody(text, m.index + m[0].indexOf('{'));
    const parts = splitTopLevel(body);
    if (m[2] === 'hex') {
      model.packages.push({ name, version: stringLiterals(parts[2] ?? '')[0], source: 'hex' });
      const deps = parts[5] ?? '';
      for (const d of splitTopLevel(deps.replace(/^\[|\]$/g, ''))) {
        const dm = /^\{:([a-z0-9_]+),\s*"([^"]*)"(.*)\}$/s.exec(d);
        if (dm) {
          model.edges.push({
            from: pkg(name),
            to: pkg(dm[1]!),
            range: dm[2],
            scope: /optional:\s*true/.test(dm[3] ?? '') ? 'optional' : undefined,
          });
        }
      }
    } else {
      model.packages.push({
        name,
        source: stringLiterals(parts[1] ?? '')[0],
        version: stringLiterals(parts[2] ?? '')[0],
      });
    }
  }
  return model;
}

/** mix.exs의 앱 이름과 deps 목록 */
export function mixExsModel(text: string, path: string): DependencyModel {
  const model = emptyModel();
  const src = stripHashComments(text);
  const app = /\bapp:\s*:([a-z0-9_]+)/.exec(src)?.[1] ?? basenameOf(dirnameOf(path));
  model.projects.push({ name: app, path });
  const depsFn = /defp?\s+deps\b[^]*?\bdo\b/.exec(src);
  const body = depsFn ? src.slice(depsFn.index) : '';
  const list = /\[/.exec(body);
  if (!list) return model;
  for (const d of splitTopLevel(bracketBody(body, list.index))) {
    const m = /^\{:([a-z0-9_]+)(.*)\}$/s.exec(d);
    if (!m) continue;
    const rest = m[2] ?? '';
    const only = /only:\s*(\[[^\]]*\]|:[a-z_]+)/.exec(rest)?.[1];
    const inUmbrella = /in_umbrella:\s*true/.test(rest);
    model.edges.push({
      from: project(app),
      to: inUmbrella ? project(m[1]!) : pkg(m[1]!),
      range: /^\s*,\s*"([^"]+)"/.exec(rest)?.[1],
      scope: only ? only.replace(/[[\]:\s]/g, '') : undefined,
    });
  }
  return model;
}

const mixDependencies = dependencyKind({
  id: 'mix-dependencies',
  description: 'mix.lock이 고정한 Hex와 Git 패키지와 mix.exs가 선언한 의존',
  sources: ['mix.exs', 'mix.lock', 'apps/*/mix.exs'],
  version: 1,
  read(ctx) {
    const root = optionString(ctx, 'root', '.')!;
    const exs = filterPaths(ctx.files, [
      joinRel(root, 'mix.exs')!,
      joinRel(root, 'apps/*/mix.exs')!,
    ]);
    const lock = ctx.source.readFile(joinRel(root, 'mix.lock')!);
    const models = exs.map((f) => mixExsModel(readRequired(ctx, f, 'mix.exs'), f));
    // 엄브렐라 루트는 deps가 비어 있는 일이 많다. 앱이 하나도 의존을 안 내면 루트도 남긴다
    return mergeModels([...models, ...(lock ? [mixLockModel(lock)] : [])]);
  },
});

// ── OpenRewrite data tables ──

const TABLES = {
  typeUses: 'org.openrewrite.java.table.TypeUses',
  methodCalls: 'org.openrewrite.java.table.MethodCalls',
  dependencies: 'org.openrewrite.maven.table.DependenciesInUse',
} as const;

function column(row: Record<string, string>, field: string, display: string): string {
  return row[field] ?? row[display] ?? '';
}

function packageOf(type: string): string {
  const generic = type.replace(/<.*$/, '');
  const parts = generic.split('.');
  const firstUpper = parts.findIndex((p) => /^[A-Z]/.test(p));
  return parts.slice(0, firstUpper === -1 ? parts.length - 1 : firstUpper).join('.');
}

/** OpenRewrite 데이터 테이블 CSV에서 소스 파일별 외부 패키지와 빌드 프로젝트별 아티팩트 */
export function openRewriteModel(
  tables: Map<string, string>,
  prefixes: string[] | undefined,
): DependencyModel {
  const model = emptyModel();
  const keep = (p: string) => !prefixes || prefixes.some((x) => p === x || p.startsWith(`${x}.`));
  const fileUses = (file: string, type: string) => {
    const p = packageOf(type);
    if (!file || !p || !keep(p)) return;
    model.projects.push({ name: file, path: file, attributes: { type: 'source-file' } });
    model.packages.push({ name: p, source: 'java-package' });
    model.edges.push({ from: project(file), to: pkg(p), scope: 'uses' });
  };
  for (const [name, text] of tables) {
    const rows = parseCsv(text);
    if (name.endsWith(TABLES.typeUses)) {
      for (const r of rows)
        fileUses(
          column(r, 'sourceFile', 'Source file'),
          column(r, 'concreteType', 'Concrete type'),
        );
    } else if (name.endsWith(TABLES.methodCalls)) {
      for (const r of rows)
        fileUses(
          column(r, 'sourceFile', 'Source file'),
          `${column(r, 'className', 'Class name')}.x`,
        );
    } else if (name.endsWith(TABLES.dependencies)) {
      for (const r of rows) {
        const projectName = column(r, 'projectName', 'Project name');
        const artifact = `${column(r, 'groupId', 'Group')}:${column(r, 'artifactId', 'Artifact')}`;
        if (!projectName) continue;
        model.projects.push({
          name: `project:${projectName}`,
          path: projectName,
          attributes: { type: 'build-project' },
        });
        model.packages.push({
          name: artifact,
          version: column(r, 'version', 'Version') || undefined,
          source: 'maven',
        });
        model.edges.push({
          from: project(`project:${projectName}`),
          to: pkg(artifact),
          scope: column(r, 'scope', 'Scope') || column(r, 'sourceSet', 'Source set') || undefined,
        });
      }
    }
  }
  return model;
}

const openRewriteDataTables = dependencyKind({
  id: 'openrewrite-data-tables',
  description: 'OpenRewrite 데이터 테이블에서 소스 파일별 외부 패키지와 빌드 프로젝트별 아티팩트',
  sources: [
    `**/${TABLES.typeUses}.csv`,
    `**/${TABLES.methodCalls}.csv`,
    `**/${TABLES.dependencies}.csv`,
  ],
  exclude: ['**/node_modules/**', '**/fixtures/**'],
  version: 1,
  read(ctx) {
    const dirs = optionStrings(ctx, 'tables');
    const files = dirs
      ? ctx.files.filter((f) =>
          dirs.some((d) => f === d || f.startsWith(`${d.replace(/\/$/, '')}/`)),
        )
      : ctx.files;
    // 타임스탬프 디렉토리가 여럿이면 가장 늦은 것 하나만 읽는다
    const latest = [...new Set(files.map(dirnameOf))].sort(compareCodeUnits).pop();
    const chosen = files.filter((f) => dirnameOf(f) === latest);
    const tables = new Map(
      chosen.map((f) => [f.replace(/\.csv$/, ''), readRequired(ctx, f, 'data table')]),
    );
    return openRewriteModel(tables, optionStrings(ctx, 'packages'));
  },
});

/** 의존 매니페스트 묶음 추출기. workspace-deps는 PR 1 것을 그대로 쓴다 */
export const dependencyManifestExtractors = [
  bundlerDependencies,
  cargoDependencies,
  goDependencies,
  mixDependencies,
  nugetDependencies,
  openRewriteDataTables,
  pythonDependencies,
  swiftPackageDependencies,
  xcodeModules,
];
