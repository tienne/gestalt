import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { blickProjectionDir } from './store.js';

/**
 * Blick의 구조 그림 화면 상태. 에이전트가 open_projection으로 그림을 열고 사용자가 화면에서 항목을 고르면
 * current_view가 그 선택을 읽는다. viewer는 code-graph를 모르므로 그림(SVG)과 항목 목록은 apps가 만들어 넘긴다.
 * 레포마다 열린 그림 하나와 그 선택을 파일 하나에 둔다. MCP 서버와 Blick 서버가 다른 프로세스여도 같은 파일을 본다
 */

export type ProjectionItemChange = 'added' | 'removed' | 'changed' | 'renamed';

/** 바뀐 칸 하나. 추가면 after만, 삭제면 before만 있다 */
export interface ProjectionFieldView {
  field: string;
  before?: unknown;
  after?: unknown;
}

/** 영향 받은 까닭. 이 항목과 relation으로 이어진 다른 항목이다 */
export interface ProjectionLinkView {
  relation: string;
  item: string;
  direction: 'out' | 'in';
  change?: string;
}

export interface ProjectionItemView {
  id: string;
  kind: string;
  name: string;
  path?: string;
  change?: ProjectionItemChange;
  previousName?: string;
  fields?: ProjectionFieldView[];
  /** 안 바뀌었지만 바뀐 것과 이어져 영향 받는 항목 */
  affected?: boolean;
  links?: ProjectionLinkView[];
  /** 속한 묶음 ID */
  group?: string;
  depth?: number;
}

export interface ProjectionGroupCounts {
  added: number;
  removed: number;
  changed: number;
  renamed: number;
  affected: number;
}

/** 그림의 묶음 하나. 화면 옆 목록과 펼치기가 쓴다 */
export interface ProjectionGroupView {
  id: string;
  name: string;
  kind?: string;
  /** 그린 항목 ID. 줄 순서다 */
  items: string[];
  counts: ProjectionGroupCounts;
  /** 그리지 않은 안 바뀐 항목 수 */
  unchanged: number;
  /** 처음 열 때 접혀 있는지 */
  collapsed: boolean;
}

/** open_projection이 넘기는 그림 */
export interface ProjectionInput {
  repoRoot: string;
  /** 그린 추출기 ID. 그림 종류다 */
  extractor: string;
  family?: string;
  /** 비교 그림이면 base가 있다. 한 시점 그림이면 head만 있거나 둘 다 없다(작업 트리) */
  base?: string;
  head?: string;
  renderer: string;
  title: string;
  /** 호스트가 검사한 도형으로 만든 SVG. 도형마다 data-item이 달려 있다 */
  svg: string;
  items: ProjectionItemView[];
  /** 북마크로 열었으면 그 이름 */
  bookmark?: string;
  /** 그림 PNG 파일 경로 */
  pngPath?: string;
  /** review는 바뀐 것과 영향 받는 것만, all은 전부 그렸다 */
  scope?: 'review' | 'all';
  groups?: ProjectionGroupView[];
  /**
   * 묶음을 펼치거나 접을 때 다시 그릴 렌더러 입력. viewer는 모양을 모르고 apps의 rerender가 읽는다.
   * 비우면 펼쳐도 옆 목록만 바뀐다
   */
  model?: unknown;
}

export interface BlickProjection extends ProjectionInput {
  viewId: string;
  openedAt: string;
}

/** current_view가 돌려주는 값. 열린 그림이 없으면 projection이 null이고 선택은 늘 배열이다 */
export interface BlickView {
  projection: BlickProjection | null;
  selected: ProjectionItemView[];
  selectedAt: string | null;
  /** 지금 펼친 묶음 ID */
  expanded: string[];
  /** 파일이 바뀌면 달라진다. 화면이 새 그림을 알아채는 데 쓴다 */
  stamp: string;
}

interface StoredView {
  version: typeof PROJECTION_VIEW_VERSION;
  projection: BlickProjection;
  selected: string[];
  selectedAt: string | null;
  /** 펼친 묶음. 이 칸이 생기기 전 파일에는 없어서 처음 접힘 상태로 채운다 */
  expanded?: string[];
  expandedAt?: string | null;
}

export const PROJECTION_VIEW_VERSION = 1;
/** 한 번에 고를 수 있는 항목 수. 화면 버그로 목록 전체가 와도 파일이 부풀지 않게 막는다 */
export const MAX_SELECTED_ITEMS = 2_000;

export class ProjectionViewError extends Error {
  constructor(
    message: string,
    readonly code: 'stale-view' | 'no-view' | 'bad-request',
  ) {
    super(message);
    this.name = 'ProjectionViewError';
  }
}

/** 레포를 가리키는 짧은 키. 실제 경로를 따라가 워크트리 심링크가 달라도 같다 */
export function projectionRepoKey(repoRoot: string): string {
  let real = resolve(repoRoot);
  try {
    real = realpathSync(real);
  } catch {
    // 없는 경로면 받은 그대로 쓴다
  }
  return createHash('sha256').update(real, 'utf8').digest('hex').slice(0, 16);
}

const REPO_KEY = /^[0-9a-f]{16}$/;

export function isProjectionRepoKey(value: string): boolean {
  return REPO_KEY.test(value);
}

function emptyView(): BlickView {
  return { projection: null, selected: [], selectedAt: null, expanded: [], stamp: '-' };
}

function stampOf(stored: StoredView): string {
  return `${stored.projection.viewId}:${stored.selectedAt ?? '-'}:${stored.expandedAt ?? '-'}`;
}

/** 처음 열 때 펼친 묶음. 접힘 기준은 호스트가 묶음마다 정해 넘긴다 */
function initialExpanded(groups: readonly ProjectionGroupView[] | undefined): string[] {
  return (groups ?? []).filter((g) => !g.collapsed).map((g) => g.id);
}

function isStored(value: unknown): value is StoredView {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<StoredView>;
  return (
    v.version === PROJECTION_VIEW_VERSION &&
    !!v.projection &&
    typeof v.projection.viewId === 'string' &&
    typeof v.projection.svg === 'string' &&
    Array.isArray(v.projection.items) &&
    Array.isArray(v.selected) &&
    (v.expanded === undefined || Array.isArray(v.expanded)) &&
    (v.projection.groups === undefined || Array.isArray(v.projection.groups))
  );
}

function toView(stored: StoredView): BlickView {
  const byId = new Map(stored.projection.items.map((i) => [i.id, i]));
  const selected = stored.selected
    .map((id) => byId.get(id))
    .filter((i): i is ProjectionItemView => i !== undefined);
  return {
    projection: stored.projection,
    selected,
    selectedAt: stored.selectedAt,
    expanded: stored.expanded ?? initialExpanded(stored.projection.groups),
    stamp: stampOf(stored),
  };
}

export interface ProjectionViewStore {
  readonly dir: string;
  /** 그림을 연다. 그 레포의 이전 그림과 선택은 지운다 */
  open(input: ProjectionInput, now?: Date): BlickProjection;
  /** 레포 경로로 읽는다. 열린 그림이 없으면 빈 선택이다 */
  current(repoRoot: string): BlickView;
  /** 화면이 쓰는 키로 읽는다 */
  currentByKey(repoKey: string): BlickView;
  /**
   * 선택을 바꾼다. viewId가 지금 열린 그림이 아니면(그사이 새 그림이 열렸으면) 던진다.
   * 그림에 없는 항목 ID는 버린다. 순서는 그림의 항목 순서를 따른다
   */
  select(repoKey: string, viewId: string, ids: readonly string[], now?: Date): BlickView;
  /**
   * 묶음 하나를 펼치거나 접는다. svg를 주면 그림도 바꾼다(다시 그린 그림). 없는 묶음이면 던진다.
   * viewId 검사는 select와 같다
   */
  expand(
    repoKey: string,
    viewId: string,
    group: string,
    open: boolean,
    svg?: string,
    now?: Date,
  ): BlickView;
}

export function projectionViewStore(dir: string = blickProjectionDir()): ProjectionViewStore {
  const fileOf = (key: string) => join(dir, `${key}.json`);

  function read(key: string): StoredView | undefined {
    if (!isProjectionRepoKey(key)) return undefined;
    let raw: string;
    try {
      raw = readFileSync(fileOf(key), 'utf8');
    } catch {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return isStored(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  function openView(repoKey: string, viewId: string): StoredView {
    const stored = read(repoKey);
    if (!stored) throw new ProjectionViewError('열린 구조 그림이 없습니다', 'no-view');
    if (stored.projection.viewId !== viewId) {
      throw new ProjectionViewError(
        '그사이 다른 그림이 열렸습니다. 화면을 새로 고칩니다',
        'stale-view',
      );
    }
    return stored;
  }

  return {
    dir,
    open(input, now = new Date()) {
      const projection: BlickProjection = {
        ...input,
        repoRoot: resolve(input.repoRoot),
        viewId: randomUUID(),
        openedAt: now.toISOString(),
      };
      const stored: StoredView = {
        version: PROJECTION_VIEW_VERSION,
        projection,
        selected: [],
        selectedAt: null,
        expanded: initialExpanded(input.groups),
        expandedAt: null,
      };
      writeJsonAtomic(fileOf(projectionRepoKey(input.repoRoot)), stored);
      return projection;
    },
    current(repoRoot) {
      const stored = read(projectionRepoKey(repoRoot));
      return stored ? toView(stored) : emptyView();
    },
    currentByKey(repoKey) {
      const stored = read(repoKey);
      return stored ? toView(stored) : emptyView();
    },
    select(repoKey, viewId, ids, now = new Date()) {
      const stored = openView(repoKey, viewId);
      if (ids.length > MAX_SELECTED_ITEMS) {
        throw new ProjectionViewError(
          `한 번에 ${MAX_SELECTED_ITEMS}개까지 고를 수 있습니다`,
          'bad-request',
        );
      }
      const wanted = new Set(ids);
      const next: StoredView = {
        ...stored,
        selected: stored.projection.items.filter((i) => wanted.has(i.id)).map((i) => i.id),
        selectedAt: now.toISOString(),
      };
      writeJsonAtomic(fileOf(repoKey), next);
      return toView(next);
    },
    expand(repoKey, viewId, group, open, svg, now = new Date()) {
      const stored = openView(repoKey, viewId);
      const groups = stored.projection.groups ?? [];
      if (!groups.some((g) => g.id === group)) {
        throw new ProjectionViewError(`묶음 ${group}이 그림에 없습니다`, 'bad-request');
      }
      const current = new Set(stored.expanded ?? initialExpanded(groups));
      if (open) current.add(group);
      else current.delete(group);
      const next: StoredView = {
        ...stored,
        projection: svg === undefined ? stored.projection : { ...stored.projection, svg },
        expanded: groups.filter((g) => current.has(g.id)).map((g) => g.id),
        expandedAt: now.toISOString(),
      };
      writeJsonAtomic(fileOf(repoKey), next);
      return toView(next);
    },
  };
}
