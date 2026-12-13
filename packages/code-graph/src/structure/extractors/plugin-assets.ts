import matter from 'gray-matter';
import type { Extractor, ExtractorContext } from '../extractor.js';
import { matchesAny } from '../path-match.js';
import { StructureBuilder } from '../families/define.js';
import type { ExtractedStructure, JsonValue } from '../types.js';
import {
  asString,
  basenameOf,
  DEFAULT_EXCLUDE,
  dirnameOf,
  isRecord,
  readJson,
  sortedUnique,
  stringList,
} from './shared.js';

const SKILL_GLOBS = ['**/SKILL.md'];
const AGENT_GLOBS = ['**/AGENT.md', '**/agents/*.md'];
const HOOK_GLOBS = ['**/hooks/hooks.json'];
const MANIFEST_GLOBS = [
  '**/.claude-plugin/*.json',
  '**/.codex-plugin/*.json',
  '**/.grok-plugin/*.json',
  '**/.agents/plugins/*.json',
];

interface Frontmatter {
  data: Record<string, unknown>;
  content: string;
  error: boolean;
}

function readFrontmatter(text: string): Frontmatter {
  try {
    // 두 번째 인자를 주면 gray-matter가 입력 문자열로 결과를 캐시하지 않는다
    const parsed = matter(text, {});
    return {
      data: isRecord(parsed.data) ? parsed.data : {},
      content: parsed.content,
      error: false,
    };
  } catch {
    // frontmatter YAML이 깨진 문서도 자산 목록에서는 빼지 않는다. 속성에 깨졌다고만 남긴다
    return { data: {}, content: text, error: true };
  }
}

/** `tools: Read, Grep`처럼 쉼표 문자열로 적어도 목록으로 읽는다 */
function listField(v: unknown): string[] | undefined {
  if (typeof v === 'string')
    return sortedUnique(
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  if (Array.isArray(v)) return sortedUnique(stringList(v));
  return undefined;
}

function setIf(attrs: Record<string, JsonValue>, key: string, value: JsonValue | undefined): void {
  if (value !== undefined) attrs[key] = value;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 스킬 본문이 에이전트 이름을 부르는지 보는 정규식. 하이픈이 든 이름은 낱말 경계로 찾고
 * `architect`처럼 일반 낱말과 겹치는 이름은 `gestalt:architect`, `role-agents/architect`,
 * 백틱이나 따옴표로 감싼 자리만 잡는다
 */
function referencePattern(name: string): RegExp {
  const n = escapeRegex(name);
  if (name.includes('-')) return new RegExp(`(?<![\\w-])${n}(?![\\w-])`);
  return new RegExp(`[:/\`'"]${n}(?![\\w-])`);
}

interface AgentEntry {
  id: string;
  name: string;
}

function extract(ctx: ExtractorContext): ExtractedStructure {
  const b = new StructureBuilder();
  const agents: AgentEntry[] = [];
  const skills: { id: string; body: string }[] = [];

  for (const file of ctx.files) {
    if (matchesAny(file, SKILL_GLOBS)) {
      const fm = readFrontmatter(ctx.source.readFile(file) ?? '');
      const dir = dirnameOf(file);
      const attrs: Record<string, JsonValue> = {};
      setIf(attrs, 'description', asString(fm.data['description']));
      setIf(attrs, 'triggers', listField(fm.data['triggers']));
      if (fm.error) attrs['frontmatterError'] = true;
      const id = b.item(
        'plugin-skill',
        [dir],
        asString(fm.data['name']) ?? basenameOf(dir),
        attrs,
        file,
      );
      skills.push({ id, body: fm.content });
    } else if (matchesAny(file, AGENT_GLOBS)) {
      const fm = readFrontmatter(ctx.source.readFile(file) ?? '');
      const fallback = file.endsWith('/AGENT.md')
        ? basenameOf(dirnameOf(file))
        : basenameOf(file).replace(/\.md$/, '');
      const name = asString(fm.data['name']) ?? fallback;
      const attrs: Record<string, JsonValue> = {};
      setIf(attrs, 'description', asString(fm.data['description']));
      setIf(attrs, 'model', asString(fm.data['model']));
      setIf(attrs, 'tier', asString(fm.data['tier']));
      setIf(attrs, 'tools', listField(fm.data['tools']));
      if (fm.error) attrs['frontmatterError'] = true;
      const id = b.item('plugin-agent', [file], name, attrs, file);
      agents.push({ id, name });
    } else if (matchesAny(file, HOOK_GLOBS)) {
      addHookItems(b, ctx, file);
    } else if (matchesAny(file, MANIFEST_GLOBS)) {
      const manifest = readJson(ctx.source, file);
      if (!isRecord(manifest)) continue;
      const attrs: Record<string, JsonValue> = {
        fields: sortedUnique(Object.keys(manifest)),
      };
      if (Array.isArray(manifest['plugins'])) {
        attrs['plugins'] = sortedUnique(
          manifest['plugins'].flatMap((p) =>
            isRecord(p) && typeof p['name'] === 'string' ? [p['name']] : [],
          ),
        );
      }
      // 버전은 릴리스마다 바뀌어서 담지 않는다
      b.item('plugin-manifest', [file], asString(manifest['name']) ?? file, attrs, file);
    }
  }

  const patterns = new Map<string, RegExp>();
  for (const skill of skills) {
    for (const agent of agents) {
      let re = patterns.get(agent.name);
      if (!re) {
        re = referencePattern(agent.name);
        patterns.set(agent.name, re);
      }
      if (!re.test(skill.body)) continue;
      b.relation('references', skill.id, agent.id);
    }
  }
  return b.build();
}

/** hooks.json의 이벤트와 matcher 묶음마다 항목 하나. 같은 matcher가 또 나오면 `#2`부터 붙인다 */
function addHookItems(b: StructureBuilder, ctx: ExtractorContext, file: string): void {
  const doc = readJson(ctx.source, file);
  const hooks = isRecord(doc) && isRecord(doc['hooks']) ? doc['hooks'] : {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const seen = new Map<string, number>();
    for (const group of groups) {
      if (!isRecord(group)) continue;
      const matcher = asString(group['matcher']) || '*';
      const n = (seen.get(matcher) ?? 0) + 1;
      seen.set(matcher, n);
      const keys = n === 1 ? [file, event, matcher] : [file, event, matcher, String(n)];
      const commands = Array.isArray(group['hooks'])
        ? group['hooks'].flatMap((h) =>
            isRecord(h) ? [asString(h['command']) ?? asString(h['type']) ?? '?'] : [],
          )
        : [];
      b.item('plugin-hook', keys, `${event} ${matcher}`, { commands }, file);
    }
  }
}

/**
 * 에이전트 플러그인 자산. 스킬(SKILL.md), 에이전트(AGENT.md, agents/*.md), 훅(hooks/hooks.json),
 * 플러그인과 마켓플레이스 매니페스트를 항목으로 내고 스킬 본문이 부르는 에이전트를 관계로 낸다
 */
export const pluginAssetsExtractor: Extractor = {
  id: 'plugin-assets',
  family: 'generic',
  riskTier: 'read-only',
  description: '스킬과 에이전트, 훅, 플러그인 매니페스트, 스킬→에이전트 참조',
  sources: [...SKILL_GLOBS, ...AGENT_GLOBS, ...HOOK_GLOBS, ...MANIFEST_GLOBS],
  exclude: [...DEFAULT_EXCLUDE, '**/_shared/**', '**/README.md'],
  version: 1,
  extract,
};
