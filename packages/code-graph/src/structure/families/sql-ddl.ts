import type { SchemaState } from './db-model.js';
import { bracketBody, splitTopLevel } from './parsers.js';

/**
 * SQL DDL을 문장 순서대로 SchemaState에 적용한다. pg_dump, mysqldump, EF Core 스크립트,
 * Rails structure.sql, 마이그레이션 SQL 파일이 대상이다. 방언 차이는 테이블 모양을
 * 정하는 문장(CREATE TABLE, ALTER TABLE, CREATE INDEX, DROP, CREATE TYPE ... ENUM)만큼만 맞춘다
 */

/** 기본 스키마 이름은 떼어 낸다. 같은 테이블이 스크립트마다 다르게 적혀도 하나로 보이게 */
const DEFAULT_SCHEMAS = new Set(['public', 'dbo', 'main']);

const COLUMN_STOP = new Set([
  'NOT',
  'NULL',
  'PRIMARY',
  'UNIQUE',
  'DEFAULT',
  'REFERENCES',
  'CONSTRAINT',
  'CHECK',
  'COLLATE',
  'GENERATED',
  'AUTO_INCREMENT',
  'AUTOINCREMENT',
  'IDENTITY',
  'COMMENT',
  'ON',
]);

/** 주석을 지우고 `;`로 문장을 나눈다. 따옴표와 `$$` 본문 안의 `;`는 안 자른다 */
export function sqlStatements(text: string): string[] {
  const out: string[] = [];
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '-' && text[i + 1] === '-') {
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? text.length : nl - 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < text.length && !(text[j] === ch && text[j + 1] !== ch))
        j += text[j] === ch ? 2 : 1;
      buf += text.slice(i, j + 1);
      i = j;
      continue;
    }
    if (ch === '$') {
      const tag = /^\$\w*\$/.exec(text.slice(i))?.[0];
      if (tag) {
        const end = text.indexOf(tag, i + tag.length);
        const stop = end === -1 ? text.length : end + tag.length;
        buf += text.slice(i, stop);
        i = stop - 1;
        continue;
      }
    }
    if (ch === ';') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  // SQL Server 스크립트는 문장을 GO 줄로 나누기도 한다
  return out
    .flatMap((s) => s.split(/^\s*GO\s*$/im))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const IDENT_PART = String.raw`(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[\w$]+)`;
const IDENT = String.raw`${IDENT_PART}(?:\s*\.\s*${IDENT_PART})*`;

function unquote(part: string): string {
  return part.trim().replace(/^["`[]|["`\]]$/g, '');
}

/** 따옴표를 벗기고 기본 스키마를 뗀 이름 */
export function sqlName(raw: string): string {
  const parts = splitTopLevel(raw.replace(/\[([^\]]+)\]/g, '"$1"'), '.').map(unquote);
  if (parts.length > 1 && DEFAULT_SCHEMAS.has(parts[0]!.toLowerCase())) parts.shift();
  return parts.join('.');
}

function nameList(body: string): string[] {
  return splitTopLevel(body).map((c) =>
    sqlName(c.replace(/\s+(ASC|DESC)\b.*$/i, '').replace(/\(\d+\)$/, '')),
  );
}

/** 괄호 깊이 0의 공백으로 나눈다 */
function tokens(text: string): string[] {
  return splitTopLevel(text.replace(/\s+/g, ' '), ' ');
}

function referential(
  rest: string,
): { refTable: string; refColumns: string[]; onDelete?: string } | undefined {
  const m = new RegExp(String.raw`^REFERENCES\s+(${IDENT})\s*(\(([^)]*)\))?(.*)$`, 'i').exec(
    rest.trim(),
  );
  if (!m) return undefined;
  const onDelete = /\bON DELETE (CASCADE|RESTRICT|NO ACTION|SET NULL|SET DEFAULT)/i.exec(
    m[4] ?? '',
  )?.[1];
  return {
    refTable: sqlName(m[1]!),
    refColumns: m[3] ? nameList(m[3]) : [],
    ...(onDelete ? { onDelete: onDelete.toLowerCase() } : {}),
  };
}

function columnDef(state: SchemaState, table: string, def: string): void {
  const parts = tokens(def);
  const name = sqlName(parts[0] ?? '');
  if (!name) return;
  let i = 1;
  const typeParts: string[] = [];
  while (i < parts.length && !COLUMN_STOP.has(parts[i]!.toUpperCase())) typeParts.push(parts[i++]!);
  const rest = parts.slice(i).join(' ');
  const upper = rest.toUpperCase();
  const isPk = /\bPRIMARY KEY\b/.test(upper);
  const defaultValue = /\bDEFAULT\s+(\([^]*?\)|'(?:[^']|'')*'(?:::[\w ]+)?|[^\s,]+)/i.exec(
    rest,
  )?.[1];
  state.column(table, {
    name,
    type: typeParts.join(' ').toLowerCase(),
    nullable: !isPk && !/\bNOT NULL\b/.test(upper),
    ...(defaultValue ? { default: defaultValue } : {}),
  });
  if (isPk) state.primaryKey(table, [name]);
  if (/\bUNIQUE\b/.test(upper)) state.index(table, [name], true);
  const refAt = upper.indexOf('REFERENCES');
  if (refAt !== -1) {
    const ref = referential(rest.slice(refAt));
    if (ref) state.foreignKey({ table, columns: [name], ...ref });
  }
}

/** 테이블 제약이면 적용하고 true */
function tableConstraint(state: SchemaState, table: string, def: string): boolean {
  const m = new RegExp(String.raw`^(?:CONSTRAINT\s+(${IDENT})\s+)?(.*)$`, 'i').exec(def.trim())!;
  const name = m[1] ? sqlName(m[1]) : undefined;
  const body = m[2]!;
  const upper = body.toUpperCase();
  const cols = () => nameList(bracketBody(body, body.indexOf('(')));
  if (upper.startsWith('PRIMARY KEY')) {
    state.primaryKey(table, cols());
    return true;
  }
  if (upper.startsWith('FOREIGN KEY')) {
    const close = body.indexOf(')');
    const ref = referential(body.slice(close + 1));
    if (ref) state.foreignKey({ table, columns: cols(), ...ref, ...(name ? { name } : {}) });
    return true;
  }
  if (/^UNIQUE\b/.test(upper)) {
    const idxName = /^UNIQUE\s+(?:KEY|INDEX)\s+([^\s(]+)/i.exec(body)?.[1];
    const finalName = name ?? (idxName ? sqlName(idxName) : undefined);
    state.index(table, cols(), true, finalName);
    return true;
  }
  // `key varchar(10)`처럼 칸 이름이 key나 index인 정의와 갈라야 해서 괄호 안이 칸 이름인지까지 본다
  const keyIndex = new RegExp(
    String.raw`^(?:KEY|INDEX)\b\s*(?:${IDENT}\s*)?\(\s*([^)]*)\)`,
    'i',
  ).exec(body);
  if (/^(FULLTEXT|SPATIAL)\b/.test(upper) || (keyIndex && !/^[\d\s,]*$/.test(keyIndex[1]!))) {
    const idxName = /^(?:FULLTEXT |SPATIAL )?(?:KEY|INDEX)\s+([^\s(]+)/i.exec(body)?.[1];
    state.index(table, cols(), false, idxName ? sqlName(idxName) : undefined);
    return true;
  }
  return /^(CHECK|EXCLUDE)\b/.test(upper) || name !== undefined;
}

function alterAction(state: SchemaState, table: string, action: string): void {
  const a = action.trim();
  let m: RegExpExecArray | null;
  if ((m = /^ADD\s+(?:COLUMN\s+)?(?:IF NOT EXISTS\s+)?([^]*)$/i.exec(a))) {
    if (!tableConstraint(state, table, m[1]!)) columnDef(state, table, m[1]!);
  } else if (
    (m = new RegExp(String.raw`^DROP\s+CONSTRAINT\s+(?:IF EXISTS\s+)?(${IDENT})`, 'i').exec(a))
  ) {
    state.dropConstraint(table, sqlName(m[1]!));
  } else if (
    (m = new RegExp(String.raw`^DROP\s+(?:COLUMN\s+)?(?:IF EXISTS\s+)?(${IDENT})`, 'i').exec(a))
  ) {
    state.dropColumn(table, sqlName(m[1]!));
  } else if (
    (m = new RegExp(String.raw`^RENAME\s+(?:COLUMN\s+)?(${IDENT})\s+TO\s+(${IDENT})$`, 'i').exec(a))
  ) {
    if (m[1]!.toUpperCase() !== 'TO') state.renameColumn(table, sqlName(m[1]!), sqlName(m[2]!));
  } else if ((m = new RegExp(String.raw`^RENAME\s+TO\s+(${IDENT})$`, 'i').exec(a))) {
    state.renameTable(table, sqlName(m[1]!));
  } else if (
    (m = new RegExp(String.raw`^(?:ALTER|MODIFY)\s+(?:COLUMN\s+)?(${IDENT})\s+([^]*)$`, 'i').exec(
      a,
    ))
  ) {
    alterColumn(state, table, sqlName(m[1]!), m[2]!);
  }
}

function alterColumn(state: SchemaState, table: string, name: string, change: string): void {
  const col = state.getColumn(table, name);
  if (!col) return;
  const upper = change.toUpperCase();
  const type = /^(?:SET DATA )?TYPE\s+(.+?)(?:\s+USING\b.*)?$/i.exec(change)?.[1];
  if (type) col.type = type.toLowerCase();
  else if (upper === 'SET NOT NULL') col.nullable = false;
  else if (upper === 'DROP NOT NULL') col.nullable = true;
  else if (upper.startsWith('SET DEFAULT '))
    col.default = change.slice('SET DEFAULT '.length).trim();
  else if (upper === 'DROP DEFAULT') delete col.default;
  else if (!/^(SET|DROP|ADD)\b/.test(upper)) {
    // MySQL MODIFY와 SQL Server ALTER COLUMN은 칸 정의를 통째로 다시 쓴다
    columnDef(state, table, `${name} ${change}`);
  }
}

export function applySqlDdl(state: SchemaState, text: string, path?: string): void {
  for (const stmt of sqlStatements(text)) {
    let m: RegExpExecArray | null;
    if (
      (m = new RegExp(
        String.raw`^CREATE\s+(?:(?:GLOBAL |LOCAL )?(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF NOT EXISTS\s+)?(${IDENT})\s*\(`,
        'i',
      ).exec(stmt))
    ) {
      const table = sqlName(m[1]!);
      state.table(table, path);
      for (const def of splitTopLevel(bracketBody(stmt, m[0].length - 1))) {
        if (!tableConstraint(state, table, def)) columnDef(state, table, def);
      }
    } else if (
      (m = new RegExp(
        String.raw`^ALTER\s+TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?(${IDENT})\s+([^]*)$`,
        'i',
      ).exec(stmt))
    ) {
      const table = sqlName(m[1]!);
      for (const action of splitTopLevel(m[2]!)) alterAction(state, table, action);
    } else if (
      (m = new RegExp(
        String.raw`^CREATE\s+(UNIQUE\s+)?(?:CLUSTERED\s+|NONCLUSTERED\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF NOT EXISTS\s+)?(${IDENT})?\s*ON\s+(?:ONLY\s+)?(${IDENT})\s*(?:USING\s+\w+\s*)?\(`,
        'i',
      ).exec(stmt))
    ) {
      state.index(
        sqlName(m[3]!),
        nameList(bracketBody(stmt, m[0].length - 1)),
        Boolean(m[1]),
        m[2] ? sqlName(m[2]) : undefined,
      );
    } else if (
      (m = new RegExp(
        String.raw`^DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF EXISTS\s+)?(${IDENT})(?:\s+ON\s+(${IDENT}))?`,
        'i',
      ).exec(stmt))
    ) {
      state.dropIndex(sqlName(m[1]!).split('.').pop()!, m[2] ? sqlName(m[2]) : undefined);
    } else if (
      (m = /^DROP\s+TABLE\s+(?:IF EXISTS\s+)?(.+?)(?:\s+(?:CASCADE|RESTRICT))?$/i.exec(stmt))
    ) {
      for (const t of splitTopLevel(m[1]!)) state.dropTable(sqlName(t));
    } else if (
      (m = new RegExp(
        String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF NOT EXISTS\s+)?(${IDENT})`,
        'i',
      ).exec(stmt))
    ) {
      state.table(sqlName(m[1]!), path, 'view');
    } else if (
      (m = new RegExp(String.raw`^CREATE\s+TYPE\s+(${IDENT})\s+AS\s+ENUM\s*\(`, 'i').exec(stmt))
    ) {
      const values = splitTopLevel(bracketBody(stmt, m[0].length - 1)).map((v) =>
        v.replace(/^'|'$/g, ''),
      );
      state.enumType(sqlName(m[1]!), values, path);
    }
  }
}
