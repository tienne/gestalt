import {
  MATCHER_KINDS,
  STACK_CATALOG,
  type MatcherKind,
  type StackCatalogEntry,
} from './stack-catalog.js';

/** 매니페스트에 적힌 의존성 하나. source는 그 의존성을 적은 파일의 레포 기준 경로다 */
export interface ManifestDependency {
  name: string;
  source: string;
  /** devDependencies처럼 개발할 때만 쓰는 의존성 */
  dev?: boolean;
}

/**
 * 레포에서 모은 단서. 읽어 오는 건 부르는 쪽 몫이다.
 * viewer는 파일 시스템이나 code-graph를 직접 안 읽고 apps 층이 모아 넘긴다
 */
export interface StackSignals {
  npm?: readonly ManifestDependency[];
  pip?: readonly ManifestDependency[];
  go?: readonly ManifestDependency[];
  /** 환경 변수 이름. 값은 받지 않는다 */
  env?: readonly string[];
  /** 레포 기준 파일 경로 */
  files?: readonly string[];
}

export interface StackEvidence {
  /** 맞은 매처 그대로. 예: npm:react */
  matcher: string;
  kind: MatcherKind;
  /** 매니페스트 경로, 환경 변수 이름, 파일 경로 중 하나 */
  source: string;
  dev?: boolean;
}

export interface StackMatch {
  entry: StackCatalogEntry;
  evidence: StackEvidence[];
}

export interface ParsedMatcher {
  kind: MatcherKind;
  value: string;
}

export function parseMatcher(matcher: string): ParsedMatcher | undefined {
  const at = matcher.indexOf(':');
  if (at <= 0) return undefined;
  const kind = matcher.slice(0, at);
  const value = matcher.slice(at + 1);
  if (value === '' || !(MATCHER_KINDS as readonly string[]).includes(kind)) return undefined;
  return { kind: kind as MatcherKind, value };
}

/** pip은 대소문자를 무시하고 -, _, . 가 이어진 묶음을 - 하나로 본다(PEP 503) */
export function normalizePip(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/** Go 모듈은 경로 마디 단위로 비교한다. github.com/labstack/echo/v4는 echo지만 echo-contrib는 아니다 */
export function goModuleMatches(module: string, prefix: string): boolean {
  return module === prefix || module.startsWith(`${prefix}/`);
}

function evidenceFor(matcher: string, signals: StackSignals): StackEvidence[] {
  const parsed = parseMatcher(matcher);
  if (parsed === undefined) return [];
  const { kind, value } = parsed;
  const fromDeps = (deps: readonly ManifestDependency[] | undefined, hit: (n: string) => boolean) =>
    (deps ?? [])
      .filter((d) => hit(d.name))
      .map((d) => ({ matcher, kind, source: d.source, ...(d.dev === true ? { dev: true } : {}) }));
  switch (kind) {
    case 'npm':
      return fromDeps(signals.npm, (n) => n === value);
    case 'pip': {
      const want = normalizePip(value);
      return fromDeps(signals.pip, (n) => normalizePip(n) === want);
    }
    case 'go':
      return fromDeps(signals.go, (n) => goModuleMatches(n, value));
    case 'env':
      return (signals.env ?? [])
        .filter((k) => k.startsWith(value))
        .map((k) => ({ matcher, kind, source: k }));
    case 'file': {
      const re = new RegExp(value, 'i');
      return (signals.files ?? [])
        .filter((p) => re.test(p))
        .map((p) => ({ matcher, kind, source: p }));
    }
  }
}

/** 단서와 맞는 카탈로그 항목을 찾는다. 카탈로그 순서를 그대로 지켜 같은 입력이면 같은 결과가 나온다 */
export function matchStack(
  signals: StackSignals,
  catalog: readonly StackCatalogEntry[] = STACK_CATALOG,
): StackMatch[] {
  const out: StackMatch[] = [];
  for (const entry of catalog) {
    const seen = new Set<string>();
    const evidence: StackEvidence[] = [];
    for (const matcher of entry.matchers) {
      for (const ev of evidenceFor(matcher, signals)) {
        const key = `${ev.matcher}\u0000${ev.source}`;
        if (seen.has(key)) continue;
        seen.add(key);
        evidence.push(ev);
      }
    }
    if (evidence.length > 0) out.push({ entry, evidence });
  }
  return out;
}
