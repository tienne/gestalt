import { parseAllDocuments } from 'yaml';
import type { ExtractorContext } from '../extractor.js';
import type { JsonValue } from '../types.js';
import { filterPaths } from '../path-match.js';
import { DEFAULT_EXCLUDE, isRecord, optionList, stringList } from '../extractors/shared.js';
import { optionString, readRequired, runTool } from './define.js';
import { GraphBuilder, type GraphRef, infraKind, listAttr, selectFiles } from './graph-model.js';

/**
 * tetragon-policies. TracingPolicy가 거는 커널과 사용자 공간 훅, 그 조건과 동작, 정책이 걸리는
 * 워크로드를 읽는다. Helm 차트나 kustomize로 만들어야 나오는 정책은 툴체인으로 렌더링한다
 */

type Json = Record<string, unknown>;

const ENFORCING = new Set(['sigkill', 'override', 'signal', 'notifyenforcer']);
const WORKLOAD_KINDS = new Set([
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'ReplicaSet',
  'Job',
  'CronJob',
  'Pod',
]);

function yamlDocs(text: string, file: string): Json[] {
  return parseAllDocuments(text, { logLevel: 'silent' }).flatMap((d) => {
    if (d.errors.length > 0)
      throw new Error(`${file}: YAML을 읽지 못했습니다 (${d.errors[0]!.message})`);
    const v: unknown = d.toJS();
    return isRecord(v) ? [v] : [];
  });
}

const rec = (v: unknown): Json => (isRecord(v) ? v : {});
const recs = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

interface Hook {
  type: string;
  target: string;
  attrs: Record<string, JsonValue | undefined>;
}

function selectorActions(spec: Json): string[] {
  return recs(spec['selectors']).flatMap((s) =>
    recs(s['matchActions']).flatMap((a) => (typeof a['action'] === 'string' ? [a['action']] : [])),
  );
}

function selectorKinds(spec: Json): string[] {
  return recs(spec['selectors']).flatMap((s) => Object.keys(s).filter((k) => k !== 'matchActions'));
}

/** 인자 타입. 순서가 곧 인덱스라 정렬하지 않는다 */
function argTypes(h: Json): string[] | undefined {
  const list = recs(h['args']).flatMap((a) => (typeof a['type'] === 'string' ? [a['type']] : []));
  return list.length > 0 ? list : undefined;
}

function hooksOf(spec: Json): Hook[] {
  const common = (h: Json) => {
    const actions = selectorActions(h);
    return {
      args: argTypes(h),
      actions: listAttr(actions),
      selectors: listAttr(selectorKinds(h)),
      enforce: actions.some((a) => ENFORCING.has(a.toLowerCase())) || undefined,
    };
  };
  const out: Hook[] = [];
  for (const h of recs(spec['kprobes'])) {
    const call = str(h['call']);
    if (call)
      out.push({
        type: 'kprobe',
        target: call,
        attrs: { ...common(h), syscall: h['syscall'] === true || undefined },
      });
  }
  for (const h of recs(spec['tracepoints'])) {
    const target = [str(h['subsystem']), str(h['event'])].filter(Boolean).join('/');
    if (target) out.push({ type: 'tracepoint', target, attrs: common(h) });
  }
  for (const h of recs(spec['uprobes'])) {
    const path = str(h['path']);
    for (const symbol of stringList(h['symbols'])) {
      if (path) out.push({ type: 'uprobe', target: `${path}:${symbol}`, attrs: common(h) });
    }
  }
  for (const h of recs(spec['usdts'])) {
    const target = [str(h['path']), str(h['provider']), str(h['name'])].filter(Boolean).join(':');
    if (target) out.push({ type: 'usdt', target, attrs: common(h) });
  }
  for (const h of recs(spec['lsmhooks'])) {
    const hook = str(h['hook']);
    if (hook) out.push({ type: 'lsm-hook', target: hook, attrs: common(h) });
  }
  return out;
}

interface Selector {
  labels: Record<string, string>;
  expressions: Json[];
}

/** 라벨 셀렉터가 맞는지. 셀렉터가 없으면 모두 맞는다 */
export function selects(selector: Selector | undefined, labels: Record<string, string>): boolean {
  if (!selector) return true;
  for (const [k, v] of Object.entries(selector.labels)) if (labels[k] !== v) return false;
  for (const e of selector.expressions) {
    const key = str(e['key']) ?? '';
    const values = stringList(e['values']);
    const has = key in labels;
    const op = str(e['operator']);
    if (op === 'In' && !(has && values.includes(labels[key]!))) return false;
    if (op === 'NotIn' && has && values.includes(labels[key]!)) return false;
    if (op === 'Exists' && !has) return false;
    if (op === 'DoesNotExist' && has) return false;
  }
  return true;
}

function selectorOf(v: unknown): Selector | undefined {
  if (!isRecord(v)) return undefined;
  return { labels: stringMap(v['matchLabels']), expressions: recs(v['matchExpressions']) };
}

function stringMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(rec(v))) if (typeof x === 'string') out[k] = x;
  return out;
}

function podLabels(doc: Json): Record<string, string> {
  const spec = rec(doc['spec']);
  if (doc['kind'] === 'Pod') return stringMap(rec(doc['metadata'])['labels']);
  const template =
    doc['kind'] === 'CronJob'
      ? rec(rec(rec(spec['jobTemplate'])['spec'])['template'])
      : rec(spec['template']);
  return stringMap(rec(template['metadata'])['labels']);
}

function render(ctx: ExtractorContext): string | undefined {
  const helm = rec(ctx.options['helm']);
  const chart = str(helm['chart']);
  if (chart) {
    const args = [
      'template',
      ...(str(helm['releaseName']) ? [str(helm['releaseName'])!] : []),
      chart,
    ];
    for (const v of stringList(helm['values'])) args.push('--values', v);
    const ns = str(helm['namespace']);
    if (ns) args.push('--namespace', ns);
    return runTool(ctx, str(helm['helmPath']) ?? 'helm', args);
  }
  const kustomize = rec(ctx.options['kustomize']);
  const path = str(kustomize['path']);
  if (path) return runTool(ctx, str(kustomize['kustomizePath']) ?? 'kustomize', ['build', path]);
  return undefined;
}

function manifestTexts(ctx: ExtractorContext): { file: string; text: string }[] {
  const pre = optionString(ctx, 'renderedManifestsPath');
  if (pre) return [{ file: pre, text: readRequired(ctx, pre, 'renderedManifestsPath') }];
  const rendered = render(ctx);
  if (rendered !== undefined) return [{ file: 'rendered', text: rendered }];
  return selectFiles(ctx, 'paths').flatMap((file) => {
    const text = ctx.source.readFile(file) ?? '';
    // 렌더링 전 Helm 템플릿은 YAML이 아니라서 건너뛴다
    return text.includes('TracingPolicy') && !text.includes('{{') ? [{ file, text }] : [];
  });
}

function tetragonInfra(ctx: ExtractorContext) {
  const g = new GraphBuilder();
  const fallbackNs = optionString(ctx, 'namespace', 'default')!;
  const policies: { ref: GraphRef; namespace?: string; selector?: Selector }[] = [];
  for (const { file, text } of manifestTexts(ctx)) {
    for (const doc of yamlDocs(text, file)) {
      const kind = doc['kind'];
      if (kind !== 'TracingPolicy' && kind !== 'TracingPolicyNamespaced') continue;
      const meta = rec(doc['metadata']);
      const name = str(meta['name']);
      if (!name) continue;
      const namespace =
        kind === 'TracingPolicyNamespaced' ? (str(meta['namespace']) ?? fallbackNs) : undefined;
      const spec = rec(doc['spec']);
      const hooks = hooksOf(spec);
      const keys = namespace ? [namespace, name] : [name];
      const selector = selectorOf(spec['podSelector']);
      const ref = g.node(
        'policy',
        keys,
        name,
        {
          namespaced: namespace ? true : undefined,
          namespace,
          enforce: hooks.some((h) => h.attrs['enforce'] === true) || undefined,
          podSelector: selector
            ? Object.entries(selector.labels)
                .map(([k, v]) => `${k}=${v}`)
                .sort()
            : undefined,
          containerSelector: spec['containerSelector'] ? true : undefined,
        },
        file === 'rendered' ? undefined : file,
      );
      policies.push({
        ref,
        ...(namespace ? { namespace } : {}),
        ...(selector ? { selector } : {}),
      });
      for (const h of hooks) {
        const hook = g.node('hook', [...keys, h.type, h.target], h.target, {
          type: h.type,
          ...h.attrs,
        });
        g.edge('hooks', ref, hook);
      }
    }
  }
  const workloadGlobs = optionList(ctx, 'workloadPaths');
  if (!workloadGlobs) return g.toModel();
  for (const file of filterPaths(ctx.source.listFiles(), workloadGlobs, DEFAULT_EXCLUDE)) {
    const text = ctx.source.readFile(file) ?? '';
    if (text.includes('{{')) continue;
    for (const doc of yamlDocs(text, file)) {
      const kind = str(doc['kind']);
      if (!kind || !WORKLOAD_KINDS.has(kind)) continue;
      const meta = rec(doc['metadata']);
      const name = str(meta['name']);
      if (!name) continue;
      const namespace = str(meta['namespace']) ?? fallbackNs;
      const labels = podLabels(doc);
      const ref = g.node('workload', [namespace, kind, name], name, { kind, namespace }, file);
      for (const p of policies) {
        if (p.namespace && p.namespace !== namespace) continue;
        if (selects(p.selector, labels)) g.edge('applies-to', p.ref, ref);
      }
    }
  }
  return g.toModel();
}

export const tetragonPoliciesExtractor = infraKind({
  id: 'tetragon-policies',
  description:
    'Tetragon TracingPolicy가 관찰하거나 막는 커널과 사용자 공간 훅, 그 조건과 동작, 정책이 걸리는 워크로드를 읽는다. helm이나 kustomize 옵션을 주면 렌더링해서 읽는다',
  sources: ['**/*.yaml', '**/*.yml'],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'helm',
  outputOption: 'renderedManifestsPath',
  snapshotOption: 'snapshot',
  executes: (o) => isRecord(o['helm']) || isRecord(o['kustomize']),
  toolchainCommand: (o) => {
    if (isRecord(o['kustomize'])) return str(o['kustomize']['kustomizePath']) ?? 'kustomize';
    return str(rec(o['helm'])['helmPath']) ?? 'helm';
  },
  read: tetragonInfra,
});
