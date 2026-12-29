/**
 * 설정의 `repoPaths`에서 레포(`owner/name`)의 로컬 경로를 찾는다. GitHub는 레포 이름의 대소문자를 가리지 않는다.
 * 철자가 같은 키를 먼저 쓰고 없을 때만 대소문자를 무시한다. 대소문자만 다른 키들이 서로 다른 경로를 가리키면
 * 어느 쪽인지 알 수 없어 못 찾은 것으로 본다
 */
export function findRepoPath(
  repoPaths: Readonly<Record<string, string>> | undefined,
  repo: string,
): string | undefined {
  if (!repoPaths) return undefined;
  // 레포 이름이 constructor 같으면 일반 인덱싱은 프로토타입 값을 돌려준다
  if (Object.hasOwn(repoPaths, repo)) return repoPaths[repo] || undefined;
  const wanted = repo.toLowerCase();
  const paths = new Set(
    Object.entries(repoPaths).flatMap(([key, path]) =>
      key.toLowerCase() === wanted ? [path] : [],
    ),
  );
  return paths.size === 1 ? [...paths][0] || undefined : undefined;
}
