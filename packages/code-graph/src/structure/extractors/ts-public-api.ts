import ts from 'typescript';
import type { Extractor, ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import { StructureBuilder } from '../families/define.js';
import type { ExtractedStructure } from '../types.js';
import { matchesAny } from '../path-match.js';
import type { RepoSource } from '../repo-source.js';
import { DEFAULT_EXCLUDE, dirnameOf, isRecord, joinRel, readJson } from './shared.js';
import {
  findImportOf,
  normalizeTsText,
  packageEntryTargets,
  ROOT_TSCONFIGS,
  TsWorkspace,
  unwrapExpression,
} from './ts-support.js';
import { patternEntries } from './ts-export-patterns.js';

/** 인터페이스나 타입 리터럴의 필드 하나. 메서드 시그니처도 필드로 본다 */
interface FieldInfo {
  name: string;
  kind: 'property' | 'method';
  optional: boolean;
  readonly: boolean;
  signature: string;
}

/** 밖으로 내보낸 심볼 하나 */
interface ExportInfo {
  kind: string;
  signature: string;
  /** 선언이 있는 파일. 레포 밖 모듈이면 없다 */
  path?: string;
  /** 인터페이스와 객체 타입 별칭의 필드. 시그니처에서는 빠지고 따로 항목이 된다 */
  fields?: FieldInfo[];
}

type ExportMap = Map<string, ExportInfo>;

interface Range {
  pos: number;
  end: number;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

/** 노드 텍스트에서 범위를 잘라내고 접는다. 본문과 초깃값을 빼서 구현만 바뀐 걸 수정으로 안 본다 */
function cutText(sf: ts.SourceFile, node: ts.Node, cuts: Range[]): string {
  const start = node.getStart(sf);
  let text = '';
  let cursor = start;
  for (const cut of [...cuts].sort((a, b) => a.pos - b.pos)) {
    const from = Math.max(cut.pos, start);
    if (from < cursor) continue;
    text += sf.text.slice(cursor, from);
    cursor = Math.max(cursor, cut.end);
  }
  text += sf.text.slice(cursor, node.end);
  return normalizeTsText(text);
}

function modifierCut(node: ts.Node): Range[] {
  const mods = ts.canHaveModifiers(node) ? node.modifiers : undefined;
  return mods && mods.length > 0 ? [{ pos: mods.pos, end: mods.end }] : [];
}

function bodyCut(node: { body?: ts.Node }): Range[] {
  return node.body ? [{ pos: node.body.pos, end: node.body.end }] : [];
}

/** 클래스는 private 멤버를 빼고 메서드 본문과 속성 초깃값을 잘라낸다 */
function classCuts(node: ts.ClassLikeDeclaration): Range[] {
  const cuts: Range[] = [...modifierCut(node)];
  for (const member of node.members) {
    const isPrivate =
      hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
      (member.name !== undefined && ts.isPrivateIdentifier(member.name)) ||
      ts.isClassStaticBlockDeclaration(member);
    if (isPrivate) {
      cuts.push({ pos: member.pos, end: member.end });
      continue;
    }
    if (ts.isPropertyDeclaration(member) && member.initializer) {
      const before = member.type ?? member.exclamationToken ?? member.questionToken ?? member.name;
      cuts.push({ pos: before.end, end: member.initializer.end });
    } else if ('body' in member) {
      cuts.push(...bodyCut(member as { body?: ts.Node }));
    }
  }
  return cuts;
}

function memberName(sf: ts.SourceFile, member: ts.TypeElement): string | undefined {
  const name = member.name;
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return normalizeTsText(name.getText(sf));
}

/**
 * 속성과 메서드 시그니처를 필드로 떼어 내고 시그니처에서 잘라낼 범위를 돌려준다.
 * 호출, 생성, 인덱스 시그니처는 이름이 없어 시그니처에 남긴다. 같은 이름의 메서드 오버로드는 합친다
 */
function splitFields(
  sf: ts.SourceFile,
  members: ts.NodeArray<ts.TypeElement>,
): { fields: FieldInfo[]; cuts: Range[] } {
  const byName = new Map<string, FieldInfo>();
  const cuts: Range[] = [];
  for (const member of members) {
    if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue;
    const name = memberName(sf, member);
    if (name === undefined) continue;
    cuts.push({ pos: member.pos, end: member.end });
    const signature = normalizeTsText(member.getText(sf)).replace(/[;,]$/, '');
    const prev = byName.get(name);
    if (prev) {
      prev.signature = `${prev.signature} ; ${signature}`;
      prev.optional ||= member.questionToken !== undefined;
      continue;
    }
    byName.set(name, {
      name,
      kind: ts.isMethodSignature(member) ? 'method' : 'property',
      optional: member.questionToken !== undefined,
      readonly: hasModifier(member, ts.SyntaxKind.ReadonlyKeyword),
      signature,
    });
  }
  return { fields: [...byName.values()], cuts };
}

function variableKeyword(flags: ts.NodeFlags): 'const' | 'let' | 'var' {
  if (flags & ts.NodeFlags.Const) return 'const';
  if (flags & ts.NodeFlags.Let) return 'let';
  return 'var';
}

function describeVariable(
  sf: ts.SourceFile,
  stmt: ts.VariableStatement,
  decl: ts.VariableDeclaration,
): Omit<ExportInfo, 'path'> {
  const keyword = variableKeyword(stmt.declarationList.flags);
  const name = decl.name.getText(sf);
  if (decl.type) {
    return {
      kind: keyword,
      signature: `${keyword} ${name}: ${normalizeTsText(decl.type.getText(sf))}`,
    };
  }
  const init = decl.initializer && unwrapExpression(decl.initializer);
  if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
    return {
      kind: 'function',
      signature: `${keyword} ${name} = ${cutText(sf, init, [...modifierCut(init), ...bodyCut(init)])}`,
    };
  }
  return { kind: keyword, signature: `${keyword} ${name}` };
}

/** 선언 하나를 종류와 시그니처로 */
function describeDeclaration(
  sf: ts.SourceFile,
  node: ts.Statement,
): Omit<ExportInfo, 'path'> | undefined {
  if (ts.isFunctionDeclaration(node)) {
    return {
      kind: 'function',
      signature: cutText(sf, node, [...modifierCut(node), ...bodyCut(node)]),
    };
  }
  if (ts.isClassDeclaration(node)) {
    return { kind: 'class', signature: cutText(sf, node, classCuts(node)) };
  }
  if (ts.isInterfaceDeclaration(node)) {
    const { fields, cuts } = splitFields(sf, node.members);
    return {
      kind: 'interface',
      signature: cutText(sf, node, [...modifierCut(node), ...cuts]),
      fields,
    };
  }
  if (ts.isTypeAliasDeclaration(node)) {
    if (ts.isTypeLiteralNode(node.type)) {
      const { fields, cuts } = splitFields(sf, node.type.members);
      return {
        kind: 'type',
        signature: cutText(sf, node, [...modifierCut(node), ...cuts]),
        fields,
      };
    }
    return { kind: 'type', signature: cutText(sf, node, modifierCut(node)) };
  }
  if (ts.isEnumDeclaration(node)) {
    return { kind: 'enum', signature: cutText(sf, node, modifierCut(node)) };
  }
  if (ts.isModuleDeclaration(node)) {
    return { kind: 'namespace', signature: cutText(sf, node, modifierCut(node)) };
  }
  return undefined;
}

function declarationName(node: ts.Statement): string | undefined {
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isModuleDeclaration(node)) &&
    node.name &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
  ) {
    return node.name.text;
  }
  return undefined;
}

/** 인터페이스 병합. 같은 이름 필드는 시그니처를 이어 붙인다 */
function mergeFields(
  a: FieldInfo[] | undefined,
  b: FieldInfo[] | undefined,
): { fields?: FieldInfo[] } {
  if (!a && !b) return {};
  const byName = new Map<string, FieldInfo>();
  for (const f of [...(a ?? []), ...(b ?? [])]) {
    const prev = byName.get(f.name);
    byName.set(
      f.name,
      prev
        ? {
            ...prev,
            signature: `${prev.signature} ; ${f.signature}`,
            optional: prev.optional && f.optional,
          }
        : { ...f },
    );
  }
  return { fields: [...byName.values()] };
}

/**
 * 같은 이름의 선언을 합친다. 함수 오버로드는 본문 없는 시그니처만 남기고
 * 인터페이스 병합은 선언을 이어 붙인다
 */
class ExportBuilder {
  private readonly entries = new Map<string, { info: ExportInfo; overloads: string[] }>();

  add(name: string, info: ExportInfo, isOverload = false): void {
    const prev = this.entries.get(name);
    if (!prev) {
      this.entries.set(name, { info, overloads: isOverload ? [info.signature] : [] });
      return;
    }
    if (prev.info.kind !== info.kind) return;
    if (isOverload) prev.overloads.push(info.signature);
    else if (info.kind !== 'function') {
      prev.info = {
        ...prev.info,
        signature: `${prev.info.signature} ; ${info.signature}`,
        ...mergeFields(prev.info.fields, info.fields),
      };
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  build(): ExportMap {
    const out: ExportMap = new Map();
    for (const [name, { info, overloads }] of this.entries) {
      out.set(name, overloads.length > 0 ? { ...info, signature: overloads.join(' ; ') } : info);
    }
    return out;
  }
}

/** 파일이 밖으로 내보내는 심볼을 모은다. re-export와 `export *`를 따라간다 */
class ExportCollector {
  private readonly memo = new Map<string, ExportMap>();
  private readonly inProgress = new Set<string>();

  constructor(private readonly ws: TsWorkspace) {}

  exportsOf(path: string): ExportMap {
    const hit = this.memo.get(path);
    if (hit) return hit;
    // 순환 re-export는 빈 목록으로 끊는다
    if (this.inProgress.has(path)) return new Map();
    this.inProgress.add(path);
    const result = this.collect(path);
    this.inProgress.delete(path);
    this.memo.set(path, result);
    return result;
  }

  private external(spec: string, name: string): ExportInfo {
    return { kind: 're-export', signature: `${name} from '${spec}'` };
  }

  /** 다른 모듈에서 이름 하나를 가져온다 */
  private fromModule(fromFile: string, spec: string, name: string): ExportInfo {
    const target = this.ws.resolveModule(fromFile, spec);
    if (!target) return this.external(spec, name);
    return (
      this.exportsOf(target).get(name) ?? {
        kind: 'unresolved',
        signature: `${name} from '${spec}'`,
        path: target,
      }
    );
  }

  /** 파일 안에서 이름이 가리키는 선언. 들여온 이름이면 그 모듈로 따라간다 */
  private localInfo(sf: ts.SourceFile, name: string): ExportInfo {
    const path = sf.fileName;
    for (const stmt of sf.statements) {
      if (declarationName(stmt) === name) {
        const info = describeDeclaration(sf, stmt);
        if (info) return { ...info, path };
      }
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.name.text === name) {
            return { ...describeVariable(sf, stmt, decl), path };
          }
        }
      }
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const ns = stmt.importClause?.namedBindings;
        if (ns && ts.isNamespaceImport(ns) && ns.name.text === name) {
          return this.namespaceInfo(path, stmt.moduleSpecifier.text);
        }
      }
    }
    const imported = findImportOf(sf, name);
    if (imported) return this.fromModule(path, imported.spec, imported.imported);
    return { kind: 'unknown', signature: name, path };
  }

  private namespaceInfo(fromFile: string, spec: string): ExportInfo {
    const target = this.ws.resolveModule(fromFile, spec);
    if (!target) return { kind: 'namespace', signature: `* from '${spec}'` };
    const names = [...this.exportsOf(target).keys()].sort(compareCodeUnits);
    return { kind: 'namespace', signature: `{ ${names.join(', ')} }`, path: target };
  }

  /** 파일이 이름을 적어 내보내는 것만. `export *`로 넘겨받는 이름은 뺀다 */
  namedExportsOf(path: string): string[] {
    const own = this.collectNamed(path);
    return own ? [...own.out.build().keys()] : [];
  }

  private collectNamed(path: string): { out: ExportBuilder; stars: string[] } | undefined {
    const sf = this.ws.parse(path);
    if (!sf) return undefined;
    const out = new ExportBuilder();
    const stars: string[] = [];

    for (const stmt of sf.statements) {
      if (ts.isExportDeclaration(stmt)) {
        const spec =
          stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
            ? stmt.moduleSpecifier.text
            : undefined;
        const clause = stmt.exportClause;
        if (!clause) {
          if (spec) stars.push(spec);
        } else if (ts.isNamespaceExport(clause)) {
          if (spec) out.add(clause.name.text, this.namespaceInfo(path, spec));
        } else {
          for (const el of clause.elements) {
            const local = el.propertyName?.text ?? el.name.text;
            const info = spec ? this.fromModule(path, spec, local) : this.localInfo(sf, local);
            out.add(el.name.text, info);
          }
        }
        continue;
      }
      if (ts.isExportAssignment(stmt)) {
        const expr = unwrapExpression(stmt.expression);
        out.add(
          'default',
          ts.isIdentifier(expr)
            ? this.localInfo(sf, expr.text)
            : { kind: 'value', signature: ts.SyntaxKind[expr.kind], path },
        );
        continue;
      }
      if (!hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) continue;
      if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword) && ts.isModuleDeclaration(stmt)) {
        if (ts.isStringLiteral(stmt.name)) continue; // declare module 'x'는 내보내기가 아니다
      }
      const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          for (const name of bindingNames(decl.name)) {
            out.add(name, { ...describeVariable(sf, stmt, decl), path });
          }
        }
        continue;
      }
      const info = describeDeclaration(sf, stmt);
      const name = isDefault ? 'default' : declarationName(stmt);
      if (!info || !name) continue;
      const isOverload = ts.isFunctionDeclaration(stmt) && !stmt.body;
      out.add(name, { ...info, path }, isOverload);
    }
    return { out, stars };
  }

  private collect(path: string): ExportMap {
    const own = this.collectNamed(path);
    if (!own) return new Map();
    const { out, stars } = own;

    // `export *`는 명시한 내보내기보다 약하고 default를 넘기지 않는다
    for (const spec of stars) {
      const target = this.ws.resolveModule(path, spec);
      if (!target) {
        const key = `*:${spec}`;
        if (!out.has(key)) out.add(key, { kind: 're-export-all', signature: `* from '${spec}'` });
        continue;
      }
      for (const [name, info] of this.exportsOf(target)) {
        if (name !== 'default' && !out.has(name)) out.add(name, info);
      }
    }
    return out.build();
  }
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : bindingNames(el.name)));
}

/** 모듈 하나가 이름을 적어 내보낸 것 */
export interface ModuleExport {
  name: string;
  /** 내보낸 파일. 레포 루트 기준, `/` 구분 */
  path: string;
}

const MODULE_SOURCE = /\.[cm]?[jt]sx?$/;

/**
 * 패키지 진입점과 상관없이 파일마다 내보내는 이름을 모은다. TS와 JS만 읽고 추출기가 기본으로 빼는 자리
 * (테스트, fixture, 빌드 산출물)는 안 본다. `export *`는 이름이 이 파일에 없고 원본 파일의 것이라 안 따라간다
 */
export function collectModuleExports(
  source: RepoSource,
  includes: (path: string) => boolean,
): ModuleExport[] {
  const paths = source
    .listFiles()
    .filter((p) => MODULE_SOURCE.test(p) && !matchesAny(p, DEFAULT_EXCLUDE) && includes(p));
  if (paths.length === 0) return [];
  source.prefetch?.(paths);
  const collector = new ExportCollector(new TsWorkspace(source));
  return paths.flatMap((path) => collector.namedExportsOf(path).map((name) => ({ name, path })));
}

const FALLBACK_ENTRIES = ['src/index.ts', 'src/index.tsx', 'index.ts', 'index.tsx'];

interface EntryCandidate {
  name: string;
  target: string;
  resolved: string | undefined;
  manifestPath: string;
  /** package.json 밖에서 찾은 진입점이면 어디서 찾았는지 */
  via?: 'tsconfig-paths' | 'project.json';
  /** exports 와일드카드 항목에서 편 진입점이면 그 키 */
  pattern?: string;
}

/** exports subpath를 소비자가 import하는 이름으로 바꾼다. `.`은 패키지 이름 그대로다 */
function entryName(pkgName: string, subpath: string): string {
  return subpath === '.' ? pkgName : `${pkgName}/${subpath.replace(/^\.\//, '')}`;
}

function packageEntries(ws: TsWorkspace, files: readonly string[]): EntryCandidate[] {
  const out: EntryCandidate[] = [];
  for (const pkg of ws.packages) {
    for (const e of patternEntries(ws, pkg, files)) {
      out.push({
        name: entryName(pkg.name, e.subpath),
        target: e.target,
        resolved: e.resolved,
        manifestPath: pkg.manifestPath,
        pattern: e.pattern,
      });
    }
    let entries = packageEntryTargets(pkg.manifest);
    if (Object.keys(entries).length === 0) {
      const fallback = FALLBACK_ENTRIES.find((f) => {
        const p = joinRel(pkg.dir, f);
        return p !== undefined && ws.exists(p);
      });
      if (!fallback) continue;
      entries = { '.': `./${fallback}` };
    }
    for (const subpath of Object.keys(entries).sort(compareCodeUnits)) {
      const target = entries[subpath]!;
      out.push({
        name: entryName(pkg.name, subpath),
        target,
        resolved: ws.resolveEntryTarget(pkg.dir, target),
        manifestPath: pkg.manifestPath,
      });
    }
  }
  return out;
}

/**
 * package.json이 없는 라이브러리. tsconfig paths의 `*` 없는 별칭을 진입점으로 본다.
 * project.json 라이브러리는 sourceRoot의 index를 진입점으로 보는데 별칭이 이미 그 파일을
 * 가리키면 뺀다. 별칭이 `/mocks`처럼 보조 진입점만 가리키면 index는 따로 남는다.
 * index가 없으면 예전처럼 별칭이 그 라이브러리 안을 가리키는지로 판단한다
 */
function workspaceLibraryEntries(
  ws: TsWorkspace,
  ctx: ExtractorContext,
  taken: Set<string>,
): EntryCandidate[] {
  const out: EntryCandidate[] = [];
  const claimedDirs: string[] = [];
  const claimedFiles = new Set<string>();
  const configPath = ws.paths.configPath;
  if (configPath) {
    for (const alias of [...ws.paths.aliases.keys()].sort(compareCodeUnits)) {
      if (alias.includes('*') || taken.has(alias)) continue;
      const resolved = ws.resolvePathAlias(alias);
      const target = ws.paths.aliases.get(alias)?.[0] ?? '';
      out.push({ name: alias, target, resolved, manifestPath: configPath, via: 'tsconfig-paths' });
      if (resolved) {
        claimedDirs.push(dirnameOf(resolved));
        claimedFiles.add(resolved);
      }
    }
  }
  const projectFiles = ctx.files.filter((f) => f === 'project.json' || f.endsWith('/project.json'));
  for (const file of projectFiles.sort(compareCodeUnits)) {
    const project = readJson(ctx.source, file);
    if (!isRecord(project) || project['projectType'] !== 'library') continue;
    const dir = dirnameOf(file);
    const sourceRoot =
      typeof project['sourceRoot'] === 'string' ? project['sourceRoot'] : joinRel(dir, 'src')!;
    const target = `${sourceRoot}/index.ts`;
    const resolved = ws.resolveEntryTarget('.', target);
    const claimed = resolved
      ? claimedFiles.has(resolved)
      : claimedDirs.some((d) => d === sourceRoot || d.startsWith(`${sourceRoot}/`) || d === dir);
    if (claimed) continue;
    const name = typeof project['name'] === 'string' ? project['name'] : dir;
    if (taken.has(name)) continue;
    out.push({
      name,
      target,
      resolved,
      manifestPath: file,
      via: 'project.json',
    });
  }
  return out;
}

function extract(ctx: ExtractorContext): ExtractedStructure {
  const ws = new TsWorkspace(ctx.source);
  const collector = new ExportCollector(ws);
  const b = new StructureBuilder();

  const entries = packageEntries(ws, ctx.files);
  entries.push(...workspaceLibraryEntries(ws, ctx, new Set(entries.map((e) => e.name))));
  for (const entry of entries) {
    const { name: entryName, target, resolved } = entry;
    const exported = resolved ? collector.exportsOf(resolved) : new Map<string, ExportInfo>();
    // 와일드카드로 편 파일은 수백 개라 내보내는 이름이 없는 파일(타입 보강, 실행 스크립트)까지
    // 진입점으로 두면 목록만 길어진다. 명시한 진입점은 비어 있어도 그대로 둔다
    if (entry.pattern !== undefined && exported.size === 0) continue;
    const entryId = b.item(
      'ts-entry',
      [entryName],
      entryName,
      {
        target,
        resolved: resolved !== undefined,
        ...(entry.via ? { via: entry.via } : {}),
        ...(entry.pattern ? { pattern: entry.pattern } : {}),
      },
      resolved ?? entry.manifestPath,
    );
    if (!resolved) continue;
    for (const [name, info] of exported) {
      const id = b.item(
        'ts-export',
        [entryName, name],
        `${entryName}#${name}`,
        { kind: info.kind, signature: info.signature },
        info.path,
      );
      b.relation('exports', entryId, id);
      for (const field of info.fields ?? []) {
        const fieldId = b.item(
          'ts-field',
          [entryName, name, field.name],
          `${entryName}#${name}.${field.name}`,
          {
            kind: field.kind,
            optional: field.optional,
            readonly: field.readonly,
            signature: field.signature,
          },
          info.path,
        );
        b.relation('has-field', id, fieldId);
      }
    }
  }
  return b.build();
}

/**
 * 패키지 진입점에서 밖으로 내보내는 심볼. package.json exports(없으면 types, module, main)로
 * 진입점을 찾는다. exports 와일드카드 항목은 패턴에 맞는 소스 파일 하나하나를 진입점으로 편다.
 * package.json 없이 tsconfig paths나 project.json으로만 묶인 라이브러리도 진입점으로 본다.
 * 빌드 산출물 경로는 소스 파일로 옮겨 읽는다. re-export와 `export *`를 따라가고
 * 시그니처는 본문과 초깃값, 주석을 빼고 담아서 구현만 바뀐 건 수정으로 안 나온다.
 * 인터페이스와 객체 타입 별칭은 필드를 `ts-field` 항목으로 하나씩 떼어 낸다. 선택 필드 하나를
 * 더한 걸 심볼 전체의 수정이 아니라 필드 추가로 보게 하려는 것이다
 */
export const tsPublicApiExtractor: Extractor = {
  id: 'ts-public-api',
  family: 'public-api',
  riskTier: 'read-only',
  description: '패키지 진입점에서 내보내는 TS 심볼과 시그니처',
  sources: [
    'package.json',
    '**/package.json',
    '**/*.{ts,tsx,mts,cts}',
    ...ROOT_TSCONFIGS,
    '**/project.json',
  ],
  exclude: DEFAULT_EXCLUDE,
  version: 5,
  extract,
};
