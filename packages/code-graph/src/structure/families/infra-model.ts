import type { ExtractorContext } from '../extractor.js';
import { filterPaths } from '../path-match.js';
import { stableId } from '../stable-id.js';
import type { ExtractedStructure, JsonValue } from '../types.js';
import { DEFAULT_EXCLUDE, optionList, sortedUnique } from '../extractors/shared.js';
import { StructureBuilder, defineFamily } from './define.js';

/**
 * 인프라와 CI 묶음의 중간 모델. 이 묶음은 다루는 대상(클라우드 리소스, 앱 모델, 런타임 정책,
 * 에이전트 워크플로)이 제각각이라 항목 종류를 고정하지 않고 노드와 엣지만 둔다.
 * ID 규칙은 다른 묶음과 같아서 같은 종류와 키면 같은 항목이다
 */
export interface InfraRef {
  kind: string;
  keys: readonly string[];
}

export interface InfraNode extends InfraRef {
  name: string;
  attrs: Record<string, JsonValue | undefined>;
  file?: string;
}

export interface InfraEdge {
  kind: string;
  from: InfraRef;
  to: InfraRef;
  attrs: Record<string, JsonValue | undefined>;
}

export interface InfraModel {
  nodes: InfraNode[];
  edges: InfraEdge[];
}

export class InfraGraph {
  private readonly model: InfraModel = { nodes: [], edges: [] };

  node(
    kind: string,
    keys: readonly string[],
    name: string,
    attrs: Record<string, JsonValue | undefined> = {},
    file?: string,
  ): InfraRef {
    this.model.nodes.push({ kind, keys, name, attrs, ...(file ? { file } : {}) });
    return { kind, keys };
  }

  edge(
    kind: string,
    from: InfraRef,
    to: InfraRef,
    attrs: Record<string, JsonValue | undefined> = {},
  ): void {
    this.model.edges.push({ kind, from, to, attrs });
  }

  toModel(): InfraModel {
    return this.model;
  }
}

export function infraToStructure(model: InfraModel): ExtractedStructure {
  const b = new StructureBuilder();
  for (const n of model.nodes) b.item(n.kind, n.keys, n.name, n.attrs, n.file);
  for (const e of model.edges) {
    const from = stableId(e.from.kind, ...e.from.keys);
    const to = stableId(e.to.kind, ...e.to.keys);
    if (from !== to) b.relation(e.kind, from, to, e.attrs);
  }
  return b.build();
}

export const infraKind = defineFamily<InfraModel>('infra-ci', infraToStructure);

/**
 * 읽을 파일. include 옵션을 주면 sources 대신 그 글롭으로 레포 전체에서 고르고,
 * exclude 옵션은 어느 쪽이든 더 뺀다
 */
export function selectFiles(
  ctx: ExtractorContext,
  includeOption: string,
  baseExclude: readonly string[] = DEFAULT_EXCLUDE,
): string[] {
  const include = optionList(ctx, includeOption);
  const exclude = [...baseExclude, ...(optionList(ctx, 'exclude') ?? [])];
  return include
    ? filterPaths(ctx.source.listFiles(), include, exclude)
    : filterPaths(ctx.files, ['**/*'], exclude);
}

/** 정렬한 문자열 목록. 비면 undefined라 속성에서 빠진다 */
export function listAttr(values: Iterable<string>): string[] | undefined {
  const list = sortedUnique(values);
  return list.length > 0 ? list : undefined;
}
