import { describe, expect, it } from 'vitest';
import {
  detectPackageManager,
  entriesFromDockerfile,
  entriesFromExecSync,
  entriesFromJustfile,
  entriesFromMakefile,
  entriesFromMarkdown,
  entriesFromPackageJson,
  entriesFromShellScript,
  entriesFromWorkflow,
  isUsableEntry,
  type TrustedEntry,
} from '#engine/execute/command-trust/sources.js';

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
  ])('%s로 시작하는 항목은 버린다', (...tokens) => {
    expect(isUsableEntry(tokens)).toBe(false);
  });

  it('인자가 붙은 해석기와 일반 명령은 받는다', () => {
    expect(isUsableEntry(['node', 'tools/x.mjs'])).toBe(true);
    expect(isUsableEntry(['make'])).toBe(true);
  });
});

describe('entriesFromMarkdown', () => {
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

  it('잠금 파일로 패키지 매니저를 고른다', () => {
    expect(detectPackageManager(new Set(['pnpm-lock.yaml']), null)).toBe('pnpm');
    expect(detectPackageManager(new Set(['yarn.lock']), null)).toBe('yarn');
    expect(detectPackageManager(new Set(), { packageManager: 'bun@1.1.0' })).toBe('bun');
    expect(detectPackageManager(new Set(), null)).toBe('npm');
  });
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
    ].join('\n');
    expect(joined(entriesFromExecSync(src, 'src/a.ts'))).toEqual([
      'git status --short',
      'pnpm build',
      'make lint',
    ]);
  });
});
