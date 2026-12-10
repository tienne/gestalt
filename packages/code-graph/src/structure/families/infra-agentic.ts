import { parse as parseYamlText } from 'yaml';
import type { ExtractorContext } from '../extractor.js';
import type { JsonValue } from '../types.js';
import { globToRegExp, matchesAny } from '../path-match.js';
import { basenameOf, dirnameOf, isRecord, joinRel, stringList } from '../extractors/shared.js';
import { GraphBuilder, type GraphRef, infraKind, listAttr, selectFiles } from './graph-model.js';

/**
 * github-agentic-workflows. gh-aw 워크플로 마크다운의 front matter에서 트리거, 엔진, 도구,
 * 네트워크, 권한, safe outputs, 예산, imports를 읽고 lock 파일이 있는지 본다.
 * gh-aw 컴파일러는 돌리지 않는다. 기본값은 gh-aw 문서에 적힌 것만 채운다
 */

type Json = Record<string, unknown>;

const DEFAULT_ENGINE = 'copilot';
const DEFAULT_TIMEOUT_MINUTES = 20;
const SECRET_RE = /\$\{\{\s*secrets\.([A-Za-z_][\w]*)\s*\}\}/g;

export function frontMatter(text: string, file: string): Json | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return undefined;
  let v: unknown;
  try {
    v = parseYamlText(m[1]!, { logLevel: 'error' });
  } catch (e) {
    throw new Error(
      `${file}: front matter를 읽지 못했습니다 (${e instanceof Error ? e.message : e})`,
      {
        cause: e,
      },
    );
  }
  return isRecord(v) ? v : undefined;
}

const rec = (v: unknown): Json => (isRecord(v) ? v : {});
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const keys = (v: unknown) => (isRecord(v) ? Object.keys(v) : stringList(v));

function triggers(on: unknown): string[] {
  if (typeof on === 'string') return [on];
  return keys(on);
}

function engineOf(fm: Json): { engine: string; model?: string } {
  const e = fm['engine'];
  if (typeof e === 'string') return { engine: e };
  if (isRecord(e)) {
    const model = str(e['model']);
    return { engine: str(e['id']) ?? DEFAULT_ENGINE, ...(model ? { model } : {}) };
  }
  return { engine: DEFAULT_ENGINE };
}

function network(v: unknown): string[] {
  if (v === undefined) return ['defaults'];
  if (typeof v === 'string') return [v];
  if (isRecord(v)) return stringList(v['allowed']);
  return stringList(v);
}

function permissions(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  return Object.entries(rec(v)).map(([scope, level]) => `${scope}: ${String(level)}`);
}

function safeOutputs(v: unknown): string[] {
  return Object.entries(rec(v)).map(([name, conf]) => {
    const max = isRecord(conf) ? conf['max'] : undefined;
    return typeof max === 'number' ? `${name} (max ${max})` : name;
  });
}

function workflowAttrs(fm: Json, text: string): Record<string, JsonValue | undefined> {
  const tools = rec(fm['tools']);
  const github = rec(tools['github']);
  const { engine, model } = engineOf(fm);
  const timeout = fm['timeout-minutes'] ?? fm['timeout_minutes'];
  return {
    triggers: listAttr(triggers(fm['on'])),
    engine,
    model,
    tools: listAttr(Object.keys(tools)),
    githubToolsets: listAttr(isRecord(tools['github']) ? stringList(github['toolsets']) : []),
    bash: listAttr(stringList(tools['bash'])),
    mcpServers: listAttr(keys(fm['mcp-servers'])),
    network: listAttr(network(fm['network'])),
    permissions: listAttr(permissions(fm['permissions'])),
    safeOutputs: listAttr(safeOutputs(fm['safe-outputs'])),
    secrets: listAttr([...text.matchAll(SECRET_RE)].map((m) => m[1]!)),
    timeoutMinutes: typeof timeout === 'number' ? timeout : DEFAULT_TIMEOUT_MINUTES,
    maxTurns: typeof fm['max-turns'] === 'number' ? fm['max-turns'] : undefined,
    strict: typeof fm['strict'] === 'boolean' ? fm['strict'] : undefined,
    jobs: listAttr(keys(fm['jobs'])),
    deprecated: listAttr(fm['timeout_minutes'] !== undefined ? ['timeout_minutes'] : []),
  };
}

/** imports 항목 하나. 다른 레포를 가리키는 `owner/repo/path@ref`는 받아 오지 않고 이름만 남긴다 */
function importTarget(dir: string, spec: string): { path: string; external: boolean } | undefined {
  const clean = spec.replace(/#.*$/, '').trim();
  if (!clean) return undefined;
  if (/@[\w.-]+$/.test(clean) && !clean.startsWith('.')) return { path: clean, external: true };
  const path = joinRel(dir, clean);
  return path ? { path, external: false } : undefined;
}

function classOf(classes: Json, path: string): string | undefined {
  for (const [name, globs] of Object.entries(classes)) {
    if (matchesAny(path, stringList(globs))) return name;
  }
  return undefined;
}

function groupOf(groups: unknown, name: string, file: string, all: string[]): string | undefined {
  if (groups === 'prefix') {
    const base = all
      .filter((other) => other !== name && name.startsWith(`${other}-`))
      .sort((a, b) => a.length - b.length)[0];
    if (base) return base;
    return all.some((o) => o.startsWith(`${name}-`)) ? name : undefined;
  }
  for (const [group, globs] of Object.entries(rec(groups))) {
    if (stringList(globs).some((p) => globToRegExp(p).test(file) || globToRegExp(p).test(name)))
      return group;
  }
  return undefined;
}

function agenticInfra(ctx: ExtractorContext) {
  const g = new GraphBuilder();
  const classes = rec(ctx.options['classes']);
  const files = selectFiles(ctx, 'paths').filter(
    (f) => f.endsWith('.md') && basenameOf(f).toLowerCase() !== 'readme.md',
  );
  const workflows: { file: string; name: string; fm: Json; text: string }[] = [];
  for (const file of files) {
    const text = ctx.source.readFile(file) ?? '';
    const fm = frontMatter(text, file);
    // on이 없는 파일은 다른 워크플로가 가져다 쓰는 공용 조각이다
    if (!fm || fm['on'] === undefined) continue;
    workflows.push({ file, name: basenameOf(file).replace(/\.md$/, ''), fm, text });
  }
  const names = workflows.map((w) => w.name);
  const imported = new Map<string, GraphRef>();
  const visitImports = (from: GraphRef, fm: Json, dir: string, depth: number) => {
    for (const spec of stringList(fm['imports'])) {
      const target = importTarget(dir, spec);
      if (!target) continue;
      let ref = imported.get(target.path);
      const fresh = !ref;
      if (!ref) {
        ref = g.node('import', [target.path], target.path, {
          external: target.external || undefined,
          class: classOf(classes, target.path),
          missing:
            !target.external && ctx.source.readFile(target.path) === undefined ? true : undefined,
        });
        imported.set(target.path, ref);
      }
      g.edge('imports', from, ref);
      if (!fresh || target.external || depth > 8) continue;
      const text = ctx.source.readFile(target.path);
      const sub = text === undefined ? undefined : frontMatter(text, target.path);
      if (sub) visitImports(ref, sub, dirnameOf(target.path), depth + 1);
    }
  };
  for (const w of workflows) {
    const lockFile = w.file.replace(/\.md$/, '.lock.yml');
    const ref = g.node(
      'workflow',
      [w.name],
      w.name,
      {
        ...workflowAttrs(w.fm, w.text),
        lock: ctx.source.readFile(lockFile) === undefined ? 'missing' : 'present',
      },
      w.file,
    );
    const group = groupOf(ctx.options['groups'], w.name, w.file, names);
    if (group) g.edge('groups', g.node('group', [group], group), ref);
    visitImports(ref, w.fm, dirnameOf(w.file), 0);
  }
  return g.toModel();
}

export const githubAgenticWorkflowsExtractor = infraKind({
  id: 'github-agentic-workflows',
  description:
    'GitHub Agentic Workflows의 트리거, 엔진, 도구와 범위, 네트워크, 권한, safe outputs, 예산, imports와 lock 파일 유무를 읽는다',
  sources: ['.github/workflows/*.md', '.github/workflows/**/*.md'],
  version: 1,
  read: agenticInfra,
});
