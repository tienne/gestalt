import type { ExtractedStructure, JsonValue } from '../types.js';
import { stableId } from '../stable-id.js';
import { defineFamily, StructureBuilder } from './define.js';

/**
 * 라우트 묶음이 함께 쓰는 모델. 프레임워크마다 라우트 선언을 이 모양으로 펼치고 같은 문서
 * 모양으로 낸다. 라우트 id는 앱 디렉토리와 `VERB /path`라서 핸들러가 바뀌면 수정으로,
 * 경로나 verb가 바뀌면 삭제와 추가로 보인다
 */

export interface GroupRef {
  kind: string;
  name: string;
  app?: string;
}

export interface RouteEntry {
  /** page는 프론트 화면 경로다. verb 없이 경로만 id에 들어간다 */
  kind: 'route' | 'mount' | 'forward' | 'page';
  /** 레포 루트 기준 앱 디렉토리. 루트 앱이면 비운다 */
  app?: string;
  /** 대문자. route에만 있다 */
  verb?: string;
  path: string;
  handler: string;
  name?: string;
  attrs?: Record<string, JsonValue | undefined>;
  uses?: GroupRef[];
  file?: string;
}

/** 라우트가 이름으로 가리키는 묶음(pipeline, live_session, 컨트롤러, 스키마). 바뀌면 묶음만 수정된다 */
export interface RouteGroup extends GroupRef {
  attrs?: Record<string, JsonValue | undefined>;
  uses?: GroupRef[];
  file?: string;
}

/** 실행해야만 펼쳐지는 선언(젬 헬퍼, 계산한 경로). 호출 글자 그대로 남겨 추가와 삭제는 보이게 한다 */
export interface UnresolvedRoute {
  app?: string;
  file: string;
  call: string;
  reason: string;
}

export interface RouteModel {
  entries: RouteEntry[];
  groups: RouteGroup[];
  unresolved: UnresolvedRoute[];
}

export function emptyRoutes(): RouteModel {
  return { entries: [], groups: [], unresolved: [] };
}

const appKeys = (app: string | undefined, ...rest: string[]) =>
  app && app !== '.' ? [app, ...rest] : rest;

export function joinUrl(...parts: (string | undefined)[]): string {
  const joined = parts
    .filter((p): p is string => Boolean(p))
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

const groupId = (g: GroupRef) => stableId(g.kind, ...appKeys(g.app, g.name));

export function routesToStructure(model: RouteModel): ExtractedStructure {
  const b = new StructureBuilder();
  for (const g of model.groups) {
    b.item(g.kind, appKeys(g.app, g.name), g.name, g.attrs ?? {}, g.file);
  }
  for (const g of model.groups) {
    for (const u of g.uses ?? []) b.relation('uses', groupId(g), groupId(u));
  }
  for (const e of model.entries) {
    const label = e.kind === 'route' ? `${e.verb} ${e.path}` : e.path;
    const id = b.item(
      e.kind,
      appKeys(e.app, label),
      label,
      { handler: e.handler, name: e.name, ...e.attrs },
      e.file,
    );
    for (const u of e.uses ?? []) b.relation('uses', id, groupId(u));
  }
  for (const u of model.unresolved) {
    b.item('unresolved', appKeys(u.app, u.file, u.call), u.call, { reason: u.reason }, u.file);
  }
  return b.build();
}

export const routesKind = defineFamily<RouteModel>('routes', routesToStructure);
