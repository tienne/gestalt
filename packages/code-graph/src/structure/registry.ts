import { assertValidExtractor, type Extractor } from './extractor.js';
import { compareCodeUnits } from './serialize.js';

/**
 * 추출기 목록. 내장 목록은 extractors/index.ts가 만들고 테스트나 사용자 추출기는
 * 새 레지스트리를 만들어 넣는다. 전역 하나를 두지 않는 건 테스트끼리 등록이 섞이지 않게 하려는 것이다
 */
export class ExtractorRegistry {
  private readonly byId = new Map<string, Extractor>();

  constructor(extractors: readonly Extractor[] = []) {
    for (const ex of extractors) this.register(ex);
  }

  /** 계약을 검사하고 올린다. 같은 ID가 있으면 던진다 */
  register(ex: Extractor): this {
    assertValidExtractor(ex);
    if (this.byId.has(ex.id)) throw new Error(`이미 등록된 추출기입니다: ${ex.id}`);
    this.byId.set(ex.id, ex);
    return this;
  }

  get(id: string): Extractor | undefined {
    return this.byId.get(id);
  }

  /** ID 순 목록 */
  list(): Extractor[] {
    return [...this.byId.values()].sort((a, b) => compareCodeUnits(a.id, b.id));
  }

  /**
   * ID로 고른다. 비우면 전부다. 모르는 ID가 있으면 등록된 목록과 함께 던진다
   */
  select(ids?: readonly string[]): Extractor[] {
    if (!ids || ids.length === 0) return this.list();
    const unknown = ids.filter((id) => !this.byId.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `모르는 추출기: ${unknown.join(', ')} (등록된 것: ${this.list()
          .map((e) => e.id)
          .join(', ')})`,
      );
    }
    return this.list().filter((e) => ids.includes(e.id));
  }
}
