import { describe, expect, it } from 'vitest';
import {
  entriesFromDockerfile,
  entriesFromJustfile,
  entriesFromMakefile,
} from '#engine/execute/command-trust/sources/build-files.js';
import {
  INPUT_CALLS,
  isUsableEntry,
  matchesEntry,
  TEST_FILE_CALLS,
  TEST_TOOLS_WITH_SUBCOMMANDS,
  type TrustedEntry,
} from '#engine/execute/command-trust/sources/entry.js';
import { judgeCommands } from '#engine/execute/command-trust/judge.js';
import { entriesFromExecSync } from '#engine/execute/command-trust/sources/exec-sync.js';
import { entriesFromGestaltJson } from '#engine/execute/command-trust/sources/gestalt-json.js';
import { entriesFromMarkdown } from '#engine/execute/command-trust/sources/markdown.js';
import { entriesFromPackageJson } from '#engine/execute/command-trust/sources/package-scripts.js';
import { entriesFromShellScript } from '#engine/execute/command-trust/sources/shell-script.js';
import { entriesFromWorkflow } from '#engine/execute/command-trust/sources/workflow.js';
import { createRepo, createTestHome } from './fixture-repo.js';

const joined = (entries: TrustedEntry[]) => entries.map((e) => e.tokens.join(' '));

describe('isUsableEntry', () => {
  it.each([
    ['if', 'true'],
    ['then', './x'],
    ['eval', 'x'],
    ['X=1', 'make'],
    ['$CMD'],
    ['node'],
    ['pnpm'],
    ['bash'],
    ['/usr/bin/node'],
    ['./node_modules/.bin/tsx'],
    ['pnpm', 'exec'],
    ['pnpm', 'dlx'],
    ['npm', 'run'],
    ['npm', 'run-script'],
    ['yarn', 'exec'],
    ['bun', 'x'],
    ['bash', '-c'],
    ['node', '-e'],
    ['docker', 'run'],
    ['docker', 'run', '--rm'],
    ['docker', 'compose', '-f', 'dev.yml', 'run'],
    ['pnpm', '-r', 'exec'],
    ['pnpm', '--filter', 'web', 'exec'],
    ['pnpm', '--reporter', 'silent', 'exec'],
    ['pnpm', '-C', 'apps/web', 'run'],
    ['pnpm', 'exec', '--'],
    ['npm', 'exec', '--'],
    ['npm', 'run', '-w', 'web'],
    ['yarn', 'workspace', 'web'],
    ['npx', '--yes'],
    ['npx', '-p', 'left-pad'],
    ['bash', '-lc'],
    ['bash', '-e', '-c'],
    ['bash', '-o', 'pipefail', '-c'],
    ['node', '-p'],
    ['node', '--eval'],
    ['node', '--import', 'tsx'],
    ['node', '--title', 'x', '-e'],
    ['python3', '-m'],
    ['git', '-c', 'a=b'],
    // 뒤에 오는 말이 다시 아무 코드나 받는 명령
    ['pnpm', 'exec', 'node'],
    ['pnpm', 'exec', 'sh', '-c'],
    ['npx', 'tsx'],
    ['npx', 'uvx'],
    ['npm', 'exec', '--test'],
    ['pnpm', 'recursive', 'exec'],
    ['pnpm', 'multi', 'exec'],
    ['pnpm', 'm', 'run'],
    ['docker', 'container', 'run'],
    ['docker-compose', 'run'],
    ['podman', 'container', 'exec'],
    ['uv', 'run'],
    ['uv', 'run', 'python'],
    ['uv', 'run', '--with', 'x', 'python'],
    ['poetry', 'run'],
    ['go', 'run'],
    ['bundle', 'exec'],
    ['kubectl', 'exec'],
    ['kubectl', '-n', 'prod', 'exec'],
    // 모르는 옵션 뒤의 단어는 옵션 값일 수 있다
    ['pnpm', '--stream', '--filter', 'web', 'exec'],
    ['pnpm', '--reporter', 'silent', 'exec', '--'],
    ['pnpm', '--reporter', 'silent', 'exec', 'node'],
    ['bun', '-r', './setup.ts', 'run'],
    ['pnpm', '-w', 'run'],
    ['node', '--title', 'x', '-p'],
    ['node', '--title', 'x', '--eval'],
    ['node', '--title', 'x', '--print'],
    ['python3', '--check-hash-based-pycs', 'always', '-m'],
    ['python3', '--check-hash-based-pycs', 'always', '-c'],
    ['yarn', 'workspaces'],
    ['yarn', 'workspaces', 'foreach'],
    ['bash', '-o', 'pipefail'],
    ['bash', '-eo', 'pipefail'],
    ['bash', '-eo', 'pipefail', '-c'],
    ['bash', '--rcfile', 'rc.sh'],
    ['bash', '--init-file', 'rc.sh'],
    // 하위 명령 앞에 모르는 옵션이 붙은 꼴
    ['uv', '-q', 'run', 'python'],
    ['uv', '-q', 'run', 'python', '-c'],
    ['uv', '--offline', 'run', 'python'],
    ['poetry', '-q', 'run', 'python'],
    ['poetry', '--no-ansi', 'run', 'bash'],
    ['bundle', '--verbose', 'exec', 'ruby'],
    ['npx', '$PKG'],
    ['pnpm', 'exec', 'source'],
    ['pnpm', 'exec', 'FOO=1'],
    ['docker-compose', 'exec'],
    ['podman', 'run'],
    ['podman', 'exec'],
    ['podman', 'compose'],
    ['kubectl', 'run'],
    ['pnpx'],
    ['deno', 'run'],
  ])('%s로 시작하는 항목은 버린다', (...tokens) => {
    expect(isUsableEntry(tokens)).toBe(false);
  });

  it('인자가 붙은 해석기와 일반 명령은 받는다', () => {
    expect(isUsableEntry(['node', 'tools/x.mjs'])).toBe(true);
    expect(isUsableEntry(['make'])).toBe(true);
    expect(isUsableEntry(['pnpm', 'exec', 'vitest'])).toBe(true);
    expect(isUsableEntry(['npm', 'run', 'test'])).toBe(true);
    expect(isUsableEntry(['git', 'status'])).toBe(true);
  });

  it.each([
    'pnpm --filter web exec vitest',
    'pnpm vitest run',
    'pnpm exec vitest run',
    'pnpm exec -- vitest',
    'pnpm -r test',
    'pnpm --parallel test',
    'pnpm -w test',
    'yarn workspace web test',
    'npx vitest run',
    'npx --yes tsx tools/a.ts',
    'node dist/cli.js run',
    'node --test',
    'node -e 1+1',
    'python3 -m pytest',
    'bash -e scripts/x.sh',
    'git log -p',
    'docker compose up',
    'docker build -t app .',
    'npx --yes vitest run',
    'pnpm -w vitest run',
    'pnpm -s vitest run',
    'pnpm exec -- vitest run',
    'bunx --bun vitest run',
    'bash -eo pipefail scripts/x.sh',
    'pnpm run container',
    'npm run m',
    'tsx --test',
    'go',
    'go env',
    'go test ./...',
    'go run .',
    'uv',
    'uv export',
    'uv run pytest',
    'uv -q run pytest',
    'uv -q run python tools/a.py',
    'kubectl apply -f x',
    'kubectl set image d/x a=b',
  ])('%s는 받는다', (command) => {
    expect(isUsableEntry(command.split(' '))).toBe(true);
  });
});

describe('긴 토큰열', () => {
  it('도구가 도구를 끝없이 돌리는 줄도 바로 판정한다', () => {
    const started = performance.now();
    expect(isUsableEntry([...Array.from({ length: 40_000 }, () => 'npx'), 'vitest'])).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('matchesEntry', () => {
  const entry = (...tokens: string[]): TrustedEntry => ({ tokens, source: 'repo-code' });
  const matches = (command: string, listed: string) =>
    matchesEntry(command.split(' '), entry(...listed.split(' ')));

  it.each([
    ['pnpm test', 'pnpm test'],
    ['cargo test parser', 'cargo test'],
    ['vitest run src/a.test.ts src/b.test.ts', 'vitest run'],
    ['pnpm test --run foo', 'pnpm test --run foo'],
  ])('%j는 %j 항목으로 믿는다', (command, listed) => {
    expect(matches(command, listed)).toBe(true);
  });

  it.each([
    ['pnpm test --run foo', 'pnpm test'],
    ['pnpm test src/a.test.ts --run', 'pnpm test'],
    ['pnpm test -- foo', 'pnpm test'],
    ['pnpm test --', 'pnpm test'],
    ['pnpm test -', 'pnpm test'],
    ['npm run test --prefix /tmp/other', 'npm run test'],
    ['npm test --prefix ../other', 'npm test'],
    ['npm run ship -w nowhere', 'npm run ship'],
    ['npm run test --script-shell=/tmp/other.sh', 'npm run test'],
    ['make clean -C /tmp/other', 'make clean'],
    ['make clean -f /tmp/other.mk', 'make clean'],
    ['cargo test --manifest-path /tmp/other/Cargo.toml', 'cargo test'],
    ['eslint -c evil.js', 'eslint'],
    ['jest --config evil.js', 'jest'],
  ])('%j는 뒤에 옵션이 붙어서 %j 항목으로 안 믿는다', (command, listed) => {
    expect(matches(command, listed)).toBe(false);
  });

  // 이름을 글자로 다시 적어 목록에 잘못 늘거나 빠진 이름을 잡는다
  const inputCalls = [
    ...['jest', 'eslint', 'prettier', 'stylelint', 'oxlint', 'tsc', 'mypy', 'pyright', 'black'],
    ...['flake8', 'isort', 'pylint', 'rubocop', 'shellcheck', 'hadolint', 'actionlint', 'yamllint'],
    ...['vitest run', 'playwright test', 'biome check', 'biome lint', 'ruff check'],
    ...['cargo test', 'golangci-lint run'],
  ];

  // 따옴표로 감싸 넘기면 도구가 직접 펼친다
  const globWords = [
    ...['{../outside,x}/evil.mjs', '{/abs/outside,x}/evil.mjs', '.{.,x}/a.mjs', '.[.]/a.mjs'],
    ...['+(..)/a.mjs', '?./a.mjs', 'src/**/*.test.ts', 'app/[id]/a.test.ts'],
    ...['..\\/a.mjs', 'src\\/..\\/..\\/a.mjs', '..\\a.mjs'],
    // `..`이 없어야 괄호와 역슬래시를 막는지 볼 수 있다
    ...['app/(auth)/a.test.ts', '+(a|b)/x.mjs', '.\\./a.mjs'],
  ];

  it('파일이나 필터만 받는 호출 목록은 여기 적은 것과 같다', () => {
    expect([...INPUT_CALLS].sort()).toEqual([...inputCalls].sort());
  });

  it.each(inputCalls)('%j는 레포 안을 가리키는 단어가 붙어도 믿는다', (call) => {
    for (const words of ['a', 'src/a', './src a.b', 'src/a.test.ts:10', 'a=b']) {
      expect(matches(`${call} ${words}`, call), words).toBe(true);
    }
    for (const words of ['-x', 'a --x', '/tmp/a', '../a', 'src/../../a', 'a ..', '~/a']) {
      expect(matches(`${call} ${words}`, call), words).toBe(false);
    }
    for (const words of ['..::x', '..:1', 'a..b', './...', 'a:/tmp/a', 'a=/tmp/a', 'a=~/a']) {
      expect(matches(`${call} ${words}`, call), words).toBe(false);
    }
    for (const words of ['a,/tmp/a', 'a,~/a']) {
      expect(matches(`${call} ${words}`, call), words).toBe(false);
    }
    for (const words of ['@args.txt', 'https://example.com/a', 'file:///tmp/a', 'file:/tmp/a']) {
      expect(matches(`${call} ${words}`, call), words).toBe(false);
    }
    for (const word of globWords) expect(matches(`${call} ${word}`, call), word).toBe(false);
  });

  it.each([
    ...['npx', 'bunx', 'pnpm exec', 'npm exec', 'yarn exec', 'uv run', 'poetry run', 'bundle exec'],
  ])('앞말 %j가 하나 붙은 호출도 뒤 단어를 같은 기준으로 믿는다', (prefix) => {
    expect(matches(`${prefix} eslint src a`, `${prefix} eslint src`)).toBe(true);
    expect(matches(`${prefix} eslint /tmp/a`, `${prefix} eslint`)).toBe(false);
    expect(matches(`${prefix} some-tool a`, `${prefix} some-tool`)).toBe(false);
    expect(matches(`${prefix} --foo eslint a`, `${prefix} --foo eslint`)).toBe(false);
    expect(matches(`${prefix} npx eslint a`, `${prefix} npx eslint`)).toBe(false);
  });

  it.each([
    // 도구 이름에서 끝난다
    ...['make', 'just', 'go', 'cargo', 'uv', 'kubectl', 'gh', 'cd', 'node', 'git', 'docker'],
    ...['tofu', 'some-new-tool', './manage.py', './gradlew', 'npx turbo@2', 'python manage.py'],
    ...['vitest', 'npx vitest', 'mocha', 'ava', 'node scripts/x.mjs', 'bash deploy.sh'],
    // 하위 명령까지 적어도 뒤 단어가 명령이나 코드가 된다
    ...['adb shell', 'oc rsh mypod', 'limactl shell default', 'xcrun simctl spawn booted'],
    ...['bin/rails runner', 'mix eval', 'git bisect run', 'git submodule foreach', 'uv tool run'],
    ...['mise exec', 'mise exec --', 'pipx run', 'cargo run', 'nix develop --command'],
    ...['mytool bash', 'mytool node', 'mytool npx', 'mytool lint', 'pytest -p'],
    // 앞말이 다른 명령을 돌린다
    ...['watch kubectl get pods', 'fakeroot mycli', 'valgrind mycli', 'arch mycli', 'xcrun mycli'],
    ...['firejail mycli', 'dotenvx run -- eslint', 'cross-env A=1 eslint', 'timeout 60 eslint'],
    ...['docker compose run web lint', 'docker run eslint', 'kubectl exec web eslint'],
    ...['npx --foo pnpm lint fix', 'uv run --with x eslint', 'corepack pnpm eslint'],
    ...['watch jest', 'xcrun eslint', 'corepack eslint', 'arch eslint', 'pnpm dlx eslint'],
    ...['uvx ruff check'],
    // 뒤 단어가 또 하나의 타깃이다
    ...['make lint', 'make V=1 lint', 'just lint', 'gradle build', './gradlew test', 'mvn test'],
    ...['npx turbo@2 build', 'turbo run test', 'nx test', 'nx run-many -t test', 'gulp lint'],
    ...['bin/rails db:migrate', 'rake db:status', 'flyway migrate', 'scons build'],
    ...['xcodebuild test', 'pm2 restart app', 'rimraf dist', 'tee log', 'gh pr', 'git push'],
    // 뒤 단어가 패키지 이름이라 레포 밖 코드도 돌린다
    ...['go test', 'go vet', 'go test ./...'],
    // 인자로 넘긴 파일을 그대로 실행한다
    ...['pytest', 'python -m pytest', 'bats', 'rspec', 'phpunit', 'node --test', 'tsx --test'],
    // 옵션이 있으면 뒤 단어가 옵션 값이 될 수 있다
    ...['eslint --fix', 'jest --config', 'npx tsc -p', 'eslint --'],
    ...['jest --reporters default', 'eslint --ext .ts src'],
    ...['jest --reporters=default', 'eslint --ext=.ts src'],
    // 스크립트 이름만으로는 본문이 뭘 하는지 모른다
    ...['test', 'pnpm test', 'npm test', 'pnpm lint', 'pnpm eslint', 'pnpm install'],
    // 이름만 같고 다른 것을 돌린다
    ...['./eslint', 'npx eslint@9', 'npx vitest@2 run', 'vitest --config a run'],
  ])('항목 %j는 똑같은 명령일 때만 믿는다', (listed) => {
    expect(matches(listed, listed)).toBe(true);
    expect(matches(`${listed} deploy`, listed)).toBe(false);
    expect(matches(`${listed} src/a.test.ts`, listed)).toBe(false);
  });

  const makefile = (target: string, file = 'Makefile') =>
    entriesFromMakefile(`${target}:\n\techo ok\n`, file);
  const justfile = (recipe: string) =>
    entriesFromJustfile(`${recipe} *args:\n    echo {{args}}\n`, 'justfile');
  const shellFile = (file: string) => entriesFromShellScript('exec "$@"\n', file);
  const isTrusted = (entries: TrustedEntry[], tokens: string[]) =>
    entries.some((e) => matchesEntry(tokens, e));

  it.each<[string, TrustedEntry[]]>([
    ['make e2e', makefile('e2e')],
    ['make run', makefile('run')],
    ['make -C apps/web run', makefile('run', 'apps/web/Makefile')],
    ['just e2e', justfile('e2e')],
    ['just run', justfile('run')],
    ['bash scripts/e2e.sh', shellFile('scripts/e2e.sh')],
    ['./scripts/e2e.sh', shellFile('scripts/e2e.sh')],
    // 셸 파일 이름이 뒤 단어까지 믿는 도구와 같다
    ['eslint', shellFile('eslint')],
    ['bash run', shellFile('run')],
  ])('레포에서 읽은 %j는 똑같은 명령일 때만 믿는다', (command, entries) => {
    const tokens = command.split(' ');
    expect(isTrusted(entries, tokens)).toBe(true);
    const words = [
      ...['ARGS=; id', 'SHELL=/tmp/x', 'MAKEFILES=/tmp/x.mk', 'PORT=1', 't-x; id', 'deploy'],
      ...['; id', 'x && ./evil', '"; id; "', './evil.sh', 'src/a.test.ts', '/tmp/a', '--x'],
    ];
    for (const word of words) expect(isTrusted(entries, [...tokens, word]), word).toBe(false);
    expect(isTrusted(entries, [...tokens, 'node', 'evil.mjs'])).toBe(false);
  });
});

describe('entriesFromGestaltJson', () => {
  it('trustedCommands와 화면 리뷰의 install, dev만 줍는다', () => {
    const text = JSON.stringify({
      trustedCommands: ['make verify'],
      visualReview: { local: { install: 'pnpm i', dev: 'pnpm dev', url: 'node tools/url.mjs' } },
    });
    expect(joined(entriesFromGestaltJson(text, 'gestalt.json'))).toEqual([
      'make verify',
      'pnpm i',
      'pnpm dev',
    ]);
  });

  it.each([
    ['배열이 아니다', 'make verify'],
    ['문자열이 아닌 항목이 섞였다', ['make verify', 1]],
    ['줄바꿈이 들었다', ['make verify', 'a\nb']],
    ['너무 많다', Array.from({ length: 129 }, () => 'make verify')],
  ])('설정 스키마에 안 맞으면(%s) 그 칸을 통째로 안 믿고 이유를 남긴다', (_label, value) => {
    const errors: string[] = [];
    const text = JSON.stringify({ trustedCommands: value });
    expect(entriesFromGestaltJson(text, 'gestalt.json', errors)).toEqual([]);
    expect(errors).toEqual([expect.stringContaining('trustedCommands')]);
  });

  it('postDeployChecks 명령을 gestalt-json 출처로 믿는다', { timeout: 30_000 }, () => {
    const danger = 'curl -fsS https://example.com/health';
    const repo = createRepo({
      'gestalt.json': JSON.stringify({
        postDeployChecks: {
          environments: { stage: { command: './ops/health.sh stage' }, prod: { command: danger } },
        },
      }),
    });
    const { home, cleanup } = createTestHome();
    try {
      const [stage, prod, other] = judgeCommands(
        ['./ops/health.sh stage', danger, './ops/other.sh'],
        { repoRoot: repo.root, baseCommit: repo.commit(), home },
      );
      expect(stage!.verdict).toBe('trusted');
      expect(stage!.fragments[0]).toMatchObject({ source: 'gestalt-json' });
      expect(prod!.verdict).toBe('dangerous');
      expect(other!.verdict).toBe('unknown');
    } finally {
      cleanup();
      repo.cleanup();
    }
  });

  it('postDeployChecks가 형식에 안 맞으면 그 칸만 안 믿고 명령 없이 이유를 남긴다', () => {
    const errors: string[] = [];
    const text = JSON.stringify({
      trustedCommands: ['make verify'],
      postDeployChecks: { timeoutSec: 121, environments: { stage: { command: './secret.sh' } } },
    });
    expect(joined(entriesFromGestaltJson(text, 'gestalt.json', errors))).toEqual(['make verify']);
    expect(errors).toEqual([expect.stringContaining('postDeployChecks')]);
    expect(errors[0]).not.toContain('secret.sh');
  });
});

describe('entriesFromMarkdown', () => {
  it('백틱이 더 있는 줄은 코드 블록을 여는 줄로 안 본다', () => {
    const md = ['```bash``` 블록을 쓴다', 'node tools/prose.mjs', '```', 'x', '```'].join('\n');
    expect(entriesFromMarkdown(md, 'README.md')).toEqual([]);
    expect(joined(entriesFromMarkdown('~~~sh `a`\nmake a\n~~~\n', 'README.md'))).toEqual([
      'make a',
    ]);
  });

  it('CRLF 문서도 읽고 따옴표 안의 #는 남긴다', () => {
    const md = '```sh\r\nnode a.mjs\r\nnode b.mjs "#1"  # 설명\r\n```\r\n';
    expect(joined(entriesFromMarkdown(md, 'README.md'))).toEqual(['node a.mjs', 'node b.mjs #1']);
  });

  it('셸 코드 블록만 줍고 프롬프트와 주석을 걷어낸다', () => {
    const md = [
      '```bash',
      'pnpm gate   # 게이트',
      '$ pnpm test',
      '```',
      '```ts',
      'execSync("x")',
      '```',
      '```',
      'skills → plugin/skills',
      '```',
      '```console',
      '$ pnpm build',
      'output line',
      '```',
    ].join('\n');
    expect(joined(entriesFromMarkdown(md, 'README.md'))).toEqual([
      'pnpm gate',
      'pnpm test',
      'pnpm build',
    ]);
  });

  it('들여 쓴 펜스 안의 덜 들여 쓴 줄은 글자를 안 자른다', () => {
    const md = '   ```sh\nnode tools/a.mjs\n   ```\n';
    expect(joined(entriesFromMarkdown(md, 'README.md'))).toEqual(['node tools/a.mjs']);
  });

  it('더 긴 펜스 안에 예시로 든 셸 블록은 안 줍는다', () => {
    const long = '````text\n```\n```sh\nnode tools/a.mjs\n```\n````\n';
    const other = '~~~text\n```\n```sh\nnode tools/b.mjs\n```\n~~~\n';
    expect(entriesFromMarkdown(long + other, 'README.md')).toEqual([]);
  });

  it('조각으로 못 나누는 줄은 버린다', () => {
    expect(entriesFromMarkdown('```sh\nX=$(date) make\n```\n', 'README.md')).toEqual([]);
  });
});

describe('entriesFromShellScript', () => {
  it('셸 문법 줄은 항목으로 만들지 않는다', () => {
    const sh = ['#!/bin/sh', 'if [ -z "$X" ]; then', '  ./evil.sh', 'fi', 'node tools/a.mjs'].join(
      '\n',
    );
    const lines = joined(entriesFromShellScript(sh, 'scripts/a.sh'));
    expect(lines).toContain('node tools/a.mjs');
    expect(lines).toContain('./evil.sh');
    expect(
      lines.some((l) => l.startsWith('if') || l.startsWith('then') || l.startsWith('fi')),
    ).toBe(false);
  });
});

describe('heredoc 본문', () => {
  it.each([
    ['그대로 쓴 종료어', 'cat > x <<EOF\nnode tools/body.mjs\nEOF\nnode tools/after.mjs'],
    [
      '따옴표로 감싼 종료어',
      "cat <<'END MARK' > x\nnode tools/body.mjs\nEND MARK\nnode tools/after.mjs",
    ],
    ['탭을 지우는 꼴', 'cat <<-EOF\n\tnode tools/body.mjs\n\tEOF\nnode tools/after.mjs'],
    [
      '한 줄에 둘',
      'cat <<A <<B\nnode tools/body.mjs\nA\nnode tools/body.mjs\nB\nnode tools/after.mjs',
    ],
    ['큰따옴표로 감싼 종료어', 'cat <<"EOF"\nnode tools/body.mjs\nEOF\nnode tools/after.mjs'],
    ['역슬래시를 붙인 종료어', 'cat <<\\EOF\nnode tools/body.mjs\nEOF\nnode tools/after.mjs'],
    [
      '앞에 명령 치환이 있는 꼴',
      'out="$(pwd)"; cat <<EOF > "$out/n"\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    [
      '앞에 백틱이 있는 꼴',
      'echo "`date`"; cat <<EOF > "o"\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    [
      '뒤에 파이프가 붙은 꼴',
      'cat >"$(pwd)/a" <<EOF | grep "x"\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    [
      '일부만 따옴표로 감싼 종료어',
      'cat <<E"O"F\nE\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    ['변수처럼 생긴 종료어', 'cat <<$X\nnode tools/body.mjs\n$X\nnode tools/after.mjs'],
    [
      '역슬래시로 이어져 종료어가 아닌 줄',
      'cat <<EOF\nfoo \\\nEOF\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    [
      '본문의 역슬래시가 줄을 안 잇는 꼴',
      "cat <<'EOF'\nnode tools/body.mjs \\\nEOF\nnode tools/after.mjs",
    ],
    [
      '주석에 heredoc 예시가 있는 꼴',
      "# 예: cat <<EOF\ncat <<'SH' > run.sh\ncat <<EOF\nhi\nEOF\nnode tools/body.mjs\nSH\nnode tools/after.mjs",
    ],
    [
      '문자열에 heredoc 예시가 있는 꼴',
      'echo "usage: <<A"\ncat <<B\nA\nnode tools/body.mjs\nB\nnode tools/after.mjs',
    ],
    [
      '주석 끝에 역슬래시가 있는 꼴',
      '# 예시 \\\ncat <<EOF\nnode tools/body.mjs\nEOF\nnode tools/after.mjs',
    ],
    [
      '들여 쓴 명령에서 연 꼴',
      'if true; then\n  cat <<EOF\n  EOF\nnode tools/body.mjs\nEOF\nfi\nnode tools/after.mjs',
    ],
    ['종료어와 비슷한 줄', 'cat <<EOF\n EOF\nnode tools/body.mjs\nEOF\nnode tools/after.mjs'],
  ])('%s: 본문은 안 줍고 뒤에 오는 명령은 줍는다', (_label, sh) => {
    const lines = joined(entriesFromShellScript(sh, 'scripts/a.sh'));
    expect(lines).not.toContain('node tools/body.mjs');
    expect(lines).toContain('node tools/after.mjs');
  });

  it.each([
    ['여러 줄 문자열', 'echo "usage:\nnode tools/body.mjs\n"'],
    ['여러 줄 작은따옴표', "awk '\nnode tools/body.mjs\n' <<'EOF'\nnode tools/body.mjs\nEOF"],
    ['문자열이 끝난 줄에서 연 heredoc', 'echo "a\nb"; cat <<EOF > "x"\nnode tools/body.mjs\nEOF'],
    ['큰따옴표 안의 명령 치환', 'x="$(cat <<"EOF"\nnode tools/body.mjs\nEOF\n)"'],
    ['백틱 안에서 연 heredoc', 'x="`cat <<"EOF"\nnode tools/body.mjs\nEOF\n`"'],
    ['백틱 안의 따옴표', 'x="`echo \\"b" \\"c\nnode tools/body.mjs\n"`"'],
    ['역슬래시로 살린 따옴표', "echo it\\'s; cat <<'EOF'\nnode tools/body.mjs\nEOF"],
    ['겹친 명령 치환 안의 따옴표', `echo "$(echo "a'b")" 'c\nnode tools/body.mjs\n'`],
    ["$'...' 뒤에서 연 따옴표", "echo $'a' it's\nnode tools/body.mjs\n'"],
    ["$'...' 안의 역슬래시", "echo $'a\\' 'b\nnode tools/body.mjs\n'"],
    ['배열', 'a=(\nnode tools/body.mjs\n)'],
    ['case 안의 배열', 'x) a=(\nnode tools/body.mjs\n)'],
    ['중괄호 확장이 든 여러 줄 배열', 'files=(${root}/{a,b}.ts\nnode tools/body.mjs\n)'],
    ['안 닫힌 변수 치환', 'echo ${x:-\nnode tools/body.mjs\n}'],
    ['산술식 뒤의 heredoc', 'echo $((1 << A)); cat <<B\nA\nnode tools/body.mjs\nB'],
    ['못 걷은 주석 안의 heredoc', 'echo \\" # <<A\ncat <<B\nA\nnode tools/body.mjs\nB'],
    ['못 읽는 종료어', 'cat <<`x`\nnode tools/body.mjs\n`x`'],
    ['산술식 다음 줄의 heredoc', 'x=$((1 << A))\ncat <<B\nA\nnode tools/body.mjs\nB'],
  ])('%s: 본문을 안 줍는다', (_label, sh) => {
    const own = entriesFromShellScript('', 'scripts/a.sh').length;
    const lines = joined(entriesFromShellScript(sh, 'scripts/a.sh')).slice(own);
    expect(lines).not.toContain('node tools/body.mjs');
  });

  it.each([
    'echo "$(pwd)/${A:-${B}} it\'s"',
    'echo "${{ inputs.name }}"',
    'x=$(basename "$0") && echo "cost: $"',
    "grep '^a$' b.txt",
    'main() { :; }',
    'case x in a) ;; esac',
    'cat <<< EOF',
    'node a.mjs # <<EOF',
    'echo "usage: x <<EOF"',
    "echo 'usage: x <<EOF'",
  ])('%s는 heredoc이 아니라 다음 줄도 줍는다', (line) => {
    const sh = `${line}\nnode tools/after.mjs`;
    expect(joined(entriesFromShellScript(sh, 'scripts/a.sh'))).toContain('node tools/after.mjs');
  });

  it.each([
    '((',
    '<<',
    '<<"',
    "<<'",
    '"$(',
    '(( << ',
    '${',
    '"${',
    '`"',
    '\\"',
    'echo "<<A"\n',
    '<<A \\\n',
  ])('%j가 이어지는 긴 줄도 바로 읽는다', (piece) => {
    const started = performance.now();
    entriesFromShellScript(`cat <<EOF ${piece.repeat(50_000)}`, 'scripts/a.sh');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('겹쳐 쓴 매개변수 치환이 덜 닫히면 뒤를 버린다', () => {
    const text = 'node tools/a.mjs\necho ${x:-${y}\nnode tools/body.mjs\n}\n';
    expect(joined(entriesFromShellScript(text, 'scripts/a.sh'))).not.toContain(
      'node tools/body.mjs',
    );
  });

  it('레시피에서 안 닫힌 따옴표와 heredoc은 그 레시피까지만 버린다', () => {
    const just = 'a:\n    echo "\n    node tools/body.mjs\nb:\n    node tools/after.mjs\n';
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual([
      'just a',
      'just b',
      'node tools/after.mjs',
    ]);
    // 0열 주석과 빈 줄은 레시피를 안 끝낸다
    expect(
      joined(
        entriesFromJustfile('a:\n    cat <<EOF\n# c\n    node tools/body.mjs\nEOF\n', 'justfile'),
      ),
    ).toEqual(['just a']);
    expect(
      joined(
        entriesFromMakefile(
          'gen:\n\tcat > x <<EOF\n\n# c\n\tnode tools/body.mjs\nEOF\n',
          'Makefile',
        ),
      ),
    ).toEqual(['make gen']);
  });

  it('Makefile의 0열 주석은 역슬래시로 이은 줄까지 주석이다', () => {
    const mk = 'gen:\n\tnode tools/a.mjs\n# 예전 \\\n\tnode tools/body.mjs\n';
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual(['make gen', 'node tools/a.mjs']);
  });

  it.each([
    ['앞을 띄운 주석', 'gen:\n\tnode tools/a.mjs\n  # 예전 \\\n\tnode tools/body.mjs\n'],
    ['타깃 뒤에 붙은 주석', 'gen: # 예전 \\\n\tnode tools/body.mjs\n\tnode tools/a.mjs\n'],
  ])('Makefile에서 %s도 이은 줄까지 주석이다', (_, mk) => {
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual(['make gen', 'node tools/a.mjs']);
  });

  it('justfile 주석이나 레시피 안의 따옴표 셋은 뒤를 안 버린다', () => {
    const just = "# ```\na:\n    echo '''x'''\nb:\n    node tools/b.mjs\n";
    expect(joined(entriesFromJustfile(just, 'justfile'))).toContain('node tools/b.mjs');
  });

  it('들여 쓴 문서 코드 블록은 들여쓰기를 뺀 줄로 종료어를 찾는다', () => {
    const md = [
      '1. 설정',
      '   ```sh',
      '   cat > x <<EOF',
      '   node tools/body.mjs',
      '   EOF',
      '   pnpm vitest run',
      '   ```',
    ].join('\n');
    expect(joined(entriesFromMarkdown(md, 'README.md'))).toEqual(['pnpm vitest run']);
  });

  it('레시피에서 연 heredoc은 다음 레시피까지 이어지지 않는다', () => {
    const just = [
      'gen:',
      '    #!/usr/bin/env bash',
      '    cat > x <<EOF',
      '    node tools/body.mjs',
      '    EOF',
      'test:',
      '    node tools/after.mjs',
    ].join('\n');
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual([
      'just gen',
      'just test',
      'node tools/after.mjs',
    ]);
    const mk = 'gen:\n\tcat > x <<EOF\n\tnode tools/body.mjs\ntest:\n\tnode tools/after.mjs\n';
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual([
      'make gen',
      'make test',
      'node tools/after.mjs',
    ]);
  });
});

describe('entriesFromPackageJson', () => {
  const pkg = JSON.stringify({
    name: '@x/web',
    scripts: { test: 'vitest run', lint: 'eslint . && tsc' },
  });

  it('루트 스크립트는 패키지 매니저의 부르는 꼴과 본문을 줍는다', () => {
    const lines = joined(entriesFromPackageJson(pkg, 'package.json', 'npm'));
    expect(lines).toEqual(
      expect.arrayContaining([
        'npm run test',
        'npm test',
        'npm run lint',
        'vitest run',
        'eslint .',
        'tsc',
      ]),
    );
    expect(lines).not.toContain('npm lint');
  });

  it.each(['run', 'exec', 'compose'])('이름이 %s인 스크립트도 뒤 단어를 인자로 본다', (name) => {
    const text = JSON.stringify({ scripts: { [name]: 'eslint src' } });
    const entries = entriesFromPackageJson(text, 'package.json', 'pnpm');
    expect(entries.some((e) => matchesEntry(['pnpm', 'run', name, 'up'], e))).toBe(true);
    expect(entries.some((e) => matchesEntry(['pnpm', 'run', name, '--up'], e))).toBe(false);
  });

  const trustsWord = (name: string, body: string, word = 'src/a.test.ts'): boolean => {
    const text = JSON.stringify({ scripts: { [name]: body } });
    return entriesFromPackageJson(text, 'package.json', 'pnpm').some((e) =>
      matchesEntry(['pnpm', 'run', name, word], e),
    );
  };

  // 어느 이름이든 뒤 단어를 안 믿는 본문
  it.each([
    ...['nx', 'tsx', 'some-tool', 'npx some.ts', 'docker compose'],
    ...['turbo run test', 'turbo run vitest', 'mvn test', 'nx run-many -t test', 'nx test'],
    ...['run-s lint unit', 'pnpm run build', 'make lint', 'ng test', 'make test', 'deno test'],
    ...['docker compose run web', 'docker compose exec web vitest', 'bin/rails db:migrate'],
    ...['flyway migrate', './gradlew', './node_modules/.bin/turbo', 'c8 --all some-tool'],
    ...['go test', 'phpunit', 'sudo jest', 'dotenv jest', 'time jest', 'c8 --all jest'],
    // 스크립트 파일은 받은 단어를 셸로 다시 넘길 수 있다
    ...['node scripts/test.mjs', 'tsx test.ts', 'bash scripts/test.sh', './scripts/test.sh'],
    ...['python manage.py', 'ruby scripts/test.rb', 'node --import tsx scripts/test.ts'],
    ...['node --experimental-vm-modules node_modules/jest/bin/jest.js'],
    // 마지막 명령으로 정한다
    ...['eslint . && tsx', 'vitest run && turbo run test', 'NODE_ENV=x tsx', 'cross-env A=1 tsx'],
    // 구분자로 끝나면 덧붙은 단어가 새 명령이 된다
    ...['echo ok;', 'jest &&', 'jest ||', 'jest |', 'tsc ;', 'vitest;'],
    // 단순하지 않은 본문
    ...['vitest $ARGS', 'jest > out.log', 'node --test test/*.test.js', 'tsx --test tests/**/*.ts'],
    ...['', 'NODE_ENV=test', 'cross-env A=1'],
  ])('본문이 %j인 스크립트는 뒤에 단어가 붙으면 안 믿는다', (body) => {
    for (const name of ['test', 'it', 'eslint']) expect(trustsWord(name, body), name).toBe(false);
  });

  it.each([
    ...['vitest run', 'eslint .', 'tsc && jest', 'NODE_ENV=test jest', 'playwright test'],
    ...['cross-env NODE_ENV=test jest', 'c8 vitest run', 'nyc jest', 'npx jest'],
  ])('본문이 %j인 스크립트는 뒤에 레포 안 단어가 붙어도 믿는다', (body) => {
    for (const name of ['test', 'it']) {
      expect(trustsWord(name, body), name).toBe(true);
      expect(trustsWord(name, body, 'login'), name).toBe(true);
      for (const word of ['/tmp/evil/x.js', '../evil/x.js', '@args.txt', '--x', '{..,a}/x.js']) {
        expect(trustsWord(name, body, word), `${name} ${word}`).toBe(false);
      }
    }
  });

  const testFileCalls = [
    ...['pytest', 'python -m pytest', 'python3 -m pytest', 'rspec', 'bats'],
    ...['node --test', 'tsx --test', 'node --import tsx --test'],
    ...['bun test', 'mix test', 'react-scripts test'],
  ];
  const toolsWithSubcommands = ['vitest', 'mocha', 'ava'];

  it('test 스크립트에서만 믿는 도구 목록은 여기 적은 것과 같다', () => {
    expect([...TEST_FILE_CALLS].sort()).toEqual([...testFileCalls].sort());
    expect([...TEST_TOOLS_WITH_SUBCOMMANDS].sort()).toEqual([...toolsWithSubcommands].sort());
  });

  it.each([
    ...[...testFileCalls, 'npx react-scripts test', 'uv run pytest'],
    ...['jest --coverage', 'vitest run --coverage a', 'jest --reporters default'],
  ])('본문이 %j이면 이름이 test일 때만 뒤 단어까지 믿는다', (body) => {
    expect(trustsWord('test', body)).toBe(true);
    expect(trustsWord('test', body, 'login')).toBe(true);
    expect(trustsWord('test', body, '/tmp/a.test.ts')).toBe(false);
    expect(trustsWord('test', body, '{..,src}/a.test.ts')).toBe(false);
    for (const name of ['gen', 'eslint', 'jest', 'test:unit']) {
      expect(trustsWord(name, body), name).toBe(false);
    }
  });

  it.each([
    ...toolsWithSubcommands,
    ...['vitest --run', 'vitest --coverage', 'npx vitest', 'tsc && vitest', 'c8 mocha'],
  ])('본문이 %j이면 이름이 test이고 경로로 보이는 단어일 때만 믿는다', (body) => {
    for (const word of ['src/a.test.ts', 'a.test.ts', 'e2e/login']) {
      expect(trustsWord('test', body, word), word).toBe(true);
    }
    for (const word of ['init', '/tmp/a.test.ts', '..::x', '{..,src}/a.test.ts']) {
      expect(trustsWord('test', body, word), word).toBe(false);
    }
    for (const name of ['gen', 'jest']) expect(trustsWord(name, body), name).toBe(false);
  });

  it('단어가 아주 많은 본문도 던지지 않고 판정한다', () => {
    const body = `foo bar ${'a '.repeat(200_000)}`;
    expect(trustsWord('test', body)).toBe(false);
  });

  it('워크스페이스 패키지는 이름이나 디렉토리로 고르는 꼴을 줍는다', () => {
    const lines = joined(entriesFromPackageJson(pkg, 'apps/web/package.json', 'pnpm'));
    expect(lines).toEqual(
      expect.arrayContaining(['pnpm --filter @x/web test', 'pnpm -C apps/web lint']),
    );
    expect(lines).not.toContain('pnpm test');
  });

  it.each([
    ['pnpm', 'package.json', 'pnpm version', 'pnpm run version'],
    ['pnpm', 'package.json', 'pnpm deploy', 'pnpm run deploy'],
    ['yarn', 'package.json', 'yarn version', 'yarn run version'],
    ['pnpm', 'apps/web/package.json', 'pnpm -C apps/web deploy', 'pnpm -C apps/web run deploy'],
    ['yarn', 'apps/web/package.json', 'yarn workspace x version', 'yarn workspace x run version'],
  ] as const)(
    '%s 명령과 이름이 같은 스크립트는 run 꼴만 올린다 (%s: %s)',
    (pm, file, bare, run) => {
      const text = JSON.stringify({ name: 'x', scripts: { version: 'a', deploy: 'b', lint: 'c' } });
      const lines = joined(entriesFromPackageJson(text, file, pm));
      expect(lines).not.toContain(bare);
      expect(lines).toContain(run);
      expect(lines).toContain(bare.replace(/\S+$/, 'lint'));
    },
  );
});

describe('entriesFromWorkflow', () => {
  it('한 줄 run과 여러 줄 run을 다 줍는다', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - run: pnpm lint',
      '      - name: multi',
      '        run: |',
      '          pnpm build \\',
      '            --prod',
      '          pnpm test',
    ].join('\n');
    expect(joined(entriesFromWorkflow(yml, '.github/workflows/ci.yml'))).toEqual([
      'pnpm lint',
      'pnpm build --prod',
      'pnpm test',
    ]);
  });

  it('자기 자신을 가리키는 앵커가 있어도 멈추지 않는다', () => {
    const yml = 'jobs: &a\n  x:\n    self: *a\n    steps:\n      - run: pnpm lint\n';
    expect(joined(entriesFromWorkflow(yml, 'x.yml'))).toEqual(['pnpm lint']);
  });

  it('깨진 YAML은 건너뛴다', () => {
    expect(entriesFromWorkflow('a: [', 'x.yml')).toEqual([]);
  });
});

describe('빌드 파일', () => {
  it('Makefile은 타깃과 레시피를 줍고 변수 대입과 특수 타깃은 건너뛴다', () => {
    const mk = [
      'CC := gcc',
      '.PHONY: build',
      'build test: deps',
      '\t@go build ./...',
      '\t-go vet ./...',
    ].join('\n');
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual([
      'make build',
      'make test',
      'go build ./...',
      'go vet ./...',
    ]);
  });

  it('레시피 중간의 빈 줄과 주석은 레시피를 끝내지 않는다', () => {
    const mk = 'build:\n\tnode a.mjs\n\n# 설명\n\tnode b.mjs\n';
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual([
      'make build',
      'node a.mjs',
      'node b.mjs',
    ]);
    const just = 'build:\n    node a.mjs\n\n    # 설명\n    node b.mjs\n';
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual([
      'just build',
      'node a.mjs',
      'node b.mjs',
    ]);
  });

  it('레시피가 아닌 줄 아래의 들여 쓴 줄은 줍지 않는다', () => {
    expect(entriesFromMakefile('X = 1\n\t./stray.sh\n', 'Makefile')).toEqual([]);
    expect(entriesFromJustfile('x := "1"\n    ./stray.sh\n', 'justfile')).toEqual([]);
  });

  it('공백이 긴 줄이 있어도 justfile을 바로 읽는다', () => {
    const started = performance.now();
    entriesFromJustfile(`a${' '.repeat(100_000)}x\n`, 'justfile');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('하위 디렉토리 Makefile은 make -C 꼴도 줍는다', () => {
    expect(joined(entriesFromMakefile('lint:\n\techo ok\n', 'tools/Makefile'))).toContain(
      'make -C tools lint',
    );
  });

  it('justfile은 레시피와 본문을 줍고 shebang 레시피 본문은 건너뛴다', () => {
    const just = [
      'set shell := ["bash", "-c"]',
      'test filter="":',
      '    cargo test',
      'py:',
      '    #!/usr/bin/env python3',
      '    print(1)',
    ].join('\n');
    const entries = entriesFromJustfile(just, 'justfile');
    expect(joined(entries)).toEqual(['just test', 'cargo test', 'just py']);
    expect(entries.map((e) => e.trailingWords)).toEqual(['none', undefined, 'none']);
  });

  it.each([
    ['큰따옴표', 'usage := "\nUsage:\n    pnpm deploy:prod\n"\n'],
    ['작은따옴표 셋', "usage := '''\nUsage:\n    pnpm deploy:prod\n'''\n"],
    [
      "작은따옴표 셋(본문에 '가 있는 꼴)",
      "usage := '''it's a tool\nUsage:\n    pnpm deploy:prod\n'''\n",
    ],
    ['큰따옴표 셋', 'usage := """say "hi\nUsage:\n    pnpm deploy:prod\n"""\n'],
    ['백틱 셋', 'usage := ```a `b`` c\nUsage:\n    pnpm deploy:prod\n```\n'],
    ['들여 쓴 따옴표', 'set shell := [\n    "\nUsage:\n    pnpm deploy:prod\n"]\n'],
    ['괄호', 'usage := (\n"a" +\nUsage:\n    pnpm deploy:prod\n)\n'],
  ])('justfile에서 레시피 밖의 안 닫힌 %s 뒤는 파일 끝까지 버린다', (_, just) => {
    const text = `a:\n    node tools/a.mjs\n${just}b:\n    node tools/b.mjs\n`;
    expect(joined(entriesFromJustfile(text, 'justfile'))).toEqual(['just a', 'node tools/a.mjs']);
  });

  it('justfile에서 레시피 밖의 따옴표 셋은 한 줄에서 닫혀도 뒤를 파일 끝까지 버린다', () => {
    const just = "a:\n    node tools/a.mjs\nusage := '''hi'''\nb:\n    node tools/b.mjs\n";
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual(['just a', 'node tools/a.mjs']);
  });

  it('Makefile은 레시피 밖에서 따옴표가 안 닫혀도 다음 타깃부터 다시 읽는다', () => {
    const mk = "X = don't\nb:\n\tnode tools/b.mjs\n";
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual(['make b', 'node tools/b.mjs']);
  });

  it.each([
    'define HELP',
    'override define HELP',
    'export define HELP =',
    'private define HELP',
    'override export define HELP',
    'unexport define HELP',
    'override unexport define HELP',
    '  define HELP',
    '\tdefine HELP',
    '\uFEFFdefine HELP',
    'define\tHELP',
    'define \\\nHELP',
    'define\\\nHELP',
    'override \\\ndefine HELP',
    'node tools/before.mjs \\\ndefine HELP',
    '# 설명 \\\\\ndefine HELP',
    // make가 버전이나 이름에 따라 블록으로도 변수로도 읽는 꼴
    'define +HELP',
    'define = x',
    'define',
  ])('Makefile의 %j부터는 파일 끝까지 안 읽는다', (open) => {
    const mk = `a:\n\tnode tools/a.mjs\n${open}\nUsage:\n\tpnpm deploy:prod\nendef\nb:\n\tnode tools/b.mjs\n`;
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual(['make a', 'node tools/a.mjs']);
  });

  it('Makefile 레시피 줄을 잇다가 define이 나오면 그 명령을 통째로 버린다', () => {
    const mk = 'a:\n\tnode tools/a.mjs\n\tnode tools/cut.mjs --dry-run \\\n\tdefine x\n';
    expect(joined(entriesFromMakefile(mk, 'Makefile'))).toEqual(['make a', 'node tools/a.mjs']);
    const threeLines = 'a:\n\tnode tools/cut.mjs \\\n\t--dry-run \\\n\tdefine x\n';
    expect(joined(entriesFromMakefile(threeLines, 'Makefile'))).toEqual(['make a']);
  });

  it('define으로 시작하는 다른 이름과 주석 속 define은 블록이 아니다', () => {
    for (const head of ['define: x', 'defined = x', 'undefine X', '# define HELP', 'X = define']) {
      expect(joined(entriesFromMakefile(`${head}\nb:\n\tnode b.mjs\n`, 'Makefile')), head).toEqual(
        expect.arrayContaining(['make b', 'node b.mjs']),
      );
    }
  });

  it('justfile 레시피 본문의 첫 줄만 shebang으로 본다', () => {
    const just = 'a:\n    #!/usr/bin/env python\n    import os\n';
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual(['just a']);
  });

  it('Dockerfile은 셸 꼴과 JSON 꼴 RUN을 줍는다', () => {
    const df = [
      'FROM node:22',
      'RUN --mount=type=cache,target=/root/.npm npm ci',
      'RUN ["node", "tools/x.mjs"]',
      'RUN ["/bin/sh", "-c", "make a && make b"]',
      'RUN <<EOF',
    ].join('\n');
    expect(joined(entriesFromDockerfile(df, 'Dockerfile'))).toEqual([
      'npm ci',
      'node tools/x.mjs',
      'make a',
      'make b',
    ]);
  });
});

describe('entriesFromExecSync', () => {
  it('문자열 리터럴만 줍고 보간이 든 템플릿 문자열은 건너뛴다', () => {
    const src = [
      "execSync('git status --short');",
      'execSync("pnpm build", { stdio: "inherit" });',
      'execSync(`make lint`);',
      'execSync(`rm -rf ${dir}`);',
      'execSync(cmd);',
      "execSync('node -e ' + code);",
      "execSync('node -e '.concat(code));",
      "execSync('printf a\\nb');",
    ].join('\n');
    expect(joined(entriesFromExecSync(src, 'src/a.ts'))).toEqual([
      'git status --short',
      'pnpm build',
      'make lint',
    ]);
  });
});
