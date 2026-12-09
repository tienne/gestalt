import type { RepoSource } from './repo-source.js';
import type { ExtractedStructure } from './types.js';

/**
 * 추출기 묶음. 같은 묶음은 공통 틀 하나에 종류별 설정을 붙인다.
 * PR 1의 다섯 종은 이 중 넷에 들어가고 나머지 묶음은 뒤에서 채운다
 */
export type ExtractorFamily =
  | 'dependency-manifest'
  | 'public-api'
  | 'db-schema'
  | 'routes'
  | 'di-graph'
  | 'infra-ci'
  | 'generic';

/**
 * 실행 위험. `read-only`는 파일만 읽어 신뢰 표시 없이 돈다.
 * `toolchain`은 외부 명령을 돌려서 신뢰가 있어야 돈다
 */
export type ExtractorRiskTier = 'read-only' | 'toolchain';

/** 추출기에 넘기는 실행 문맥 */
export interface ExtractorContext {
  /** 읽는 시점의 레포 */
  source: RepoSource;
  /** sources에 맞고 exclude에 안 맞는 파일. 코드 단위 순 */
  files: readonly string[];
  /** 추출기별 설정. 실행기 인자로 들어온다 */
  options: Readonly<Record<string, unknown>>;
}

/** 추출기 계약 */
export interface Extractor {
  /** 소문자와 하이픈. 문서와 스냅샷 파일 이름에 그대로 쓴다 */
  id: string;
  family: ExtractorFamily;
  riskTier: ExtractorRiskTier;
  /** 한 줄 설명 */
  description: string;
  /**
   * 읽는 파일 글롭(레포 루트 기준). 하나도 안 맞으면 그 레포에는 안 맞는 추출기로 보고
   * 건너뛴다. 두 시점 비교에서는 바뀐 파일이 여기 걸릴 때만 돈다
   */
  sources: readonly string[];
  /** sources에서 뺄 글롭. 테스트 fixture나 빌드 산출물을 빼는 데 쓴다 */
  exclude?: readonly string[];
  /** riskTier가 toolchain일 때 필요한 명령 이름 */
  toolchain?: string;
  /** 출력 형식이나 규칙을 바꾸면 올린다. 캐시 키에 들어간다 */
  version: number;
  extract(ctx: ExtractorContext): ExtractedStructure | Promise<ExtractedStructure>;
}

/** 실행기에 넘기는 추출기별 설정. sources 덮어쓰기와 추출기 고유 옵션 */
export interface ExtractorOverride {
  sources?: readonly string[];
  exclude?: readonly string[];
  options?: Record<string, unknown>;
}

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** 계약을 어기면 던진다. 등록할 때 부른다 */
export function assertValidExtractor(ex: Extractor): void {
  if (!ID_PATTERN.test(ex.id)) {
    throw new Error(`추출기 ID는 소문자와 숫자, 하이픈만 씁니다: "${ex.id}"`);
  }
  if (ex.sources.length === 0) throw new Error(`추출기 ${ex.id}에 sources가 없습니다`);
  if (ex.riskTier === 'toolchain' && !ex.toolchain) {
    throw new Error(`툴체인을 돌리는 추출기 ${ex.id}에 toolchain 이름이 없습니다`);
  }
  if (!Number.isInteger(ex.version) || ex.version < 1) {
    throw new Error(`추출기 ${ex.id}의 version은 1 이상의 정수여야 합니다`);
  }
}
