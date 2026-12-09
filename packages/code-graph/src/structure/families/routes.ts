import type { ExtractorContext } from '../extractor.js';
import type { JsonValue } from '../types.js';
import { DEFAULT_EXCLUDE, isRecord, readYaml } from '../extractors/shared.js';
import { optionStrings, readRequired } from './define.js';
import {
  bracketBody,
  splitTopLevel,
  stringLiterals,
  stringValue,
  stripCComments,
} from './parsers.js';
import {
  emptyRoutes,
  type GroupRef,
  joinUrl,
  type RouteGroup,
  type RouteModel,
  routesKind,
} from './route-model.js';
import { phoenixRoutesExtractor, railsRoutesExtractor } from './routes-dsl.js';

// ── OpenAPI ──

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const CONSTRAINT_KEYS = ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems'];
const REF_KINDS: [RegExp, string][] = [
  [/^#\/(?:components\/schemas|definitions)\//, 'api-schema'],
  [/^#\/(?:components\/)?parameters\//, 'api-parameter'],
  [/^#\/(?:components\/)?responses\//, 'api-response'],
  [/^#\/components\/requestBodies\//, 'api-request-body'],
];

type Json = Record<string, unknown>;

const refName = (ref: string) => decodeURIComponent(ref.split('/').pop()!.replace(/~1/g, '/'));
const records = (v: unknown): [string, Json][] =>
  isRecord(v) ? Object.entries(v).filter((e): e is [string, Json] => isRecord(e[1])) : [];

/** 스키마를 한 줄 타입으로. `$ref`는 이름만 써서 대상이 바뀌어도 이 줄은 그대로다 */
export function schemaType(schema: unknown): string {
  if (!isRecord(schema)) return 'any';
  if (typeof schema['$ref'] === 'string') return refName(schema['$ref']);
  const union = (schema['oneOf'] ?? schema['anyOf']) as unknown;
  if (Array.isArray(union)) {
    const prop = isRecord(schema['discriminator'])
      ? schema['discriminator']['propertyName']
      : undefined;
    const joined = union.map(schemaType).join(' | ');
    return typeof prop === 'string' ? `${joined} discriminated by ${prop}` : joined;
  }
  if (Array.isArray(schema['allOf'])) return schema['allOf'].map(schemaType).join(' & ');
  const types = (Array.isArray(schema['type']) ? schema['type'] : [schema['type']]).filter(
    (t): t is string => typeof t === 'string',
  );
  if (schema['nullable'] === true) types.push('null');
  const main =
    types.find((t) => t !== 'null') ?? (isRecord(schema['properties']) ? 'object' : 'any');
  let text = main;
  if (Array.isArray(schema['enum'])) text = `enum(${main === 'any' ? 'string' : main})`;
  else if (main === 'array') text = `${schemaType(schema['items'])}[]`;
  else if (main === 'object' && isRecord(schema['additionalProperties'])) {
    text = `map<string, ${schemaType(schema['additionalProperties'])}>`;
  }
  const limits = CONSTRAINT_KEYS.filter((k) => schema[k] !== undefined).map(
    (k) => `${k}: ${JSON.stringify(schema[k])}`,
  );
  if (limits.length > 0) text = `${text}(${limits.join(', ')})`;
  return types.includes('null') ? `${text} | null` : text;
}

/** 값 안의 `$ref`를 전부 모아 묶음 참조로 */
function collectRefs(value: unknown, app: string | undefined, out: GroupRef[] = []): GroupRef[] {
  if (Array.isArray(value)) for (const v of value) collectRefs(v, app, out);
  else if (isRecord(value)) {
    const ref = value['$ref'];
    if (typeof ref === 'string') {
      const kind = REF_KINDS.find(([re]) => re.test(ref))?.[1];
      if (kind && !out.some((r) => r.kind === kind && r.name === refName(ref))) {
        out.push({ kind, app, name: refName(ref) });
      }
    }
    for (const v of Object.values(value)) collectRefs(v, app, out);
  }
  return out;
}

function firstMediaSchema(holder: Json): unknown {
  const content = records(holder['content'])[0];
  return content ? content[1]['schema'] : holder['schema'];
}

function parameterText(p: Json, v2: boolean): string {
  if (typeof p['$ref'] === 'string') return refName(p['$ref']);
  const where = String(p['in'] ?? '');
  const optional = p['required'] === true ? '' : '?';
  if (where === 'body') return `body${optional}: ${schemaType(p['schema'])}`;
  const schema = v2 ? p : p['schema'];
  const def =
    isRecord(schema) && schema['default'] !== undefined
      ? ` = ${JSON.stringify(schema['default'])}`
      : '';
  return `${where} ${String(p['name'])}${optional}: ${schemaType(schema)}${def}`;
}

function responseText(code: string, r: Json): string {
  if (typeof r['$ref'] === 'string') return `${code}: ${refName(r['$ref'])}`;
  const schema = firstMediaSchema(r);
  return schema === undefined ? code : `${code}: ${schemaType(schema)}`;
}

function securityText(requirements: unknown): string[] | undefined {
  if (!Array.isArray(requirements)) return undefined;
  return requirements.filter(isRecord).map((req) => {
    const parts = Object.entries(req).map(([name, scopes]) =>
      Array.isArray(scopes) && scopes.length > 0 ? `${name}(${scopes.join(', ')})` : name,
    );
    return parts.length > 0 ? parts.join(' & ') : 'none';
  });
}

function keptExtensions(node: Json, patterns: readonly string[]): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(node)) {
    if (!k.startsWith('x-')) continue;
    if (patterns.some((p) => (p.endsWith('*') ? k.startsWith(p.slice(0, -1)) : k === p))) {
      out[k] = v as JsonValue;
    }
  }
  return out;
}

function propertyLines(schema: Json): string[] {
  const required = new Set(Array.isArray(schema['required']) ? schema['required'].map(String) : []);
  return records(schema['properties']).map(([prop, s]) => {
    const flags = [
      s['readOnly'] === true ? 'readonly ' : '',
      s['writeOnly'] === true ? 'writeonly ' : '',
    ];
    return `${flags.join('')}${prop}${required.has(prop) ? '' : '?'}: ${schemaType(s)}`;
  });
}

function schemaGroup(name: string, schema: Json, app: string | undefined): RouteGroup {
  const allOf = (Array.isArray(schema['allOf']) ? schema['allOf'] : []).filter(isRecord);
  const extendsRefs = allOf
    .map((s) => s['$ref'])
    .filter((r): r is string => typeof r === 'string')
    .map(refName);
  // allOf 안에 인라인으로 적은 속성도 이 스키마 자기 속성이다
  const inline = allOf.filter((s) => typeof s['$ref'] !== 'string');
  const properties = [schema, ...inline].flatMap(propertyLines);
  return {
    kind: 'api-schema',
    app,
    name,
    attrs: {
      type: extendsRefs.length > 0 || inline.length > 0 ? 'object' : schemaType(schema),
      properties: properties.length > 0 ? properties : undefined,
      extends: extendsRefs.length > 0 ? extendsRefs : undefined,
      values: Array.isArray(schema['enum']) ? (schema['enum'] as JsonValue[]) : undefined,
      format: typeof schema['format'] === 'string' ? schema['format'] : undefined,
    },
    uses: collectRefs(schema, app).filter((r) => !(r.kind === 'api-schema' && r.name === name)),
  };
}

function securityScheme(s: Json): string {
  const type = String(s['type'] ?? '');
  if (type === 'oauth2') {
    const flows = isRecord(s['flows'])
      ? records(s['flows'])
      : [[String(s['flow'] ?? ''), s] as [string, Json]];
    return `oauth2 ${flows.map(([flow, f]) => `${flow}(${Object.keys(isRecord(f['scopes']) ? f['scopes'] : {}).join(', ')})`).join(' ')}`;
  }
  if (type === 'apiKey') return `apiKey ${String(s['in'])} ${String(s['name'])}`;
  if (type === 'http')
    return `http ${String(s['scheme'])}${s['bearerFormat'] ? ` ${String(s['bearerFormat'])}` : ''}`;
  return type;
}

function openApiDocument(
  raw: Json,
  app: string | undefined,
  file: string,
  model: RouteModel,
  extensions: readonly string[],
): void {
  const v2 = typeof raw['swagger'] === 'string';
  const components = isRecord(raw['components']) ? raw['components'] : {};
  const section = (v3: string, old: string) => records(v2 ? raw[old] : components[v3]);
  const basePath = v2 && typeof raw['basePath'] === 'string' ? raw['basePath'] : undefined;
  for (const [name, schema] of section('schemas', 'definitions')) {
    model.groups.push({ ...schemaGroup(name, schema, app), file });
  }
  const shared: [string, string, string][] = [
    ['parameters', 'parameters', 'api-parameter'],
    ['responses', 'responses', 'api-response'],
    ['requestBodies', '', 'api-request-body'],
  ];
  for (const [v3, old, kind] of shared) {
    for (const [name, node] of section(v3, old)) {
      const type =
        kind === 'api-parameter' ? parameterText(node, v2) : schemaType(firstMediaSchema(node));
      model.groups.push({ kind, app, name, attrs: { type }, uses: collectRefs(node, app), file });
    }
  }
  for (const [name, s] of section('securitySchemes', 'securityDefinitions')) {
    model.groups.push({
      kind: 'security-scheme',
      app,
      name,
      attrs: { scheme: securityScheme(s) },
      file,
    });
  }
  for (const [path, item] of records(raw['paths'])) {
    const sharedParams = Array.isArray(item['parameters'])
      ? item['parameters'].filter(isRecord)
      : [];
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isRecord(op)) continue;
      const own = Array.isArray(op['parameters']) ? op['parameters'].filter(isRecord) : [];
      const key = (p: Json) =>
        typeof p['$ref'] === 'string' ? p['$ref'] : `${String(p['in'])}:${String(p['name'])}`;
      const params = [
        ...sharedParams.filter((p) => !own.some((o) => key(o) === key(p))),
        ...own,
      ].map((p) => parameterText(p, v2));
      const body = op['requestBody'];
      if (isRecord(body)) {
        params.push(
          typeof body['$ref'] === 'string'
            ? refName(body['$ref'])
            : `body${body['required'] === true ? '' : '?'}: ${schemaType(firstMediaSchema(body))}`,
        );
      }
      const responses = records(op['responses']).map(([code, r]) => responseText(code, r));
      const operationId = typeof op['operationId'] === 'string' ? op['operationId'] : undefined;
      model.entries.push({
        kind: 'route',
        app,
        verb: method.toUpperCase(),
        path: joinUrl(basePath, path),
        handler: `${operationId ?? ''}(${params.join(', ')}) → ${responses.join(', ')}`,
        name: operationId,
        attrs: {
          security: securityText(op['security'] ?? raw['security']),
          deprecated: op['deprecated'] === true ? true : undefined,
          ...keptExtensions(op, extensions),
        },
        uses: collectRefs([item['parameters'], op], app),
        file,
      });
    }
  }
}

function openApiSpecs(ctx: ExtractorContext): RouteModel {
  const model = emptyRoutes();
  const explicit = optionStrings(ctx, 'document');
  const docs = explicit ?? ctx.files;
  const extensions = optionStrings(ctx, 'extensions') ?? [];
  const parsed = docs
    .map((file) => ({ file, raw: readYaml(ctx.source, file) }))
    .filter((d): d is { file: string; raw: Json } => {
      const ok =
        isRecord(d.raw) &&
        (typeof d.raw['openapi'] === 'string' || typeof d.raw['swagger'] === 'string');
      if (!ok && explicit) throw new Error(`${d.file}: OpenAPI 3.x나 Swagger 2.0 문서가 아닙니다`);
      return ok;
    });
  for (const { file, raw } of parsed) {
    openApiDocument(raw, parsed.length > 1 ? file : undefined, file, model, extensions);
  }
  return model;
}

export const openApiSpecExtractor = routesKind({
  id: 'openapi-spec',
  description: 'OpenAPI 3.x와 Swagger 2.0 문서의 operation, 스키마, 공용 파라미터와 응답',
  sources: [
    '**/openapi.{json,yaml,yml}',
    '**/swagger.{json,yaml,yml}',
    '**/*.openapi.{json,yaml,yml}',
  ],
  exclude: [...DEFAULT_EXCLUDE, '**/examples/**', '**/vendor/**', '**/templates/**'],
  version: 1,
  read: openApiSpecs,
});

// ── NestJS ──

const NEST_VERBS: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  Options: 'OPTIONS',
  Head: 'HEAD',
  All: 'ANY',
};
const NEST_PARAMS: Record<string, string> = {
  Param: 'param',
  Query: 'query',
  Body: 'body',
  Headers: 'header',
};

/** `@Get(':id')`의 경로들. 비었으면 컨트롤러 경로 그대로 */
function decoratorPaths(args: string): string[] {
  const trimmed = args.trim();
  if (!trimmed) return [''];
  if (trimmed.startsWith('{')) {
    const path = /\bpath\s*:\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/.exec(trimmed)?.[1];
    return path ? stringLiterals(path) : [''];
  }
  const lits = stringLiterals(splitTopLevel(trimmed)[0] ?? '');
  return lits.length > 0 ? lits : [''];
}

function nestParam(param: string): string | undefined {
  const m = /^@(\w+)\(([^)]*)\)\s*(\w+)\??\s*:\s*([^=]+?)\s*(?:=.*)?$/.exec(param.trim());
  if (!m || !NEST_PARAMS[m[1]!]) return undefined;
  const key = stringValue(splitTopLevel(m[2]!)[0]);
  return `${NEST_PARAMS[m[1]!]}${key ? ` ${key}` : ''}: ${m[4]!.trim()}`;
}

const guardsOf = (decorators: string) =>
  [...decorators.matchAll(/@UseGuards\(([^)]*)\)/g)].flatMap((m) =>
    splitTopLevel(m[1]!).map((g) => g.trim()),
  );

function nestControllers(
  text: string,
  file: string,
  prefix: string | undefined,
  model: RouteModel,
): void {
  for (const m of text.matchAll(/@Controller\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const ctrlArgs = bracketBody(text, open);
    const cls = /\bclass\s+(\w+)[^{]*\{/.exec(text.slice(open));
    if (!cls) continue;
    const classDecorators = text.slice(open, open + cls.index);
    const bodyStart = open + cls.index + cls[0].length - 1;
    const body = bracketBody(text, bodyStart);
    const name = cls[1]!;
    const ctrlPath = decoratorPaths(ctrlArgs)[0];
    const guards = guardsOf(classDecorators);
    model.groups.push({
      kind: 'controller',
      name,
      attrs: { path: joinUrl(prefix, ctrlPath), guards: guards.length > 0 ? guards : undefined },
      file,
    });
    const methodRe =
      /((?:@\w+\s*\([^]*?\)\s*)+)(?:public\s+|private\s+|protected\s+)?(?:async\s+)?(\w+)\s*\(/g;
    for (const mm of body.matchAll(methodRe)) {
      const decorators = mm[1]!;
      const verbs = [...decorators.matchAll(/@(Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(/g)];
      if (verbs.length === 0) continue;
      const paramsOpen = mm.index + mm[0].length - 1;
      const params = splitTopLevel(bracketBody(body, paramsOpen))
        .map(nestParam)
        .filter((p): p is string => p !== undefined);
      const methodGuards = guardsOf(decorators);
      const status = /@HttpCode\(\s*([^)]+)\)/.exec(decorators)?.[1]?.trim();
      for (const v of verbs) {
        const args = bracketBody(decorators, v.index + v[0].length - 1);
        for (const sub of decoratorPaths(args)) {
          model.entries.push({
            kind: 'route',
            verb: NEST_VERBS[v[1]!]!,
            path: joinUrl(prefix, ctrlPath, sub),
            handler: `${name}.${mm[2]}(${params.join(', ')})`,
            attrs: {
              guards: methodGuards.length > 0 ? methodGuards : undefined,
              httpCode: status,
            },
            uses: [{ kind: 'controller', name }],
            file,
          });
        }
      }
    }
  }
}

function nestRoutes(ctx: ExtractorContext): RouteModel {
  const model = emptyRoutes();
  const texts = ctx.files.map(
    (f) => [f, stripCComments(readRequired(ctx, f, 'NestJS 소스'))] as const,
  );
  const detected = texts
    .map(([, t]) => /\.setGlobalPrefix\(\s*['"`]([^'"`]*)['"`]/.exec(t)?.[1])
    .find((p) => p !== undefined);
  const prefix = optionStrings(ctx, 'globalPrefix')?.[0] ?? detected;
  for (const [file, text] of texts) {
    if (text.includes('@Controller')) nestControllers(text, file, prefix, model);
  }
  return model;
}

export const nestjsRoutesExtractor = routesKind({
  id: 'nestjs-routes',
  description: 'NestJS 컨트롤러 데코레이터에서 읽은 라우트별 verb, 경로, 핸들러 메서드',
  // 관례 밖 파일명의 컨트롤러는 못 읽는다. 모든 .ts를 읽으면 TS 레포마다 전 파일을 열어서다
  sources: ['**/*.controller.ts', '**/main.ts'],
  exclude: [...DEFAULT_EXCLUDE, '**/test/**'],
  version: 1,
  read: nestRoutes,
});

export { phoenixRoutesExtractor, railsRoutesExtractor };

export const routesExtractors = [
  nestjsRoutesExtractor,
  openApiSpecExtractor,
  phoenixRoutesExtractor,
  railsRoutesExtractor,
];
