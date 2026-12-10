import type { ExtractedStructure, JsonValue } from '../types.js';
import { stableId } from '../stable-id.js';
import { defineFamily, StructureBuilder } from './define.js';

/**
 * DI 그래프 묶음이 함께 쓰는 모델. projections의 dependency-injection 모델을 따라 한 등록을
 * service(소비자가 요청하는 계약), registration(컨테이너가 쥔 바인딩과 수명),
 * implementation(실제로 만드는 클래스나 팩토리)으로 나눈다. 구현을 갈아 끼우면 registration과
 * implementation만 바뀌고 그 service에 기대는 쪽은 그대로라 diff가 좁게 보인다.
 *
 * 컨테이너를 돌리지 않고 소스를 읽어 컨테이너 규칙을 흉내 낸다. 그래서 관계는 전부 추정이고
 * 실행해야 정해지는 등록(조건부 등록, 동적 모듈 팩토리 안쪽)은 못 본다
 */

export type Lifetime = 'singleton' | 'scoped' | 'transient';

export interface DiDependency {
  /** 가리키는 service 키 */
  target: string[];
  injection: 'constructor' | 'property' | 'field' | 'method' | 'factory' | 'factory-method';
  parameter?: string;
  token?: string;
  requestedType?: string;
  qualifier?: string;
  optional?: boolean;
  collection?: boolean;
}

export interface DiService {
  keys: string[];
  name: string;
  attrs?: Record<string, JsonValue | undefined>;
  file?: string;
}

export interface DiRegistration {
  keys: string[];
  service: string[];
  registrationKind: 'class' | 'value' | 'factory' | 'alias';
  lifetime?: Lifetime;
  /** 컨테이너가 부르는 수명 이름 그대로(REQUEST, prototype 등) */
  scope?: string;
  /** 컨테이너가 수명을 바꿨을 때 적힌 원래 수명 */
  declaredLifetime?: Lifetime;
  implementation?: string[];
  aliasOf?: string[];
  attrs?: Record<string, JsonValue | undefined>;
  file?: string;
}

export interface DiImplementation {
  keys: string[];
  name: string;
  type?: string;
  factory?: string;
  deps: DiDependency[];
  attrs?: Record<string, JsonValue | undefined>;
  file?: string;
}

export interface DiModule {
  name: string;
  imports: string[];
  /** registration 키 목록 */
  provides: string[][];
  attrs?: Record<string, JsonValue | undefined>;
  file?: string;
}

/** 정적으로 못 펼친 선언. 글자 그대로 남겨 추가와 삭제는 보이게 한다 */
export interface DiUnresolved {
  file: string;
  call: string;
  reason: string;
}

export interface DiModel {
  services: DiService[];
  registrations: DiRegistration[];
  implementations: DiImplementation[];
  modules: DiModule[];
  unresolved: DiUnresolved[];
}

export function emptyDi(): DiModel {
  return { services: [], registrations: [], implementations: [], modules: [], unresolved: [] };
}

const sid = (keys: readonly string[]) => stableId('service', ...keys);

export function diToStructure(model: DiModel): ExtractedStructure {
  const b = new StructureBuilder();
  for (const m of model.modules) b.item('module', [m.name], m.name, m.attrs ?? {}, m.file);
  for (const m of model.modules) {
    for (const i of m.imports) {
      // 레포 밖 모듈도 항목으로 남겨 imports가 늘고 주는 게 보이게 한다
      if (!b.has(stableId('module', i))) b.item('module', [i], i, { external: true });
      b.relation('imports', stableId('module', m.name), stableId('module', i));
    }
  }
  for (const s of model.services) b.item('service', s.keys, s.name, s.attrs ?? {}, s.file);
  for (const impl of model.implementations) {
    b.item(
      'implementation',
      impl.keys,
      impl.name,
      { type: impl.type, factory: impl.factory, ...impl.attrs },
      impl.file,
    );
  }
  for (const r of model.registrations) {
    const id = b.item(
      'registration',
      r.keys,
      r.keys.join('#'),
      {
        registrationKind: r.registrationKind,
        lifetime: r.lifetime,
        scope: r.scope,
        declaredLifetime: r.declaredLifetime,
        ...r.attrs,
      },
      r.file,
    );
    b.relation('registration', sid(r.service), id);
    if (r.implementation)
      b.relation('implements', id, stableId('implementation', ...r.implementation));
    if (r.aliasOf) {
      ensureService(b, r.aliasOf);
      b.relation('aliases', id, sid(r.aliasOf));
    }
  }
  for (const m of model.modules) {
    for (const keys of m.provides) {
      b.relation('provides', stableId('module', m.name), stableId('registration', ...keys));
    }
  }
  for (const impl of model.implementations) {
    const from = stableId('implementation', ...impl.keys);
    for (const d of impl.deps) {
      ensureService(b, d.target);
      const { target: _target, ...attrs } = d;
      b.relation('depends-on', from, sid(d.target), attrs);
    }
  }
  for (const u of model.unresolved) {
    b.item('unresolved', [u.file, u.call], u.call, { reason: u.reason }, u.file);
  }
  return b.build();
}

/** 등록 없이 요청만 된 service. 프레임워크나 레포 밖 패키지가 주는 것이다 */
function ensureService(b: StructureBuilder, keys: readonly string[]): void {
  if (!b.has(sid(keys))) b.item('service', keys, keys[keys.length - 1]!, { registered: false });
}

export const diKind = defineFamily<DiModel>('di-graph', diToStructure);

// ── 소스 읽기 도우미 ──

const OPENERS = '([{<';
const CLOSERS = ')]}>';

/**
 * 괄호와 꺾쇠 깊이 0에서 쉼표로 나눈다. `=>`와 `->`의 `>`는 꺾쇠로 안 센다.
 * 제네릭 인자나 생성자 파라미터 목록을 가를 때 쓴다
 */
export function splitParams(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '>' && (text[i - 1] === '=' || text[i - 1] === '-')) continue;
    else if (OPENERS.includes(ch)) depth++;
    else if (CLOSERS.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** `<`에서 짝 `>`까지 안쪽과 닫는 위치. 짝이 없으면 undefined */
export function angleBody(text: string, open: number): { body: string; end: number } | undefined {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '<') depth++;
    else if (ch === '>') {
      depth--;
      if (depth === 0) return { body: text.slice(open + 1, i), end: i };
    } else if (ch === ';' || ch === '{') return undefined;
  }
  return undefined;
}

/** 공백을 지운 타입 글자. `IRepo< User >`와 `IRepo<User>`를 같게 본다 */
export const typeText = (t: string) => t.replace(/\s+/g, '').replace(/\?$/, '');

/** `List<Foo>`의 바깥 이름과 안쪽 인자 */
export function genericParts(t: string): { base: string; args: string[] } {
  const open = t.indexOf('<');
  if (open === -1) return { base: t, args: [] };
  const inner = angleBody(t, open);
  return { base: t.slice(0, open), args: inner ? splitParams(inner.body) : [] };
}

/** Spring 기본 빈 이름 규칙(java.beans.Introspector.decapitalize) */
export function decapitalize(name: string): string {
  if (name.length > 1 && name[0] === name[0]!.toUpperCase() && name[1] === name[1]!.toUpperCase()) {
    return name;
  }
  return name.charAt(0).toLowerCase() + name.slice(1);
}
