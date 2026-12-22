import { describe, expect, it } from 'vitest';
import {
  entriesFromDockerfile,
  entriesFromJustfile,
  entriesFromMakefile,
} from '#engine/execute/command-trust/sources/build-files.js';
import {
  isUsableEntry,
  matchesEntry,
  type TrustedEntry,
} from '#engine/execute/command-trust/sources/entry.js';
import { entriesFromExecSync } from '#engine/execute/command-trust/sources/exec-sync.js';
import { entriesFromGestaltJson } from '#engine/execute/command-trust/sources/gestalt-json.js';
import { entriesFromMarkdown } from '#engine/execute/command-trust/sources/markdown.js';
import { entriesFromPackageJson } from '#engine/execute/command-trust/sources/package-scripts.js';
import { entriesFromShellScript } from '#engine/execute/command-trust/sources/shell-script.js';
import { entriesFromWorkflow } from '#engine/execute/command-trust/sources/workflow.js';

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
  ])('%s는 받는다', (command) => {
    expect(isUsableEntry(command.split(' '))).toBe(true);
  });
});

describe('matchesEntry', () => {
  const entry = (...tokens: string[]): TrustedEntry => ({ tokens, source: 'repo-code' });

  it('하위 명령이 있는 명령은 한 단어 항목으로 하위 명령까지 믿지 않는다', () => {
    for (const name of ['make', 'just', 'go', 'cargo', 'uv', 'kubectl', 'gh', 'cd']) {
      expect(matchesEntry([name], entry(name)), name).toBe(true);
      expect(matchesEntry([name, 'deploy'], entry(name)), name).toBe(false);
      expect(matchesEntry([name, 'lint', '-v'], entry(name, 'lint')), name).toBe(true);
    }
  });

  it('그 밖의 한 단어 항목은 인자가 붙어도 믿는다', () => {
    expect(matchesEntry(['pytest', 'tests/a.py'], entry('pytest'))).toBe(true);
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
      '큰따옴표 안의 명령 치환에서 연 꼴',
      'x="$(cat <<"EOF"\nnode tools/body.mjs\nEOF\n)"\nnode tools/after.mjs',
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
    'echo $((1 << 2))',
    'echo $(( (1 << 2) + ((3 << 4)) ))',
    'cat <<< EOF',
    'node a.mjs # <<EOF',
    'echo "usage: x <<EOF"',
    "echo 'usage: x <<EOF'",
  ])('%s는 heredoc이 아니라 다음 줄도 줍는다', (line) => {
    const sh = `${line}\nnode tools/after.mjs`;
    expect(joined(entriesFromShellScript(sh, 'scripts/a.sh'))).toContain('node tools/after.mjs');
  });

  it.each(['((', '<<', '<<"', "<<'", '"$(', '(( << '])(
    '%j가 이어지는 긴 줄도 바로 읽는다',
    (piece) => {
      const started = performance.now();
      entriesFromShellScript(`cat <<EOF ${piece.repeat(50_000)}`, 'scripts/a.sh');
      expect(performance.now() - started).toBeLessThan(1000);
    },
  );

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
    expect(joined(entriesFromJustfile(just, 'justfile'))).toEqual([
      'just test',
      'cargo test',
      'just py',
    ]);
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
