import { compareCodeUnits } from '../serialize.js';
import type {
  ProjectionChange,
  ProjectionGroup,
  ProjectionItem,
  ProjectionLink,
  ProjectionModel,
  ProjectionRelation,
} from './projection.js';

/**
 * 리뷰용 그림의 범위와 묶음. 바뀐 항목과 거기 기대는 항목만 남기고 나머지는 묶음 안 개수로만 센다.
 * 렌더러가 판단하지 않게 호스트가 다 정해 모델에 싣는다. 사용자 렌더러도 같은 판정을 받는다
 */

/**
 * 묶음 하나를 펼친 채로 시작하는 상한. review는 바뀐 항목과 영향 받는 항목 수로, all은 줄 수로 잰다.
 * 부모라서 같이 그린 안 바뀐 줄은 review에서 세지 않는다
 */
export const GROUP_EXPAND_LIMIT = 8;

/** 포함 관계로 보는 관계 이름. `has-`로 시작하는 것도 포함이다 */
const CONTAINS_DOWN = new Set(['contains', 'exports', 'declares', 'groups']);

/**
 * 관계가 포함(부모와 자식)인지 본다. down이면 from이 부모, up이면 to가 부모다.
 * 포함 관계는 묶음을 만드는 데 쓰고 영향 판정에는 안 쓴다. 부모가 자식에 기대는 게 아니라서다
 */
export function containmentOf(kind: string): 'down' | 'up' | undefined {
  if (kind === 'child-of') return 'up';
  if (CONTAINS_DOWN.has(kind) || kind.startsWith('has-')) return 'down';
  return undefined;
}

const FILE_NAME = /\/[^/]+\.[A-Za-z0-9]{1,6}$/;

/**
 * `종류:범위#이름` 꼴 ID의 범위. `page:apps/web#/cart`면 `apps/web`이다.
 * 범위가 파일 경로면 그 디렉토리를 쓴다. 파일마다 묶으면 항목 하나짜리 묶음이 줄줄이 생긴다
 */
export function idScope(id: string): string | undefined {
  const colon = id.indexOf(':');
  if (colon < 0) return undefined;
  const hash = id.indexOf('#', colon + 1);
  if (hash <= colon + 1) return undefined;
  const scope = id.slice(colon + 1, hash);
  return FILE_NAME.test(scope) ? scope.replace(FILE_NAME, '') : scope;
}

const CHANGE_RANK: Record<ProjectionChange, number> = {
  removed: 0,
  renamed: 1,
  changed: 2,
  added: 3,
};

function byName(a: ProjectionItem, b: ProjectionItem): number {
  return compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id);
}

interface Placement {
  group: string;
  depth: number;
  parent?: string;
}

interface GroupFrame {
  id: string;
  name: string;
  basis: ProjectionGroup['basis'];
  kind?: string;
  item?: string;
  members: string[];
}

/**
 * 항목마다 묶음을 정한다. 포함 관계가 있으면 그 사슬의 맨 위 항목이 묶음이다.
 * 없으면 ID의 범위(같은 앱, 같은 디렉토리)로 묶고 범위도 없으면 종류로 묶는다
 */
function placeItems(
  items: readonly ProjectionItem[],
  relations: readonly ProjectionRelation[],
): {
  placement: Map<string, Placement>;
  frames: Map<string, GroupFrame>;
  children: Map<string, string[]>;
} {
  const byId = new Map(items.map((i) => [i.id, i]));
  const parentOf = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const r of relations) {
    const dir = containmentOf(r.kind);
    if (!dir) continue;
    const [parent, child] = dir === 'down' ? [r.from, r.to] : [r.to, r.from];
    if (parent === child || !byId.has(parent) || !byId.has(child) || parentOf.has(child)) continue;
    parentOf.set(child, parent);
    const list = children.get(parent) ?? [];
    list.push(child);
    children.set(parent, list);
  }
  const placement = new Map<string, Placement>();
  const frames = new Map<string, GroupFrame>();
  const frameOf = (id: string, make: () => Omit<GroupFrame, 'members'>): GroupFrame => {
    let f = frames.get(id);
    if (!f) {
      f = { ...make(), members: [] };
      frames.set(id, f);
    }
    return f;
  };
  for (const item of items) {
    let root = item.id;
    let depth = 0;
    const seen = new Set([root]);
    for (let up = parentOf.get(root); up !== undefined && !seen.has(up); up = parentOf.get(root)) {
      seen.add(up);
      root = up;
      depth++;
    }
    let frame: GroupFrame;
    if (root !== item.id || children.has(item.id)) {
      const top = byId.get(root)!;
      frame = frameOf(root, () => ({
        id: root,
        name: top.name,
        basis: 'item',
        kind: top.kind,
        item: root,
      }));
    } else {
      const scope = idScope(item.id);
      frame = scope
        ? frameOf(`@scope:${scope}`, () => ({ id: `@scope:${scope}`, name: scope, basis: 'scope' }))
        : frameOf(`@kind:${item.kind}`, () => ({
            id: `@kind:${item.kind}`,
            name: item.kind,
            basis: 'kind',
          }));
    }
    frame.members.push(item.id);
    const parent = parentOf.get(item.id);
    placement.set(item.id, { group: frame.id, depth, ...(parent ? { parent } : {}) });
  }
  return { placement, frames, children };
}

function addLink(links: Map<string, ProjectionLink[]>, id: string, link: ProjectionLink): void {
  const list = links.get(id) ?? [];
  list.push(link);
  links.set(id, list);
}

/**
 * 영향 받는 항목과 그 까닭. 포함 관계가 아닌 관계만 본다.
 * - 관계 자체가 바뀌었으면 양 끝 중 안 바뀐 쪽이 영향이다
 * - 안 바뀐 관계라도 도착 쪽 항목이 바뀌었으면 출발 쪽(기대는 쪽)이 영향이다. 한 단계만 본다
 */
function impactLinks(
  items: readonly ProjectionItem[],
  relations: readonly ProjectionRelation[],
): { affected: Set<string>; links: Map<string, ProjectionLink[]> } {
  const changed = new Set(items.filter((i) => i.change).map((i) => i.id));
  const known = new Set(items.map((i) => i.id));
  const affected = new Set<string>();
  const links = new Map<string, ProjectionLink[]>();
  for (const r of relations) {
    if (containmentOf(r.kind) || !known.has(r.from) || !known.has(r.to)) continue;
    if (r.change) {
      addLink(links, r.from, { relation: r.kind, item: r.to, direction: 'out', change: r.change });
      addLink(links, r.to, { relation: r.kind, item: r.from, direction: 'in', change: r.change });
      if (!changed.has(r.from)) affected.add(r.from);
      if (!changed.has(r.to)) affected.add(r.to);
    } else if (changed.has(r.to) && !changed.has(r.from)) {
      addLink(links, r.from, { relation: r.kind, item: r.to, direction: 'out' });
      affected.add(r.from);
    }
  }
  return { affected, links };
}

function rowOrder(
  frame: GroupFrame,
  drawn: Set<string>,
  byId: Map<string, ProjectionItem>,
  children: Map<string, string[]>,
): string[] {
  if (frame.basis !== 'item') {
    return frame.members
      .filter((id) => drawn.has(id))
      .map((id) => byId.get(id)!)
      .sort(byName)
      .map((i) => i.id);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (id !== frame.item && drawn.has(id)) out.push(id);
    const kids = (children.get(id) ?? []).map((k) => byId.get(k)!).sort(byName);
    for (const k of kids) visit(k.id);
  };
  visit(frame.item!);
  return out;
}

function countsOf(
  ids: readonly string[],
  byId: Map<string, ProjectionItem>,
): ProjectionGroup['counts'] {
  const counts = { added: 0, removed: 0, changed: 0, renamed: 0, affected: 0 };
  for (const id of ids) {
    const item = byId.get(id)!;
    if (item.change) counts[item.change]++;
    else if (item.affected) counts.affected++;
  }
  return counts;
}

function changeTotal(c: ProjectionGroup['counts']): number {
  return c.added + c.removed + c.changed + c.renamed;
}

/**
 * 모델에 묶음과 영향 표시를 단다. scope가 review면 바뀐 항목, 영향 받는 항목, 그 부모 사슬만 남긴다.
 * all이면 항목은 그대로 두고 표시만 단다
 */
export function scopeProjection(
  model: Omit<ProjectionModel, 'groups' | 'scope' | 'omitted'>,
  scope: ProjectionModel['scope'],
): ProjectionModel {
  const { affected, links } = impactLinks(model.items, model.relations);
  const { placement, frames, children } = placeItems(model.items, model.relations);
  const annotated = model.items.map((i): ProjectionItem => {
    const p = placement.get(i.id)!;
    const own = links.get(i.id);
    return {
      ...i,
      group: p.group,
      depth: p.depth,
      ...(p.parent ? { parent: p.parent } : {}),
      ...(affected.has(i.id) ? { affected: true } : {}),
      ...(own ? { links: own } : {}),
    };
  });
  const byId = new Map(annotated.map((i) => [i.id, i]));
  const drawn = new Set<string>();
  if (scope === 'all') {
    for (const i of annotated) drawn.add(i.id);
  } else {
    // 바뀐 것과 영향 받는 것의 부모 사슬도 그린다. 부모가 빠지면 들여쓴 줄이 어디 속하는지 안 읽힌다
    for (const i of annotated) {
      if (!i.change && !i.affected) continue;
      for (let id: string | undefined = i.id; id && !drawn.has(id); id = byId.get(id)?.parent) {
        drawn.add(id);
      }
    }
  }
  const groups: ProjectionGroup[] = [];
  let omittedGroups = 0;
  for (const frame of frames.values()) {
    const members = frame.members.filter((id) => drawn.has(id));
    const marked = members.filter((id) => byId.get(id)!.change || byId.get(id)!.affected);
    if (members.length === 0) {
      omittedGroups++;
      continue;
    }
    const rows = rowOrder(frame, drawn, byId, children);
    const rootItem = frame.item ? byId.get(frame.item) : undefined;
    groups.push({
      id: frame.id,
      name: frame.name,
      basis: frame.basis,
      ...(frame.kind ? { kind: frame.kind } : {}),
      ...(frame.item ? { item: frame.item } : {}),
      ...(rootItem?.change ? { change: rootItem.change } : {}),
      ...(rootItem?.affected ? { affected: true } : {}),
      items: rows,
      counts: countsOf(members, byId),
      // 부모라서 그린 안 바뀐 항목도 그대로에 센다. 개수는 그림에 보이든 말든 안 바뀐 항목 수다
      unchanged: frame.members.length - marked.length,
      collapsed: (scope === 'all' ? rows.length : marked.length) > GROUP_EXPAND_LIMIT,
    });
  }
  groups.sort(
    scope === 'all'
      ? (a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id)
      : (a, b) =>
          changeTotal(b.counts) - changeTotal(a.counts) ||
          b.counts.affected - a.counts.affected ||
          compareCodeUnits(a.name, b.name) ||
          compareCodeUnits(a.id, b.id),
  );
  const items = annotated.filter((i) => drawn.has(i.id));
  const changedIds = new Set(items.filter((i) => i.change).map((i) => i.id));
  const relations =
    scope === 'all'
      ? model.relations
      : model.relations.filter(
          (r) =>
            drawn.has(r.from) &&
            drawn.has(r.to) &&
            (r.change !== undefined || changedIds.has(r.from) || changedIds.has(r.to)),
        );
  return {
    ...model,
    scope,
    items,
    relations,
    groups,
    omitted: {
      items: model.items.length - items.length,
      relations: model.relations.length - relations.length,
      groups: omittedGroups,
    },
  };
}

/** 줄을 고를 때 앞에 둘 순서. 삭제, 이름 바뀜, 수정, 추가, 영향, 그대로 순이다 */
export function projectionItemRank(item: Pick<ProjectionItem, 'change' | 'affected'>): number {
  if (item.change) return CHANGE_RANK[item.change];
  return item.affected ? 4 : 5;
}
