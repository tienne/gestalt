import type { ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import { DEFAULT_EXCLUDE, dirnameOf } from '../extractors/shared.js';
import { dbSchemaKind, pluralize, SchemaState, snakeCase } from './db-model.js';
import { optionString, optionStrings, readRequired } from './define.js';
import {
  bracketBody,
  labeledArgs,
  matchBracket,
  splitTopLevel,
  stringValue,
  stripCComments,
  stripHashComments,
} from './parsers.js';

/**
 * 소스 코드의 ORM 선언(JPA 엔티티, Ecto 스키마, GORM과 xorm 모델)을 정적으로 읽는 DB 스키마
 * 추출기. ORM 기본 이름 규칙을 흉내 낸다. 따라가지 못하는 선언(다른 모듈의 엔티티, 계산식
 * 인자)은 그 관계만 빠진다
 */

export function underAny(file: string, roots: readonly string[] | undefined): boolean {
  if (!roots) return true;
  return roots.some((r) => {
    const root = r.replace(/^\.\//, '').replace(/\/$/, '');
    return file === root || file.startsWith(`${root}/`);
  });
}

// ── JPA ──

interface JpaMember {
  annotations: Map<string, string>;
  name: string;
  type: string;
  nullableType: boolean;
}

interface JpaClass {
  name: string;
  path: string;
  annotations: Map<string, string>;
  parent?: string;
  members: JpaMember[];
}

/** 문장 앞쪽의 `@Name(args)`를 떼어 모은다 */
function takeAnnotations(text: string, into: Map<string, string>): string {
  let rest = text.trim();
  for (;;) {
    const m = /^@(?:[\w.]+\.)?(\w+)(?::\w+)?/.exec(rest);
    if (!m) return rest;
    let end = m[0].length;
    let args = '';
    if (rest[end] === '(') {
      const close = matchBracket(rest, end);
      args = rest.slice(end + 1, close === -1 ? rest.length : close);
      end = close === -1 ? rest.length : close + 1;
    }
    into.set(m[1]!, args);
    rest = rest.slice(end).trim();
  }
}

const JAVA_FIELD =
  /^((?:(?:private|protected|public|static|final|transient|volatile)\s+)*)([\w.]+(?:<[^]*>)?(?:\[\])?)\s+(\w+)\s*(?:=[^]*)?$/;
const KOTLIN_PROP =
  /^(?:(?:private|protected|internal|public|open|override|lateinit|final)\s+)*(?:val|var)\s+(\w+)\s*:\s*([\w.]+(?:<[^]*>)?)(\?)?\s*(?:=[^]*)?$/;

function jpaMembers(body: string, kotlin: boolean): JpaMember[] {
  const out: JpaMember[] = [];
  let pending = new Map<string, string>();
  // 깊이 0에서 문장을 나눈다. 메서드 본문은 한 조각으로 묶이므로 괄호가 있으면 건너뛴다
  for (const piece of splitTopLevel(body.replace(/\n/g, kotlin ? ';' : ' '), ';')) {
    const annotations = new Map(pending);
    const rest = takeAnnotations(piece, annotations);
    if (!rest) {
      pending = annotations;
      continue;
    }
    pending = new Map();
    if (kotlin) {
      const m = KOTLIN_PROP.exec(rest);
      if (m) out.push({ annotations, name: m[1]!, type: m[2]!, nullableType: Boolean(m[3]) });
      continue;
    }
    const m = JAVA_FIELD.exec(rest);
    if (!m || /\bstatic\b|\btransient\b/.test(m[1]!)) continue;
    out.push({
      annotations,
      name: m[3]!,
      type: m[2]!,
      nullableType: !/^(int|long|short|byte|boolean|double|float|char)$/.test(m[2]!),
    });
  }
  return out;
}

export function jpaClasses(text: string, path: string): JpaClass[] {
  const kotlin = path.endsWith('.kt');
  const src = stripCComments(text);
  if (!/\b(jakarta|javax)\.persistence\b/.test(src)) return [];
  const out: JpaClass[] = [];
  const header =
    /((?:@[\w.]+(?:\([^)]*(?:\([^)]*\)[^)]*)*\))?\s*)+)(?:(?:public|abstract|open|data|final|internal|sealed)\s+)*class\s+(\w+)/g;
  for (const m of src.matchAll(header)) {
    const annotations = new Map<string, string>();
    takeAnnotations(m[1]!, annotations);
    if (!['Entity', 'MappedSuperclass', 'Embeddable'].some((a) => annotations.has(a))) continue;
    let i = m.index! + m[0].length;
    const members: JpaMember[] = [];
    if (kotlin && src[i] === '(') {
      const close = matchBracket(src, i);
      members.push(...jpaMembers(splitTopLevel(src.slice(i + 1, close)).join(';'), true));
      i = close + 1;
    }
    const brace = src.indexOf('{', i);
    const between = src.slice(i, brace === -1 ? undefined : brace);
    const parent = (kotlin ? /:\s*([\w.]+)\s*\(/ : /\bextends\s+([\w.]+)/).exec(between)?.[1];
    if (brace !== -1) members.push(...jpaMembers(bracketBody(src, brace), kotlin));
    out.push({
      name: m[2]!,
      path,
      annotations,
      members,
      ...(parent ? { parent: parent.split('.').pop()! } : {}),
    });
  }
  return out;
}

const annotationString = (args: string | undefined, key: string) =>
  args === undefined
    ? undefined
    : stringValue(labeledArgs(args.replace(/(\w+)\s*=/g, '$1:')).get(key));

function jpaModel(classes: JpaClass[], naming: string) {
  const state = new SchemaState();
  const byName = new Map(classes.map((c) => [c.name, c]));
  const physical = (n: string) => (naming === 'snake' ? snakeCase(n) : n);
  const rootOf = (c: JpaClass): JpaClass => {
    const p = c.parent ? byName.get(c.parent) : undefined;
    return p && p.annotations.has('Entity') ? rootOf(p) : c;
  };
  const strategy = (c: JpaClass) =>
    /JOINED|TABLE_PER_CLASS/.exec(rootOf(c).annotations.get('Inheritance') ?? '')?.[0] ??
    'SINGLE_TABLE';
  const tableOf = (c: JpaClass): string => {
    const own = annotationString(c.annotations.get('Table'), 'name');
    if (c !== rootOf(c) && strategy(c) === 'SINGLE_TABLE') return tableOf(rootOf(c));
    const schema = annotationString(c.annotations.get('Table'), 'schema');
    const name = own ?? physical(annotationString(c.annotations.get('Entity'), 'name') ?? c.name);
    return schema ? `${schema}.${name}` : name;
  };
  /** 상속받은 칸까지. MappedSuperclass는 늘, 엔티티 부모는 TABLE_PER_CLASS일 때만 내려받는다 */
  const membersOf = (c: JpaClass): JpaMember[] => {
    const p = c.parent ? byName.get(c.parent) : undefined;
    if (!p) return c.members;
    const inherit =
      p.annotations.has('MappedSuperclass') ||
      (p.annotations.has('Entity') && strategy(c) === 'TABLE_PER_CLASS');
    return inherit ? [...membersOf(p), ...c.members] : c.members;
  };
  const idOf = (c: JpaClass) =>
    membersOf(c).find((f) => f.annotations.has('Id') || f.annotations.has('EmbeddedId'));
  const entities = classes
    .filter((c) => c.annotations.has('Entity'))
    .sort((a, b) => compareCodeUnits(a.name, b.name));
  for (const c of entities) {
    const table = tableOf(c);
    state.table(table, c.path);
    const root = rootOf(c);
    if (c !== root && strategy(c) === 'JOINED') {
      const id = idOf(root);
      const col = id
        ? (annotationString(id.annotations.get('Column'), 'name') ?? physical(id.name))
        : 'id';
      state.column(table, { name: col, type: id?.type ?? 'Long', nullable: false });
      state.primaryKey(table, [col]);
      state.foreignKey({ table, columns: [col], refTable: tableOf(root), refColumns: [col] });
    }
    if (
      c === root &&
      c.annotations.has('Inheritance') === false &&
      entities.some((e) => e !== c && rootOf(e) === c)
    ) {
      const disc = annotationString(c.annotations.get('DiscriminatorColumn'), 'name') ?? 'dtype';
      state.column(table, { name: disc, type: 'String', nullable: false });
    }
    for (const f of membersOf(c)) {
      const a = f.annotations;
      if (
        a.has('Transient') ||
        a.has('OneToMany') ||
        a.has('ManyToMany') ||
        a.has('ElementCollection') ||
        a.has('Embedded') ||
        a.has('Formula')
      )
        continue;
      const target = byName.get(f.type.replace(/<.*$/, '').split('.').pop()!);
      if ((a.has('ManyToOne') || a.has('OneToOne')) && target) {
        if (annotationString(a.get('OneToOne'), 'mappedBy')) continue;
        const refId = idOf(target);
        const refCol = refId
          ? (annotationString(refId.annotations.get('Column'), 'name') ?? physical(refId.name))
          : 'id';
        const col =
          annotationString(a.get('JoinColumn'), 'name') ?? `${physical(f.name)}_${refCol}`;
        const optional =
          /optional\s*=\s*false/.test(a.get('ManyToOne') ?? a.get('OneToOne') ?? '') ||
          /nullable\s*=\s*false/.test(a.get('JoinColumn') ?? '');
        state.column(table, { name: col, type: refId?.type ?? 'Long', nullable: !optional });
        state.foreignKey({
          table,
          columns: [col],
          refTable: tableOf(target),
          refColumns: [refCol],
        });
        continue;
      }
      const column = a.get('Column');
      const name = annotationString(column, 'name') ?? physical(f.name);
      const isId = a.has('Id') || a.has('EmbeddedId');
      const notNull =
        isId || /nullable\s*=\s*false/.test(column ?? '') || a.has('NotNull') || !f.nullableType;
      const length = /length\s*=\s*(\d+)/.exec(column ?? '')?.[1];
      state.column(table, {
        name,
        type: `${f.type}${length ? `(${length})` : ''}`,
        nullable: !notNull,
      });
      if (isId) state.primaryKey(table, [name]);
      if (/unique\s*=\s*true/.test(column ?? '')) state.index(table, [name], true);
    }
    for (const idx of (c.annotations.get('Table') ?? '').matchAll(
      /@(?:[\w.]+\.)?Index\s*\(([^)]*)\)/g,
    )) {
      const cols = (/columnList\s*=\s*"([^"]*)"/.exec(idx[1]!)?.[1] ?? '')
        .split(',')
        .map((s) => s.trim().split(/\s+/)[0]!)
        .filter(Boolean);
      state.index(
        table,
        cols,
        /unique\s*=\s*true/.test(idx[1]!),
        /name\s*=\s*"([^"]*)"/.exec(idx[1]!)?.[1],
      );
    }
  }
  return state.toModel();
}

export const jpaSchema = dbSchemaKind({
  id: 'jpa-schema',
  description: 'JPA 엔티티 애너테이션(Java, Kotlin)에서 읽은 테이블과 조인 칸',
  sources: ['**/*.java', '**/*.kt'],
  exclude: [
    ...DEFAULT_EXCLUDE,
    '**/src/test*/**',
    '**/src/*Test/**',
    '**/testFixtures/**',
    '**/build/**',
    '**/target/**',
  ],
  version: 1,
  read(ctx) {
    const roots = optionStrings(ctx, 'paths');
    const classes = ctx.files
      .filter((f) => underAny(f, roots))
      .flatMap((f) => jpaClasses(readRequired(ctx, f, 'JPA 소스'), f));
    return jpaModel(classes, optionString(ctx, 'naming', 'jpa')!);
  },
});

// ── Ecto ──

const exAtom = (v: string | undefined) => {
  const t = v?.trim();
  if (t === undefined) return undefined;
  return stringValue(t) ?? (t.startsWith(':') ? t.slice(1) : t);
};

interface EctoSchema {
  module: string;
  table: string;
  path: string;
  primaryKey: { name: string; type: string } | false;
  fkType: string;
  lines: string[];
}

export function ectoSchemas(text: string, path: string): EctoSchema[] {
  const lines = stripHashComments(text).split('\n');
  const out: EctoSchema[] = [];
  let module = '';
  let prefix = '';
  let primaryKey: EctoSchema['primaryKey'] = { name: 'id', type: 'id' };
  let fkType = 'id';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mod = /^\s*defmodule\s+([\w.]+)\s+do/.exec(line);
    if (mod) {
      module = mod[1]!;
      prefix = '';
      primaryKey = { name: 'id', type: 'id' };
      fkType = 'id';
      continue;
    }
    const attr = /^\s*@(primary_key|schema_prefix|foreign_key_type)\s+(.+)$/.exec(line);
    if (attr) {
      if (attr[1] === 'schema_prefix') prefix = exAtom(attr[2]) ?? '';
      else if (attr[1] === 'foreign_key_type') fkType = exAtom(attr[2]) ?? 'id';
      else if (attr[2]!.trim() === 'false') primaryKey = false;
      else {
        const parts = splitTopLevel(bracketBody(attr[2]!.trim(), 0));
        primaryKey = { name: exAtom(parts[0]) ?? 'id', type: exAtom(parts[1]) ?? 'id' };
      }
      continue;
    }
    const schema = /^(\s*)schema\s+"([^"]+)"\s+do\s*$/.exec(line);
    if (!schema) continue;
    const indent = schema[1]!;
    const body: string[] = [];
    for (i++; i < lines.length && !new RegExp(`^${indent}end\\b`).test(lines[i]!); i++)
      body.push(lines[i]!.trim());
    out.push({
      module,
      table: prefix ? `${prefix}.${schema[2]}` : schema[2]!,
      path,
      primaryKey,
      fkType,
      lines: body,
    });
  }
  return out;
}

function ectoModel(schemas: EctoSchema[]) {
  const state = new SchemaState();
  const byModule = new Map(schemas.map((s) => [s.module, s]));
  const short = (mod: string, from: string) =>
    byModule.get(mod) ??
    [...byModule.values()].find(
      (s) => s.module.endsWith(`.${mod}`) && s.module.startsWith(from.split('.')[0]!),
    );
  for (const s of [...schemas].sort((a, b) => compareCodeUnits(a.table, b.table))) {
    state.table(s.table, s.path);
    const pk: string[] = [];
    if (s.primaryKey) {
      state.column(s.table, { name: s.primaryKey.name, type: s.primaryKey.type, nullable: false });
      pk.push(s.primaryKey.name);
    }
    for (const line of s.lines) {
      const m = /^(field|belongs_to|timestamps)\b\s*\(?(.*?)\)?$/.exec(line);
      if (!m) continue;
      const args = labeledArgs(m[2]!);
      if (m[1] === 'timestamps') {
        const type = exAtom(args.get('type')) ?? 'naive_datetime';
        for (const k of ['inserted_at', 'updated_at']) {
          if (exAtom(args.get(k)) !== 'false')
            state.column(s.table, { name: exAtom(args.get(k)) ?? k, type, nullable: false });
        }
        continue;
      }
      const name = exAtom(args.get('0'))!;
      if (m[1] === 'field') {
        if (exAtom(args.get('virtual')) === 'true') continue;
        const col = exAtom(args.get('source')) ?? name;
        const type = args.get('1')?.trim() ?? ':string';
        const values = args.get('values');
        state.column(s.table, {
          name: col,
          type: `${exAtom(type)}${values ? ` ${values.trim()}` : ''}`,
          nullable: true,
          ...(args.has('default') ? { default: args.get('default')!.trim() } : {}),
        });
        if (exAtom(args.get('primary_key')) === 'true') pk.push(col);
        continue;
      }
      if (exAtom(args.get('define_field')) === 'false') continue;
      const col = exAtom(args.get('foreign_key')) ?? `${name}_id`;
      state.column(s.table, {
        name: col,
        type: exAtom(args.get('type')) ?? s.fkType,
        nullable: true,
      });
      const target = short(args.get('1')?.trim() ?? '', s.module);
      if (target) {
        const ref =
          exAtom(args.get('references')) ?? (target.primaryKey ? target.primaryKey.name : 'id');
        state.foreignKey({
          table: s.table,
          columns: [col],
          refTable: target.table,
          refColumns: [ref],
        });
      }
    }
    if (pk.length > 0) state.primaryKey(s.table, pk);
  }
  return state.toModel();
}

export const ectoSchema = dbSchemaKind({
  id: 'ecto-schema',
  description: 'Ecto schema 매크로에서 읽은 테이블, 칸, belongs_to 외래키',
  sources: ['**/lib/**/*.ex'],
  exclude: [...DEFAULT_EXCLUDE, '**/deps/**', '**/_build/**'],
  version: 1,
  read(ctx) {
    const roots = optionStrings(ctx, 'paths');
    return ectoModel(
      ctx.files
        .filter((f) => underAny(f, roots))
        .flatMap((f) => ectoSchemas(readRequired(ctx, f, 'Ecto 소스'), f)),
    );
  },
});

// ── Go ORM (GORM, xorm) ──

interface GoStruct {
  dir: string;
  name: string;
  body: string;
  path: string;
}

interface GoModelRef {
  dir: string;
  name: string;
  orm: 'gorm' | 'xorm';
}

const GO_TIME_TYPES =
  /^(\*?)(time\.Time|sql\.Null\w+|null\.\w+|json\.RawMessage|datatypes\.\w+|decimal\.Decimal|uuid\.UUID|gorm\.DeletedAt)$/;

/** xorm 기본 SnakeMapper. 대문자마다 앞에 `_`를 붙인다(`OwnerID` → `owner_i_d`) */
export function xormSnake(name: string): string {
  return name.replace(/(?!^)[A-Z]/g, (c) => `_${c}`).toLowerCase();
}

function goImports(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const block = /^import\s*\(([^)]*)\)/m.exec(text)?.[1] ?? '';
  const singles = [...text.matchAll(/^import\s+((?:\w+\s+)?"[^"]+")/gm)].map((m) => m[1]!);
  for (const line of [...block.split('\n'), ...singles]) {
    const m = /^\s*(\w+\s+)?"([^"]+)"/.exec(line);
    if (m) out.set(m[1]?.trim() ?? m[2]!.split('/').pop()!, m[2]!);
  }
  return out;
}

function goOrmModel(ctx: ExtractorContext, files: string[]) {
  const texts = new Map(files.map((f) => [f, stripCComments(readRequired(ctx, f, 'Go 소스'))]));
  const structs = new Map<string, GoStruct>();
  const tableNames = new Map<string, string>();
  for (const [f, text] of texts) {
    const dir = dirnameOf(f);
    for (const m of text.matchAll(/^type\s+(\w+)\s+struct\s*\{/gm)) {
      structs.set(`${dir}|${m[1]}`, {
        dir,
        name: m[1]!,
        body: bracketBody(text, m.index! + m[0].length - 1),
        path: f,
      });
    }
    for (const m of text.matchAll(
      /^func\s*\(\s*(?:\w+\s+)?\*?(\w+)\s*\)\s*TableName\(\)\s*string\s*\{\s*return\s+"([^"]+)"/gm,
    )) {
      tableNames.set(`${dir}|${m[1]}`, m[2]!);
    }
  }
  const modules = files
    .map((f) => f.replace(/[^/]+$/, 'go.mod'))
    .concat('go.mod')
    .filter((m, i, all) => all.indexOf(m) === i)
    .map((m) => ({
      dir: dirnameOf(m),
      path: /^module\s+(\S+)/m.exec(ctx.source.readFile(m) ?? '')?.[1],
    }))
    .filter((m): m is { dir: string; path: string } => Boolean(m.path));
  const importDir = (importPath: string): string | undefined => {
    const mod = modules
      .filter((m) => importPath === m.path || importPath.startsWith(`${m.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (mod)
      return (
        [mod.dir, importPath.slice(mod.path.length + 1)].filter((p) => p && p !== '.').join('/') ||
        '.'
      );
    const dirs = [...new Set([...structs.values()].map((s) => s.dir))];
    return dirs.find((d) => importPath.endsWith(`/${d}`) || importPath === d);
  };

  const all = [...texts.values()].join('\n');
  const gonic = /Set(?:Column|Table)?Mapper\(\s*(?:names|core)\.GonicMapper/.test(all);
  const singular = /SingularTable\s*:\s*true/.test(all);
  const registered: GoModelRef[] = [];
  for (const [f, text] of texts) {
    const imports = goImports(text);
    for (const m of text.matchAll(/\b(AutoMigrate|RegisterModel|Sync2?)\s*\(/g)) {
      const orm = m[1] === 'AutoMigrate' ? 'gorm' : 'xorm';
      for (const arg of splitTopLevel(bracketBody(text, m.index! + m[0].length - 1))) {
        const ref = /^(?:new\(\s*|&)?(?:(\w+)\.)?(\w+)\s*(?:\)|\{\s*\})$/.exec(arg.trim());
        if (!ref) continue;
        const dir = ref[1] ? importDir(imports.get(ref[1]) ?? '') : dirnameOf(f);
        if (dir && structs.has(`${dir}|${ref[2]}`)) registered.push({ dir, name: ref[2]!, orm });
      }
    }
  }
  const unique = registered.filter(
    (r, i) => registered.findIndex((x) => x.dir === r.dir && x.name === r.name) === i,
  );
  const modelKey = (r: { dir: string; name: string }) => `${r.dir}|${r.name}`;
  const defaultTable = (r: GoModelRef) => {
    if (r.orm === 'xorm') return gonic ? snakeCase(r.name) : xormSnake(r.name);
    return singular ? snakeCase(r.name) : pluralize(snakeCase(r.name));
  };
  const tableOf = (r: GoModelRef) => tableNames.get(modelKey(r)) ?? defaultTable(r);
  const columnName = (field: string, orm: GoModelRef['orm']) =>
    orm === 'gorm' || gonic ? snakeCase(field) : xormSnake(field);

  const state = new SchemaState();
  for (const r of unique.sort((a, b) => compareCodeUnits(modelKey(a), modelKey(b)))) {
    const table = tableOf(r);
    const s = structs.get(modelKey(r))!;
    state.table(table, s.path);
    const pk: string[] = [];
    const fieldTypes = new Map<string, string>();
    const addFields = (st: GoStruct) => {
      for (const raw of st.body
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)) {
        const m = /^(\w+(?:\.\w+)?)(?:\s+([*\w.[\]]+))?\s*(`[^`]*`)?$/.exec(raw);
        if (!m) continue;
        const tag = m[3] ?? '';
        const gormTag = /gorm:"([^"]*)"/.exec(tag)?.[1] ?? '';
        const xormTag = /xorm:"([^"]*)"/.exec(tag)?.[1] ?? '';
        if (gormTag === '-' || xormTag === '-') continue;
        if (!m[2]) {
          // 끼워 넣은 구조체. gorm.Model은 칸 넷으로 펼치고 같은 패키지 구조체는 그 필드를 가져온다
          if (m[1] === 'gorm.Model') {
            state.column(table, { name: 'id', type: 'uint', nullable: false });
            pk.push('id');
            for (const c of ['created_at', 'updated_at'])
              state.column(table, { name: c, type: 'time.Time', nullable: true });
            state.column(table, { name: 'deleted_at', type: 'gorm.DeletedAt', nullable: true });
            state.index(table, ['deleted_at'], false);
          } else {
            const inner = structs.get(`${st.dir}|${m[1]}`);
            if (inner) addFields(inner);
          }
          continue;
        }
        const [name, type] = [m[1]!, m[2]!];
        if (!/^[A-Z]/.test(name)) continue;
        fieldTypes.set(name, type);
        if (/extends/.test(xormTag)) {
          const inner = structs.get(`${st.dir}|${type.replace(/^\*/, '')}`);
          if (inner) addFields(inner);
          continue;
        }
        const bare = type.replace(/^[*[\]]+/, '');
        const relation =
          !GO_TIME_TYPES.test(type) &&
          /^[A-Z]/.test(bare.split('.').pop()!) &&
          (structs.has(`${st.dir}|${bare}`) || type.startsWith('[]'));
        if (relation) continue;
        const tagColumn =
          /(?:^|;)column:([^;]+)/.exec(gormTag)?.[1] ?? /'([^']+)'/.exec(xormTag)?.[1];
        const col = tagColumn ?? columnName(name, r.orm);
        const tagType =
          /(?:^|;)type:([^;]+)/.exec(gormTag)?.[1] ??
          /\b([A-Z]+(?:\(\d+(?:,\s*\d+)?\))?)(?=\s|$)/.exec(xormTag)?.[1];
        const isPk =
          /(?:^|;)primaryKey|primary_key/i.test(gormTag) ||
          /\bpk\b/.test(xormTag) ||
          name === 'ID' ||
          name === 'Id';
        const def =
          /(?:^|;)default:([^;]+)/.exec(gormTag)?.[1] ??
          /\bdefault\s+('[^']*'|\S+)/.exec(xormTag)?.[1];
        state.column(table, {
          name: col,
          type: tagType ?? type,
          nullable: !isPk && !/not null/i.test(gormTag) && !/\bnotnull\b/.test(xormTag),
          ...(def ? { default: def } : {}),
        });
        if (isPk) pk.push(col);
        if (/uniqueIndex|(?:^|;)unique(?:;|$)/.test(gormTag) || /\bunique\b/.test(xormTag))
          state.index(table, [col], true);
        else if (/(?:^|;)index/.test(gormTag) || /\bindex\b/.test(xormTag))
          state.index(table, [col], false);
      }
    };
    addFields(s);
    if (pk.length > 0) state.primaryKey(table, [...new Set(pk)]);
    // GORM belongs-to: `User User`와 `UserID`가 같이 있으면 user_id가 users를 가리킨다
    if (r.orm === 'gorm') {
      for (const [name, type] of fieldTypes) {
        const bare = type.replace(/^\*/, '');
        const target = unique.find((u) => u.dir === s.dir && u.name === bare);
        if (!target || !fieldTypes.has(`${name}ID`)) continue;
        state.foreignKey({
          table,
          columns: [snakeCase(`${name}ID`)],
          refTable: tableOf(target),
          refColumns: ['id'],
        });
      }
    }
  }
  return state.toModel();
}

export const goOrmSchema = dbSchemaKind({
  id: 'go-orm-schema',
  description: 'GORM AutoMigrate와 xorm RegisterModel, Sync에 넘긴 구조체의 테이블과 칸',
  sources: ['**/*.go', '**/go.mod'],
  exclude: [
    '**/vendor/**',
    '**/testdata/**',
    '**/*_test.go',
    '**/node_modules/**',
    '**/fixtures/**',
  ],
  version: 1,
  read(ctx) {
    const roots = optionStrings(ctx, 'paths');
    return goOrmModel(
      ctx,
      ctx.files.filter((f) => f.endsWith('.go') && underAny(f, roots)),
    );
  },
});
