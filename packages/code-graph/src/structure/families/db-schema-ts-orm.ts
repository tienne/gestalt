import ts from 'typescript';
import type { ExtractorContext } from '../extractor.js';
import { DEFAULT_EXCLUDE } from '../extractors/shared.js';
import { unwrapExpression } from '../extractors/ts-support.js';
import { dbSchemaKind, pluralize, SchemaState, singularize, snakeCase } from './db-model.js';
import { optionStrings, readRequired } from './define.js';
import { underAny } from './db-schema-orm.js';

/**
 * TypeScript와 JavaScript ORM 선언(TypeORM 데코레이터, Sequelize 모델, Mongoose 스키마)을
 * 문법 트리로 읽는 DB 스키마 추출기. 코드를 돌리지 않으므로 런타임에 만든 이름이나 다른
 * 패키지의 모델은 따라가지 못하고 그 칸이나 관계만 빠진다. 이름 규칙은 각 ORM의 기본값을 따른다
 */

const TS_ORM_SOURCES = ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'];
const TS_ORM_EXCLUDE = [
  ...DEFAULT_EXCLUDE,
  '**/*.d.ts',
  '**/*.test.*',
  '**/*.spec.*',
  '**/__tests__/**',
  '**/dist/**',
  '**/build/**',
];

interface OrmFile {
  path: string;
  sf: ts.SourceFile;
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[mc]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** marker가 글자로 들어 있는 파일만 문법 트리로 읽는다. 대부분의 소스를 파싱 없이 거른다 */
function ormFiles(ctx: ExtractorContext, marker: RegExp, what: string): OrmFile[] {
  const roots = optionStrings(ctx, 'paths');
  const out: OrmFile[] = [];
  for (const path of ctx.files) {
    if (!underAny(path, roots)) continue;
    const text = readRequired(ctx, path, what);
    if (!marker.test(text)) continue;
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
    out.push({ path, sf });
  }
  return out;
}

function visit(node: ts.Node, fn: (n: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

function stringLit(expr: ts.Expression | undefined): string | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : undefined;
}

function boolLit(expr: ts.Expression | undefined): boolean | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

function propName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return undefined;
}

/** 객체 리터럴의 `키: 값`과 줄여 쓴 `키`. 객체 리터럴이 아니면 undefined */
function objectProps(expr: ts.Expression | undefined): Map<string, ts.Expression> | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  if (!ts.isObjectLiteralExpression(e)) return undefined;
  const out = new Map<string, ts.Expression>();
  for (const p of e.properties) {
    if (ts.isPropertyAssignment(p)) {
      const name = propName(p.name);
      if (name !== undefined) out.set(name, p.initializer);
    } else if (ts.isShorthandPropertyAssignment(p)) {
      out.set(p.name.text, p.name);
    }
  }
  return out;
}

function stringArray(expr: ts.Expression | undefined): string[] | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  if (!ts.isArrayLiteralExpression(e)) return undefined;
  return e.elements.flatMap((x) => {
    const s = stringLit(x);
    return s === undefined ? [] : [s];
  });
}

function codeText(expr: ts.Expression): string {
  return expr.getText().replace(/\s+/g, ' ');
}

/** `() => User`, `type => User`, `'User'`, `User`에서 모델 이름 */
function targetName(expr: ts.Expression | undefined): string | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
    const body = ts.isBlock(e.body) ? undefined : e.body;
    return body ? targetName(body) : undefined;
  }
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return stringLit(e);
}

interface Decorator {
  name: string;
  args: readonly ts.Expression[];
}

function decoratorsOf(node: ts.Node): Decorator[] {
  if (!ts.canHaveDecorators(node)) return [];
  return (ts.getDecorators(node) ?? []).flatMap((d): Decorator[] => {
    const e = d.expression;
    if (ts.isCallExpression(e)) {
      const callee = e.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
      return [{ name, args: e.arguments }];
    }
    if (ts.isIdentifier(e)) return [{ name: e.text, args: [] }];
    if (ts.isPropertyAccessExpression(e)) return [{ name: e.name.text, args: [] }];
    return [];
  });
}

function decorator(list: readonly Decorator[], ...names: string[]): Decorator | undefined {
  return list.find((d) => names.includes(d.name));
}

function parentClass(node: ts.ClassDeclaration): string | undefined {
  for (const clause of node.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    const first = clause.types[0];
    if (first) return targetName(first.expression);
  }
  return undefined;
}

interface ClassMember {
  name: string;
  tsType?: string;
  decorators: Decorator[];
}

function classMembers(node: ts.ClassDeclaration): ClassMember[] {
  return node.members.flatMap((m) => {
    if (!ts.isPropertyDeclaration(m)) return [];
    const name = propName(m.name);
    if (name === undefined) return [];
    return [
      {
        name,
        ...(m.type ? { tsType: m.type.getText().replace(/\s+/g, ' ') } : {}),
        decorators: decoratorsOf(m),
      },
    ];
  });
}

function variableName(node: ts.Node): string | undefined {
  const parent = node.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return undefined;
}

// ── TypeORM ──

interface TypeormClass {
  name: string;
  path: string;
  entity?: { table?: string; view: boolean };
  parent?: string;
  members: ClassMember[];
  decorators: Decorator[];
}

interface TypeormColumn {
  prop: string;
  name: string;
  type: string;
  nullable: boolean;
  primary: boolean;
  default?: string;
  unique: boolean;
  index?: { name?: string; unique: boolean };
}

const TYPEORM_COLUMNS = [
  'Column',
  'PrimaryColumn',
  'PrimaryGeneratedColumn',
  'CreateDateColumn',
  'UpdateDateColumn',
  'DeleteDateColumn',
  'VersionColumn',
  'ViewColumn',
  'ObjectIdColumn',
];

/** TypeORM StringUtils.camelCase. `author_id` → `authorId` */
function typeormCamel(text: string): string {
  return text.replace(/^([A-Z])|[\s\-_](\w)/g, (_m, first?: string, next?: string) =>
    next ? next.toUpperCase() : first!.toLowerCase(),
  );
}

/** TypeORM StringUtils.titleCase. 첫 글자 말고는 소문자로 바꾼다 */
function typeormTitle(text: string): string {
  return text.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function typeormClasses(file: OrmFile): TypeormClass[] {
  const out: TypeormClass[] = [];
  visit(file.sf, (node) => {
    if (!ts.isClassDeclaration(node) || !node.name) return;
    const decorators = decoratorsOf(node);
    const entity = decorator(decorators, 'Entity', 'ViewEntity');
    const parent = parentClass(node);
    const cls: TypeormClass = {
      name: node.name.text,
      path: file.path,
      members: classMembers(node),
      decorators,
      ...(parent ? { parent } : {}),
    };
    if (entity) {
      const first = entity.args[0];
      const table = stringLit(first) ?? stringLit(objectProps(first)?.get('name'));
      cls.entity = { view: entity.name === 'ViewEntity', ...(table ? { table } : {}) };
    }
    out.push(cls);
  });
  return out;
}

/** 칸 데코레이터의 옵션 객체와 위치 인자로 준 타입 */
function columnArgs(dec: Decorator): { options: Map<string, ts.Expression>; typeArg?: string } {
  let options = new Map<string, ts.Expression>();
  let typeArg: string | undefined;
  for (const arg of dec.args) {
    const props = objectProps(arg);
    if (props) options = props;
    else typeArg ??= stringLit(arg);
  }
  return { options, ...(typeArg !== undefined ? { typeArg } : {}) };
}

function typeormType(dec: Decorator, member: ClassMember): string {
  const { options, typeArg } = columnArgs(dec);
  const explicit = options.get('type');
  if (explicit) return stringLit(explicit) ?? codeText(explicit);
  if (dec.name === 'PrimaryGeneratedColumn') {
    if (typeArg === 'uuid') return 'uuid';
  } else if (typeArg !== undefined) {
    return typeArg;
  }
  if (dec.name === 'ObjectIdColumn') return 'ObjectId';
  return member.tsType ?? 'unknown';
}

interface TypeormScope {
  classes: Map<string, TypeormClass>;
}

/** 부모 클래스부터 내려오며 칸을 모은다. 임베디드 칸은 접두어를 붙여 편다 */
function typeormColumns(
  scope: TypeormScope,
  cls: TypeormClass,
  prefixes: readonly string[],
  seen: Set<string> = new Set(),
): TypeormColumn[] {
  if (seen.has(cls.name)) return [];
  seen.add(cls.name);
  const parent = cls.parent ? scope.classes.get(cls.parent) : undefined;
  const out = parent ? typeormColumns(scope, parent, prefixes, seen) : [];
  for (const member of cls.members) {
    const dec = decorator(member.decorators, ...TYPEORM_COLUMNS);
    if (!dec) continue;
    const embedded = dec.name === 'Column' ? dec.args[0] : undefined;
    if (embedded && (ts.isArrowFunction(embedded) || ts.isFunctionExpression(embedded))) {
      const target = scope.classes.get(targetName(embedded) ?? '');
      if (!target) continue;
      const prefix = objectProps(dec.args[1])?.get('prefix');
      const next = embeddedPrefixes(prefixes, member.name, prefix);
      out.push(...typeormColumns(scope, target, next, new Set(seen)));
      continue;
    }
    const { options } = columnArgs(dec);
    const custom = stringLit(options.get('name'));
    const base = custom ?? member.name;
    const name = prefixes.length > 0 ? typeormCamel(prefixes.join('_')) + typeormTitle(base) : base;
    const primary =
      dec.name === 'PrimaryColumn' ||
      dec.name === 'PrimaryGeneratedColumn' ||
      dec.name === 'ObjectIdColumn' ||
      boolLit(options.get('primary')) === true;
    const nullable =
      !primary && (boolLit(options.get('nullable')) ?? dec.name === 'DeleteDateColumn');
    const defaultExpr = options.get('default');
    const indexDec = decorator(member.decorators, 'Index');
    out.push({
      prop: member.name,
      name,
      type: typeormType(dec, member),
      nullable,
      primary,
      unique: boolLit(options.get('unique')) === true,
      ...(defaultExpr ? { default: codeText(defaultExpr) } : {}),
      ...(indexDec ? { index: propertyIndex(indexDec) } : {}),
    });
  }
  return out;
}

function embeddedPrefixes(
  prefixes: readonly string[],
  prop: string,
  option: ts.Expression | undefined,
): string[] {
  if (boolLit(option) === false) return [...prefixes];
  return [...prefixes, stringLit(option) ?? prop];
}

function propertyIndex(dec: Decorator): { name?: string; unique: boolean } {
  const name = stringLit(dec.args[0]);
  const options = objectProps(dec.args[dec.args.length - 1]);
  return { unique: boolLit(options?.get('unique')) === true, ...(name ? { name } : {}) };
}

interface TypeormTable {
  cls: TypeormClass;
  table: string;
  columns: TypeormColumn[];
}

function typeormPrimary(t: TypeormTable): TypeormColumn | undefined {
  return t.columns.find((c) => c.primary);
}

function columnOf(t: TypeormTable, prop: string): TypeormColumn | undefined {
  return t.columns.find((c) => c.prop === prop) ?? t.columns.find((c) => c.name === prop);
}

/** 부모 클래스까지 올라가며 관계 데코레이터가 붙은 멤버를 모은다 */
function relationMembers(scope: TypeormScope, cls: TypeormClass): ClassMember[] {
  const out: ClassMember[] = [];
  const seen = new Set<string>();
  for (let c: TypeormClass | undefined = cls; c && !seen.has(c.name); ) {
    seen.add(c.name);
    out.unshift(...c.members);
    c = c.parent ? scope.classes.get(c.parent) : undefined;
  }
  return out;
}

function joinColumnSpecs(dec: Decorator | undefined): { name?: string; ref?: string }[] {
  if (!dec) return [];
  const arg = dec.args[0] ? unwrapExpression(dec.args[0]) : undefined;
  const list = arg && ts.isArrayLiteralExpression(arg) ? [...arg.elements] : [arg];
  return list.map((e) => {
    const props = e ? objectProps(e) : undefined;
    const name = stringLit(props?.get('name'));
    const ref = stringLit(props?.get('referencedColumnName'));
    return { ...(name ? { name } : {}), ...(ref ? { ref } : {}) };
  });
}

function addTypeormRelations(
  state: SchemaState,
  scope: TypeormScope,
  tables: Map<string, TypeormTable>,
  t: TypeormTable,
): void {
  for (const member of relationMembers(scope, t.cls)) {
    const rel = decorator(member.decorators, 'ManyToOne', 'OneToOne', 'ManyToMany');
    if (!rel) continue;
    const target = tables.get(targetName(rel.args[0]) ?? '');
    if (!target) continue;
    const options = objectProps(rel.args.find((a) => objectProps(a))) ?? new Map();
    const onDelete = stringLit(options.get('onDelete'));
    if (rel.name === 'ManyToMany') {
      const joinTable = decorator(member.decorators, 'JoinTable');
      if (joinTable) addTypeormJunction(state, t, target, member.name, joinTable);
      continue;
    }
    const joinColumn = decorator(member.decorators, 'JoinColumn');
    if (rel.name === 'OneToOne' && !joinColumn) continue;
    const specs = joinColumnSpecs(joinColumn);
    const columns: string[] = [];
    const refColumns: string[] = [];
    for (const spec of specs.length > 0 ? specs : [{}]) {
      const ref = spec.ref ? columnOf(target, spec.ref) : typeormPrimary(target);
      if (!ref) continue;
      const name = spec.name ?? typeormCamel(`${member.name}_${ref.prop}`);
      if (!state.getColumn(t.table, name)) {
        state.column(t.table, {
          name,
          type: ref.type,
          nullable: boolLit(options.get('nullable')) !== false,
        });
      }
      columns.push(name);
      refColumns.push(ref.name);
    }
    if (columns.length === 0) continue;
    state.foreignKey({
      table: t.table,
      columns,
      refTable: target.table,
      refColumns,
      ...(onDelete ? { onDelete } : {}),
    });
  }
}

/** ManyToMany의 소유 쪽(JoinTable을 붙인 쪽)이 만드는 연결 테이블 */
function addTypeormJunction(
  state: SchemaState,
  owner: TypeormTable,
  target: TypeormTable,
  prop: string,
  dec: Decorator,
): void {
  const ownerPk = typeormPrimary(owner);
  const targetPk = typeormPrimary(target);
  if (!ownerPk || !targetPk) return;
  const options = objectProps(dec.args[0]);
  const table =
    stringLit(options?.get('name')) ?? snakeCase(`${owner.table}_${prop}_${target.table}`);
  const joinName = stringLit(objectProps(options?.get('joinColumn'))?.get('name'));
  const inverseName = stringLit(objectProps(options?.get('inverseJoinColumn'))?.get('name'));
  const ownerCol = joinName ?? typeormCamel(`${owner.table}_${ownerPk.name}`);
  const targetCol = inverseName ?? typeormCamel(`${target.table}_${targetPk.name}`);
  state.table(table, owner.cls.path);
  state.column(table, { name: ownerCol, type: ownerPk.type, nullable: false });
  state.column(table, { name: targetCol, type: targetPk.type, nullable: false });
  state.primaryKey(table, [ownerCol, targetCol]);
  state.index(table, [ownerCol], false);
  state.index(table, [targetCol], false);
  state.foreignKey({
    table,
    columns: [ownerCol],
    refTable: owner.table,
    refColumns: [ownerPk.name],
  });
  state.foreignKey({
    table,
    columns: [targetCol],
    refTable: target.table,
    refColumns: [targetPk.name],
  });
}

/** 클래스에 붙인 `@Index(['a', 'b'])`와 `@Unique(['a', 'b'])`. 속성 이름을 칸 이름으로 바꾼다 */
function addClassIndexes(state: SchemaState, t: TypeormTable): void {
  for (const dec of t.cls.decorators) {
    if (dec.name !== 'Index' && dec.name !== 'Unique') continue;
    const name = stringLit(dec.args[0]);
    const fields = dec.args.map((a) => stringArray(a)).find((a) => a !== undefined);
    if (!fields || fields.length === 0) continue;
    const options = objectProps(dec.args[dec.args.length - 1]);
    const unique = dec.name === 'Unique' || boolLit(options?.get('unique')) === true;
    const columns = fields.map((f) => columnOf(t, f)?.name ?? f);
    state.index(t.table, columns, unique, name);
  }
}

export function typeormModel(files: readonly OrmFile[]) {
  const scope: TypeormScope = { classes: new Map() };
  for (const cls of files.flatMap(typeormClasses)) {
    if (!scope.classes.has(cls.name)) scope.classes.set(cls.name, cls);
  }
  const state = new SchemaState();
  const tables = new Map<string, TypeormTable>();
  for (const cls of scope.classes.values()) {
    if (!cls.entity) continue;
    const table = cls.entity.table ?? snakeCase(cls.name);
    const columns = typeormColumns(scope, cls, []);
    const t: TypeormTable = { cls, table, columns };
    tables.set(cls.name, t);
    state.table(table, cls.path, cls.entity.view ? 'view' : 'table');
    for (const c of columns) {
      state.column(table, {
        name: c.name,
        type: c.type,
        nullable: c.nullable,
        ...(c.default !== undefined ? { default: c.default } : {}),
      });
      if (c.unique) state.index(table, [c.name], true);
      if (c.index) state.index(table, [c.name], c.index.unique, c.index.name);
    }
    const pk = columns.filter((c) => c.primary).map((c) => c.name);
    if (pk.length > 0) state.primaryKey(table, pk);
  }
  for (const t of tables.values()) {
    addTypeormRelations(state, scope, tables, t);
    addClassIndexes(state, t);
  }
  return state.toModel();
}

export const typeormSchema = dbSchemaKind({
  id: 'typeorm-schema',
  description: 'TypeORM 엔티티 데코레이터에서 읽은 테이블, 칸, 조인 칸과 연결 테이블',
  sources: TS_ORM_SOURCES,
  exclude: TS_ORM_EXCLUDE,
  version: 1,
  read(ctx) {
    return typeormModel(ormFiles(ctx, /['"]typeorm['"]/, 'TypeORM 소스'));
  },
});

// ── Sequelize ──

interface SequelizeDefaults {
  freezeTableName?: boolean;
  underscored?: boolean;
  timestamps?: boolean;
  paranoid?: boolean;
}

interface SqAttr {
  attr: string;
  field: string;
  type: string;
  nullable: boolean;
  primary: boolean;
  autoId?: boolean;
  default?: string;
  unique: boolean;
  /** `references`나 `@ForeignKey`로 적은 대상 모델(식별자나 모델 이름) 또는 테이블 */
  references?: { model?: string; table?: string; key?: string; onDelete?: string };
}

interface SqModel {
  /** 연관을 걸 때 부르는 이름. 변수나 클래스 이름 */
  key: string;
  name: string;
  path: string;
  options: Map<string, ts.Expression>;
  attrs: SqAttr[];
  indexes: { fields: string[]; unique: boolean; name?: string }[];
  tableName?: string;
  /** sequelize-typescript `@CreatedAt` 같은 데코레이터로 정한 타임스탬프 속성 */
  stamps?: Set<string>;
}

type SqAssocKind = 'belongsTo' | 'hasOne' | 'hasMany' | 'belongsToMany';

interface SqAssoc {
  kind: SqAssocKind;
  source: string;
  target: string;
  options: Map<string, ts.Expression>;
  /** 데코레이터 위치 인자로 준 외래키와 반대쪽 키 */
  foreignKey?: string;
  otherKey?: string;
  through?: string;
}

const SEQUELIZE_ASSOCS: readonly SqAssocKind[] = [
  'belongsTo',
  'hasOne',
  'hasMany',
  'belongsToMany',
];

function isAssocKind(name: string): name is SqAssocKind {
  return (SEQUELIZE_ASSOCS as readonly string[]).includes(name);
}

/** Sequelize Utils.camelize. 첫 글자는 그대로 둔다. `Team_id` → `TeamId` */
function sequelizeCamel(text: string): string {
  return text.trim().replace(/[-_\s]+(.)?/g, (_m, c?: string) => (c ? c.toUpperCase() : ''));
}

function dataTypeText(expr: ts.Expression): string {
  return codeText(expr).replace(/^(?:Sequelize\.)?(?:DataTypes?\.)?/, '');
}

const TS_TO_SEQUELIZE: Record<string, string> = {
  string: 'STRING',
  number: 'INTEGER',
  boolean: 'BOOLEAN',
  Date: 'DATE',
};

class SequelizeScope {
  readonly models: SqModel[] = [];
  readonly assocs: SqAssoc[] = [];
  defaults: SequelizeDefaults = {};

  find(ref: string | undefined): SqModel | undefined {
    if (!ref) return undefined;
    return this.models.find((m) => m.key === ref) ?? this.models.find((m) => m.name === ref);
  }

  flag(model: SqModel, key: keyof SequelizeDefaults): boolean | undefined {
    return boolLit(model.options.get(key)) ?? this.defaults[key];
  }

  field(model: SqModel, attr: string): string {
    return this.flag(model, 'underscored') ? snakeCase(attr) : attr;
  }

  table(model: SqModel): string {
    if (model.tableName) return model.tableName;
    const explicit = stringLit(model.options.get('tableName'));
    if (explicit) return explicit;
    return this.flag(model, 'freezeTableName') ? model.name : pluralize(model.name);
  }
}

function sequelizeAttr(
  scope: SequelizeScope,
  model: SqModel,
  attr: string,
  value: ts.Expression,
): SqAttr {
  const props = objectProps(value);
  if (!props) {
    return {
      attr,
      field: scope.field(model, attr),
      type: dataTypeText(value),
      nullable: true,
      primary: false,
      unique: false,
    };
  }
  const typeExpr = props.get('type');
  const primary = boolLit(props.get('primaryKey')) === true;
  const field = stringLit(props.get('field'));
  const defaultExpr = props.get('defaultValue');
  const refs = props.get('references');
  const out: SqAttr = {
    attr,
    field: field ?? scope.field(model, attr),
    type: typeExpr ? dataTypeText(typeExpr) : 'unknown',
    nullable: !primary && boolLit(props.get('allowNull')) !== false,
    primary,
    unique: boolLit(props.get('unique')) === true,
    ...(defaultExpr ? { default: codeText(defaultExpr) } : {}),
  };
  if (refs) {
    const refProps = objectProps(refs);
    const target = refProps?.get('model') ?? refs;
    const onDelete = stringLit(props.get('onDelete'));
    const key = stringLit(refProps?.get('key'));
    const table = stringLit(target);
    const modelRef = table === undefined ? targetName(target) : undefined;
    out.references = {
      ...(table !== undefined ? { table } : {}),
      ...(modelRef !== undefined ? { model: modelRef } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(onDelete !== undefined ? { onDelete } : {}),
    };
  }
  return out;
}

function sequelizeIndexes(options: Map<string, ts.Expression>): SqModel['indexes'] {
  const list = options.get('indexes');
  const e = list ? unwrapExpression(list) : undefined;
  if (!e || !ts.isArrayLiteralExpression(e)) return [];
  return e.elements.flatMap((el) => {
    const props = objectProps(el);
    const fields = stringArray(props?.get('fields'));
    if (!props || !fields || fields.length === 0) return [];
    const name = stringLit(props.get('name'));
    return [{ fields, unique: boolLit(props.get('unique')) === true, ...(name ? { name } : {}) }];
  });
}

function sequelizeDefineModel(
  scope: SequelizeScope,
  key: string,
  name: string,
  path: string,
  attrs: ts.Expression,
  optionsExpr: ts.Expression | undefined,
): void {
  const options = objectProps(optionsExpr) ?? new Map<string, ts.Expression>();
  const model: SqModel = {
    key,
    name: stringLit(options.get('modelName')) ?? name,
    path,
    options,
    attrs: [],
    indexes: sequelizeIndexes(options),
  };
  for (const [attr, value] of objectProps(attrs) ?? []) {
    model.attrs.push(sequelizeAttr(scope, model, attr, value));
  }
  scope.models.push(model);
}

/** sequelize-typescript `@Table` 클래스 */
function sequelizeDecoratedModel(
  scope: SequelizeScope,
  node: ts.ClassDeclaration,
  table: Decorator,
  path: string,
): void {
  const name = node.name!.text;
  const options = objectProps(table.args[0]) ?? new Map<string, ts.Expression>();
  const model: SqModel = {
    key: name,
    name: stringLit(options.get('modelName')) ?? name,
    path,
    options,
    attrs: [],
    indexes: sequelizeIndexes(options),
  };
  for (const member of classMembers(node)) {
    const decs = member.decorators;
    const assoc = decs.find((d) => isAssocKind(lowerFirst(d.name)));
    if (assoc) {
      scope.assocs.push(decoratedAssoc(name, assoc));
      continue;
    }
    const column = decorator(decs, 'Column');
    const stamp = decorator(decs, 'CreatedAt', 'UpdatedAt', 'DeletedAt');
    if (!column && !stamp) continue;
    const arg = column?.args[0];
    const attr: SqAttr = arg
      ? sequelizeAttr(scope, model, member.name, arg)
      : {
          attr: member.name,
          field: scope.field(model, member.name),
          type: 'unknown',
          nullable: true,
          primary: false,
          unique: false,
        };
    if (attr.type === 'unknown') {
      attr.type = stamp
        ? 'DATE'
        : (TS_TO_SEQUELIZE[member.tsType ?? ''] ?? member.tsType ?? 'unknown');
    }
    applyAttrDecorators(attr, decs, stamp);
    if (stamp) (model.stamps ??= new Set()).add(lowerFirst(stamp.name));
    model.attrs.push(attr);
  }
  scope.models.push(model);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function applyAttrDecorators(attr: SqAttr, decs: readonly Decorator[], stamp?: Decorator): void {
  if (decorator(decs, 'PrimaryKey')) {
    attr.primary = true;
    attr.nullable = false;
  }
  const allowNull = decorator(decs, 'AllowNull');
  if (allowNull) attr.nullable = boolLit(allowNull.args[0]) ?? true;
  if (stamp) attr.nullable = stamp.name === 'DeletedAt';
  if (decorator(decs, 'Unique')) attr.unique = true;
  const def = decorator(decs, 'Default');
  if (def?.args[0]) attr.default = codeText(def.args[0]);
  const fk = decorator(decs, 'ForeignKey');
  const target = targetName(fk?.args[0]);
  if (target) attr.references = { ...attr.references, model: target };
}

function decoratedAssoc(source: string, dec: Decorator): SqAssoc {
  const kind = lowerFirst(dec.name) as SqAssocKind;
  const target = targetName(dec.args[0]) ?? '';
  const rest = dec.args.slice(1);
  const options = objectProps(rest.find((a) => objectProps(a))) ?? new Map<string, ts.Expression>();
  const strings = rest.map(stringLit);
  if (kind === 'belongsToMany') {
    const through = targetName(rest[0]) ?? targetName(options.get('through'));
    const foreignKey = strings[1];
    const otherKey = strings[2];
    return {
      kind,
      source,
      target,
      options,
      ...(through ? { through } : {}),
      ...(foreignKey ? { foreignKey } : {}),
      ...(otherKey ? { otherKey } : {}),
    };
  }
  const foreignKey = strings[0];
  return { kind, source, target, options, ...(foreignKey ? { foreignKey } : {}) };
}

function collectSequelize(scope: SequelizeScope, file: OrmFile): void {
  const classes = new Set<string>();
  visit(file.sf, (node) => {
    if (ts.isClassDeclaration(node) && node.name) {
      classes.add(node.name.text);
      const table = decorator(decoratorsOf(node), 'Table');
      if (table) sequelizeDecoratedModel(scope, node, table, file.path);
    }
  });
  visit(file.sf, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const receiver = node.expression.expression;
    const [first, second, third] = node.arguments;
    if (method === 'define' && stringLit(first) !== undefined && second && objectProps(second)) {
      const name = stringLit(first)!;
      sequelizeDefineModel(scope, variableName(node) ?? name, name, file.path, second, third);
    } else if (method === 'init' && ts.isIdentifier(receiver) && classes.has(receiver.text)) {
      if (first && objectProps(first)) {
        sequelizeDefineModel(scope, receiver.text, receiver.text, file.path, first, second);
      }
    } else if (isAssocKind(method)) {
      const source = targetName(receiver);
      const target = targetName(first);
      if (!source || !target) return;
      const options = objectProps(second) ?? new Map<string, ts.Expression>();
      const through = method === 'belongsToMany' ? targetName(options.get('through')) : undefined;
      scope.assocs.push({ kind: method, source, target, options, ...(through ? { through } : {}) });
    }
  });
}

/** `new Sequelize(..., { define: {...} })`의 모델 공통 옵션. 처음 찾은 것을 쓴다 */
function findSequelizeDefaults(files: readonly OrmFile[]): SequelizeDefaults {
  let found: SequelizeDefaults | undefined;
  for (const file of files) {
    visit(file.sf, (node) => {
      if (found || !ts.isNewExpression(node)) return;
      if (targetName(node.expression) !== 'Sequelize') return;
      for (const arg of node.arguments ?? []) {
        const define = objectProps(objectProps(arg)?.get('define'));
        if (define) found = sequelizeDefaults(define);
      }
    });
  }
  return found ?? {};
}

function sequelizeDefaults(define: Map<string, ts.Expression>): SequelizeDefaults {
  const out: SequelizeDefaults = {};
  for (const key of ['freezeTableName', 'underscored', 'timestamps', 'paranoid'] as const) {
    const v = boolLit(define.get(key));
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** 기본 키가 없으면 `id`를 붙이고 timestamps와 paranoid 칸을 더한다 */
function completeSequelizeModel(scope: SequelizeScope, model: SqModel): void {
  if (!model.attrs.some((a) => a.primary)) {
    model.attrs.unshift({
      attr: 'id',
      field: 'id',
      type: 'INTEGER',
      nullable: false,
      primary: true,
      autoId: true,
      unique: false,
    });
  }
  if (scope.flag(model, 'timestamps') === false) return;
  const stamps: [string, string, boolean][] = [
    ['createdAt', 'createdAt', false],
    ['updatedAt', 'updatedAt', false],
  ];
  if (scope.flag(model, 'paranoid')) stamps.push(['deletedAt', 'deletedAt', true]);
  for (const [option, fallback, nullable] of stamps) {
    const value = model.options.get(option);
    if (boolLit(value) === false || model.stamps?.has(option)) continue;
    const attr = stringLit(value) ?? fallback;
    if (model.attrs.some((a) => a.attr === attr)) continue;
    model.attrs.push({
      attr,
      field: scope.field(model, attr),
      type: 'DATE',
      nullable,
      primary: false,
      unique: false,
    });
  }
}

function primaryAttr(model: SqModel): SqAttr | undefined {
  return model.attrs.find((a) => a.primary);
}

function attrOf(model: SqModel, name: string): SqAttr | undefined {
  return model.attrs.find((a) => a.attr === name) ?? model.attrs.find((a) => a.field === name);
}

function foreignKeyOption(options: Map<string, ts.Expression>): string | undefined {
  const fk = options.get('foreignKey');
  return stringLit(fk) ?? stringLit(objectProps(fk)?.get('name'));
}

/** 외래키 칸을 holder 모델에 붙인다. 이미 있는 속성이면 그 속성에 대상을 적는다 */
function ensureForeignKey(
  scope: SequelizeScope,
  holder: SqModel,
  attrName: string,
  target: SqModel,
  refAttr: SqAttr,
  onDelete: string | undefined,
): void {
  const existing = attrOf(holder, attrName);
  const references = {
    model: target.key,
    key: refAttr.attr,
    ...(onDelete !== undefined ? { onDelete } : {}),
  };
  if (existing) {
    existing.references ??= references;
    return;
  }
  holder.attrs.push({
    attr: attrName,
    field: scope.field(holder, attrName),
    type: refAttr.type,
    nullable: true,
    primary: false,
    unique: false,
    references,
  });
}

/** holder 모델에 target을 가리키는 외래키 속성이 이미 적혀 있는가 */
function hasForeignKeyTo(holder: SqModel, target: SqModel): boolean {
  return holder.attrs.some(
    (a) =>
      a.references !== undefined &&
      (a.references.model === target.key ||
        a.references.model === target.name ||
        a.references.table === target.tableName),
  );
}

function applySequelizeAssoc(scope: SequelizeScope, assoc: SqAssoc): void {
  const source = scope.find(assoc.source);
  const target = scope.find(assoc.target);
  if (!source || !target) return;
  const onDelete = stringLit(assoc.options.get('onDelete'));
  const explicit = assoc.foreignKey ?? foreignKeyOption(assoc.options);
  if (assoc.kind === 'belongsTo') {
    const targetKey = stringLit(assoc.options.get('targetKey'));
    const ref = targetKey ? attrOf(target, targetKey) : primaryAttr(target);
    if (!ref) return;
    if (!explicit && hasForeignKeyTo(source, target)) return;
    const as = stringLit(assoc.options.get('as')) ?? singularize(target.name);
    const name = explicit ?? sequelizeCamel(`${as}_${ref.attr}`);
    ensureForeignKey(scope, source, name, target, ref, onDelete);
    return;
  }
  if (assoc.kind === 'hasOne' || assoc.kind === 'hasMany') {
    const sourceKey = stringLit(assoc.options.get('sourceKey'));
    const ref = sourceKey ? attrOf(source, sourceKey) : primaryAttr(source);
    if (!ref) return;
    if (!explicit && hasForeignKeyTo(target, source)) return;
    const name = explicit ?? sequelizeCamel(`${singularize(source.name)}_${ref.attr}`);
    ensureForeignKey(scope, target, name, source, ref, onDelete);
    return;
  }
  applyBelongsToMany(scope, assoc, source, target, explicit);
}

function applyBelongsToMany(
  scope: SequelizeScope,
  assoc: SqAssoc,
  source: SqModel,
  target: SqModel,
  explicit: string | undefined,
): void {
  const sourcePk = primaryAttr(source);
  const targetPk = primaryAttr(target);
  if (!sourcePk || !targetPk || !assoc.through) return;
  let through = scope.find(assoc.through);
  if (!through) {
    through = {
      key: assoc.through,
      name: assoc.through,
      path: source.path,
      options: new Map(
        [...source.options].filter(([k]) => !['paranoid', 'tableName', 'indexes'].includes(k)),
      ),
      attrs: [],
      indexes: [],
      tableName: assoc.through,
    };
    completeSequelizeModel(scope, through);
    scope.models.push(through);
  }
  const otherKey =
    assoc.otherKey ??
    stringLit(assoc.options.get('otherKey')) ??
    stringLit(objectProps(assoc.options.get('otherKey'))?.get('name'));
  const sourceCol = explicit ?? sequelizeCamel(`${singularize(source.name)}_${sourcePk.attr}`);
  const targetCol = otherKey ?? sequelizeCamel(`${singularize(target.name)}_${targetPk.attr}`);
  ensureForeignKey(scope, through, sourceCol, source, sourcePk, undefined);
  ensureForeignKey(scope, through, targetCol, target, targetPk, undefined);
  const auto = through.attrs.find((a) => a.autoId);
  if (auto) {
    through.attrs = through.attrs.filter((a) => a !== auto);
    for (const a of through.attrs) {
      if (a.attr === sourceCol || a.attr === targetCol) {
        a.primary = true;
        a.nullable = false;
      }
    }
  }
}

export function sequelizeModel(files: readonly OrmFile[]) {
  const scope = new SequelizeScope();
  scope.defaults = findSequelizeDefaults(files);
  for (const f of files) collectSequelize(scope, f);
  for (const m of scope.models) {
    completeSequelizeModel(scope, m);
    m.tableName = scope.table(m);
  }
  for (const a of scope.assocs) applySequelizeAssoc(scope, a);
  const state = new SchemaState();
  for (const m of scope.models) {
    const table = m.tableName!;
    state.table(table, m.path);
    for (const a of m.attrs) {
      state.column(table, {
        name: a.field,
        type: a.type,
        nullable: a.nullable,
        ...(a.default !== undefined ? { default: a.default } : {}),
      });
      if (a.unique) state.index(table, [a.field], true);
    }
    const pk = m.attrs.filter((a) => a.primary).map((a) => a.field);
    if (pk.length > 0) state.primaryKey(table, pk);
    for (const idx of m.indexes) {
      const columns = idx.fields.map((f) => attrOf(m, f)?.field ?? f);
      state.index(table, columns, idx.unique, idx.name);
    }
  }
  for (const m of scope.models) {
    for (const a of m.attrs) {
      const ref = a.references;
      if (!ref) continue;
      const target = scope.find(ref.model);
      const refTable = target?.tableName ?? ref.table;
      if (!refTable) continue;
      const refAttr = target && ref.key ? attrOf(target, ref.key) : undefined;
      const refColumn = refAttr?.field ?? ref.key ?? (target && primaryAttr(target)?.field) ?? 'id';
      state.foreignKey({
        table: m.tableName!,
        columns: [a.field],
        refTable,
        refColumns: [refColumn],
        ...(ref.onDelete !== undefined ? { onDelete: ref.onDelete } : {}),
      });
    }
  }
  return state.toModel();
}

export const sequelizeSchema = dbSchemaKind({
  id: 'sequelize-schema',
  description:
    'Sequelize define과 Model.init, sequelize-typescript 데코레이터에서 읽은 테이블, 칸, 연관 외래키',
  sources: TS_ORM_SOURCES,
  exclude: TS_ORM_EXCLUDE,
  version: 1,
  read(ctx) {
    return sequelizeModel(ormFiles(ctx, /sequelize/i, 'Sequelize 소스'));
  },
});

// ── Mongoose ──

interface MgPath {
  name: string;
  type: string;
  required: boolean;
  ref?: string;
  unique: boolean;
  index: boolean;
  default?: string;
}

interface MgSchema {
  key?: string;
  path: string;
  paths: MgPath[];
  options: Map<string, ts.Expression>;
  indexes: { fields: string[]; unique: boolean; name?: string }[];
}

function isSchemaNew(node: ts.Node): node is ts.NewExpression {
  return (
    ts.isNewExpression(node) &&
    targetName(node.expression) === 'Schema' &&
    objectProps(node.arguments?.[0]) !== undefined
  );
}

function mongooseType(expr: ts.Expression): string {
  const e = unwrapExpression(expr);
  if (ts.isArrayLiteralExpression(e)) {
    const first = e.elements[0];
    return first ? `Array<${mongooseElementType(first)}>` : 'Array';
  }
  if (ts.isObjectLiteralExpression(e)) return 'Mixed';
  return targetName(e) ?? codeText(e);
}

function mongooseElementType(expr: ts.Expression): string {
  const props = objectProps(expr);
  if (props) {
    const type = props.get('type');
    return type ? mongooseType(type) : 'Subdocument';
  }
  return mongooseType(expr);
}

function requiredFlag(expr: ts.Expression | undefined): boolean {
  if (!expr) return false;
  const e = unwrapExpression(expr);
  if (ts.isArrayLiteralExpression(e)) return boolLit(e.elements[0]) === true;
  return boolLit(e) === true;
}

/** 배열 안 원소에 적은 ref. `[{ type: ObjectId, ref: 'Tag' }]` */
function elementRef(expr: ts.Expression): string | undefined {
  const e = unwrapExpression(expr);
  if (!ts.isArrayLiteralExpression(e)) return undefined;
  return stringLit(objectProps(e.elements[0])?.get('ref'));
}

/** 경로 정의를 편다. 중첩 객체와 단일 하위 스키마는 점으로 이은 경로가 된다 */
function mongoosePaths(
  obj: ts.Expression,
  prefix: string,
  schemas: ReadonlyMap<string, ts.NewExpression>,
  out: MgPath[],
  seen: ReadonlySet<string>,
): void {
  for (const [key, raw] of objectProps(obj) ?? []) {
    const name = `${prefix}${key}`;
    const value = unwrapExpression(raw);
    const sub = ts.isIdentifier(value) ? schemas.get(value.text) : undefined;
    if (sub && !seen.has(value.getText())) {
      const next = new Set(seen).add(value.getText());
      mongoosePaths(sub.arguments![0]!, `${name}.`, schemas, out, next);
      continue;
    }
    if (isSchemaNew(value)) {
      mongoosePaths(value.arguments![0]!, `${name}.`, schemas, out, seen);
      continue;
    }
    const props = objectProps(value);
    const typeExpr = props?.get('type');
    if (props && !typeExpr) {
      mongoosePaths(value, `${name}.`, schemas, out, seen);
      continue;
    }
    if (!props || !typeExpr) {
      const ref = elementRef(value);
      out.push({
        name,
        type: mongooseType(value),
        required: false,
        unique: false,
        index: false,
        ...(ref ? { ref } : {}),
      });
      continue;
    }
    const ref = stringLit(props.get('ref')) ?? elementRef(typeExpr);
    const defaultExpr = props.get('default');
    out.push({
      name,
      type: mongooseType(typeExpr),
      required: requiredFlag(props.get('required')),
      unique: boolLit(props.get('unique')) === true,
      index: boolLit(props.get('index')) === true,
      ...(ref ? { ref } : {}),
      ...(defaultExpr ? { default: codeText(defaultExpr) } : {}),
    });
  }
}

/** Mongoose 기본 컬렉션 이름. 소문자로 바꾼 뒤 복수형. 불규칙 명사는 안 다룬다 */
function mongooseCollection(model: string): string {
  const word = model.toLowerCase();
  if (/(x|ch|ss|sh)$/.test(word)) return `${word}es`;
  if (/([^aeiouy]|qu)y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (word.endsWith('s')) return word;
  return `${word}s`;
}

/** `timestamps: true`면 두 칸, 객체면 false로 끈 칸을 빼고 이름을 바꾼 칸은 그 이름으로 */
function timestampFields(options: Map<string, ts.Expression>): string[] {
  const value = options.get('timestamps');
  if (boolLit(value) === true) return ['createdAt', 'updatedAt'];
  const props = objectProps(value);
  if (!props) return [];
  return ['createdAt', 'updatedAt'].flatMap((key) => {
    const v = props.get(key);
    if (boolLit(v) === false) return [];
    return [stringLit(v) ?? key];
  });
}

function mongooseIndex(call: ts.CallExpression): MgSchema['indexes'][number] | undefined {
  const fields = objectProps(call.arguments[0]);
  if (!fields || fields.size === 0) return undefined;
  const options = objectProps(call.arguments[1]);
  const name = stringLit(options?.get('name'));
  return {
    fields: [...fields.keys()],
    unique: boolLit(options?.get('unique')) === true,
    ...(name ? { name } : {}),
  };
}

interface MgModel {
  name: string;
  schema: MgSchema;
  collection: string;
}

export function mongooseModel(files: readonly OrmFile[]) {
  const schemaNodes = new Map<string, ts.NewExpression>();
  const pending: { file: OrmFile; call: ts.CallExpression }[] = [];
  const indexCalls: { key: string; call: ts.CallExpression }[] = [];
  for (const file of files) {
    visit(file.sf, (node) => {
      if (isSchemaNew(node)) {
        const key = variableName(node);
        if (key && !schemaNodes.has(key)) schemaNodes.set(key, node);
        return;
      }
      if (!ts.isCallExpression(node)) return;
      const callee = node.expression;
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
      if (method === 'model' && stringLit(node.arguments[0]) !== undefined && node.arguments[1]) {
        pending.push({ file, call: node });
      } else if (
        method === 'index' &&
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression)
      ) {
        indexCalls.push({ key: callee.expression.text, call: node });
      }
    });
  }
  const schemaOf = (node: ts.NewExpression, path: string, key?: string): MgSchema => {
    const paths: MgPath[] = [];
    mongoosePaths(node.arguments![0]!, '', schemaNodes, paths, new Set(key ? [key] : []));
    const indexes = indexCalls
      .filter((c) => key !== undefined && c.key === key)
      .flatMap((c) => mongooseIndex(c.call) ?? []);
    return {
      path,
      paths,
      options: objectProps(node.arguments?.[1]) ?? new Map(),
      indexes,
      ...(key ? { key } : {}),
    };
  };
  const models: MgModel[] = [];
  for (const { file, call } of pending) {
    const name = stringLit(call.arguments[0])!;
    if (models.some((m) => m.name === name)) continue;
    const arg = unwrapExpression(call.arguments[1]!);
    let schema: MgSchema | undefined;
    if (ts.isIdentifier(arg) && schemaNodes.has(arg.text)) {
      const node = schemaNodes.get(arg.text)!;
      schema = schemaOf(node, node.getSourceFile().fileName, arg.text);
    } else if (isSchemaNew(arg)) {
      schema = schemaOf(arg, file.path);
    }
    if (!schema) continue;
    const collection =
      stringLit(call.arguments[2]) ??
      stringLit(schema.options.get('collection')) ??
      mongooseCollection(name);
    models.push({ name, schema, collection });
  }
  const state = new SchemaState();
  for (const m of models) {
    const { schema, collection } = m;
    state.table(collection, schema.path);
    if (boolLit(schema.options.get('_id')) !== false) {
      state.column(collection, { name: '_id', type: 'ObjectId', nullable: false });
      state.primaryKey(collection, ['_id']);
    }
    for (const p of schema.paths) {
      state.column(collection, {
        name: p.name,
        type: p.type,
        nullable: !p.required,
        ...(p.default !== undefined ? { default: p.default } : {}),
      });
      if (p.unique) state.index(collection, [p.name], true);
      else if (p.index) state.index(collection, [p.name], false);
    }
    for (const field of timestampFields(schema.options)) {
      state.column(collection, { name: field, type: 'Date', nullable: false });
    }
    const versionKey = schema.options.get('versionKey');
    if (boolLit(versionKey) !== false) {
      state.column(collection, {
        name: stringLit(versionKey) ?? '__v',
        type: 'Number',
        nullable: false,
      });
    }
    for (const idx of schema.indexes) state.index(collection, idx.fields, idx.unique, idx.name);
  }
  for (const m of models) {
    for (const p of m.schema.paths) {
      const target = models.find((x) => x.name === p.ref);
      if (!target) continue;
      state.foreignKey({
        table: m.collection,
        columns: [p.name],
        refTable: target.collection,
        refColumns: ['_id'],
      });
    }
  }
  return state.toModel();
}

export const mongooseSchema = dbSchemaKind({
  id: 'mongoose-schema',
  description: 'Mongoose Schema와 model 등록에서 읽은 컬렉션, 경로, ref 참조',
  sources: TS_ORM_SOURCES,
  exclude: TS_ORM_EXCLUDE,
  version: 1,
  read(ctx) {
    return mongooseModel(ormFiles(ctx, /['"]mongoose['"]/, 'Mongoose 소스'));
  },
});
