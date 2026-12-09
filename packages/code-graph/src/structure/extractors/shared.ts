import { parse as parseYamlText } from 'yaml';
import type { ExtractorContext } from '../extractor.js';
import { filterPaths, globToRegExp } from '../path-match.js';
import type { RepoSource } from '../repo-source.js';
import { compareCodeUnits } from '../serialize.js';

/**
 * 내장 추출기가 기본으로 빼는 자리. 테스트 fixture와 빌드 산출물을 레포 구조로 읽으면
 * 예제 레포의 패키지나 도구가 진짜 구조에 섞인다
 */
export const DEFAULT_EXCLUDE: readonly string[] = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/tests/**',
  '**/test/**',
  '**/__tests__/**',
  '**/fixtures/**',
  '**/*.test.*',
  '**/*.spec.*',
];

/** JSON 파일을 읽는다. 없으면 undefined, 깨졌으면 경로와 함께 던진다 */
export function readJson(source: RepoSource, path: string): unknown {
  const text = source.readFile(path);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    throw new Error(`${path}: JSON을 읽지 못했습니다 (${e instanceof Error ? e.message : e})`, {
      cause: e,
    });
  }
}

/** YAML 파일을 읽는다. YAML 1.2 core 스키마라 `on:` 같은 키가 불리언으로 안 바뀐다 */
export function readYaml(source: RepoSource, path: string): unknown {
  const text = source.readFile(path);
  if (text === undefined) return undefined;
  try {
    return parseYamlText(text, { logLevel: 'error' }) as unknown;
  } catch (e) {
    throw new Error(`${path}: YAML을 읽지 못했습니다 (${e instanceof Error ? e.message : e})`, {
      cause: e,
    });
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export function stringList(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return [];
}

export function sortedUnique(list: Iterable<string>): string[] {
  return [...new Set(list)].sort(compareCodeUnits);
}

export function dirnameOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '.' : path.slice(0, i);
}

export function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** `a/b/../c` 같은 경로를 접는다. 레포 밖으로 나가면 undefined */
export function normalizeRelPath(path: string): string | undefined {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return undefined;
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.length === 0 ? '.' : out.join('/');
}

export function joinRel(dir: string, rel: string): string | undefined {
  return normalizeRelPath(dir === '.' ? rel : `${dir}/${rel}`);
}

/** 워크스페이스 패키지 하나 */
export interface WorkspacePackage {
  /** package.json의 name. 없으면 디렉토리 경로 */
  name: string;
  /** 레포 루트 기준 디렉토리. 루트 패키지는 `.` */
  dir: string;
  manifestPath: string;
  manifest: Record<string, unknown>;
}

/** pnpm-workspace.yaml이나 package.json workspaces에서 패키지 글롭을 읽는다 */
function workspaceGlobs(source: RepoSource): string[] | undefined {
  const pnpm = readYaml(source, 'pnpm-workspace.yaml');
  if (isRecord(pnpm) && Array.isArray(pnpm['packages'])) return stringList(pnpm['packages']);
  const root = readJson(source, 'package.json');
  if (!isRecord(root)) return undefined;
  const ws = root['workspaces'];
  if (Array.isArray(ws)) return stringList(ws);
  if (isRecord(ws) && Array.isArray(ws['packages'])) return stringList(ws['packages']);
  return undefined;
}

/**
 * 레포의 워크스페이스 패키지. 루트 package.json이 있으면 루트도 패키지 하나로 넣는다.
 * 워크스페이스 설정이 없으면 루트 하나만 낸다. 디렉토리 순으로 낸다
 */
export function findWorkspacePackages(
  source: RepoSource,
  exclude: readonly string[] = DEFAULT_EXCLUDE,
): WorkspacePackage[] {
  const manifests = filterPaths(source.listFiles(), ['package.json', '**/package.json'], exclude);
  const globs = workspaceGlobs(source) ?? [];
  const include = globs.filter((g) => !g.startsWith('!')).map((g) => g.replace(/\/+$/, ''));
  const negate = globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1).replace(/\/+$/, ''));
  const packages: WorkspacePackage[] = [];
  for (const manifestPath of manifests) {
    const dir = dirnameOf(manifestPath);
    const isMember =
      dir === '.' ||
      (include.some((g) => globToRegExp(g).test(dir)) &&
        !negate.some((g) => globToRegExp(g).test(dir)));
    if (!isMember) continue;
    const manifest = readJson(source, manifestPath);
    if (!isRecord(manifest)) continue;
    packages.push({ name: asString(manifest['name']) ?? dir, dir, manifestPath, manifest });
  }
  return packages.sort((a, b) => compareCodeUnits(a.dir, b.dir));
}

/** `@scope/name/sub/path` → [`@scope/name`, `sub/path`] */
export function splitPackageSpecifier(spec: string): [string, string] {
  const parts = spec.split('/');
  const count = spec.startsWith('@') ? 2 : 1;
  return [parts.slice(0, count).join('/'), parts.slice(count).join('/')];
}

/**
 * 조건부 exports나 imports 값에서 경로 하나를 고른다. 타입 선언에 가까운 조건부터 본다.
 * 남은 키는 파일에 적힌 순서다
 */
export function pickConditionTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const v of value) {
      const t = pickConditionTarget(v);
      if (t) return t;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const preferred = ['types', 'import', 'module', 'node', 'default', 'require'];
  const keys = [...preferred.filter((k) => k in value), ...Object.keys(value)];
  for (const key of keys) {
    const t = pickConditionTarget(value[key]);
    if (t) return t;
  }
  return undefined;
}

/** 추출기 옵션에서 문자열 목록을 꺼낸다 */
export function optionList(ctx: ExtractorContext, key: string): string[] | undefined {
  const v = ctx.options[key];
  return Array.isArray(v) ? stringList(v) : undefined;
}
