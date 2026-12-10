import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Extractor, ExtractorFamily, ExtractorOverride } from './extractor.js';
import { DEFAULT_EXCLUDE } from './extractors/shared.js';
import { expectSuccess } from './toolchain.js';
import { externalScriptHashes, userScriptHashes } from './trust.js';
import {
  STRUCTURE_SCHEMA_VERSION,
  type ExtractedStructure,
  type JsonValue,
  type StructureItem,
  type StructureRelation,
} from './types.js';

/**
 * 구조 추출 등록 파일. 스냅샷과 같은 `.gestalt-structure/` 아래에 둔다.
 * 팀이 같이 쓰는 설정이라 커밋해야 하는데 `.gestalt/`는 gitignore에 들어가는 자리라서다
 */
export const STRUCTURE_CONFIG_PATH = '.gestalt-structure/config.json';

const FAMILIES: readonly ExtractorFamily[] = [
  'dependency-manifest',
  'public-api',
  'db-schema',
  'routes',
  'di-graph',
  'infra-ci',
  'generic',
];

/** 등록 파일에 적는 사용자 추출기 하나 */
export interface UserExtractorSpec {
  id: string;
  /** 실행 파일과 인자. 셸을 거치지 않는다. 상대 경로는 그 시점의 레포 루트 기준이다 */
  command: readonly string[];
  sources: readonly string[];
  /** 비우면 내장과 같은 기본 제외 목록 */
  exclude?: readonly string[];
  /** 출력 규칙을 바꾸면 올린다. 커밋 시점 캐시 키에 들어간다 */
  version: number;
  family: ExtractorFamily;
  description: string;
  /** stdin 요청의 options로 그대로 넘긴다 */
  options: Record<string, unknown>;
  timeoutMs?: number;
}

/** 등록 파일을 읽은 결과 */
export interface StructureConfig {
  /** 내장 추출기 ID별 sources 덮어쓰기와 옵션 */
  overrides: Record<string, ExtractorOverride>;
  userExtractors: UserExtractorSpec[];
}

/** 사용자 추출기. trustFingerprint가 command와 명령줄에 적은 스크립트 내용을 지문에 넣는다 */
export interface UserExtractor extends Extractor {
  command: readonly string[];
}

/** 사용자 추출기가 stdin으로 받는 요청 */
export interface UserExtractorRequest {
  schemaVersion: typeof STRUCTURE_SCHEMA_VERSION;
  extractor: string;
  /** `worktree`나 커밋 sha */
  point: string;
  commit: string | null;
  /** sources에 맞고 exclude에 안 맞는 파일. 레포 루트 기준이고 cwd가 그 루트다 */
  files: readonly string[];
  options: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    throw new Error(`${label}는 문자열 배열이어야 합니다`);
  }
  return value as string[];
}

function optionalStringList(value: unknown, label: string): string[] | undefined {
  return value === undefined ? undefined : stringList(value, label);
}

function parseOverride(id: string, value: unknown): ExtractorOverride {
  const label = `extractors.${id}`;
  if (!isRecord(value)) throw new Error(`${label}는 객체여야 합니다`);
  const out: ExtractorOverride = {};
  const sources = optionalStringList(value['sources'], `${label}.sources`);
  const exclude = optionalStringList(value['exclude'], `${label}.exclude`);
  if (sources) out.sources = sources;
  if (exclude) out.exclude = exclude;
  if (value['options'] !== undefined) {
    if (!isRecord(value['options'])) throw new Error(`${label}.options는 객체여야 합니다`);
    out.options = value['options'];
  }
  return out;
}

function parseUserSpec(value: unknown, index: number): UserExtractorSpec {
  const label = `userExtractors[${index}]`;
  if (!isRecord(value)) throw new Error(`${label}는 객체여야 합니다`);
  const id = value['id'];
  if (typeof id !== 'string') throw new Error(`${label}.id가 없습니다`);
  const command = stringList(value['command'], `${label}.command`);
  if (command.length === 0) throw new Error(`${label}.command가 비었습니다`);
  const version = value['version'] ?? 1;
  if (typeof version !== 'number') throw new Error(`${label}.version은 숫자여야 합니다`);
  const family = value['family'] ?? 'generic';
  if (typeof family !== 'string' || !FAMILIES.includes(family as ExtractorFamily)) {
    throw new Error(`${label}.family는 ${FAMILIES.join(', ')} 중 하나여야 합니다`);
  }
  const options = value['options'] ?? {};
  if (!isRecord(options)) throw new Error(`${label}.options는 객체여야 합니다`);
  const timeoutMs = value['timeoutMs'];
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || timeoutMs <= 0)) {
    throw new Error(`${label}.timeoutMs는 양수여야 합니다`);
  }
  const description = value['description'];
  return {
    id,
    command,
    sources: stringList(value['sources'], `${label}.sources`),
    ...(value['exclude'] !== undefined
      ? { exclude: stringList(value['exclude'], `${label}.exclude`) }
      : {}),
    version,
    family: family as ExtractorFamily,
    description: typeof description === 'string' ? description : `사용자 추출기 ${id}`,
    options,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

/** 등록 파일 내용을 읽는다. 틀린 칸이 있으면 자리를 담아 던진다 */
export function parseStructureConfig(text: string): StructureConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`${STRUCTURE_CONFIG_PATH}가 JSON이 아닙니다: ${(e as Error).message}`, {
      cause: e,
    });
  }
  if (!isRecord(raw)) throw new Error(`${STRUCTURE_CONFIG_PATH}는 객체여야 합니다`);
  const overrides: Record<string, ExtractorOverride> = {};
  const extractors = raw['extractors'] ?? {};
  if (!isRecord(extractors)) throw new Error('extractors는 추출기 ID별 객체여야 합니다');
  for (const [id, value] of Object.entries(extractors)) overrides[id] = parseOverride(id, value);
  const users = raw['userExtractors'] ?? [];
  if (!Array.isArray(users)) throw new Error('userExtractors는 배열이어야 합니다');
  return { overrides, userExtractors: users.map(parseUserSpec) };
}

/**
 * 작업 트리의 등록 파일을 읽는다. 없으면 빈 설정이다.
 * 두 시점을 비교할 때도 이 파일 하나로 양쪽을 돈다
 */
export function readStructureConfig(repoRoot: string): StructureConfig {
  let text: string;
  try {
    text = readFileSync(join(repoRoot, STRUCTURE_CONFIG_PATH), 'utf-8');
  } catch {
    // 등록 파일이 없는 레포가 기본이다
    return { overrides: {}, userExtractors: [] };
  }
  return parseStructureConfig(text);
}

function checkString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '')
    throw new Error(`${label}가 빈 문자열이거나 문자열이 아닙니다`);
  return value;
}

function checkAttributes(value: unknown, label: string): Record<string, JsonValue> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`${label}.attributes는 객체여야 합니다`);
  // JSON.parse 결과라 값은 늘 JSON이다
  return value as Record<string, JsonValue>;
}

function checkItem(value: unknown, index: number): StructureItem {
  const label = `items[${index}]`;
  if (!isRecord(value)) throw new Error(`${label}는 객체여야 합니다`);
  const item: StructureItem = {
    id: checkString(value['id'], `${label}.id`),
    kind: checkString(value['kind'], `${label}.kind`),
    name: checkString(value['name'], `${label}.name`),
    attributes: checkAttributes(value['attributes'], label),
  };
  if (value['path'] !== undefined) item.path = checkString(value['path'], `${label}.path`);
  return item;
}

function checkRelation(value: unknown, index: number): StructureRelation {
  const label = `relations[${index}]`;
  if (!isRecord(value)) throw new Error(`${label}는 객체여야 합니다`);
  return {
    id: checkString(value['id'], `${label}.id`),
    kind: checkString(value['kind'], `${label}.kind`),
    from: checkString(value['from'], `${label}.from`),
    to: checkString(value['to'], `${label}.to`),
    attributes: checkAttributes(value['attributes'], label),
  };
}

/**
 * 사용자 추출기의 stdout을 공통 형식으로 읽는다. `{items, relations}`만 내도 되고
 * 문서 전체를 내도 된다. 칸이 틀리면 자리를 담아 던진다. ID가 겹치거나 관계 끝이 없는 건
 * 실행기의 normalizeDocument가 잡는다
 */
export function parseUserOutput(id: string, stdout: string): ExtractedStructure {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch (e) {
    throw new Error(`stdout이 JSON이 아닙니다: ${(e as Error).message}`, { cause: e });
  }
  if (!isRecord(raw)) throw new Error('stdout은 items와 relations를 담은 객체여야 합니다');
  if (raw['schemaVersion'] !== undefined && raw['schemaVersion'] !== STRUCTURE_SCHEMA_VERSION) {
    throw new Error(
      `구조 문서 형식 버전이 다릅니다: ${String(raw['schemaVersion'])} (지금 ${STRUCTURE_SCHEMA_VERSION})`,
    );
  }
  if (raw['extractor'] !== undefined && raw['extractor'] !== id) {
    throw new Error(`extractor가 ${String(raw['extractor'])}인데 등록한 ID는 ${id}입니다`);
  }
  if (!Array.isArray(raw['items'])) throw new Error('items 배열이 없습니다');
  const relations = raw['relations'] ?? [];
  if (!Array.isArray(relations)) throw new Error('relations는 배열이어야 합니다');
  return { items: raw['items'].map(checkItem), relations: relations.map(checkRelation) };
}

/**
 * 등록한 실행 파일을 감싸는 추출기. 요청 JSON을 stdin으로 주고 stdout의 공통 형식 JSON을
 * 검사해 돌려준다. 남의 명령을 돌리는 거라 늘 신뢰가 있어야 돈다
 */
export function createUserExtractor(spec: UserExtractorSpec): UserExtractor {
  const [program, ...args] = spec.command;
  return {
    id: spec.id,
    family: spec.family,
    riskTier: 'toolchain',
    description: spec.description,
    sources: spec.sources,
    exclude: spec.exclude ?? DEFAULT_EXCLUDE,
    toolchain: program!,
    command: spec.command,
    version: spec.version,
    cacheInputs: (source) => ({
      command: [...spec.command],
      options: spec.options as JsonValue,
      scripts: userScriptHashes(spec.command, source),
      external: externalScriptHashes(spec.command),
    }),
    extract({ source, files, options, toolchain }) {
      if (!toolchain) throw new Error('신뢰를 거치지 않은 사용자 추출기는 돌 수 없습니다');
      const request: UserExtractorRequest = {
        schemaVersion: STRUCTURE_SCHEMA_VERSION,
        extractor: spec.id,
        point: source.point,
        commit: source.commit ?? null,
        files,
        options: { ...spec.options, ...options },
      };
      const result = toolchain.run(program!, args, {
        input: JSON.stringify(request),
        ...(spec.timeoutMs !== undefined ? { timeoutMs: spec.timeoutMs } : {}),
      });
      return parseUserOutput(spec.id, expectSuccess(program!, args, result));
    },
  };
}
