import { compareCodeUnits } from '../serialize.js';
import type { ExtractedStructure } from '../types.js';
import { defineFamily, StructureBuilder } from './define.js';

/**
 * DB 스키마 묶음의 중간 모델과, 마이그레이션이나 DDL을 차례로 적용해 모델을 쌓는 상태.
 * 이름 비교는 대소문자를 안 가린다. 대부분의 DB가 따옴표 없는 이름을 그렇게 다뤄서다
 */
export interface DbModel {
  tables: DbTable[];
  columns: DbColumn[];
  foreignKeys: DbForeignKey[];
  enums: DbEnum[];
}

export interface DbTable {
  name: string;
  kind: 'table' | 'view';
  primaryKey?: string[];
  /** `unique name(a, b)` 꼴 글자 */
  indexes?: string[];
  path?: string;
}

export interface DbColumn {
  table: string;
  name: string;
  type: string;
  nullable: boolean;
  default?: string;
}

export interface DbForeignKey {
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: string;
  name?: string;
}

export interface DbEnum {
  name: string;
  values: string[];
  path?: string;
}

interface TableState {
  name: string;
  kind: 'table' | 'view';
  primaryKey: string[];
  indexes: Map<string, { name?: string; columns: string[]; unique: boolean }>;
  columns: Map<string, DbColumn>;
  path?: string;
}

const key = (name: string) => name.toLowerCase();

export class SchemaState {
  private readonly tables = new Map<string, TableState>();
  private foreignKeys: DbForeignKey[] = [];
  private readonly enums = new Map<string, DbEnum>();

  table(name: string, path?: string, kind: 'table' | 'view' = 'table'): TableState {
    let t = this.tables.get(key(name));
    if (!t) {
      t = {
        name,
        kind,
        primaryKey: [],
        indexes: new Map(),
        columns: new Map(),
        ...(path ? { path } : {}),
      };
      this.tables.set(key(name), t);
    }
    return t;
  }

  hasTable(name: string): boolean {
    return this.tables.has(key(name));
  }

  dropTable(name: string): void {
    this.tables.delete(key(name));
    this.foreignKeys = this.foreignKeys.filter((fk) => key(fk.table) !== key(name));
  }

  renameTable(from: string, to: string): void {
    const t = this.tables.get(key(from));
    if (!t) return;
    this.tables.delete(key(from));
    t.name = to;
    for (const c of t.columns.values()) c.table = to;
    this.tables.set(key(to), t);
    for (const fk of this.foreignKeys) {
      if (key(fk.table) === key(from)) fk.table = to;
      if (key(fk.refTable) === key(from)) fk.refTable = to;
    }
  }

  column(table: string, col: Omit<DbColumn, 'table'>): void {
    this.table(table).columns.set(key(col.name), { table: this.table(table).name, ...col });
  }

  getColumn(table: string, name: string): DbColumn | undefined {
    return this.tables.get(key(table))?.columns.get(key(name));
  }

  dropColumn(table: string, name: string): void {
    const t = this.tables.get(key(table));
    if (!t) return;
    t.columns.delete(key(name));
    t.primaryKey = t.primaryKey.filter((c) => key(c) !== key(name));
    this.foreignKeys = this.foreignKeys.filter(
      (fk) => !(key(fk.table) === key(table) && fk.columns.some((c) => key(c) === key(name))),
    );
  }

  renameColumn(table: string, from: string, to: string): void {
    const t = this.tables.get(key(table));
    const col = t?.columns.get(key(from));
    if (!t || !col) return;
    t.columns.delete(key(from));
    col.name = to;
    t.columns.set(key(to), col);
    const swap = (c: string) => (key(c) === key(from) ? to : c);
    t.primaryKey = t.primaryKey.map(swap);
    for (const idx of t.indexes.values()) idx.columns = idx.columns.map(swap);
    for (const fk of this.foreignKeys) {
      if (key(fk.table) === key(table)) fk.columns = fk.columns.map(swap);
      if (key(fk.refTable) === key(table)) fk.refColumns = fk.refColumns.map(swap);
    }
  }

  primaryKey(table: string, columns: string[]): void {
    this.table(table).primaryKey = columns;
    for (const c of columns) {
      const col = this.getColumn(table, c);
      if (col) col.nullable = false;
    }
  }

  foreignKey(fk: DbForeignKey): void {
    const same = (x: DbForeignKey) =>
      key(x.table) === key(fk.table) &&
      x.columns.join(',').toLowerCase() === fk.columns.join(',').toLowerCase();
    this.foreignKeys = [...this.foreignKeys.filter((x) => !same(x)), fk];
  }

  dropConstraint(table: string, name: string): void {
    this.foreignKeys = this.foreignKeys.filter(
      (fk) => !(key(fk.table) === key(table) && fk.name && key(fk.name) === key(name)),
    );
    this.tables.get(key(table))?.indexes.delete(key(name));
  }

  index(table: string, columns: string[], unique: boolean, name?: string): void {
    const id = name ? key(name) : `(${columns.join(',').toLowerCase()})`;
    this.table(table).indexes.set(id, { ...(name ? { name } : {}), columns, unique });
  }

  dropIndex(name: string, table?: string): void {
    for (const t of this.tables.values()) {
      if (!table || key(t.name) === key(table)) t.indexes.delete(key(name));
    }
  }

  enumType(name: string, values: string[], path?: string): void {
    this.enums.set(key(name), { name, values, ...(path ? { path } : {}) });
  }

  toModel(): DbModel {
    const tables: DbTable[] = [];
    const columns: DbColumn[] = [];
    for (const t of this.tables.values()) {
      const indexes = [...t.indexes.values()]
        .map((i) => `${i.unique ? 'unique ' : ''}${i.name ?? ''}(${i.columns.join(', ')})`)
        .sort(compareCodeUnits);
      tables.push({
        name: t.name,
        kind: t.kind,
        ...(t.primaryKey.length > 0 ? { primaryKey: t.primaryKey } : {}),
        ...(indexes.length > 0 ? { indexes } : {}),
        ...(t.path ? { path: t.path } : {}),
      });
      columns.push(...t.columns.values());
    }
    return { tables, columns, foreignKeys: this.foreignKeys, enums: [...this.enums.values()] };
  }
}

export function mergeDb(models: DbModel[]): DbModel {
  return {
    tables: models.flatMap((m) => m.tables),
    columns: models.flatMap((m) => m.columns),
    foreignKeys: models.flatMap((m) => m.foreignKeys),
    enums: models.flatMap((m) => m.enums),
  };
}

/** `OwnerID` → `owner_id`. 연달아 나오는 대문자는 약어로 본다 */
export function snakeCase(name: string): string {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

/** ORM 기본 이름 규칙이 쓰는 영어 복수형. 불규칙 명사는 안 다룬다 */
export function pluralize(word: string): string {
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

export function singularize(word: string): string {
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * 항목은 `db-table`, `db-column`, `db-enum`, 관계는 테이블이 칸을 품는 `has-column`과 외래키
 * `references`다. 외래키는 첫 칸에서 대상 테이블로 긋는다. 같은 두 테이블 사이에 외래키가
 * 여럿이어도 관계 ID가 겹치지 않게 하려는 것이다
 */
export function dbToStructure(model: DbModel): ExtractedStructure {
  const b = new StructureBuilder();
  const canonical = new Map<string, string>();
  for (const t of model.tables) canonical.set(key(t.name), t.name);
  const tableName = (name: string) => canonical.get(key(name)) ?? name;
  for (const t of model.tables) {
    b.item(
      'db-table',
      [t.name],
      t.name,
      { kind: t.kind, primaryKey: t.primaryKey, indexes: t.indexes },
      t.path,
    );
  }
  for (const c of model.columns) {
    const table = tableName(c.table);
    const id = b.item('db-column', [table, c.name], `${table}.${c.name}`, {
      type: c.type,
      nullable: c.nullable,
      default: c.default,
    });
    b.relation('has-column', `db-table:${table}`, id);
  }
  for (const e of model.enums) b.item('db-enum', [e.name], e.name, { values: e.values }, e.path);
  for (const fk of model.foreignKeys) {
    const table = tableName(fk.table);
    const first = model.columns.find(
      (c) => key(c.table) === key(table) && key(c.name) === key(fk.columns[0] ?? ''),
    );
    const from = first ? `db-column:${table}#${first.name}` : `db-table:${table}`;
    b.relation('references', from, `db-table:${tableName(fk.refTable)}`, {
      columns: fk.columns.length > 1 || !first ? fk.columns : undefined,
      refColumns: fk.refColumns.length > 0 ? fk.refColumns : undefined,
      onDelete: fk.onDelete,
    });
  }
  return b.build();
}

export const dbSchemaKind = defineFamily<DbModel>('db-schema', dbToStructure);
