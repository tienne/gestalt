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

export type ProjectionItemChange = 'added' | 'removed' | 'changed';

export interface ProjectionItemView {
  id: string;
  kind: string;
  name: string;
  path?: string;
  change?: ProjectionItemChange;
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
  /** 파일이 바뀌면 달라진다. 화면이 새 그림을 알아채는 데 쓴다 */
  stamp: string;
}

interface StoredView {
  version: typeof PROJECTION_VIEW_VERSION;
  projection: BlickProjection;
  selected: string[];
  selectedAt: string | null;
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
  return { projection: null, selected: [], selectedAt: null, stamp: '-' };
}

function stampOf(stored: StoredView): string {
  return `${stored.projection.viewId}:${stored.selectedAt ?? '-'}`;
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
    Array.isArray(v.selected)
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
      const stored = read(repoKey);
      if (!stored) throw new ProjectionViewError('열린 구조 그림이 없습니다', 'no-view');
      if (stored.projection.viewId !== viewId) {
        throw new ProjectionViewError(
          '그사이 다른 그림이 열렸습니다. 화면을 새로 고칩니다',
          'stale-view',
        );
      }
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
  };
}
