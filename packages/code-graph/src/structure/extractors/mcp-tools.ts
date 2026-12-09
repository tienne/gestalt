import ts from 'typescript';
import type { Extractor, ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import { relationId, stableId } from '../stable-id.js';
import type { ExtractedStructure, JsonValue, StructureItem, StructureRelation } from '../types.js';
import { DEFAULT_EXCLUDE, optionList } from './shared.js';
import { findImportOf, findTopLevelConst, TsWorkspace, unwrapExpression } from './ts-support.js';

/** 식이 놓인 파일과 그 식. 식별자를 따라 다른 파일로 넘어가면 파일도 같이 바뀐다 */
interface Located {
  sf: ts.SourceFile;
  expr: ts.Expression;
}

interface FieldInfo {
  type: string;
  optional: boolean;
  enumValues?: string[];
}

/** 식별자를 따라가는 깊이 한도. 순환 참조로 안 끝나는 걸 막는다 */
const MAX_DEPTH = 12;

/** 파일 안 어디든 `const 이름 = 값`. 최상위를 먼저 보고 함수 안 선언은 그다음에 본다 */
function findConst(sf: ts.SourceFile, name: string): ts.Expression | undefined {
  const top = findTopLevelConst(sf, name);
  if (top) return top;
  let found: ts.Expression | undefined;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      found = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function staticString(expr: ts.Expression | undefined): string | undefined {
  if (!expr) return undefined;
  const e = unwrapExpression(expr);
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : undefined;
}

class ZodReader {
  constructor(private readonly ws: TsWorkspace) {}

  /** 식별자를 값으로 바꾼다. 같은 파일 const, 그다음 import한 모듈의 const 순으로 본다 */
  resolve(loc: Located, depth = 0): Located {
    const expr = unwrapExpression(loc.expr);
    if (!ts.isIdentifier(expr) || depth > MAX_DEPTH) return { sf: loc.sf, expr };
    const local = findConst(loc.sf, expr.text);
    if (local) return this.resolve({ sf: loc.sf, expr: local }, depth + 1);
    const imported = findImportOf(loc.sf, expr.text);
    if (!imported) return { sf: loc.sf, expr };
    const target = this.ws.resolveModule(loc.sf.fileName, imported.spec);
    const targetSf = target ? this.ws.parse(target) : undefined;
    const value = targetSf ? findTopLevelConst(targetSf, imported.imported) : undefined;
    return value && targetSf
      ? this.resolve({ sf: targetSf, expr: value }, depth + 1)
      : { sf: loc.sf, expr };
  }

  private isZodNamespace(sf: ts.SourceFile, expr: ts.Expression): boolean {
    if (!ts.isIdentifier(expr)) return false;
    return expr.text === 'z' || findImportOf(sf, expr.text)?.spec === 'zod';
  }

  /**
   * zod 객체 스키마의 칸 목록. `z.object({...})`, 감싼 호출(`guardObject(...)`), `.shape`,
   * `.extend()`, 스프레드, registerTool 설정의 `inputSchema`를 따라간다. 모르는 꼴이면 undefined
   */
  shapeOf(loc: Located, depth = 0): Map<string, Located> | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const { sf, expr } = this.resolve(loc);
    if (ts.isObjectLiteralExpression(expr)) {
      const config = expr.properties.find(
        (p): p is ts.PropertyAssignment =>
          ts.isPropertyAssignment(p) && p.name.getText(sf) === 'inputSchema',
      );
      if (config) return this.shapeOf({ sf, expr: config.initializer }, depth + 1);
      const fields = new Map<string, Located>();
      for (const prop of expr.properties) {
        if (ts.isPropertyAssignment(prop)) {
          const name =
            ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
              ? prop.name.text
              : undefined;
          if (name) fields.set(name, { sf, expr: prop.initializer });
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          fields.set(prop.name.text, { sf, expr: prop.name });
        } else if (ts.isSpreadAssignment(prop)) {
          const spread = this.shapeOf({ sf, expr: prop.expression }, depth + 1);
          for (const [k, v] of spread ?? []) fields.set(k, v);
        }
      }
      return fields;
    }
    if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'shape') {
      return this.shapeOf({ sf, expr: expr.expression }, depth + 1);
    }
    if (!ts.isCallExpression(expr)) return undefined;
    const callee = expr.expression;
    const name = calleeName(expr);
    const firstArg = expr.arguments[0];
    if (ts.isPropertyAccessExpression(callee) && this.isZodNamespace(sf, callee.expression)) {
      return name === 'object' && firstArg
        ? this.shapeOf({ sf, expr: firstArg }, depth + 1)
        : undefined;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const base = this.shapeOf({ sf, expr: callee.expression }, depth + 1);
      if (name === 'extend' || name === 'merge') {
        const extra = firstArg ? this.shapeOf({ sf, expr: firstArg }, depth + 1) : undefined;
        return base ? new Map([...base, ...(extra ?? [])]) : extra;
      }
      if (name === 'omit' || name === 'pick') return base && this.pickOmit(base, firstArg, name);
      return base;
    }
    // guardObject(z.object(...)) 같은 감싼 호출은 첫 인자를 본다
    return firstArg ? this.shapeOf({ sf, expr: firstArg }, depth + 1) : undefined;
  }

  private pickOmit(
    base: Map<string, Located>,
    arg: ts.Expression | undefined,
    mode: 'pick' | 'omit',
  ): Map<string, Located> {
    const keys = new Set<string>();
    if (arg && ts.isObjectLiteralExpression(unwrapExpression(arg))) {
      for (const p of (unwrapExpression(arg) as ts.ObjectLiteralExpression).properties) {
        if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)))
          keys.add(p.name.text);
      }
    }
    return new Map([...base].filter(([k]) => keys.has(k) === (mode === 'pick')));
  }

  /** 문자열 배열 리터럴(또는 그걸 가리키는 const)의 값 */
  private stringArray(loc: Located, depth = 0): string[] | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const { sf, expr } = this.resolve(loc);
    if (!ts.isArrayLiteralExpression(expr)) return undefined;
    const out: string[] = [];
    for (const el of expr.elements) {
      if (ts.isSpreadElement(el)) {
        const spread = this.stringArray({ sf, expr: el.expression }, depth + 1);
        if (!spread) return undefined;
        out.push(...spread);
        continue;
      }
      const s = staticString(el);
      if (s === undefined) return undefined;
      out.push(s);
    }
    return out;
  }

  /** zod 체인 하나를 타입 이름과 optional, enum 값으로 */
  field(loc: Located, depth = 0): FieldInfo {
    let optional = false;
    let wrapArray = 0;
    let cur = this.resolve(loc);
    for (let guard = 0; guard < 64; guard++) {
      const { sf, expr } = cur;
      // `shape.action`처럼 다른 shape의 칸을 그대로 가져온 자리
      if (ts.isPropertyAccessExpression(expr) && depth <= MAX_DEPTH) {
        const picked = this.shapeOf({ sf, expr: expr.expression })?.get(expr.name.text);
        if (picked) {
          const inner = this.field(picked, depth + 1);
          return { ...inner, optional: optional || inner.optional };
        }
      }
      if (!ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression)) {
        if (ts.isIdentifier(expr) || depth > MAX_DEPTH) return { type: 'ref', optional };
        return { type: 'unknown', optional };
      }
      const method = expr.expression.name.text;
      const target = expr.expression.expression;
      const arg = expr.arguments[0];
      if (this.isZodNamespace(sf, target)) {
        const wrap = (t: string) => `${'array<'.repeat(wrapArray)}${t}${'>'.repeat(wrapArray)}`;
        if (method === 'enum' && arg) {
          const values = this.stringArray({ sf, expr: arg });
          return { type: wrap('enum'), optional, ...(values ? { enumValues: values } : {}) };
        }
        if (method === 'literal' && arg) {
          const v = staticString(arg);
          return {
            type: wrap('literal'),
            optional,
            ...(v !== undefined ? { enumValues: [v] } : {}),
          };
        }
        if (method === 'array' && arg) {
          const inner = this.field({ sf, expr: arg }, depth + 1);
          return { type: wrap(`array<${inner.type}>`), optional };
        }
        return { type: wrap(method), optional };
      }
      if (method === 'optional' || method === 'nullish' || method === 'default') optional = true;
      if (method === 'array') wrapArray += 1;
      cur = this.resolve({ sf, expr: target });
    }
    return { type: 'unknown', optional };
  }
}

interface ToolEntry {
  name: string;
  path: string;
  description?: string;
  fields: Map<string, FieldInfo>;
}

function findTools(
  ws: TsWorkspace,
  reader: ZodReader,
  file: string,
  registrars: string[] | undefined,
): ToolEntry[] {
  const text = ws.source.readFile(file);
  if (text === undefined || !/[tT]ool\s*\(/.test(text)) return [];
  const sf = ws.parse(file);
  if (!sf) return [];
  const out: ToolEntry[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node);
      const matches = callee && (registrars ? registrars.includes(callee) : /tool$/i.test(callee));
      const first = node.arguments[0];
      if (matches && first && node.arguments.length >= 2) {
        const nameExpr = reader.resolve({ sf, expr: first });
        const name = staticString(nameExpr.expr);
        if (name) out.push(readTool(reader, sf, file, name, node.arguments.slice(1)));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function readTool(
  reader: ZodReader,
  sf: ts.SourceFile,
  file: string,
  name: string,
  rest: readonly ts.Expression[],
): ToolEntry {
  let description: string | undefined;
  let shape: Map<string, Located> | undefined;
  for (const arg of rest) {
    const e = unwrapExpression(arg);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) break;
    if (description === undefined) description = staticString(e);
    if (ts.isObjectLiteralExpression(e) && description === undefined) {
      const desc = e.properties.find(
        (p): p is ts.PropertyAssignment =>
          ts.isPropertyAssignment(p) && p.name.getText(sf) === 'description',
      );
      description = staticString(desc?.initializer);
    }
    if (!shape) shape = reader.shapeOf({ sf, expr: e });
    if (shape) break;
  }
  const fields = new Map<string, FieldInfo>();
  for (const [field, loc] of shape ?? []) fields.set(field, reader.field(loc));
  return { name, path: file, ...(description !== undefined ? { description } : {}), fields };
}

function extract(ctx: ExtractorContext): ExtractedStructure {
  const ws = new TsWorkspace(ctx.source);
  const reader = new ZodReader(ws);
  const registrars = optionList(ctx, 'registrars');
  const actionField =
    typeof ctx.options['actionField'] === 'string' ? ctx.options['actionField'] : 'action';
  const items: StructureItem[] = [];
  const relations: StructureRelation[] = [];
  const seen = new Set<string>();

  for (const file of ctx.files) {
    for (const tool of findTools(ws, reader, file, registrars)) {
      // 같은 이름을 두 번 등록하면 MCP 서버는 뒤엣것을 거절한다. 먼저 나온 것만 남긴다
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      const toolId = stableId('mcp-tool', tool.name);
      const fieldNames = [...tool.fields.keys()].sort(compareCodeUnits);
      const toolAttrs: Record<string, JsonValue> = { fields: fieldNames };
      if (tool.description !== undefined) toolAttrs['description'] = tool.description;
      items.push({
        id: toolId,
        kind: 'mcp-tool',
        name: tool.name,
        path: tool.path,
        attributes: toolAttrs,
      });

      for (const field of fieldNames) {
        const info = tool.fields.get(field)!;
        const isAction = field === actionField;
        const fieldId = stableId('mcp-input-field', tool.name, field);
        const attrs: Record<string, JsonValue> = { type: info.type, optional: info.optional };
        if (info.enumValues && !isAction) attrs['enumValues'] = info.enumValues;
        items.push({
          id: fieldId,
          kind: 'mcp-input-field',
          name: `${tool.name}#${field}`,
          path: tool.path,
          attributes: attrs,
        });
        relations.push({
          id: relationId('has-field', toolId, fieldId),
          kind: 'has-field',
          from: toolId,
          to: fieldId,
          attributes: {},
        });
        if (!isAction) continue;
        for (const value of new Set(info.enumValues ?? [])) {
          const actionId = stableId('mcp-action', tool.name, value);
          items.push({
            id: actionId,
            kind: 'mcp-action',
            name: `${tool.name}#${value}`,
            path: tool.path,
            attributes: {},
          });
          relations.push({
            id: relationId('has-action', toolId, actionId),
            kind: 'has-action',
            from: toolId,
            to: actionId,
            attributes: {},
          });
        }
      }
    }
  }
  return { items, relations };
}

/**
 * 코드에서 등록하는 MCP 도구와 액션, 입력 칸. 이름이 `tool`로 끝나는 호출(`server.tool`,
 * `registerTool`, 감싼 등록 함수)의 첫 인자를 도구 이름으로, 뒤 인자의 zod shape를 입력으로 읽는다.
 * 등록 함수 이름은 옵션 `registrars`로, 액션 칸 이름은 `actionField`(기본 action)로 바꾼다
 */
export const mcpToolsExtractor: Extractor = {
  id: 'mcp-tools',
  family: 'public-api',
  riskTier: 'read-only',
  description: 'MCP 도구 이름과 액션 enum, 입력 스키마 칸',
  sources: ['**/*.{ts,mts,js,mjs}'],
  exclude: [...DEFAULT_EXCLUDE, '**/*.d.ts'],
  version: 1,
  extract,
};
