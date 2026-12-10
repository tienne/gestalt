import { isRecord } from '../extractors/shared.js';
import { optionString, optionStrings, readRequired, runTool } from './define.js';
import { GraphBuilder, type GraphRef, infraKind, listAttr } from './graph-model.js';
import { splitTopLevel } from './parsers.js';

/**
 * azure-what-if. `az deployment … what-if --no-pretty-print` 결과에서 리소스와 포함 관계,
 * 속성 값에 적힌 다른 리소스 ID를 읽는다. 컴파일한 ARM 템플릿을 주면 dependsOn도 잇는다
 */

type Json = Record<string, unknown>;

const CHANGE_TYPES: Record<string, string> = {
  create: 'create',
  delete: 'delete',
  modify: 'modify',
  nochange: 'no-change',
  ignore: 'ignore',
  deploy: 'deploy',
  unsupported: 'unsupported',
};

interface ParsedId {
  scope: string[];
  /** `Microsoft.Web/sites/config` 꼴 */
  type: string;
  name: string;
  /** 자식 리소스면 부모 리소스 ID */
  parent?: string;
}

/**
 * 리소스 ID를 나눈다. 마지막 `/providers/` 앞은 범위(구독, 리소스 그룹, 관리 그룹)이고
 * 뒤는 네임스페이스와 타입/이름 짝이다
 */
export function parseResourceId(id: string): ParsedId | undefined {
  const parts = id.split('/').filter(Boolean);
  const p = parts.map((s) => s.toLowerCase()).lastIndexOf('providers');
  if (p === -1 || p + 3 >= parts.length) return undefined;
  const ns = parts[p + 1]!;
  const rest = parts.slice(p + 2);
  if (rest.length % 2 !== 0) return undefined;
  const types: string[] = [];
  const names: string[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    types.push(rest[i]!);
    names.push(rest[i + 1]!);
  }
  const parent = rest.length > 2 ? `/${parts.slice(0, parts.length - 2).join('/')}` : undefined;
  return {
    scope: parts.slice(0, p),
    type: `${ns}/${types.join('/')}`,
    name: names.join('/'),
    ...(parent ? { parent } : {}),
  };
}

const keyOf = (id: string) => id.toLowerCase();

/** 범위 경로에서 구독과 리소스 그룹 노드를 만들고 리소스를 담을 노드를 돌려준다 */
function scopeNode(g: GraphBuilder, scope: string[], seen: Set<string>): GraphRef | undefined {
  const lower = scope.map((s) => s.toLowerCase());
  const sub = lower.indexOf('subscriptions');
  const rg = lower.indexOf('resourcegroups');
  const mg = lower.lastIndexOf('managementgroups');
  const add = (kind: string, keys: string[], name: string): GraphRef => {
    const id = `${kind}:${keys.join('#')}`;
    if (!seen.has(id)) {
      seen.add(id);
      g.node(kind, keys, name);
    }
    return { kind, keys };
  };
  let parent: GraphRef | undefined;
  if (mg !== -1 && scope[mg + 1])
    parent = add('management-group', [lower[mg + 1]!], scope[mg + 1]!);
  if (sub !== -1 && scope[sub + 1]) {
    const s = add('subscription', [lower[sub + 1]!], scope[sub + 1]!);
    if (parent) g.edge('contains', parent, s);
    parent = s;
  }
  if (sub !== -1 && rg !== -1 && scope[rg + 1]) {
    const r = add('resource-group', [lower[sub + 1]!, lower[rg + 1]!], scope[rg + 1]!);
    if (parent) g.edge('contains', parent, r);
    parent = r;
  }
  return parent;
}

/** 값 어디든 적힌 문자열 */
function strings(v: unknown, out: string[]): void {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (isRecord(v)) for (const x of Object.values(v)) strings(x, out);
}

/** 문자열이 가리키는 아는 리소스. 리소스 ID 뒤에 하위 경로가 붙은 것도 그 리소스로 본다 */
function referencedId(text: string, known: Map<string, GraphRef>): string | undefined {
  let key = keyOf(text);
  if (!key.startsWith('/')) return undefined;
  while (key.includes('/')) {
    if (known.has(key)) return key;
    key = key.slice(0, key.lastIndexOf('/'));
  }
  return undefined;
}

function changesOf(doc: unknown): Json[] {
  if (!isRecord(doc)) return [];
  const props = isRecord(doc['properties']) ? doc['properties'] : {};
  const list = doc['changes'] ?? props['changes'];
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

function deltaPaths(delta: unknown): string[] {
  return Array.isArray(delta)
    ? delta.filter(isRecord).flatMap((d) => (typeof d['path'] === 'string' ? [d['path']] : []))
    : [];
}

/** ARM 템플릿 식에서 글자로 적힌 리소스 참조만 푼다. 매개변수를 거친 이름은 못 푼다 */
function armReference(text: string): { type: string; name: string } | undefined {
  const call = /^\[\s*resourceId\(\s*(.*)\)\s*\]$/.exec(text.trim());
  if (call) {
    const args = splitTopLevel(call[1]!).map((a) => /^'([^']*)'$/.exec(a)?.[1]);
    if (args.length < 2 || args.some((a) => a === undefined)) return undefined;
    const [type, ...names] = args as string[];
    return { type: type!, name: names.join('/') };
  }
  if (text.startsWith('[')) return undefined;
  const parts = text.split('/');
  if (parts.length < 3) return undefined;
  const half = Math.ceil((parts.length - 1) / 2) + 1;
  return { type: parts.slice(0, half).join('/'), name: parts.slice(half).join('/') };
}

function templateEdges(
  g: GraphBuilder,
  template: unknown,
  byTypeName: Map<string, GraphRef>,
): void {
  if (!isRecord(template)) return;
  const raw = template['resources'];
  const entries: [string | undefined, Json][] = Array.isArray(raw)
    ? raw.filter(isRecord).map((r) => [undefined, r])
    : Object.entries(isRecord(raw) ? raw : {}).flatMap(([k, r]) => (isRecord(r) ? [[k, r]] : []));
  const lookup = (type: unknown, name: unknown) =>
    typeof type === 'string' && typeof name === 'string'
      ? byTypeName.get(`${type}|${name}`.toLowerCase())
      : undefined;
  const symbolic = new Map<string, GraphRef>();
  for (const [key, r] of entries) {
    const ref = lookup(r['type'], r['name']);
    if (key && ref) symbolic.set(key, ref);
  }
  for (const [, r] of entries) {
    const from = lookup(r['type'], r['name']);
    if (!from) continue;
    for (const d of Array.isArray(r['dependsOn']) ? r['dependsOn'] : []) {
      if (typeof d !== 'string') continue;
      const parsed = armReference(d);
      const to = symbolic.get(d) ?? (parsed && lookup(parsed.type, parsed.name));
      if (to) g.edge('depends-on', from, to);
    }
  }
}

function whatIfInfra(doc: unknown, template: unknown) {
  const g = new GraphBuilder();
  const seenScopes = new Set<string>();
  const known = new Map<string, GraphRef>();
  const byTypeName = new Map<string, GraphRef>();
  const parsedChanges: { key: string; ref: GraphRef; parsed: ParsedId; change: Json }[] = [];
  for (const change of changesOf(doc)) {
    const id = typeof change['resourceId'] === 'string' ? change['resourceId'] : undefined;
    const parsed = id ? parseResourceId(id) : undefined;
    if (!id || !parsed) continue;
    const state = isRecord(change['after']) ? change['after'] : change['before'];
    const location =
      isRecord(state) && typeof state['location'] === 'string' ? state['location'] : undefined;
    const changeType = String(change['changeType'] ?? '').toLowerCase();
    const key = keyOf(id);
    const ref = g.node('resource', [key], parsed.name, {
      type: parsed.type,
      change: CHANGE_TYPES[changeType] ?? (changeType || undefined),
      location,
      changedProperties: listAttr(deltaPaths(change['delta'])),
    });
    known.set(key, ref);
    byTypeName.set(`${parsed.type}|${parsed.name}`.toLowerCase(), ref);
    parsedChanges.push({ key, ref, parsed, change });
  }
  for (const { key, ref, parsed, change } of parsedChanges) {
    const parent = parsed.parent ? known.get(keyOf(parsed.parent)) : undefined;
    const container = parent ?? scopeNode(g, parsed.scope, seenScopes);
    if (container) g.edge('contains', container, ref);
    const texts: string[] = [];
    strings(isRecord(change['after']) ? change['after'] : change['before'], texts);
    for (const t of texts) {
      const target = referencedId(t, known);
      if (target && target !== key && target !== keyOf(parsed.parent ?? '')) {
        g.edge('references', ref, known.get(target)!);
      }
    }
  }
  templateEdges(g, template, byTypeName);
  return g.toModel();
}

const SCOPE_ARGS: Record<string, string> = {
  group: 'group',
  sub: 'sub',
  mg: 'mg',
  tenant: 'tenant',
};

function whatIfArgs(
  o: Readonly<Record<string, unknown>>,
  template: string,
  params: string[],
): string[] {
  const scope = SCOPE_ARGS[typeof o['scope'] === 'string' ? o['scope'] : 'group'] ?? 'group';
  const args = ['deployment', scope, 'what-if', '--template-file', template];
  const opt = (flag: string, key: string) => {
    if (typeof o[key] === 'string') args.push(flag, o[key]);
  };
  if (scope === 'group') {
    opt('--resource-group', 'resourceGroup');
    opt('--mode', 'mode');
  } else {
    opt('--location', 'location');
  }
  if (scope === 'mg') opt('--management-group-id', 'managementGroupId');
  if (scope !== 'tenant' && scope !== 'mg') opt('--subscription', 'subscription');
  if (params.length > 0) args.push('--parameters', ...params);
  args.push('--no-pretty-print', '--output', 'json');
  return args;
}

export const azureWhatIfExtractor = infraKind({
  id: 'azure-what-if',
  description:
    'Azure what-if 결과에서 리소스와 포함 관계, 참조를 읽고 리소스마다 바뀌는 내용을 붙인다. whatIfJsonPath를 주면 Azure CLI를 돌리지 않는다',
  sources: ['**/*.bicep', '**/*.bicepparam', '**/azuredeploy*.json'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'az',
  outputOption: 'whatIfJsonPath',
  snapshotOption: 'snapshot',
  toolchainCommand: (o) => (typeof o['azPath'] === 'string' ? o['azPath'] : 'az'),
  isConfigured: (o) =>
    typeof o['whatIfJsonPath'] === 'string' ||
    typeof o['templateFile'] === 'string' ||
    typeof o['snapshot'] === 'string',
  read(ctx) {
    const templateJson = optionString(ctx, 'templateJsonPath');
    const template = templateJson
      ? (JSON.parse(readRequired(ctx, templateJson, 'templateJsonPath')) as unknown)
      : undefined;
    const pre = optionString(ctx, 'whatIfJsonPath');
    if (pre) return whatIfInfra(JSON.parse(readRequired(ctx, pre, 'whatIfJsonPath')), template);
    const templateFile = optionString(ctx, 'templateFile');
    if (!templateFile) throw new Error('azure-what-if: whatIfJsonPath나 templateFile이 필요합니다');
    const az = optionString(ctx, 'azPath', 'az')!;
    const params = optionStrings(ctx, 'parameters') ?? [];
    const stdout = runTool(ctx, az, whatIfArgs(ctx.options, templateFile, params));
    return whatIfInfra(JSON.parse(stdout), template);
  },
});
