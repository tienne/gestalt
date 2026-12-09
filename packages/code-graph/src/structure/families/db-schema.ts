import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import { basenameOf, DEFAULT_EXCLUDE, dirnameOf, isRecord } from '../extractors/shared.js';
import {
  dbSchemaKind,
  mergeDb,
  pluralize,
  SchemaState,
  singularize,
  type DbModel,
} from './db-model.js';
import { ectoSchema, goOrmSchema, jpaSchema } from './db-schema-orm.js';
import { optionString, optionStrings, readRequired, requireToolchain, runTool } from './define.js';
import {
  bracketBody,
  labeledArgs,
  splitTopLevel,
  stringValue,
  stripCComments,
  stripHashComments,
} from './parsers.js';
import { applySqlDdl } from './sql-ddl.js';

// ── EF Core ──

const EFCORE_SCRIPT = '.gestalt-efcore-schema.sql';

const efcoreSchema = dbSchemaKind({
  id: 'efcore-schema',
  description: 'dotnet ef dbcontext script가 낸 DDL로 읽은 EF Core 모델의 테이블과 외래키',
  sources: ['**/*.csproj', '**/*.cs'],
  exclude: [...DEFAULT_EXCLUDE, '**/bin/**', '**/obj/**'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'dotnet',
  outputOption: 'scriptPath',
  snapshotOption: 'snapshot',
  toolchainCommand: (o) => (typeof o['dotnetPath'] === 'string' ? o['dotnetPath'] : 'dotnet'),
  read(ctx) {
    const pre = optionString(ctx, 'scriptPath');
    const state = new SchemaState();
    if (pre) {
      applySqlDdl(state, readRequired(ctx, pre, 'scriptPath'), pre);
      return state.toModel();
    }
    const workdir = requireToolchain(ctx).workdir();
    const out = join(workdir, EFCORE_SCRIPT);
    const project = optionString(ctx, 'project');
    const context = optionString(ctx, 'context');
    runTool(ctx, optionString(ctx, 'dotnetPath', 'dotnet')!, [
      'ef',
      'dbcontext',
      'script',
      '--output',
      out,
      ...(project ? ['--project', project] : []),
      ...(context ? ['--context', context] : []),
    ]);
    try {
      applySqlDdl(state, readFileSync(out, 'utf-8'));
    } finally {
      rmSync(out, { force: true });
    }
    return state.toModel();
  },
});

// ── Python 글자 읽기 ──

/** `f(a, b=1)` 인자. 이름 없는 인자는 순번 키 */
export function pyKwargs(args: string): Map<string, string> {
  const out = new Map<string, string>();
  splitTopLevel(args).forEach((arg, index) => {
    const m = /^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/.exec(arg);
    if (m) out.set(m[1]!, m[2]!);
    else out.set(String(index), arg);
  });
  return out;
}

/** `[...]`, `(...)`, `{...}` 안쪽 원소 */
export function seqItems(value: string | undefined): string[] {
  const v = value?.trim();
  if (!v || !'[({'.includes(v[0]!)) return [];
  return splitTopLevel(bracketBody(v, 0));
}

/** `models.CharField(max_length=10)` → 이름과 인자 */
function pyCall(text: string): { callee: string; args: Map<string, string> } | undefined {
  const m = /^([\w.]+)\s*\(/.exec(text.trim());
  if (!m) return undefined;
  return { callee: m[1]!, args: pyKwargs(bracketBody(text.trim(), m[0].length - 1)) };
}

/** 위치 인자를 이름으로 옮긴다 */
function named(args: Map<string, string>, params: readonly string[]): Map<string, string> {
  const out = new Map(args);
  params.forEach((p, i) => {
    const v = args.get(String(i));
    if (v !== undefined && !out.has(p)) out.set(p, v);
  });
  return out;
}

const pyTrue = (v: string | undefined) => v?.trim() === 'True';

// ── Django 마이그레이션 재생 ──

interface DjField {
  name: string;
  column: string;
  type: string;
  nullable: boolean;
  default?: string;
  primaryKey: boolean;
  unique: boolean;
  index: boolean;
  fkTo?: string;
  m2mTo?: string;
  onDelete?: string;
}

interface DjModel {
  app: string;
  name: string;
  table?: string;
  fields: Map<string, DjField>;
  indexes: Map<string, { fields: string[]; unique: boolean }>;
  uniqueTogether: string[][];
  path: string;
}

const OP_PARAMS: Record<string, readonly string[]> = {
  CreateModel: ['name', 'fields', 'options', 'bases', 'managers'],
  DeleteModel: ['name'],
  RenameModel: ['old_name', 'new_name'],
  AlterModelTable: ['name', 'table'],
  AddField: ['model_name', 'name', 'field'],
  RemoveField: ['model_name', 'name'],
  AlterField: ['model_name', 'name', 'field'],
  RenameField: ['model_name', 'old_name', 'new_name'],
  AddIndex: ['model_name', 'index'],
  RemoveIndex: ['model_name', 'name'],
  AddConstraint: ['model_name', 'constraint'],
  RemoveConstraint: ['model_name', 'name'],
  AlterUniqueTogether: ['name', 'unique_together'],
  SeparateDatabaseAndState: ['database_operations', 'state_operations'],
};

const DJ_ON_DELETE =
  /(?:models|deletion)\.(CASCADE|PROTECT|SET_NULL|SET_DEFAULT|RESTRICT|DO_NOTHING)/;

function djModelRef(raw: string, app: string, authUser: string): string {
  const v = stringValue(raw) ?? (raw.includes('AUTH_USER_MODEL') ? authUser : raw.trim());
  return (v.includes('.') ? v : `${app}.${v}`).toLowerCase();
}

export function djangoField(
  name: string,
  raw: string,
  app: string,
  authUser = 'auth.User',
): DjField | undefined {
  const call = pyCall(raw);
  if (!call) return undefined;
  const cls = call.callee.split('.').pop()!;
  const a = call.args;
  const column = stringValue(a.get('db_column')) ?? name;
  const base = {
    name,
    nullable: pyTrue(a.get('null')),
    primaryKey: pyTrue(a.get('primary_key')),
    unique: pyTrue(a.get('unique')) || cls === 'OneToOneField',
    index: pyTrue(a.get('db_index')),
    ...(a.has('default') ? { default: a.get('default')!.trim() } : {}),
  };
  if (cls === 'ManyToManyField') {
    if (a.has('through')) return undefined;
    return {
      ...base,
      column: name,
      type: cls,
      m2mTo: djModelRef(a.get('to') ?? a.get('0') ?? '', app, authUser),
    };
  }
  if (cls === 'ForeignKey' || cls === 'OneToOneField') {
    const onDelete = DJ_ON_DELETE.exec(a.get('on_delete') ?? a.get('1') ?? '')?.[1];
    return {
      ...base,
      column: stringValue(a.get('db_column')) ?? `${name}_id`,
      type: cls,
      index: true,
      fkTo: djModelRef(a.get('to') ?? a.get('0') ?? '', app, authUser),
      ...(onDelete ? { onDelete: onDelete.toLowerCase().replace('_', ' ') } : {}),
    };
  }
  const size =
    a.get('max_length') ??
    (a.has('max_digits') ? `${a.get('max_digits')}, ${a.get('decimal_places') ?? '0'}` : undefined);
  return { ...base, column, type: size ? `${cls}(${size.trim()})` : cls };
}

function fieldNames(raw: string | undefined): string[] {
  return seqItems(raw).map((f) => stringValue(f) ?? f);
}

class DjangoReplay {
  readonly models = new Map<string, DjModel>();

  constructor(private readonly authUser: string) {}

  private model(app: string, name: string): DjModel | undefined {
    return this.models.get(`${app}.${name}`.toLowerCase());
  }

  apply(app: string, op: string, path: string): void {
    const call = pyCall(op);
    if (!call) return;
    const kind = call.callee.split('.').pop()!;
    const a = named(call.args, OP_PARAMS[kind] ?? []);
    const str = (k: string) => stringValue(a.get(k)) ?? '';
    const target = this.model(app, str('model_name') || str('name'));
    switch (kind) {
      case 'CreateModel': {
        const options = a.get('options');
        const table = options
          ? /['"]db_table['"]\s*:\s*['"]([^'"]+)['"]/.exec(options)?.[1]
          : undefined;
        const m: DjModel = {
          app,
          name: str('name'),
          fields: new Map(),
          indexes: new Map(),
          uniqueTogether: [],
          path,
          ...(table ? { table } : {}),
        };
        for (const f of seqItems(a.get('fields'))) {
          const [fname, fdef] = seqItems(f);
          const field =
            fname && fdef
              ? djangoField(stringValue(fname) ?? fname, fdef, app, this.authUser)
              : undefined;
          if (field) m.fields.set(field.name.toLowerCase(), field);
        }
        const together = options
          ? /['"]unique_together['"]\s*:\s*([[({][^]*?[\])}])\s*[,}]/.exec(options)?.[1]
          : undefined;
        if (together) m.uniqueTogether = this.together(together);
        this.models.set(`${app}.${m.name}`.toLowerCase(), m);
        return;
      }
      case 'DeleteModel':
        this.models.delete(`${app}.${str('name')}`.toLowerCase());
        return;
      case 'RenameModel': {
        const m = this.model(app, str('old_name'));
        if (!m) return;
        this.models.delete(`${app}.${m.name}`.toLowerCase());
        const from = `${app}.${m.name}`.toLowerCase();
        m.name = str('new_name');
        const to = `${app}.${m.name}`.toLowerCase();
        this.models.set(to, m);
        for (const other of this.models.values()) {
          for (const f of other.fields.values()) {
            if (f.fkTo === from) f.fkTo = to;
            if (f.m2mTo === from) f.m2mTo = to;
          }
        }
        return;
      }
      case 'AlterModelTable':
        if (target) {
          const t = stringValue(a.get('table'));
          if (t) target.table = t;
          else delete target.table;
        }
        return;
      case 'AddField':
      case 'AlterField': {
        const field = target
          ? djangoField(str('name'), a.get('field') ?? '', app, this.authUser)
          : undefined;
        if (target && field) target.fields.set(field.name.toLowerCase(), field);
        return;
      }
      case 'RemoveField':
        target?.fields.delete(str('name').toLowerCase());
        return;
      case 'RenameField': {
        const f = target?.fields.get(str('old_name').toLowerCase());
        if (!target || !f) return;
        target.fields.delete(f.name.toLowerCase());
        const fresh = str('new_name');
        if (f.column === f.name) f.column = fresh;
        else if (f.column === `${f.name}_id`) f.column = `${fresh}_id`;
        f.name = fresh;
        target.fields.set(fresh.toLowerCase(), f);
        return;
      }
      case 'AddIndex':
      case 'AddConstraint': {
        const def = pyCall(a.get('index') ?? a.get('constraint') ?? '');
        if (!target || !def || !def.args.has('fields')) return;
        const unique = def.callee.endsWith('UniqueConstraint');
        const name =
          stringValue(def.args.get('name')) ?? fieldNames(def.args.get('fields')).join('_');
        target.indexes.set(name, { fields: fieldNames(def.args.get('fields')), unique });
        return;
      }
      case 'RemoveIndex':
      case 'RemoveConstraint':
        target?.indexes.delete(str('name'));
        return;
      case 'AlterUniqueTogether':
        if (target) target.uniqueTogether = this.together(a.get('unique_together') ?? '');
        return;
      case 'SeparateDatabaseAndState':
        for (const inner of seqItems(a.get('state_operations'))) this.apply(app, inner, path);
        return;
      default:
    }
  }

  private together(raw: string): string[][] {
    const items = seqItems(raw);
    // 튜플 하나만 쓰면 ('a', 'b')처럼 한 겹이다
    if (items.every((i) => stringValue(i) !== undefined))
      return items.length > 0 ? [fieldNames(raw)] : [];
    return items.map((i) => fieldNames(i));
  }

  tableOf(m: DjModel): string {
    return m.table ?? `${m.app}_${m.name.toLowerCase()}`;
  }

  toModel(): DbModel {
    const state = new SchemaState();
    const pkColumn = (m: DjModel) =>
      [...m.fields.values()].find((f) => f.primaryKey)?.column ?? 'id';
    for (const m of [...this.models.values()].sort((x, y) =>
      compareCodeUnits(this.tableOf(x), this.tableOf(y)),
    )) {
      const table = this.tableOf(m);
      state.table(table, m.path);
      const column = (fname: string) => m.fields.get(fname.toLowerCase())?.column ?? fname;
      for (const f of m.fields.values()) {
        if (f.m2mTo) {
          const other = this.models.get(f.m2mTo);
          if (!other) continue;
          const join = `${table}_${f.name}`;
          const self = `${m.name.toLowerCase()}_id`;
          const otherCol = other === m ? `to_${self}` : `${other.name.toLowerCase()}_id`;
          const fromCol = other === m ? `from_${self}` : self;
          state.table(join, m.path);
          state.column(join, { name: 'id', type: 'AutoField', nullable: false });
          state.primaryKey(join, ['id']);
          state.column(join, { name: fromCol, type: 'ForeignKey', nullable: false });
          state.column(join, { name: otherCol, type: 'ForeignKey', nullable: false });
          state.foreignKey({
            table: join,
            columns: [fromCol],
            refTable: table,
            refColumns: [pkColumn(m)],
          });
          state.foreignKey({
            table: join,
            columns: [otherCol],
            refTable: this.tableOf(other),
            refColumns: [pkColumn(other)],
          });
          state.index(join, [fromCol, otherCol], true);
          continue;
        }
        state.column(table, {
          name: f.column,
          type: f.type,
          nullable: f.nullable && !f.primaryKey,
          ...(f.default ? { default: f.default } : {}),
        });
        if (f.primaryKey) state.primaryKey(table, [f.column]);
        else if (f.unique) state.index(table, [f.column], true);
        else if (f.index) state.index(table, [f.column], false);
        const ref = f.fkTo ? this.models.get(f.fkTo) : undefined;
        if (ref) {
          state.foreignKey({
            table,
            columns: [f.column],
            refTable: this.tableOf(ref),
            refColumns: [pkColumn(ref)],
            ...(f.onDelete ? { onDelete: f.onDelete } : {}),
          });
        }
      }
      for (const [name, idx] of m.indexes)
        state.index(table, idx.fields.map(column), idx.unique, name);
      for (const together of m.uniqueTogether) state.index(table, together.map(column), true);
    }
    return state.toModel();
  }
}

interface Migration {
  key: string;
  app: string;
  path: string;
  deps: string[];
  replaces: string[];
  operations: string[];
}

function migrationTuples(text: string, name: string): string[] {
  const at = new RegExp(String.raw`^${name}\s*=\s*\[`, 'm').exec(text);
  if (!at) return [];
  return seqItems(text.slice(at.index + at[0].length - 1))
    .map((t) => seqItems(t).map((x) => stringValue(x)))
    .filter((t): t is [string, string] => typeof t[0] === 'string' && typeof t[1] === 'string')
    .map(([app, mig]) => `${app}.${mig}`);
}

/** 앱 라벨은 apps.py의 label, 없으면 디렉토리 이름 */
function djangoApps(ctx: ExtractorContext, migrations: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const f of migrations) {
    const appDir = dirnameOf(dirnameOf(f));
    if (labels.has(appDir)) continue;
    const appsPy = ctx.source.readFile(appDir === '.' ? 'apps.py' : `${appDir}/apps.py`);
    const label = appsPy ? /^\s+label\s*=\s*['"]([^'"]+)['"]/m.exec(appsPy)?.[1] : undefined;
    labels.set(appDir, label ?? basenameOf(appDir));
  }
  return labels;
}

/** 의존 순서로 줄 세운다. 같은 자리면 이름 순이라 결과가 늘 같다 */
function orderMigrations(all: Migration[]): Migration[] {
  const replaced = new Map<string, string>();
  for (const m of all) for (const r of m.replaces) replaced.set(r, m.key);
  const live = all.filter((m) => !replaced.has(m.key));
  const byKey = new Map(live.map((m) => [m.key, m]));
  const deps = new Map(
    live.map((m) => [
      m.key,
      new Set(m.deps.map((d) => replaced.get(d) ?? d).filter((d) => byKey.has(d) && d !== m.key)),
    ]),
  );
  const out: Migration[] = [];
  const done = new Set<string>();
  while (out.length < live.length) {
    const ready = live.filter(
      (m) => !done.has(m.key) && [...deps.get(m.key)!].every((d) => done.has(d)),
    );
    // 순환이면 남은 것 중 이름이 가장 앞선 것부터 푼다
    const next = (ready.length > 0 ? ready : live.filter((m) => !done.has(m.key))).sort((a, b) =>
      compareCodeUnits(a.key, b.key),
    )[0]!;
    done.add(next.key);
    out.push(next);
  }
  return out;
}

const djangoMigrations = dbSchemaKind({
  id: 'django-migrations',
  description: 'Django 마이그레이션 파일의 operations를 순서대로 재생한 테이블과 외래키',
  sources: ['**/migrations/*.py', '**/apps.py'],
  exclude: [...DEFAULT_EXCLUDE, '**/site-packages/**', '**/.venv/**', '**/venv/**'],
  version: 1,
  read(ctx) {
    const files = ctx.files.filter(
      (f) =>
        /\/migrations\/[^/]+\.py$|^migrations\/[^/]+\.py$/.test(f) && !f.endsWith('__init__.py'),
    );
    const labels = djangoApps(ctx, files);
    const all: Migration[] = files.map((f) => {
      const text = stripHashComments(readRequired(ctx, f, 'Django 마이그레이션'));
      const app = labels.get(dirnameOf(dirnameOf(f)))!;
      const at = /^\s{4}operations\s*=\s*\[/m.exec(text);
      return {
        key: `${app}.${basenameOf(f).replace(/\.py$/, '')}`,
        app,
        path: f,
        deps: migrationTuples(text.replace(/^\s+/gm, ''), 'dependencies'),
        replaces: migrationTuples(text.replace(/^\s+/gm, ''), 'replaces'),
        // 목록 글자로 안 적힌 operations(함수 호출 결과 등)는 파이썬을 돌려야 알 수 있어 건너뛴다
        operations: at ? seqItems(text.slice(at.index + at[0].length - 1)) : [],
      };
    });
    const replay = new DjangoReplay(optionString(ctx, 'authUserModel', 'auth.User')!);
    for (const m of orderMigrations(all))
      for (const op of m.operations) replay.apply(m.app, op, m.path);
    return replay.toModel();
  },
});

// ── Django 모델 (파이썬 실행) ──

const DJANGO_HELPER = [
  'import json, os, sys',
  'sys.path.insert(0, os.getcwd())',
  "if sys.argv[1]: os.environ['DJANGO_SETTINGS_MODULE'] = sys.argv[1]",
  'from django.db.backends.base import base as _base',
  'def _blocked(*a, **k): raise RuntimeError("gestalt structure: database connections are blocked")',
  '_base.BaseDatabaseWrapper.connect = _blocked',
  'import django',
  'django.setup()',
  'from django.apps import apps',
  'from django.db import connections',
  'conn = connections[sys.argv[2]]',
  "out = {'tables': [], 'columns': [], 'foreignKeys': [], 'enums': []}",
  'for model in apps.get_models(include_auto_created=True):',
  '    meta = model._meta',
  '    if meta.proxy or meta.swapped: continue',
  '    table = meta.db_table',
  '    indexes = []',
  '    for f in meta.local_fields:',
  '        if f.column is None: continue',
  "        out['columns'].append({'table': table, 'name': f.column, 'type': f.db_type(conn) or f.get_internal_type(), 'nullable': bool(f.null)})",
  "        if f.unique and not f.primary_key: indexes.append('unique (%s)' % f.column)",
  '        if f.many_to_one or f.one_to_one:',
  '            target = f.target_field',
  "            out['foreignKeys'].append({'table': table, 'columns': [f.column], 'refTable': target.model._meta.db_table, 'refColumns': [target.column]})",
  '    for together in meta.unique_together:',
  "        indexes.append('unique (%s)' % ', '.join(meta.get_field(n).column for n in together))",
  '    for idx in meta.indexes:',
  "        indexes.append('%s(%s)' % (idx.name or '', ', '.join(meta.get_field(n.lstrip('-')).column for n in idx.fields)))",
  "    pk = [meta.pk.column] if meta.pk is not None and getattr(meta.pk, 'column', None) else []",
  "    out['tables'].append({'name': table, 'kind': 'table', 'primaryKey': pk, 'indexes': sorted(indexes)})",
  'print(json.dumps(out))',
].join('\n');

/** JSON으로 받은 모델 글자를 DbModel로. 모르는 칸은 버린다 */
export function dbModelFromJson(raw: unknown): DbModel {
  const rec = isRecord(raw) ? raw : {};
  const list = (k: string) => (Array.isArray(rec[k]) ? (rec[k] as unknown[]).filter(isRecord) : []);
  const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    tables: list('tables').map((t) => ({
      name: String(t['name']),
      kind: t['kind'] === 'view' ? 'view' : 'table',
      ...(strs(t['primaryKey']).length > 0 ? { primaryKey: strs(t['primaryKey']) } : {}),
      ...(strs(t['indexes']).length > 0
        ? { indexes: strs(t['indexes']).sort(compareCodeUnits) }
        : {}),
    })),
    columns: list('columns').map((c) => ({
      table: String(c['table']),
      name: String(c['name']),
      type: String(c['type']),
      nullable: c['nullable'] === true,
      ...(typeof c['default'] === 'string' ? { default: c['default'] } : {}),
    })),
    foreignKeys: list('foreignKeys').map((fk) => ({
      table: String(fk['table']),
      columns: strs(fk['columns']),
      refTable: String(fk['refTable']),
      refColumns: strs(fk['refColumns']),
    })),
    enums: list('enums').map((e) => ({ name: String(e['name']), values: strs(e['values']) })),
  };
}

const djangoSchema = dbSchemaKind({
  id: 'django-schema',
  description: '프로젝트의 Django를 불러 모델 _meta에서 읽은 실제 테이블과 외래키',
  sources: ['**/*.py'],
  exclude: [
    ...DEFAULT_EXCLUDE,
    '**/site-packages/**',
    '**/.venv/**',
    '**/venv/**',
    '**/migrations/**',
  ],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'python3',
  outputOption: 'modelsJsonPath',
  snapshotOption: 'snapshot',
  toolchainCommand: (o) => (typeof o['python'] === 'string' ? o['python'] : 'python3'),
  read(ctx) {
    const pre = optionString(ctx, 'modelsJsonPath');
    if (pre) return dbModelFromJson(JSON.parse(readRequired(ctx, pre, 'modelsJsonPath')));
    const root = optionString(ctx, 'root', '.')!;
    const stdout = runTool(
      ctx,
      optionString(ctx, 'python', 'python3')!,
      [
        '-c',
        DJANGO_HELPER,
        optionString(ctx, 'settings', '')!,
        optionString(ctx, 'database', 'default')!,
      ],
      { cwd: join(requireToolchain(ctx).workdir(), root) },
    );
    return dbModelFromJson(JSON.parse(stdout));
  },
});

// ── Prisma ──

interface PrismaField {
  name: string;
  column: string;
  type: string;
  list: boolean;
  optional: boolean;
  attrs: string;
}

function prismaAttr(attrs: string, name: string): string | undefined {
  const at = new RegExp(String.raw`@${name.replace('.', '\\.')}\b`).exec(attrs);
  if (!at) return undefined;
  const after = at.index + at[0].length;
  return attrs[after] === '(' ? bracketBody(attrs, after) : '';
}

function prismaList(raw: string | undefined): string[] {
  const arr = raw === undefined ? undefined : /\[[^\]]*\]/.exec(raw)?.[0];
  return arr ? splitTopLevel(arr.slice(1, -1)).map((x) => x.replace(/\(.*$/, '').trim()) : [];
}

/** Prisma 스키마 파일 여럿을 한 스키마로 읽는다 */
export function prismaModel(files: { path: string; text: string }[]): DbModel {
  type Block = { kind: string; name: string; body: string; path: string };
  const blocks: Block[] = [];
  for (const f of files) {
    const text = stripCComments(f.text);
    for (const m of text.matchAll(/^\s*(model|view|enum|type)\s+(\w+)\s*\{/gm)) {
      const open = m.index! + m[0].length - 1;
      blocks.push({ kind: m[1]!, name: m[2]!, body: bracketBody(text, open), path: f.path });
    }
  }
  const state = new SchemaState();
  const blockAttr = (b: Block, name: string) => {
    const m = new RegExp(String.raw`@@${name}\s*\(`).exec(b.body);
    return m ? bracketBody(b.body, m.index + m[0].length - 1) : undefined;
  };
  const models = new Map<string, { table: string; fields: Map<string, PrismaField> }>();
  const enums = new Set(blocks.filter((b) => b.kind === 'enum').map((b) => b.name));
  for (const b of blocks.filter((x) => x.kind === 'model' || x.kind === 'view')) {
    if (/@@ignore\b/.test(b.body)) continue;
    const mapped = stringValue(blockAttr(b, 'map'));
    const schema = stringValue(blockAttr(b, 'schema'));
    const table = schema ? `${schema}.${mapped ?? b.name}` : (mapped ?? b.name);
    const fields = new Map<string, PrismaField>();
    for (const line of b.body.split('\n').map((l) => l.trim())) {
      const m = /^(\w+)\s+(\w+(?:\.\w+)?)(\[\])?(\?)?\s*(.*)$/.exec(line);
      if (!m || /@ignore\b/.test(m[5]!)) continue;
      const column = stringValue(prismaAttr(m[5]!, 'map')) ?? m[1]!;
      fields.set(m[1]!, {
        name: m[1]!,
        column,
        type: m[2]!,
        list: Boolean(m[3]),
        optional: Boolean(m[4]),
        attrs: m[5]!,
      });
    }
    models.set(b.name, { table, fields });
    state.table(table, b.path, b.kind === 'view' ? 'view' : 'table');
  }
  for (const b of blocks.filter((x) => x.kind === 'model' || x.kind === 'view')) {
    const model = models.get(b.name);
    if (!model) continue;
    const { table, fields } = model;
    const col = (name: string) => fields.get(name)?.column ?? name;
    for (const f of fields.values()) {
      const target = models.get(f.type);
      if (target) {
        const rel = prismaAttr(f.attrs, 'relation');
        const from = prismaList(rel?.match(/fields\s*:\s*\[[^\]]*\]/)?.[0]);
        const to = prismaList(rel?.match(/references\s*:\s*\[[^\]]*\]/)?.[0]);
        const onDelete = rel ? /onDelete\s*:\s*(\w+)/.exec(rel)?.[1] : undefined;
        if (from.length > 0) {
          state.foreignKey({
            table,
            columns: from.map(col),
            refTable: target.table,
            refColumns: to.map((t) => target.fields.get(t)?.column ?? t),
            ...(onDelete
              ? { onDelete: onDelete.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() }
              : {}),
          });
        }
        continue;
      }
      if (blocks.some((x) => x.kind === 'type' && x.name === f.type) && !enums.has(f.type)) {
        state.column(table, {
          name: f.column,
          type: `${f.type}${f.list ? '[]' : ''}`,
          nullable: f.optional,
        });
        continue;
      }
      const db = /@db\.(\w+)(?:\(([^)]*)\))?/.exec(f.attrs);
      const dbType = db ? `${db[1]!.toLowerCase()}${db[2] ? `(${db[2]})` : ''}` : undefined;
      const def = prismaAttr(f.attrs, 'default');
      state.column(table, {
        name: f.column,
        type: `${f.type}${f.list ? '[]' : ''}${dbType ? ` ${dbType}` : ''}`,
        nullable: f.optional,
        ...(def !== undefined ? { default: def } : {}),
      });
      if (prismaAttr(f.attrs, 'id') !== undefined) state.primaryKey(table, [f.column]);
      if (prismaAttr(f.attrs, 'unique') !== undefined) state.index(table, [f.column], true);
    }
    const id = blockAttr(b, 'id');
    if (id) state.primaryKey(table, prismaList(id).map(col));
    for (const [attr, unique] of [
      ['unique', true],
      ['index', false],
      ['fulltext', false],
    ] as const) {
      for (const m of b.body.matchAll(new RegExp(String.raw`@@${attr}\s*\(`, 'g'))) {
        const args = bracketBody(b.body, m.index! + m[0].length - 1);
        const name = /(?:map|name)\s*:\s*"([^"]+)"/.exec(args)?.[1];
        state.index(table, prismaList(args).map(col), unique, name);
      }
    }
  }
  for (const b of blocks.filter((x) => x.kind === 'enum')) {
    const mapped = stringValue(blockAttr(b, 'map'));
    const values = b.body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^\w+/.test(l))
      .map((l) => stringValue(prismaAttr(l, 'map')) ?? /^\w+/.exec(l)![0]);
    state.enumType(mapped ?? b.name, values, b.path);
  }
  return state.toModel();
}

function underAny(file: string, roots: readonly string[]): boolean {
  return roots.some((r) => {
    const root = r.replace(/^\.\//, '').replace(/\/$/, '');
    return file === root || file.startsWith(`${root}/`);
  });
}

const prismaSchema = dbSchemaKind({
  id: 'prisma-schema',
  description: 'Prisma 스키마 파일의 모델, 뷰, 열거형과 관계',
  sources: ['**/*.prisma'],
  version: 1,
  read(ctx) {
    const roots = optionStrings(ctx, 'schemas') ?? optionStrings(ctx, 'schema');
    const files = ctx.files.filter((f) => !roots || underAny(f, roots));
    return prismaModel(
      files.map((path) => ({ path, text: readRequired(ctx, path, 'Prisma 스키마') })),
    );
  },
});

// ── Rails ──

const rubyValue = (v: string | undefined): string | undefined => {
  if (v === undefined) return undefined;
  const t = v.trim();
  return stringValue(t) ?? (t.startsWith(':') ? t.slice(1) : t);
};

const rubyList = (v: string | undefined): string[] => {
  const t = v?.trim();
  if (!t) return [];
  return t.startsWith('[')
    ? splitTopLevel(bracketBody(t, 0)).map((x) => rubyValue(x)!)
    : [rubyValue(t)!];
};

function railsCall(line: string): { name: string; args: Map<string, string> } | undefined {
  const m = /^([\w.]+)(?:[ (]\s*(.*?)\)?)?(?:\s+do\s*(?:\|\w+\|)?)?$/.exec(line.trim());
  return m ? { name: m[1]!, args: labeledArgs(m[2] ?? '') } : undefined;
}

/** db/schema.rb 하나 */
export function railsSchemaRb(text: string, path: string, prefix = ''): DbModel {
  const state = new SchemaState();
  const lines = stripHashComments(text).split('\n');
  let table: string | undefined;
  const deferredFks: { table: string; column: string; refTable: string }[] = [];
  // add_foreign_key가 on_delete 같은 옵션을 더 알고 있으니 같은 칸이면 그쪽을 남긴다
  const explicitFks = new Set<string>();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const call = railsCall(line);
    if (!call) {
      if (line === 'end') table = undefined;
      continue;
    }
    const a = call.args;
    const first = rubyValue(a.get('0'));
    if (call.name === 'create_table' && first) {
      table = `${prefix}${first}`;
      state.table(table, path);
      const id = rubyValue(a.get('id'));
      const pk = rubyList(a.get('primary_key'));
      if (id !== 'false' && pk.length <= 1) {
        const name = pk[0] ?? 'id';
        state.column(table, { name, type: id && id !== 'true' ? id : 'bigint', nullable: false });
        state.primaryKey(table, [name]);
      } else if (pk.length > 1) state.primaryKey(table, pk);
      continue;
    }
    if (table && call.name.startsWith('t.')) {
      const type = call.name.slice('t.'.length);
      if (type === 'timestamps') {
        for (const name of ['created_at', 'updated_at'])
          state.column(table, {
            name,
            type: 'datetime',
            nullable: rubyValue(a.get('null')) === 'true',
          });
      } else if (type === 'index') {
        state.index(
          table,
          rubyList(a.get('0')),
          rubyValue(a.get('unique')) === 'true',
          rubyValue(a.get('name')),
        );
      } else if (type === 'references' || type === 'belongs_to') {
        const col = `${first}_id`;
        state.column(table, {
          name: col,
          type: rubyValue(a.get('type')) ?? 'bigint',
          nullable: rubyValue(a.get('null')) !== 'false',
        });
        if (rubyValue(a.get('polymorphic')) === 'true')
          state.column(table, {
            name: `${first}_type`,
            type: 'string',
            nullable: rubyValue(a.get('null')) !== 'false',
          });
        if (rubyValue(a.get('index')) !== 'false') state.index(table, [col], false);
        const fk = a.get('foreign_key');
        if (fk && rubyValue(fk) !== 'false') {
          const to = /to_table:\s*:?["']?(\w+)/.exec(fk)?.[1] ?? pluralize(first!);
          deferredFks.push({ table, column: col, refTable: `${prefix}${to}` });
        }
      } else if (
        first &&
        !['check_constraint', 'unique_constraint', 'exclusion_constraint'].includes(type)
      ) {
        const colType = type === 'column' ? rubyValue(a.get('1'))! : type;
        const def = a.get('default');
        const limit = rubyValue(a.get('limit'));
        state.column(table, {
          name: first,
          type: `${colType}${limit ? `(${limit})` : ''}${rubyValue(a.get('array')) === 'true' ? '[]' : ''}`,
          nullable: rubyValue(a.get('null')) !== 'false',
          ...(def !== undefined ? { default: rubyValue(def)! } : {}),
        });
      }
      continue;
    }
    if (call.name === 'add_foreign_key' && first) {
      const to = rubyValue(a.get('1'))!;
      const column = rubyValue(a.get('column')) ?? `${singularize(to)}_id`;
      const onDelete = rubyValue(a.get('on_delete'));
      explicitFks.add(`${prefix}${first}|${column}`);
      state.foreignKey({
        table: `${prefix}${first}`,
        columns: [column],
        refTable: `${prefix}${to}`,
        refColumns: [rubyValue(a.get('primary_key')) ?? 'id'],
        ...(onDelete ? { onDelete: onDelete.replace('_', ' ') } : {}),
        ...(a.has('name') ? { name: rubyValue(a.get('name'))! } : {}),
      });
    } else if (call.name === 'add_index' && first) {
      state.index(
        `${prefix}${first}`,
        rubyList(a.get('1')),
        rubyValue(a.get('unique')) === 'true',
        rubyValue(a.get('name')),
      );
    } else if (call.name === 'create_enum' && first) {
      state.enumType(`${prefix}${first}`, rubyList(a.get('1')), path);
    } else if (call.name === 'create_view' && first) {
      state.table(`${prefix}${first}`, path, 'view');
    }
  }
  for (const d of deferredFks.filter((f) => !explicitFks.has(`${f.table}|${f.column}`))) {
    state.foreignKey({
      table: d.table,
      columns: [d.column],
      refTable: d.refTable,
      refColumns: ['id'],
    });
  }
  return state.toModel();
}

function railsDatabaseFiles(ctx: ExtractorContext): { path: string; prefix: string }[] {
  const picked = optionStrings(ctx, 'schemas') ?? optionStrings(ctx, 'schema');
  const candidates =
    picked ?? ctx.files.filter((f) => /(^|\/)db\/(\w+_)?(schema\.rb|structure\.sql)$/.test(f));
  const byDb = new Map<string, string[]>();
  for (const f of candidates) {
    const db = /(\w+)_(?:schema\.rb|structure\.sql)$/.exec(basenameOf(f))?.[1] ?? '';
    const k = `${dirnameOf(f)}|${db}`;
    byDb.set(k, [...(byDb.get(k) ?? []), f]);
  }
  const app = ctx.source.readFile('config/application.rb') ?? '';
  const format = /^\s*config\.active_record\.schema_format\s*=\s*:(sql|ruby)\s*$/m.exec(app)?.[1];
  const out: { path: string; prefix: string }[] = [];
  for (const [k, files] of [...byDb].sort(([a], [b]) => compareCodeUnits(a, b))) {
    const db = k.split('|')[1]!;
    const sql = files.find((f) => f.endsWith('.sql'));
    const rb = files.find((f) => f.endsWith('.rb'));
    const path = format === 'sql' ? (sql ?? rb) : (rb ?? sql);
    if (path) out.push({ path, prefix: db ? `${db}.` : '' });
  }
  return out;
}

const railsSchema = dbSchemaKind({
  id: 'rails-schema',
  description: 'Rails db/schema.rb나 db/structure.sql의 테이블, 인덱스, 외래키',
  sources: ['**/db/*schema.rb', '**/db/*structure.sql', 'config/application.rb'],
  exclude: [...DEFAULT_EXCLUDE, '**/spec/**', '**/vendor/**'],
  version: 1,
  read(ctx) {
    return mergeDb(
      railsDatabaseFiles(ctx).map(({ path, prefix }) => {
        const text = readRequired(ctx, path, 'Rails 스키마');
        if (path.endsWith('.rb')) return railsSchemaRb(text, path, prefix);
        const state = new SchemaState();
        applySqlDdl(state, text, path);
        const model = state.toModel();
        if (!prefix) return model;
        return {
          tables: model.tables.map((t) => ({ ...t, name: `${prefix}${t.name}` })),
          columns: model.columns.map((c) => ({ ...c, table: `${prefix}${c.table}` })),
          foreignKeys: model.foreignKeys.map((fk) => ({
            ...fk,
            table: `${prefix}${fk.table}`,
            refTable: `${prefix}${fk.refTable}`,
          })),
          enums: model.enums,
        };
      }),
    );
  },
});

export const dbSchemaExtractors = [
  djangoMigrations,
  djangoSchema,
  ectoSchema,
  efcoreSchema,
  goOrmSchema,
  jpaSchema,
  prismaSchema,
  railsSchema,
];
