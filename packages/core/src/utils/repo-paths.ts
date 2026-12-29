export type RepoMatch =
  | { kind: 'found'; value: string }
  | { kind: 'none' }
  /** 대소문자만 다른 키들의 값이 서로 다르다. `keys`는 겹친 키다 */
  | { kind: 'ambiguous'; keys: string[] };

/**
 * 레포(`owner/name`)를 키로 쓰는 설정에서 값을 찾는다. GitHub는 레포 이름의 대소문자를 가리지 않는다.
 * 철자가 같은 키를 먼저 쓰고 없을 때만 대소문자를 무시한다. 값이 빈 키는 적지 않은 것으로 봐서
 * 철자가 같아도 건너뛴다
 */
export function matchByRepo(
  byRepo: Readonly<Record<string, string>> | undefined,
  repo: string,
): RepoMatch {
  if (!byRepo) return { kind: 'none' };
  // 레포 이름이 constructor 같으면 일반 인덱싱은 프로토타입 값을 돌려준다
  const exact = Object.hasOwn(byRepo, repo) ? byRepo[repo] : undefined;
  if (exact) return { kind: 'found', value: exact };
  const wanted = repo.toLowerCase();
  const entries = Object.entries(byRepo).filter(
    ([key, value]) => value && key.toLowerCase() === wanted,
  );
  if (new Set(entries.map(([, value]) => value)).size > 1)
    return { kind: 'ambiguous', keys: entries.map(([key]) => key) };
  const value = entries[0]?.[1];
  return value ? { kind: 'found', value } : { kind: 'none' };
}

/**
 * 설정의 `repoPaths`에서 레포의 로컬 경로를 찾는다. 대소문자만 다른 키들이 서로 다른 경로를 가리키면
 * 어느 쪽인지 알 수 없어 못 찾은 것으로 본다
 */
export function findRepoPath(
  repoPaths: Readonly<Record<string, string>> | undefined,
  repo: string,
): string | undefined {
  const match = matchByRepo(repoPaths, repo);
  return match.kind === 'found' ? match.value : undefined;
}
