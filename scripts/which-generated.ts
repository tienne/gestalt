#!/usr/bin/env tsx
/**
 * 경로를 받아 생성물인지와 원본 위치, 다시 뽑는 명령을 알려준다.
 *
 *   pnpm which-generated agents/code-review-writer.md plugin/skills/_shared/proactive-routing.md
 *   pnpm which-generated --json <경로...>
 *
 * 생성물을 직접 고치면 다음 빌드에 지워진다. 고치기 전에 원본이 어디인지 물을 자리다.
 * gestalt 레포 전용이라 배포 CLI가 아니라 scripts에 둔다. 생성 스크립트를 새로 만들거나
 * 출력 위치를 바꾸면 아래 GENERATED 표도 같이 고친다.
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSources } from './build-claude-agents.js';
import { isDirectRun } from './lib/cli-entry.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export interface GeneratedInfo {
  path: string;
  generated: boolean;
  /** 파일 전체가 생성물이면 undefined, 일부만 생성물이면 그 부분 */
  part?: string;
  sources: string[];
  command?: string;
  note?: string;
}

interface Rule {
  match: RegExp;
  part?: string;
  command: string;
  sources: (path: string, m: RegExpExecArray, root: string) => string[];
  note?: string;
}

/** agents/<이름>.md의 원본 AGENT.md. 원본이 없으면 다음 build:agents가 지울 파일이다 */
function agentSource(name: string, root: string): string[] {
  const found = collectSources(root).find((file) => posix.basename(posix.dirname(file)) === name);
  return found ? [found] : [];
}

export const GENERATED: Rule[] = [
  {
    match: /^agents\/([a-z][\w-]*)\.md$/,
    command: 'pnpm build:agents',
    sources: (_p, m, root) => agentSource(m[1]!, root),
    note: '도구와 omitClaudeMd, 한 줄 설명은 scripts/build-claude-agents.ts의 표에서 정한다',
  },
  {
    match: /^plugin\/skills\/_shared\/proactive-routing\.md$/,
    part: '<!-- skill-routing:start -->와 <!-- skill-routing:end --> 사이의 스킬 표',
    command: 'pnpm build:routing',
    sources: () => ['plugin/skills/*/SKILL.md의 triggers'],
    note: '표 밖의 글은 이 파일에서 직접 고친다',
  },
  {
    match: /^plugin\/role-agents\/presentation-designer\/templates\/[\w-]+\.html$/,
    part: '<html>의 data-gestalt-background, data-gestalt-accent 속성과 :root 테마 토큰',
    command: 'pnpm presentation:themes',
    sources: () => ['packages/viewer/src/visual-system/presentation.ts의 PRESENTATION_THEMES'],
    note: '나머지 마크업은 이 파일에서 직접 고친다',
  },
  {
    match:
      /^(?:\.claude-plugin\/(?:plugin|marketplace)\.json|plugin\/\.codex-plugin\/plugin\.json|plugin\/\.?mcp\.json|\.claude-plugin\/\.mcp\.json|\.mcp\.json)$/,
    part: '버전 칸과 @tienne/gestalt 버전 핀',
    command: 'pnpm version:sync',
    sources: () => ['package.json의 version'],
    note: 'pnpm version이 postversion으로 함께 돈다. 나머지 칸은 이 파일에서 직접 고친다',
  },
  {
    match: /^dist\/plugin\/(.+)$/,
    command: 'pnpm build',
    sources: (_p, m) => [`plugin/${m[1]!}`],
    note: 'build의 postbuild가 plugin/ 아래를 그대로 복사한다',
  },
  {
    match: /^dist\/(.+)$/,
    command: 'pnpm build',
    sources: () => ['src/', 'packages/*/src/', 'bin/', 'schemas/'],
    note: 'tsc -p tsconfig.build.json 출력과 postbuild 복사본이다',
  },
  {
    match: /^\.gestalt\/visual-docs\/index\.html$/,
    command: 'pnpm visual:docs',
    sources: () => ['packages/viewer/src/visual-system/docs-site.ts'],
  },
  {
    match: /(?:^|\/)\.claude\/output-styles\/tienne-voice\.md$/,
    command: 'pnpm build:output-style',
    sources: () => [
      'scripts/templates/tienne-voice.md',
      'plugin/role-agents/_shared/references/ai-tell-quick-rules.md',
    ],
    note: '레포 밖 홈 디렉토리에 뽑는다',
  },
];

/** pnpm은 스크립트를 레포 루트에서 돌리므로 부른 자리는 INIT_CWD로 받는다 */
function callerCwd(): string {
  return process.env['INIT_CWD'] ?? process.cwd();
}

/** 받은 경로를 레포 기준 슬래시 경로로 바꾼다. 레포 밖 절대 경로는 그대로 둔다 */
export function normalizePath(input: string, root: string = ROOT, cwd = callerCwd()): string {
  const abs = isAbsolute(input) ? input : resolve(cwd, input);
  const rel = relative(root, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) return abs.split(sep).join('/');
  return rel.split(sep).join('/');
}

export function whichGenerated(input: string, root: string = ROOT, cwd?: string): GeneratedInfo {
  const path = normalizePath(input, root, cwd);
  for (const rule of GENERATED) {
    const m = rule.match.exec(path);
    if (!m) continue;
    return {
      path,
      generated: true,
      ...(rule.part ? { part: rule.part } : {}),
      sources: rule.sources(path, m, root),
      command: rule.command,
      ...(rule.note ? { note: rule.note } : {}),
    };
  }
  return { path, generated: false, sources: [] };
}

export function formatInfo(info: GeneratedInfo, root: string = ROOT): string {
  if (!info.generated) return `${info.path}: 생성물이 아니다. 이 파일을 직접 고친다`;
  const lines = [
    info.part
      ? `${info.path}: 일부가 생성물이다 (${info.part})`
      : `${info.path}: 생성물이다. 여기서 고치면 다음 생성 때 지워진다`,
  ];
  if (info.sources.length === 0) {
    lines.push('  원본: 없다. 다시 뽑으면 이 파일이 지워진다');
  } else {
    lines.push(`  원본: ${info.sources.join(', ')}`);
  }
  lines.push(`  다시 뽑는 명령: ${info.command}`);
  if (info.note) lines.push(`  참고: ${info.note}`);
  if (!isAbsolute(info.path) && !existsSync(resolve(root, info.path))) {
    lines.push('  (이 경로에 지금 파일이 없다)');
  }
  return lines.join('\n');
}

export function main(argv: string[], root: string = ROOT, cwd?: string): number {
  const json = argv.includes('--json');
  const paths = argv.filter((arg) => arg !== '--json');
  if (paths.length === 0) {
    process.stderr.write('사용법: pnpm which-generated [--json] <경로...>\n');
    return 1;
  }
  const infos = paths.map((p) => whichGenerated(p, root, cwd));
  process.stdout.write(
    json
      ? `${JSON.stringify(infos, null, 2)}\n`
      : `${infos.map((info) => formatInfo(info, root)).join('\n\n')}\n`,
  );
  return 0;
}

if (isDirectRun(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
