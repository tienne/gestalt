import { compareCodeUnits } from './serialize.js';
import { createBuiltinRegistry } from './extractors/index.js';
import type { ExtractorRegistry } from './registry.js';
import { rendererFingerprint, userRenderers, type Renderer } from './render/renderers.js';
import { workingTreeSource } from './repo-source.js';
import { fileTrustStore, trustFingerprint, type TrustStore } from './trust.js';
import {
  createUserExtractor,
  readStructureConfig,
  type StructureConfig,
} from './user-extractor.js';

/**
 * 기억한 신뢰를 사람이 보고 지우는 자리. `gestalt structure trust list`와 `revoke`가 쓴다.
 * 추출기 신뢰와 렌더러 신뢰(`renderer:<id>`)가 한 저장소에 같이 있어서 둘을 한 목록으로 낸다
 */

const RENDERER_PREFIX = 'renderer:';

/** user: 사용자 추출기, toolchain: 툴체인을 돌리는 내장 추출기, unknown: 지금 등록에 없는 ID */
export type TrustEntryKind = 'user' | 'toolchain' | 'renderer' | 'unknown';

/**
 * current: 지금 작업 트리 기준 지문과 같다. changed: 명령이나 스크립트, 렌더러 코드가 바뀌어
 * 다음 실행에서 다시 묻는다. missing: 등록 파일이나 렌더러 디렉토리에서 없어졌다
 */
export type TrustEntryState = 'current' | 'changed' | 'missing';

export interface TrustEntry {
  /** 저장소 키. revoke에 그대로 넘긴다 */
  id: string;
  kind: TrustEntryKind;
  state: TrustEntryState;
  trustedAt: string;
}

interface Current {
  registry: ExtractorRegistry;
  config: StructureConfig;
  renderers: Map<string, Renderer>;
}

/** 등록 파일이나 렌더러 디렉토리가 깨져 있어도 목록은 보여야 해서 읽기 실패는 빈 값으로 둔다 */
function currentDefinitions(repoRoot: string): Current {
  let config: StructureConfig = { userExtractors: [], overrides: {} };
  try {
    config = readStructureConfig(repoRoot);
  } catch {
    // 깨진 등록 파일이면 사용자 추출기 기록이 전부 missing으로 보인다
  }
  const registry = createBuiltinRegistry();
  for (const spec of config.userExtractors) {
    try {
      registry.register(createUserExtractor(spec));
    } catch {
      // 내장과 ID가 겹치는 사용자 추출기는 실행 때도 던지므로 여기서는 건너뛴다
    }
  }
  const renderers = new Map<string, Renderer>();
  try {
    for (const r of userRenderers(repoRoot)) renderers.set(`${RENDERER_PREFIX}${r.id}`, r);
  } catch {
    // 내장과 이름이 겹치는 렌더러가 있으면 렌더러 기록이 missing으로 보인다
  }
  return { registry, config, renderers };
}

function rendererEntry(current: Current, id: string, fingerprint: string) {
  const renderer = current.renderers.get(id);
  if (!renderer) return { kind: 'renderer' as const, state: 'missing' as const };
  const same = rendererFingerprint(renderer) === fingerprint;
  return { kind: 'renderer' as const, state: same ? ('current' as const) : ('changed' as const) };
}

/** 이 레포에 기억한 신뢰 전부. ID 순이다 */
export function listStructureTrust(
  repoRoot: string,
  store: TrustStore = fileTrustStore(),
): TrustEntry[] {
  const records = store.list(repoRoot);
  if (records.length === 0) return [];
  const current = currentDefinitions(repoRoot);
  const source = workingTreeSource(repoRoot);
  return records
    .map((record): TrustEntry => {
      const base = { id: record.extractor, trustedAt: record.trustedAt };
      if (record.extractor.startsWith(RENDERER_PREFIX)) {
        return { ...base, ...rendererEntry(current, record.extractor, record.fingerprint) };
      }
      const ex = current.registry.get(record.extractor);
      if (!ex) return { ...base, kind: 'unknown', state: 'missing' };
      const kind: TrustEntryKind = 'command' in ex ? 'user' : 'toolchain';
      const options = current.config.overrides[ex.id]?.options ?? {};
      const same = trustFingerprint(ex, options, source) === record.fingerprint;
      return { ...base, kind, state: same ? 'current' : 'changed' };
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));
}

/** 기억한 신뢰 하나를 지운다. 없던 ID면 false */
export function revokeStructureTrust(
  repoRoot: string,
  id: string,
  store: TrustStore = fileTrustStore(),
): boolean {
  return store.remove(repoRoot, id);
}
