import type { Extractor, ExtractorContext } from '../extractor.js';
import { relationId, stableId } from '../stable-id.js';
import type { ExtractedStructure, JsonValue, StructureItem, StructureRelation } from '../types.js';
import {
  DEFAULT_EXCLUDE,
  findWorkspacePackages,
  isRecord,
  joinRel,
  pickConditionTarget,
  sortedUnique,
  splitPackageSpecifier,
  type WorkspacePackage,
} from './shared.js';

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

function dependencyMaps(manifest: Record<string, unknown>): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const field of DEPENDENCY_FIELDS) {
    const deps = manifest[field];
    if (!isRecord(deps)) continue;
    const map: Record<string, string> = {};
    for (const [name, range] of Object.entries(deps)) {
      if (typeof range === 'string') map[name] = range;
    }
    if (Object.keys(map).length > 0) out[field] = map;
  }
  return out;
}

/** package.json `imports`의 대상 경로 전부. 조건부 값은 고른 하나만 본다 */
function importTargets(manifest: Record<string, unknown>): string[] {
  const imports = manifest['imports'];
  if (!isRecord(imports)) return [];
  return Object.values(imports)
    .map(pickConditionTarget)
    .filter((t): t is string => t !== undefined);
}

/** `imports` 대상이 가리키는 워크스페이스 패키지. 상대 경로면 디렉토리로, 패키지 이름이면 이름으로 찾는다 */
function importedPackage(
  from: WorkspacePackage,
  target: string,
  byName: Map<string, WorkspacePackage>,
  packages: WorkspacePackage[],
): WorkspacePackage | undefined {
  if (target.startsWith('./') || target.startsWith('../')) {
    const path = joinRel(from.dir, target.replace(/\*.*$/, ''));
    if (!path) return undefined;
    return packages
      .filter(
        (p) => p !== from && p.dir !== '.' && (path === p.dir || path.startsWith(`${p.dir}/`)),
      )
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }
  return byName.get(splitPackageSpecifier(target)[0]);
}

function extract(ctx: ExtractorContext): ExtractedStructure {
  const packages = findWorkspacePackages(ctx.source);
  const byName = new Map(packages.map((p) => [p.name, p]));
  const idOf = (p: WorkspacePackage) => stableId('workspace-package', p.name);
  const items: StructureItem[] = [];
  const seen = new Set<string>();
  for (const p of packages) {
    const id = idOf(p);
    if (seen.has(id)) {
      throw new Error(`워크스페이스 패키지 이름이 겹칩니다: ${p.name} (${p.manifestPath})`);
    }
    seen.add(id);
    const attributes: Record<string, JsonValue> = {
      private: p.manifest['private'] === true,
      dependencies: dependencyMaps(p.manifest),
    };
    if (p.dir === '.') attributes['workspaceRoot'] = true;
    items.push({ id, kind: 'workspace-package', name: p.name, path: p.manifestPath, attributes });
  }

  // 같은 두 패키지 사이는 관계 하나로 모으고 어느 칸에서 걸렸는지를 속성에 담는다
  const edges = new Map<string, { from: WorkspacePackage; to: WorkspacePackage; via: string[] }>();
  const addEdge = (from: WorkspacePackage, to: WorkspacePackage, via: string) => {
    if (from === to) return;
    const key = `${from.dir}\0${to.dir}`;
    const edge = edges.get(key) ?? { from, to, via: [] };
    edge.via.push(via);
    edges.set(key, edge);
  };
  for (const p of packages) {
    for (const [field, deps] of Object.entries(dependencyMaps(p.manifest))) {
      for (const name of Object.keys(deps)) {
        const target = byName.get(name);
        if (target) addEdge(p, target, field);
      }
    }
    for (const target of importTargets(p.manifest)) {
      const dep = importedPackage(p, target, byName, packages);
      if (dep) addEdge(p, dep, 'imports');
    }
  }
  const relations: StructureRelation[] = [...edges.values()].map(({ from, to, via }) => ({
    id: relationId('depends-on', idOf(from), idOf(to)),
    kind: 'depends-on',
    from: idOf(from),
    to: idOf(to),
    attributes: { via: sortedUnique(via) },
  }));
  return { items, relations };
}

/**
 * 워크스페이스 패키지와 패키지 사이 의존. pnpm-workspace.yaml(없으면 package.json workspaces)로
 * 패키지를 찾고 각 package.json의 의존 칸과 `imports` 대상으로 패키지끼리 잇는다.
 * 버전은 릴리스마다 바뀌어서 담지 않는다
 */
export const workspaceDepsExtractor: Extractor = {
  id: 'workspace-deps',
  family: 'dependency-manifest',
  riskTier: 'read-only',
  description: '워크스페이스 패키지와 패키지 사이 의존',
  sources: ['package.json', '**/package.json', 'pnpm-workspace.yaml'],
  exclude: DEFAULT_EXCLUDE,
  version: 1,
  extract,
};
