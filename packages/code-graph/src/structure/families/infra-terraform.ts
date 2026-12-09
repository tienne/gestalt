import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonValue } from '../types.js';
import { DEFAULT_EXCLUDE, dirnameOf, isRecord, joinRel } from '../extractors/shared.js';
import { optionString, optionStrings, readRequired, requireToolchain, runTool } from './define.js';
import { GraphBuilder, type GraphRef, infraKind, selectFiles } from './graph-model.js';
import { matchBracket, stripCComments, stripHashComments } from './parsers.js';

const TF_EXCLUDE = [...DEFAULT_EXCLUDE, '**/.terraform/**'];

// ---------------------------------------------------------------------------
// terraform-modules: .tf 파일을 plan 없이 읽는다
// ---------------------------------------------------------------------------

interface HclBlock {
  type: string;
  labels: string[];
  body: string;
}

const BLOCK_RE =
  /^[ \t]*(resource|data|module|variable|output|locals|provider)\b((?:[ \t]+"[^"\n]*")*)[ \t]*\{/gm;

/** heredoc 본문은 괄호를 세면 안 되는 글자라 빈 문자열로 바꾼다 */
function stripHeredocs(text: string): string {
  return text.replace(/<<-?\s*(\w+)\n[\s\S]*?\n\s*\1\b/g, '""');
}

function hclBlocks(raw: string): HclBlock[] {
  const text = stripCComments(stripHashComments(stripHeredocs(raw)));
  const out: HclBlock[] = [];
  let after = 0;
  for (const m of text.matchAll(BLOCK_RE)) {
    if (m.index < after) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(text, open);
    if (close === -1) break;
    after = close;
    const labels = [...m[2]!.matchAll(/"([^"]*)"/g)].map((l) => l[1]!);
    out.push({ type: m[1]!, labels, body: text.slice(open + 1, close) });
  }
  return out;
}

/** 블록 본문 바로 아래(중첩 블록 밖)의 `이름 = 값` */
export function topLevelAttrs(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = body.split('\n');
  let depth = 0;
  let current: string | undefined;
  let value: string[] = [];
  const flush = () => {
    if (current !== undefined) out.set(current, value.join('\n').trim());
    current = undefined;
    value = [];
  };
  for (const line of lines) {
    const m = depth === 0 ? /^\s*([\w-]+)\s*=(?!=)(.*)$/.exec(line) : null;
    if (m) {
      flush();
      current = m[1]!;
      value.push(m[2]!);
    } else if (depth === 0 && /^\s*[\w-]+(\s+"[^"]*")*\s*\{/.test(line)) {
      flush();
    } else if (current !== undefined) {
      value.push(line);
    }
    depth += bracketDelta(line);
    if (depth < 0) depth = 0;
  }
  flush();
  return out;
}

function bracketDelta(line: string): number {
  let d = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if ('([{'.includes(ch)) d++;
    else if (')]}'.includes(ch)) d--;
  }
  return d;
}

const unquote = (v: string | undefined) => (v ? /^"([^"]*)"$/.exec(v.trim())?.[1] : undefined);

/** 블록 본문에서 같은 모듈의 다른 블록을 가리키는 주소 */
const REF_RE =
  /\b(data\.[A-Za-z][\w-]*\.[\w-]+|module\.[\w-]+|var\.[\w-]+|local\.[\w-]+|[a-z][a-z0-9]*_[\w-]+\.[\w-]+)/g;

function references(body: string): string[] {
  return [...new Set([...body.matchAll(REF_RE)].map((m) => m[1]!))];
}

function dependsOn(body: string): Set<string> {
  const list = /\bdepends_on\s*=\s*\[([^\]]*)\]/.exec(body)?.[1] ?? '';
  return new Set(
    list
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** 블록을 항목 종류와 같은 모듈 안 주소로 */
function blockAddress(block: HclBlock): { kind: string; address: string } | undefined {
  const [a, b] = block.labels;
  switch (block.type) {
    case 'resource':
      return a && b ? { kind: 'resource', address: `${a}.${b}` } : undefined;
    case 'data':
      return a && b ? { kind: 'data-source', address: `data.${a}.${b}` } : undefined;
    case 'module':
      return a ? { kind: 'module-call', address: `module.${a}` } : undefined;
    case 'variable':
      return a ? { kind: 'variable', address: `var.${a}` } : undefined;
    case 'output':
      return a ? { kind: 'output', address: `output.${a}` } : undefined;
    case 'provider': {
      const alias = unquote(topLevelAttrs(block.body).get('alias'));
      return a ? { kind: 'provider', address: alias ? `${a}.${alias}` : a } : undefined;
    }
    default:
      return undefined;
  }
}

export const terraformModulesExtractor = infraKind({
  id: 'terraform-modules',
  description:
    'Terraform 모듈이 선언한 리소스, 데이터 소스, 모듈 호출, 변수, 출력, local과 그 사이 참조를 plan 없이 .tf 파일에서 읽는다',
  sources: ['**/*.tf'],
  exclude: TF_EXCLUDE,
  version: 1,
  read(ctx) {
    const g = new GraphBuilder();
    const byDir = new Map<string, { file: string; block: HclBlock }[]>();
    for (const file of selectFiles(ctx, 'include', TF_EXCLUDE)) {
      if (!file.endsWith('.tf')) continue;
      const dir = dirnameOf(file);
      const list = byDir.get(dir) ?? [];
      for (const block of hclBlocks(ctx.source.readFile(file) ?? '')) list.push({ file, block });
      byDir.set(dir, list);
    }
    for (const [dir, blocks] of byDir) {
      const mod = g.node('module', [dir], dir);
      const local = new Map<string, GraphRef>();
      const bodies: { ref: GraphRef; body: string }[] = [];
      for (const { file, block } of blocks) {
        if (block.type === 'locals') {
          for (const [name, value] of topLevelAttrs(block.body)) {
            const ref = g.node('local', [dir, name], name, {}, file);
            local.set(`local.${name}`, ref);
            g.edge('contains', mod, ref);
            bodies.push({ ref, body: value });
          }
          continue;
        }
        const at = blockAddress(block);
        if (!at) continue;
        const attrs = topLevelAttrs(block.body);
        const ref = g.node(at.kind, [dir, at.address], at.address, blockAttrs(block, attrs), file);
        local.set(at.address, ref);
        bodies.push({ ref, body: block.body });
        g.edge('contains', mod, ref);
        if (block.type === 'module') {
          const source = unquote(attrs.get('source'));
          const target = source?.startsWith('.') ? joinRel(dir, source) : undefined;
          if (target) g.edge('calls', ref, { kind: 'module', keys: [target] });
        }
      }
      for (const { ref, body } of bodies) {
        const explicit = dependsOn(body);
        for (const r of references(body)) {
          const target = local.get(r);
          if (target)
            g.edge('references', ref, target, { dependsOn: explicit.has(r) || undefined });
        }
      }
    }
    return g.toModel();
  },
});

function blockAttrs(
  block: HclBlock,
  attrs: Map<string, string>,
): Record<string, JsonValue | undefined> {
  const count = attrs.has('count') || undefined;
  const forEach = attrs.has('for_each') || undefined;
  switch (block.type) {
    case 'resource':
    case 'data':
      return { type: block.labels[0], count, forEach, provider: attrs.get('provider') };
    case 'module':
      return {
        source: unquote(attrs.get('source')),
        version: unquote(attrs.get('version')),
        count,
        forEach,
      };
    case 'variable':
      return {
        type: attrs.get('type'),
        hasDefault: attrs.has('default') || undefined,
        sensitive: attrs.get('sensitive') === 'true' || undefined,
      };
    case 'output':
      return { sensitive: attrs.get('sensitive') === 'true' || undefined };
    default:
      return {};
  }
}

// ---------------------------------------------------------------------------
// terraform-infrastructure: `terraform show -json` 결과(plan이나 state)를 읽는다
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

const records = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** plan의 actions 배열을 한 단어로. 지우고 다시 만드는 두 순서는 모두 replace다 */
function planAction(actions: unknown): string | undefined {
  const list = Array.isArray(actions) ? actions.filter((a) => typeof a === 'string') : [];
  if (list.length === 0) return undefined;
  if (list.length === 2 && list.includes('create') && list.includes('delete')) return 'replace';
  return list[0];
}

/** 인스턴스 주소에서 인덱스(`[0]`, `["a"]`)를 뗀 설정 주소 */
export function configAddress(address: string): string {
  return address.replace(/\[[^\]]*\]/g, '');
}

function moduleOf(address: string): string | undefined {
  const parts = configAddress(address).split('.');
  let mod: string | undefined;
  for (let i = 0; i + 1 < parts.length && parts[i] === 'module'; i += 2) {
    mod = mod ? `${mod}.module.${parts[i + 1]!}` : `module.${parts[i + 1]!}`;
  }
  return mod;
}

interface TfResource {
  address: string;
  mode?: string;
  type?: string;
  provider?: string;
  action?: string;
  reason?: string;
}

function resourcesFromPlan(doc: Json): TfResource[] {
  const changes = records(doc['resource_changes']);
  if (changes.length > 0) {
    return changes.flatMap((c) => {
      const address = str(c['address']);
      if (!address) return [];
      const change = isRecord(c['change']) ? c['change'] : {};
      return [
        {
          address,
          mode: str(c['mode']),
          type: str(c['type']),
          provider: str(c['provider_name']),
          action: planAction(change['actions']),
          reason: str(c['action_reason']),
        },
      ];
    });
  }
  const values = isRecord(doc['values']) ? doc['values'] : doc['planned_values'];
  const out: TfResource[] = [];
  const walk = (mod: unknown) => {
    if (!isRecord(mod)) return;
    for (const r of records(mod['resources'])) {
      const address = str(r['address']);
      if (address) {
        out.push({
          address,
          mode: str(r['mode']),
          type: str(r['type']),
          provider: str(r['provider_name']),
        });
      }
    }
    for (const child of records(mod['child_modules'])) walk(child);
  };
  walk(isRecord(values) ? values['root_module'] : undefined);
  return out;
}

/** 설정의 expressions 아래 어디든 있는 references 배열을 모은다 */
function expressionRefs(v: unknown, out: Set<string>): void {
  if (Array.isArray(v)) for (const x of v) expressionRefs(x, out);
  else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'references' && Array.isArray(x)) {
        for (const r of x) if (typeof r === 'string') out.add(r);
      } else expressionRefs(x, out);
    }
  }
}

/** 리소스나 모듈을 가리키지 않는 참조. 접두를 붙이면 둘레 모듈 주소로 잘못 풀린다 */
const NON_RESOURCE_REF = /^(var|local|each|count|path|self|terraform)\./;

interface ConfigEdge {
  from: string;
  to: string;
  dependsOn: boolean;
}

/** 설정 주소 사이의 참조. 모듈 안 주소는 `module.x.` 접두를 붙여 plan 주소와 맞춘다 */
function configEdges(mod: unknown, prefix: string, out: ConfigEdge[]): void {
  if (!isRecord(mod)) return;
  for (const r of records(mod['resources'])) {
    const address = str(r['address']);
    if (!address) continue;
    const refs = new Set<string>();
    expressionRefs(r['expressions'], refs);
    expressionRefs(r['count_expression'], refs);
    expressionRefs(r['for_each_expression'], refs);
    for (const to of refs) {
      if (!NON_RESOURCE_REF.test(to))
        out.push({ from: prefix + address, to: prefix + to, dependsOn: false });
    }
    for (const d of Array.isArray(r['depends_on']) ? r['depends_on'] : []) {
      if (typeof d === 'string')
        out.push({ from: prefix + address, to: prefix + d, dependsOn: true });
    }
  }
  const calls = isRecord(mod['module_calls']) ? mod['module_calls'] : {};
  for (const [name, call] of Object.entries(calls)) {
    if (!isRecord(call)) continue;
    const self = `${prefix}module.${name}`;
    const refs = new Set<string>();
    expressionRefs(call['expressions'], refs);
    for (const to of refs) {
      if (!NON_RESOURCE_REF.test(to)) out.push({ from: self, to: prefix + to, dependsOn: false });
    }
    configEdges(call['module'], `${self}.`, out);
  }
}

/** 참조 문자열이 가리키는 설정 주소. 속성 경로(`.id`)를 떼며 아는 주소를 찾는다 */
function resolveRef(ref: string, known: Set<string>): string | undefined {
  const parts = configAddress(ref).split('.');
  for (let n = parts.length; n > 0; n--) {
    const candidate = parts.slice(0, n).join('.');
    if (known.has(candidate)) return candidate;
  }
  return undefined;
}

function planInfra(doc: Json) {
  const g = new GraphBuilder();
  const instances = new Map<string, GraphRef[]>();
  const known = new Set<string>();
  const addModule = (path: string): GraphRef => {
    const ref: GraphRef = { kind: 'module', keys: [path] };
    if (!known.has(path)) {
      known.add(path);
      g.node('module', [path], path);
      instances.set(path, [ref]);
      const parent = /^(.*)\.module\.[^.]+$/.exec(path)?.[1];
      if (parent) g.edge('contains', addModule(parent), ref);
    }
    return ref;
  };
  for (const r of resourcesFromPlan(doc)) {
    const ref = g.node('resource', [r.address], r.address, {
      type: r.type,
      mode: r.mode === 'data' ? 'data' : undefined,
      provider: r.provider,
      action: r.action,
      reason: r.reason,
    });
    const cfg = configAddress(r.address);
    known.add(cfg);
    instances.set(cfg, [...(instances.get(cfg) ?? []), ref]);
    const mod = moduleOf(r.address);
    if (mod) g.edge('contains', addModule(mod), ref);
  }
  const edges: ConfigEdge[] = [];
  const config = isRecord(doc['configuration']) ? doc['configuration'] : {};
  configEdges(config['root_module'], '', edges);
  for (const e of edges) {
    const from = resolveRef(e.from, known);
    const to = resolveRef(e.to, known);
    if (!from || !to || from === to) continue;
    for (const a of instances.get(from) ?? []) {
      for (const b of instances.get(to) ?? []) {
        g.edge('references', a, b, { dependsOn: e.dependsOn || undefined });
      }
    }
  }
  return g.toModel();
}

export const terraformInfrastructureExtractor = infraKind({
  id: 'terraform-infrastructure',
  description:
    'terraform show -json 결과에서 리소스와 모듈, 참조를 읽고 리소스마다 plan이 할 일을 붙인다. planJsonPath를 주면 Terraform을 돌리지 않는다',
  sources: ['**/*.tf', '**/*.tfvars', '**/*.tf.json'],
  exclude: TF_EXCLUDE,
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'terraform',
  outputOption: 'planJsonPath',
  snapshotOption: 'snapshot',
  toolchainCommand: (o) =>
    typeof o['terraformPath'] === 'string' ? o['terraformPath'] : 'terraform',
  read(ctx) {
    const pre = optionString(ctx, 'planJsonPath');
    if (pre) return planInfra(parseObject(readRequired(ctx, pre, 'planJsonPath'), pre));
    const tf = optionString(ctx, 'terraformPath', 'terraform')!;
    const planPath = optionString(ctx, 'planPath');
    if (planPath) return planInfra(parseObject(runTool(ctx, tf, ['show', '-json', planPath]), tf));
    const cwd = join(requireToolchain(ctx).workdir(), optionString(ctx, 'directory', '.')!);
    const dir = mkdtempSync(join(tmpdir(), 'gestalt-tfplan-'));
    try {
      const out = join(dir, 'plan.bin');
      const extra = optionStrings(ctx, 'planArguments') ?? [];
      runTool(ctx, tf, ['plan', '-input=false', '-lock=false', `-out=${out}`, ...extra], { cwd });
      return planInfra(parseObject(runTool(ctx, tf, ['show', '-json', out], { cwd }), tf));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

function parseObject(text: string, what: string): Json {
  const v: unknown = JSON.parse(text);
  if (!isRecord(v)) throw new Error(`${what}: JSON 객체가 아닙니다`);
  return v;
}
