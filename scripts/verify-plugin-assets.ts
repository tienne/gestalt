#!/usr/bin/env tsx
/**
 * Verify that dist/plugin matches plugin/ byte-for-byte.
 *
 * npm 설치 환경에서는 config.ts의 PACKAGE_ROOT가 dist/를 가리키므로
 * 런타임이 실제로 읽는 자산은 plugin/ 이 아니라 dist/plugin/ 이다.
 * postbuild의 `cp -r`는 삭제를 반영하지 않아서, plugin/ 에서 지운 스킬이
 * dist/plugin/ 에 남아 배포되면 아무도 모른 채 유령 스킬이 로드된다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

/** postbuild가 dist/plugin으로 복사하는 디렉토리와 동일하게 유지할 것 */
const ASSET_DIRS = [
  'agents',
  'role-agents',
  'review-agents',
  'personas',
  'research-sources',
  'skills',
  'scripts',
  '.codex-plugin',
] as const;

function collectFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1));
}

const report = (label: string, files: string[]) => {
  if (files.length === 0) return;
  console.error(`\n${label} (${files.length}건)`);
  for (const file of files.sort()) console.error(`  ${file}`);
};

/**
 * 플러그인 캐시에는 plugin/ 아래만 복사된다 — bin/ 도 node_modules 도 없다.
 * 그래서 스킬이 `pnpm tsx bin/gestalt.ts <하위명령>` 을 유일한 호출로 적어두면
 * 게슈탈트 레포 밖에서는 그 단계가 원리상 못 돈다. 어투 검사처럼 필수 게이트인
 * 자리가 그렇게 건너뛰어지면 막으려던 문장이 그대로 나간다.
 *
 * 스킬은 _shared/cli-launcher.md 를 읽고 `gestalt ...` 예시를 런처 호출로 바꾼다.
 * 스킬에 소스 실행용 pnpm 호출을 직접 적으면 그 변환을 거치지 않아서 막는다.
 * 에이전트는 공유 지침을 읽지 않고 자기 코드 블록을 실행하므로 맨 `gestalt`도 막는다.
 * 에이전트 명령에는 문서 위치를 기준으로 한 런처 경로를 직접 적어야 한다.
 * 판정 블록의 `--version`과 산문의 `... ` 표기는 통과시킨다.
 */
const HARDCODED_LAUNCHER = /pnpm tsx bin\/gestalt\.ts[ \t]+(?!--version|\.\.\.)/;

const launcherOffenders: string[] = [];
for (const dir of ASSET_DIRS) {
  const sourceRoot = resolve(ROOT, 'plugin', dir);
  for (const file of collectFiles(sourceRoot)) {
    if (!file.endsWith('.md')) continue;
    const lines = readFileSync(join(sourceRoot, file), 'utf8').split('\n');
    let fenced = false;
    lines.forEach((line, index) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      const agentCommand =
        fenced &&
        ['role-agents', 'review-agents', 'agents'].includes(dir) &&
        /^\s*gestalt [a-z]/.test(line);
      if (HARDCODED_LAUNCHER.test(line) || agentCommand)
        launcherOffenders.push(`${dir}/${file}:${index + 1}`);
    });
  }
}

if (launcherOffenders.length > 0) {
  console.error('플러그인 본문에 런처를 거치지 않는 직접 CLI 호출이 있습니다.');
  console.error('플러그인 캐시에는 bin/ 도 node_modules 도 없어 그 형태는 안 돕니다.');
  report('고칠 자리', launcherOffenders);
  console.error(
    '\n스킬 예시의 실행 형태와 에이전트 명령은 ' +
      'plugin/skills/_shared/cli-launcher.md 의 런처 지침을 참조하게 하세요.',
  );
  process.exit(1);
}

const missing: string[] = [];
const stale: string[] = [];
const differing: string[] = [];

for (const dir of ASSET_DIRS) {
  const sourceRoot = resolve(ROOT, 'plugin', dir);
  const distRoot = resolve(ROOT, 'dist', 'plugin', dir);

  if (!statSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`plugin/${dir} 가 없습니다. ASSET_DIRS와 postbuild 목록을 확인하세요.`);
    process.exit(1);
  }
  if (!existsSync(distRoot)) {
    console.error(`dist/plugin/${dir} 가 없습니다. \`pnpm build\` 를 먼저 실행하세요.`);
    process.exit(1);
  }

  const sourceFiles = collectFiles(sourceRoot);
  const distFiles = new Set(collectFiles(distRoot));

  for (const file of sourceFiles) {
    if (!distFiles.has(file)) {
      missing.push(`${dir}/${file}`);
      continue;
    }
    if (!readFileSync(join(sourceRoot, file)).equals(readFileSync(join(distRoot, file)))) {
      differing.push(`${dir}/${file}`);
    }
  }

  const sourceSet = new Set(sourceFiles);
  for (const file of distFiles) {
    if (!sourceSet.has(file)) stale.push(`${dir}/${file}`);
  }
}

if (missing.length > 0 || stale.length > 0 || differing.length > 0) {
  console.error('dist/plugin 이 plugin/ 과 일치하지 않습니다.');
  report('dist에 복사되지 않음', missing);
  report('dist에만 남아있음 (원본에서 삭제된 자산)', stale);
  report('내용이 다름', differing);
  console.error('\n`rm -rf dist/plugin && pnpm build` 로 다시 만들어주세요.');
  process.exit(1);
}

// 빌드본의 launcher는 packagePath()로 dist/plugin을 찾는다. 깊이가 바뀌면 파일은 있어도 경로가 안 풀려 워커 지시서가 조용히 예전 문구로 떨어진다.
// postbuild가 package.json을 dist에 복사했는데 launcher가 없으면 launcher 자리가 바뀐 것이다.
// 그때는 이 검사를 건너뛰지 않고 실패로 본다
const launcherPath = resolve(
  ROOT,
  'dist',
  'packages',
  'conductor',
  'src',
  'conductor',
  'launcher.js',
);
if (existsSync(resolve(ROOT, 'dist', 'package.json')) && !existsSync(launcherPath)) {
  console.error(`빌드본에 conductor launcher가 없습니다: ${launcherPath}`);
  process.exit(1);
}
if (existsSync(launcherPath)) {
  const { WORKER_DOCS } = (await import(pathToFileURL(launcherPath).href)) as {
    WORKER_DOCS: readonly { path: string; label: string }[];
  };
  for (const { path: doc, label } of WORKER_DOCS) {
    if (!existsSync(doc)) {
      console.error(`빌드본의 ${label} 문서 경로가 안 풀립니다: ${doc}`);
      process.exit(1);
    }
  }
}

const total = ASSET_DIRS.reduce(
  (sum, dir) => sum + collectFiles(resolve(ROOT, 'plugin', dir)).length,
  0,
);
console.log(`Verified ${total} plugin assets in dist/plugin (${ASSET_DIRS.join(', ')})`);
