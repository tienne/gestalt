import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gestaltPath } from '#core/core/home.js';
import type { Extractor } from './extractor.js';
import { canonicalJson } from './serialize.js';

/**
 * 툴체인을 돌리는 내장 추출기와 사용자 추출기의 신뢰.
 *
 * 신뢰는 사용자 홈(`~/.gestalt/structure-trust.json`)에 레포 실제 경로별로 둔다. 레포 안에 두면
 * 남의 레포가 신뢰 파일을 커밋해 두고 클론한 사람의 머신에서 명령을 돌리게 할 수 있다.
 * 신뢰는 레포 작성자가 아니라 그 레포를 돌리는 사람이 주는 것이라 레포 밖에 둔다
 */

export const TRUST_FILE_VERSION = 1;

/** 기억한 신뢰 하나 */
export interface TrustRecord {
  extractor: string;
  /** 무엇을 신뢰했는지. 사용자 추출기는 명령이 바뀌면 지문이 달라져 다시 묻는다 */
  fingerprint: string;
  /** ISO 시각. 기록용이다 */
  trustedAt: string;
}

interface TrustFile {
  version: typeof TRUST_FILE_VERSION;
  /** 레포 실제 경로 → 추출기 ID → 기록 */
  repos: Record<string, Record<string, TrustRecord>>;
}

/** 신뢰를 읽고 쓰는 저장소. 테스트는 메모리 저장소를 쓴다 */
export interface TrustStore {
  get(repoRoot: string, extractor: string): TrustRecord | undefined;
  set(repoRoot: string, record: TrustRecord): void;
  remove(repoRoot: string, extractor: string): boolean;
  list(repoRoot: string): TrustRecord[];
}

/** 신뢰 파일 기본 위치 */
export function defaultTrustPath(): string {
  return gestaltPath('structure-trust.json');
}

function repoKey(repoRoot: string): string {
  try {
    return realpathSync(repoRoot);
  } catch {
    // 아직 없는 경로면 받은 그대로 쓴다
    return repoRoot;
  }
}

function readTrustFile(path: string): TrustFile {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as Partial<TrustFile>;
    if (raw.version === TRUST_FILE_VERSION && raw.repos && typeof raw.repos === 'object') {
      return { version: TRUST_FILE_VERSION, repos: raw.repos };
    }
  } catch {
    // 없거나 깨졌으면 신뢰가 하나도 없는 것으로 본다. 깨진 파일 때문에 명령이 도는 일은 없다
  }
  return { version: TRUST_FILE_VERSION, repos: {} };
}

/** 파일 저장소. 쓸 때는 임시 파일에 쓰고 이름을 바꿔 반쯤 쓴 파일이 안 남게 한다 */
export function fileTrustStore(path = defaultTrustPath()): TrustStore {
  const write = (file: TrustFile): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  };
  return {
    get(repoRoot, extractor) {
      return readTrustFile(path).repos[repoKey(repoRoot)]?.[extractor];
    },
    set(repoRoot, record) {
      const file = readTrustFile(path);
      const key = repoKey(repoRoot);
      file.repos[key] = { ...(file.repos[key] ?? {}), [record.extractor]: record };
      write(file);
    },
    remove(repoRoot, extractor) {
      const file = readTrustFile(path);
      const repo = file.repos[repoKey(repoRoot)];
      if (!repo?.[extractor]) return false;
      delete repo[extractor];
      write(file);
      return true;
    },
    list(repoRoot) {
      return Object.values(readTrustFile(path).repos[repoKey(repoRoot)] ?? {});
    },
  };
}

export function memoryTrustStore(): TrustStore {
  const repos = new Map<string, Map<string, TrustRecord>>();
  const repo = (root: string) => {
    let m = repos.get(root);
    if (!m) repos.set(root, (m = new Map()));
    return m;
  };
  return {
    get: (root, id) => repos.get(root)?.get(id),
    set: (root, record) => void repo(root).set(record.extractor, record),
    remove: (root, id) => repo(root).delete(id),
    list: (root) => [...(repos.get(root)?.values() ?? [])],
  };
}

/**
 * 신뢰 지문. 내장은 ID와 툴체인 이름에 옵션까지, 사용자 추출기는 명령까지 넣는다.
 * command-output이나 scip의 indexer처럼 돌릴 명령을 옵션으로 받는 내장이 있어서, 레포 설정이
 * 옵션을 바꾸면 다시 묻게 옵션도 넣는다
 */
export function trustFingerprint(
  ex: Extractor,
  options: Readonly<Record<string, unknown>> = {},
): string {
  const command = (ex as Partial<{ command: readonly string[] }>).command;
  const subject = command
    ? { kind: 'user', id: ex.id, command }
    : { kind: 'builtin', id: ex.id, toolchain: ex.toolchain ?? null, options };
  return createHash('sha256').update(canonicalJson(subject)).digest('hex').slice(0, 16);
}

/**
 * 실행기가 부르는 신뢰 판정. 추출기 하나를 돌려도 되는지 답한다.
 * 파일만 읽는 추출기에는 부르지 않는다
 */
export type TrustPolicy = (
  ex: Extractor,
  options: Readonly<Record<string, unknown>>,
) => boolean | Promise<boolean>;

/** 전부 믿는다. `--trust`가 이 정책이다 */
export const trustAll: TrustPolicy = () => true;

/** 아무것도 안 믿는다 */
export const trustNone: TrustPolicy = () => false;

/** 기억한 신뢰만 믿는다. 지문이 다르면(명령이 바뀌었으면) 안 믿는다 */
export function storedTrust(
  repoRoot: string,
  store: TrustStore = fileTrustStore(),
): (ex: Extractor, options: Readonly<Record<string, unknown>>) => boolean {
  return (ex, options) => store.get(repoRoot, ex.id)?.fingerprint === trustFingerprint(ex, options);
}

/** 신뢰를 기억한다. 처음 한 번 묻고 승인받았을 때 부른다 */
export function rememberTrust(
  repoRoot: string,
  ex: Extractor,
  options: Readonly<Record<string, unknown>> = {},
  store: TrustStore = fileTrustStore(),
  now: Date = new Date(),
): TrustRecord {
  const record = {
    extractor: ex.id,
    fingerprint: trustFingerprint(ex, options),
    trustedAt: now.toISOString(),
  };
  store.set(repoRoot, record);
  return record;
}

/** 신뢰를 물을 때 보여주는 명령. 사용자 추출기는 등록한 명령줄, 내장은 툴체인 이름이다 */
export function trustSubject(
  ex: Extractor,
  options: Readonly<Record<string, unknown>> = {},
): string {
  const command = (ex as Partial<{ command: readonly string[] }>).command;
  if (command) return command.join(' ');
  return ex.toolchainCommand?.(options) ?? ex.toolchain ?? ex.id;
}

/** 사람에게 한 번 묻는 자리. 믿으면 true */
export type TrustPrompt = (ex: Extractor, subject: string) => Promise<boolean>;

/**
 * 기억한 신뢰가 없으면 한 번 묻고 승인하면 기억한다. 사람이 터미널 앞에 있을 때만 쓴다.
 * 같은 실행 안에서는 답을 다시 묻지 않는다. determinism처럼 두 번 도는 명령이 있어서다
 */
export function promptingTrust(
  repoRoot: string,
  prompt: TrustPrompt,
  store: TrustStore = fileTrustStore(),
): TrustPolicy {
  const stored = storedTrust(repoRoot, store);
  const answers = new Map<string, boolean>();
  return async (ex, options) => {
    if (stored(ex, options)) return true;
    const key = `${ex.id}:${trustFingerprint(ex, options)}`;
    let yes = answers.get(key);
    if (yes === undefined) {
      yes = await prompt(ex, trustSubject(ex, options));
      answers.set(key, yes);
      if (yes) rememberTrust(repoRoot, ex, options, store);
    }
    return yes;
  };
}
