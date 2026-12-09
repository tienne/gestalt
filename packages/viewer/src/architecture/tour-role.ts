/**
 * 투어 화면이 파일과 구조 카드를 나누는 다섯 역할(보이는 화면, 바깥으로 나가는 문, 두뇌, 저장, 뒷단).
 * 레이어 판정이 있으면 그걸 먼저 따르고 없으면 경로의 폴더 이름과 확장자로 고른다.
 * 색은 design-system 종이 톤 변형의 역할 색 토큰(`--gestalt-color-role-*`)이다
 */
import { warmPaperRoleVar, type WarmPaperRole } from '#design-system/theme/warm-paper.js';
import type { EvidencedLayer, StackCategory } from './stack-catalog.js';
import { STACK_CATALOG_BY_ID } from './stack-catalog.js';
import type { TourSketchNode } from './tour-sketch.js';

export type TourRole = WarmPaperRole;

/** 범례와 카드에 보이는 순서 */
export const TOUR_ROLES: readonly TourRole[] = ['screen', 'door', 'brain', 'memory', 'backstage'];

export const TOUR_ROLE_LABELS: Record<TourRole, string> = {
  screen: '보이는 화면',
  door: '바깥으로 나가는 문',
  brain: '두뇌',
  memory: '기억',
  backstage: '무대 뒤',
};

export const tourRoleVar = (role: TourRole): string => `var(${warmPaperRoleVar(role)})`;

const LAYER_ROLE: Record<EvidencedLayer, TourRole> = { ui: 'screen', server: 'door' };

// 폴더 이름 하나가 이 목록에 들면 그 역할이다. 앞 목록이 먼저다
const FOLDER_ROLES: ReadonlyArray<[TourRole, ReadonlySet<string>]> = [
  [
    'backstage',
    new Set([
      'scripts',
      'script',
      'tests',
      'test',
      '__tests__',
      'e2e',
      'docs',
      'doc',
      'build',
      'tools',
      'config',
      'configs',
      '.github',
      'ci',
      'fixtures',
      'bench',
      'benchmarks',
    ]),
  ],
  [
    'screen',
    new Set([
      'components',
      'component',
      'pages',
      'views',
      'view',
      'ui',
      'screens',
      'layouts',
      'styles',
      'web',
      'app',
      'frontend',
      'client',
      'public',
      'assets',
    ]),
  ],
  [
    'door',
    new Set([
      'api',
      'apis',
      'routes',
      'router',
      'server',
      'handlers',
      'controllers',
      'cli',
      'commands',
      'bin',
      'mcp',
      'hooks',
      'endpoints',
      'gateway',
    ]),
  ],
  [
    'memory',
    new Set([
      'db',
      'database',
      'store',
      'stores',
      'storage',
      'schema',
      'schemas',
      'models',
      'model',
      'migrations',
      'prisma',
      'cache',
      'repositories',
      'repository',
      'persistence',
    ]),
  ],
];

const SCREEN_EXT = /\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|html)$/;
const BACKSTAGE_FILE = /(^|\/)[^/]*\.(config|conf)\.[a-z]+$|(^|\/)[^/]*\.(test|spec)\.[a-z]+$/;

/** 경로만 보고 고른 역할. 레이어 판정이 없는 파일과 폴더 카드가 쓴다 */
export function roleFromPath(path: string): TourRole {
  if (BACKSTAGE_FILE.test(path)) return 'backstage';
  const dirs = path.split('/').slice(0, -1);
  for (const [role, names] of FOLDER_ROLES) if (dirs.some((d) => names.has(d))) return role;
  if (SCREEN_EXT.test(path)) return 'screen';
  // 폴더가 없는 맨 위 파일은 대개 설정이다
  if (dirs.length === 0 && !/^(index|main)\.[a-z]+$/.test(path)) return 'backstage';
  return 'brain';
}

export function roleOfFile(file: { path: string; layer?: EvidencedLayer }): TourRole {
  return file.layer !== undefined ? LAYER_ROLE[file.layer] : roleFromPath(file.path);
}

const CATEGORY_ROLE: Record<StackCategory, TourRole> = {
  frame: 'screen',
  ui: 'screen',
  style: 'screen',
  state: 'screen',
  viz: 'screen',
  api: 'door',
  auth: 'door',
  pay: 'door',
  ai: 'door',
  mail: 'door',
  bot: 'door',
  db: 'memory',
  orm: 'memory',
  files: 'memory',
  search: 'memory',
  check: 'brain',
  sci: 'brain',
  host: 'backstage',
  test: 'backstage',
  build: 'backstage',
  tidy: 'backstage',
  watch: 'backstage',
};

/** 구조 카드의 역할. 사람 카드는 역할이 없다 */
export function roleOfSketchNode(n: TourSketchNode): TourRole | undefined {
  if (n.kind === 'person') return undefined;
  if (n.layer !== undefined) return LAYER_ROLE[n.layer];
  if (n.kind === 'tool') {
    const entry = n.tool !== undefined ? STACK_CATALOG_BY_ID.get(n.tool) : undefined;
    return entry !== undefined ? CATEGORY_ROLE[entry.category] : 'door';
  }
  const first = n.files[0];
  if (first !== undefined) return roleFromPath(first);
  return roleFromPath(`${n.label}/x`);
}
