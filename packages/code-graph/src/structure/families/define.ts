import type {
  Extractor,
  ExtractorContext,
  ExtractorFamily,
  ExtractorRiskTier,
  ToolchainContext,
  ToolchainRunOptions,
} from '../extractor.js';
import { relationId, stableId } from '../stable-id.js';
import type { ExtractedStructure, JsonValue, StructureItem, StructureRelation } from '../types.js';
import { parseDocument } from '../serialize.js';
import { expectSuccess } from '../toolchain.js';
import { DEFAULT_EXCLUDE } from '../extractors/shared.js';

/**
 * 묶음 공통 틀. 묶음마다 중간 모델(M) 하나와 그 모델을 공통 형식으로 바꾸는 함수를 두고,
 * 종류별 추출기는 파일이나 툴체인 출력을 그 모델로 읽는 함수만 설정으로 붙인다.
 * 그래서 같은 묶음의 추출기는 항목 종류와 관계 종류, ID 규칙이 같다
 */

/** 종류별 설정 */
export interface KindSpec<M> {
  id: string;
  description: string;
  sources: readonly string[];
  /** 비우면 DEFAULT_EXCLUDE */
  exclude?: readonly string[];
  version: number;
  /** 기본은 read-only */
  riskTier?: ExtractorRiskTier;
  /** riskTier가 toolchain일 때 명령 이름 */
  toolchain?: string;
  /**
   * 미리 뽑아 둔 툴체인 출력을 받는 옵션 이름. 이 옵션이 있으면 툴체인을 안 돌리므로
   * 신뢰와 툴체인 없이 돈다
   */
  outputOption?: string;
  /**
   * 전에 이 추출기로 뽑아 레포에 둔 구조 문서를 받는 옵션 이름. 주면 read를 건너뛰고 그 문서를
   * 그대로 낸다. 툴체인을 못 까는 CI에서 커밋마다 내보낸 결과를 비교할 때 쓴다
   */
  snapshotOption?: string;
  /** outputOption 말고도 실행 여부가 옵션에 달렸을 때 */
  executes?(options: Readonly<Record<string, unknown>>): boolean;
  toolchainCommand?(options: Readonly<Record<string, unknown>>): string;
  isConfigured?(options: Readonly<Record<string, unknown>>): boolean;
  read(ctx: ExtractorContext): M | Promise<M>;
}

/** 묶음 하나. 종류 설정을 받아 추출기를 만든다 */
export function defineFamily<M>(
  family: ExtractorFamily,
  toStructure: (model: M) => ExtractedStructure,
): (spec: KindSpec<M>) => Extractor {
  return (spec) => {
    const riskTier = spec.riskTier ?? 'read-only';
    const ex: Extractor = {
      id: spec.id,
      family,
      riskTier,
      description: spec.description,
      sources: spec.sources,
      exclude: spec.exclude ?? DEFAULT_EXCLUDE,
      version: spec.version,
      async extract(ctx) {
        const snapshot = spec.snapshotOption ? ctx.options[spec.snapshotOption] : undefined;
        if (typeof snapshot === 'string') {
          const doc = parseDocument(readRequired(ctx, snapshot, spec.snapshotOption!));
          if (doc.extractor !== spec.id) {
            throw new Error(`${snapshot}은 ${doc.extractor}의 구조 문서입니다 (${spec.id} 필요)`);
          }
          return { items: doc.items, relations: doc.relations };
        }
        return toStructure(await spec.read(ctx));
      },
    };
    if (spec.toolchain) ex.toolchain = spec.toolchain;
    if (riskTier === 'toolchain') {
      const { outputOption, snapshotOption, executes } = spec;
      ex.executesToolchain = (options) => {
        if (outputOption && options[outputOption] !== undefined) return false;
        if (snapshotOption && options[snapshotOption] !== undefined) return false;
        return executes ? executes(options) : true;
      };
    }
    if (spec.toolchainCommand) ex.toolchainCommand = spec.toolchainCommand;
    if (spec.isConfigured) ex.isConfigured = spec.isConfigured;
    return ex;
  };
}

/** 실행기가 신뢰와 툴체인 확인을 마쳤으면 있다. 없으면 설정이 실행을 안 하는 경로였다 */
export function requireToolchain(ctx: ExtractorContext): ToolchainContext {
  if (!ctx.toolchain) throw new Error('툴체인 실행 도구 없이 툴체인을 돌리려 했습니다');
  return ctx.toolchain;
}

/** 명령을 돌려 stdout을 받는다. 실패면 던진다 */
export function runTool(
  ctx: ExtractorContext,
  command: string,
  args: readonly string[],
  opts: ToolchainRunOptions = {},
): string {
  return expectSuccess(command, args, requireToolchain(ctx).run(command, args, opts));
}

/** 옵션 문자열. 없으면 기본값 */
export function optionString(
  ctx: ExtractorContext,
  key: string,
  fallback?: string,
): string | undefined {
  const v = ctx.options[key];
  return typeof v === 'string' && v !== '' ? v : fallback;
}

/** 옵션 문자열 목록. 문자열 하나도 받는다 */
export function optionStrings(ctx: ExtractorContext, key: string): string[] | undefined {
  const v = ctx.options[key];
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return undefined;
}

/** 레포 안 파일을 읽는다. 없으면 옵션 이름과 함께 던진다 */
export function readRequired(ctx: ExtractorContext, path: string, what: string): string {
  const text = ctx.source.readFile(path.replace(/^\.\//, ''));
  if (text === undefined) throw new Error(`${what} 파일이 없습니다: ${path}`);
  return text;
}

/**
 * 항목과 관계를 모으는 도우미. 같은 ID 항목을 두 번 넣으면 처음 것을 남기고 속성은 합친다.
 * 관계 끝이 없는 항목을 가리키면 그 관계는 버린다. 여러 파일에 흩어진 선언(부분 클래스나
 * 다시 연 모듈)을 한 항목으로 모으고 레포 밖 대상은 빼려는 것이다
 */
export class StructureBuilder {
  private readonly items = new Map<string, StructureItem>();
  private readonly relations = new Map<string, StructureRelation>();

  item(
    kind: string,
    keys: readonly string[],
    name: string,
    attributes: Record<string, JsonValue | undefined> = {},
    path?: string,
  ): string {
    const id = stableId(kind, ...keys);
    const attrs = compact(attributes);
    const existing = this.items.get(id);
    if (existing) {
      for (const [k, v] of Object.entries(attrs)) {
        if (!(k in existing.attributes)) existing.attributes[k] = v;
      }
      return id;
    }
    this.items.set(id, { id, kind, name, attributes: attrs, ...(path ? { path } : {}) });
    return id;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  relation(
    kind: string,
    from: string,
    to: string,
    attributes: Record<string, JsonValue | undefined> = {},
  ): void {
    const id = relationId(kind, from, to);
    if (!this.relations.has(id)) {
      this.relations.set(id, { id, kind, from, to, attributes: compact(attributes) });
    }
  }

  build(): ExtractedStructure {
    return {
      items: [...this.items.values()],
      relations: [...this.relations.values()].filter(
        (r) => this.items.has(r.from) && this.items.has(r.to),
      ),
    };
  }
}

/** undefined 칸을 뺀다. 문서에 `null`과 빠진 칸이 섞이지 않게 한다 */
export function compact(attrs: Record<string, JsonValue | undefined>): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) out[k] = v;
  return out;
}
