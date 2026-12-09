import type { ExtractorContext } from '../extractor.js';
import type { JsonValue } from '../types.js';
import { DEFAULT_EXCLUDE, dirnameOf } from '../extractors/shared.js';
import { GraphBuilder, type GraphRef, infraKind, selectFiles } from './graph-model.js';
import { matchBracket, splitTopLevel, stripCComments } from './parsers.js';

/**
 * aspire-app-model. AppHost C# 소스에서 `builder.AddX("이름")` 사슬을 따라 리소스와
 * WithReference, WaitFor 관계를 읽는다. 변수에 담은 리소스는 이름을 기억해 뒤에서 잇는다
 */

const ASPIRE_EXCLUDE = [...DEFAULT_EXCLUDE, '**/bin/**', '**/obj/**'];
const TEST_PROJECT =
  /<IsTestProject>\s*true\s*<\/IsTestProject>|Microsoft\.NET\.Test\.Sdk|xunit|NUnit|MSTest/i;

/** AddX 메서드 이름을 리소스 종류로. AddProject는 project, AddAzureCosmosDB는 azure-cosmos-db */
export function aspireType(method: string): string {
  return method
    .replace(/^Add/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

interface Call {
  method: string;
  generic?: string;
  args: string[];
}

/** 식별자 뒤에 이어진 `.M<T>(args)` 사슬. 사슬이 끝난 위치도 돌려준다 */
function readChain(text: string, start: number): { calls: Call[]; end: number } {
  const calls: Call[] = [];
  const re = /^\s*\.\s*(\w+)\s*(<[^()]*?>)?\s*\(/;
  let pos = start;
  for (;;) {
    const m = re.exec(text.slice(pos));
    if (!m) break;
    const open = pos + m[0].length - 1;
    const close = matchBracket(text, open);
    if (close === -1) break;
    calls.push({
      method: m[1]!,
      ...(m[2] ? { generic: m[2].slice(1, -1).trim() } : {}),
      args: splitTopLevel(text.slice(open + 1, close)),
    });
    pos = close + 1;
  }
  return { calls, end: pos };
}

const literal = (arg: string | undefined) =>
  arg ? /^@?"((?:[^"\\]|\\.)*)"$/.exec(arg.trim())?.[1] : undefined;

function named(args: string[], name: string): string | undefined {
  for (const a of args) {
    const m = new RegExp(`^${name}\\s*:\\s*(.+)$`).exec(a.trim());
    if (m) return m[1]!.trim();
  }
  return undefined;
}

function addAttrs(call: Call): Record<string, JsonValue | undefined> {
  const positional = call.args.filter((a) => !/^\w+\s*:/.test(a.trim()));
  const attrs: Record<string, JsonValue | undefined> = { type: aspireType(call.method) };
  if (call.method === 'AddProject') {
    attrs['project'] = call.generic?.replace(/^Projects\./, '') ?? literal(positional[1]);
  } else if (call.method === 'AddContainer' || call.method === 'AddDockerfile') {
    attrs['image'] = literal(positional[1]);
    attrs['tag'] = literal(positional[2]);
  } else if (call.method === 'AddParameter') {
    attrs['secret'] = (named(call.args, 'secret') ?? positional[1]) === 'true' || undefined;
  } else if (call.method === 'AddExecutable') {
    attrs['command'] = literal(positional[1]);
  }
  return attrs;
}

/** WithReference(x), WaitFor(x.GetEndpoint("http"))처럼 인자 첫머리 식별자 */
const argVar = (arg: string | undefined) => (arg ? /^(\w+)\b/.exec(arg.trim())?.[1] : undefined);

const RELATIONS: Record<string, { kind: string; attrs?: Record<string, JsonValue> }> = {
  WithReference: { kind: 'references' },
  WaitFor: { kind: 'waits-for' },
  WaitForCompletion: { kind: 'waits-for', attrs: { completion: true } },
  WithParentRelationship: { kind: 'child-of' },
};

function readAppHost(g: GraphBuilder, text: string, host: GraphRef, keyPrefix: string[]): void {
  const builderVar = /(\w+)\s*=\s*DistributedApplication\.CreateBuilder\s*\(/.exec(text)?.[1];
  if (!builderVar) return;
  const vars = new Map<string, GraphRef>();
  const chainStart =
    /(?:\b(?:var|IResourceBuilder<[^=;]*?>)\s+(\w+)\s*=\s*)?(?<![.\w])(\w+)(?=\s*\.)/g;
  let after = 0;
  for (const m of text.matchAll(chainStart)) {
    if (m.index < after) continue;
    const receiver = m[2]!;
    if (receiver !== builderVar && !vars.has(receiver)) continue;
    const { calls, end } = readChain(text, m.index + m[0].length);
    if (calls.length === 0) continue;
    after = end;
    let current = vars.get(receiver);
    for (const call of calls) {
      const name = literal(call.args[0]);
      if (call.method.startsWith('Add') && name && (current || receiver === builderVar)) {
        const ref = g.node('resource', [...keyPrefix, name], name, addAttrs(call));
        g.edge('contains', current ?? host, ref);
        current = ref;
        continue;
      }
      if (!current) continue;
      const rel = RELATIONS[call.method];
      const target = rel ? vars.get(argVar(call.args[0]) ?? '') : undefined;
      if (rel && target) g.edge(rel.kind, current, target, rel.attrs ?? {});
      else if (call.method === 'WithExternalHttpEndpoints') {
        g.node(current.kind, current.keys, current.keys.at(-1)!, { external: true });
      } else if (call.method === 'WithReplicas' && /^\d+$/.test(call.args[0] ?? '')) {
        g.node(current.kind, current.keys, current.keys.at(-1)!, {
          replicas: Number(call.args[0]),
        });
      }
    }
    if (m[1] && current) vars.set(m[1], current);
  }
}

function isTestFile(ctx: ExtractorContext, file: string): boolean {
  if (/(^|\/)tests?\/|\.Tests?\//i.test(file)) return true;
  const dir = dirnameOf(file);
  const project = ctx.source.listFiles().find((f) => f.endsWith('.csproj') && dirnameOf(f) === dir);
  return project ? TEST_PROJECT.test(ctx.source.readFile(project) ?? '') : false;
}

export const aspireAppModelExtractor = infraKind({
  id: 'aspire-app-model',
  description:
    'Aspire AppHost가 C# 소스에서 선언한 리소스(프로젝트, 컨테이너, 실행 파일, DB, 캐시, 브로커, 매개변수)와 참조, 대기 관계를 읽는다',
  sources: ['**/*.cs'],
  exclude: ASPIRE_EXCLUDE,
  version: 1,
  read(ctx) {
    const g = new GraphBuilder();
    const hosts: { file: string; text: string }[] = [];
    for (const file of selectFiles(ctx, 'include', ASPIRE_EXCLUDE)) {
      const raw = ctx.source.readFile(file) ?? '';
      if (!raw.includes('DistributedApplication.CreateBuilder')) continue;
      if (ctx.options['includeTests'] !== true && isTestFile(ctx, file)) continue;
      hosts.push({ file, text: stripCComments(raw) });
    }
    for (const { file, text } of hosts) {
      const dir = dirnameOf(file);
      const host = g.node('app-host', [dir], dir, {}, file);
      readAppHost(g, text, host, hosts.length > 1 ? [dir] : []);
    }
    return g.toModel();
  },
});
