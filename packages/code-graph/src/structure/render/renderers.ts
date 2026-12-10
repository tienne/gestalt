import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileTrustStore, type TrustStore } from '../trust.js';
import { BUILTIN_RENDERERS, DEFAULT_RENDERER_ID } from './builtin.js';

/**
 * 렌더러 목록과 신뢰. 사용자 렌더러는 `.gestalt-structure/renderers/<id>.js`에 둔다.
 * 샌드박스에서 돌아도 남의 브랜치가 넣은 코드를 말없이 돌리지 않는다. 기본 브랜치에 머지된 것과
 * 내용이 같으면 리뷰를 거친 코드로 보고 돌린다. 다르면 이 머신에서 신뢰를 기억했거나 이번 실행에서
 * 믿겠다고 했을 때만 돈다. 신뢰 기록은 추출기와 같은 저장소(`~/.gestalt/structure-trust.json`)에 둔다
 */

export const USER_RENDERER_DIR = '.gestalt-structure/renderers';

export interface Renderer {
  id: string;
  origin: 'builtin' | 'user';
  description: string;
  code: string;
  /** 사용자 렌더러의 레포 루트 기준 경로 */
  path?: string;
}

const RENDERER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function builtins(): Renderer[] {
  return BUILTIN_RENDERERS.map((r) => ({ ...r, origin: 'builtin' as const }));
}

/** 레포의 사용자 렌더러. 파일 이름이 ID다. 내장과 ID가 겹치면 던진다 */
export function userRenderers(repoRoot: string): Renderer[] {
  const dir = join(repoRoot, USER_RENDERER_DIR);
  if (!existsSync(dir)) return [];
  const builtinIds = new Set(BUILTIN_RENDERERS.map((r) => r.id));
  const out: Renderer[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const id = entry.name.slice(0, -'.js'.length);
    if (!RENDERER_ID.test(id)) continue;
    if (builtinIds.has(id)) {
      throw new Error(`사용자 렌더러 ${id}가 내장 렌더러와 이름이 겹칩니다`);
    }
    const path = `${USER_RENDERER_DIR}/${entry.name}`;
    out.push({
      id,
      origin: 'user',
      description: `${path}`,
      code: readFileSync(join(repoRoot, path), 'utf8'),
      path,
    });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)));
}

export function listRenderers(repoRoot: string): Renderer[] {
  return [...builtins(), ...userRenderers(repoRoot)];
}

/** ID로 렌더러를 찾는다. 비우면 기본 내장 렌더러다. 없으면 던진다 */
export function findRenderer(repoRoot: string, id: string = DEFAULT_RENDERER_ID): Renderer {
  const found = listRenderers(repoRoot).find((r) => r.id === id);
  if (!found) {
    const known = listRenderers(repoRoot).map((r) => r.id);
    throw new Error(`렌더러 ${id}를 모릅니다. 있는 렌더러: ${known.join(', ')}`);
  }
  return found;
}

/** 렌더러를 돌려도 되는 까닭. untrusted면 안 돈다 */
export type RendererTrustState = 'builtin' | 'default-branch' | 'trusted' | 'untrusted';

function git(repoRoot: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return undefined;
  }
}

/**
 * 기본 브랜치 ref. origin의 HEAD를 먼저 보고 없으면 origin/main, main, origin/master, master 순이다.
 * 하나도 없으면 undefined라 사용자 렌더러는 늘 신뢰가 있어야 돈다
 */
export function defaultBranchRef(repoRoot: string): string | undefined {
  const symbolic = git(repoRoot, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])?.trim();
  if (symbolic) return symbolic.replace(/^refs\/remotes\//, '');
  for (const ref of ['origin/main', 'main', 'origin/master', 'master']) {
    if (git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) return ref;
  }
  return undefined;
}

/** 신뢰 저장소에 남기는 키. 추출기 ID와 안 겹치게 앞에 붙인다 */
function trustKey(renderer: Renderer): string {
  return `renderer:${renderer.id}`;
}

/** 신뢰 지문. 사용자 렌더러는 코드 내용 자체를 믿는 것이라 내용 해시다. 코드가 바뀌면 다시 묻는다 */
export function rendererFingerprint(renderer: Renderer): string {
  return createHash('sha256').update(renderer.code, 'utf8').digest('hex').slice(0, 16);
}

export function rendererTrustState(
  repoRoot: string,
  renderer: Renderer,
  store: TrustStore = fileTrustStore(),
): RendererTrustState {
  if (renderer.origin === 'builtin') return 'builtin';
  const branch = defaultBranchRef(repoRoot);
  if (branch && renderer.path) {
    const merged = git(repoRoot, ['show', `${branch}:${renderer.path}`]);
    if (merged !== undefined && merged === renderer.code) return 'default-branch';
  }
  const record = store.get(repoRoot, trustKey(renderer));
  return record?.fingerprint === rendererFingerprint(renderer) ? 'trusted' : 'untrusted';
}

export function rememberRendererTrust(
  repoRoot: string,
  renderer: Renderer,
  store: TrustStore = fileTrustStore(),
  now: Date = new Date(),
): void {
  store.set(repoRoot, {
    extractor: trustKey(renderer),
    fingerprint: rendererFingerprint(renderer),
    trustedAt: now.toISOString(),
  });
}

export class UntrustedRendererError extends Error {
  constructor(readonly renderer: string) {
    super(
      `사용자 렌더러 ${renderer}는 기본 브랜치와 내용이 달라 신뢰가 있어야 돕니다. 터미널에서 한 번 승인하거나 --trust로 이번만 믿을 수 있습니다`,
    );
    this.name = 'UntrustedRendererError';
  }
}

export interface RendererTrustOptions {
  /** 이번 실행에서 믿는다. 기억하지 않는다. `--trust` */
  trustAll?: boolean;
  /** 신뢰 기록이 없을 때 사람에게 묻는 자리. 승인하면 기억한다. 사람이 없으면 비운다 */
  prompt?: (renderer: Renderer) => Promise<boolean>;
  store?: TrustStore;
}

/** 렌더러를 돌려도 되는지 정한다. 안 되면 UntrustedRendererError를 던진다 */
export async function ensureRendererTrusted(
  repoRoot: string,
  renderer: Renderer,
  opts: RendererTrustOptions = {},
): Promise<RendererTrustState> {
  const store = opts.store ?? fileTrustStore();
  const state = rendererTrustState(repoRoot, renderer, store);
  if (state !== 'untrusted') return state;
  if (opts.trustAll) return 'trusted';
  if (opts.prompt && (await opts.prompt(renderer))) {
    rememberRendererTrust(repoRoot, renderer, store);
    return 'trusted';
  }
  throw new UntrustedRendererError(renderer.id);
}
