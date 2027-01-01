import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveCommand,
  commandRecordsPath,
  readCommandRecords,
  rejectCommand,
} from '#engine/execute/command-trust/approvals.js';
import {
  commandRunBlocker,
  judgeCommand,
  judgeCommands,
} from '#engine/execute/command-trust/judge.js';
import {
  createRepo,
  createTestHome,
  type FixtureRepo,
  git,
  PNPM_PACKAGE_JSON,
} from './fixture-repo.js';

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('judgeCommand', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let home: string;
  let cleanupHome: () => void;

  beforeEach(async () => {
    // 판정은 git을 동기로 부른다. 쉬지 않고 이어 돌면 vitest가 워커의 응답을 못 받아 실패로 본다
    await setImmediate();
    ({ home, cleanup: cleanupHome } = createTestHome());
  });

  afterEach(() => {
    repo?.cleanup();
    cleanupHome();
  });

  function pnpmRepo(extra: Record<string, string> = {}): string {
    repo = createRepo({ 'package.json': PNPM_PACKAGE_JSON, 'pnpm-lock.yaml': '', ...extra });
    return repo.commit('init');
  }

  const judge = (command: string, baseCommit: string) =>
    judgeCommand(command, { repoRoot: repo.root, baseCommit, home });

  describe('패키지 스크립트가 있는 pnpm 레포', () => {
    it('pnpm test와 덧붙은 단어는 믿고 옵션이 붙거나 어느 출처에도 없는 명령은 모른다', () => {
      const base = pnpmRepo();
      expect(judge('pnpm test', base).verdict).toBe('trusted');
      const withArgs = judge('pnpm test src/a.test.ts', base);
      expect(withArgs.verdict).toBe('trusted');
      expect(withArgs.fragments[0]).toMatchObject({
        source: 'package-scripts',
        matched: 'pnpm test',
      });
      expect(judge('pnpm test --run foo', base).verdict).toBe('unknown');

      const never = judge('./never-seen.sh', base);
      expect(never.verdict).toBe('unknown');
      expect(never.unknownFragments).toEqual(['./never-seen.sh']);
    });

    it('덧붙은 옵션으로 다른 폴더나 다른 셸을 가리키면 모르는 명령이다', () => {
      const base = pnpmRepo({
        'package.json': JSON.stringify({
          name: 'fixture',
          workspaces: ['apps/*'],
          scripts: { ship: 'node ship.mjs', test: 'vitest run' },
        }),
        'pnpm-lock.yaml': '',
        'package-lock.json': '{}',
        'apps/web/package.json': JSON.stringify({ name: '@x/web', scripts: { ship: 'node s' } }),
        Makefile: 'clean:\n\trm -r out\n',
        'gestalt.json': JSON.stringify({ trustedCommands: ['cargo test', 'npm run test'] }),
      });
      for (const command of ['npm run test', 'make clean', 'cargo test', 'pnpm test a.test.ts']) {
        expect(judge(command, base).verdict, command).toBe('trusted');
      }
      for (const command of [
        'npm run test --prefix /tmp/other',
        'npm test --prefix ../other',
        'npm run ship -w nowhere',
        'npm run test --script-shell=/tmp/other.sh',
        'make clean -C /tmp/other',
        'make clean -f /tmp/other.mk',
        'cargo test --manifest-path /tmp/other/Cargo.toml',
        'pnpm test -- foo',
      ]) {
        expect(judge(command, base).verdict, command).toBe('unknown');
      }
    });

    it('옵션까지 똑같이 레포에 있거나 그대로 승인한 명령은 믿는다', () => {
      const base = pnpmRepo({ 'README.md': '```sh\npnpm test --run foo\n```\n' });
      expect(judge('pnpm test --run foo', base).verdict).toBe('trusted');
      expect(judge('pnpm test --run foo a.test.ts', base).verdict).toBe('unknown');
      expect(judge('pnpm test --run foo --bail', base).verdict).toBe('unknown');

      expect(judge('pnpm test --bail', base).verdict).toBe('unknown');
      approveCommand(repo.root, 'pnpm test --bail', { home });
      expect(judge('pnpm test --bail', base).verdict).toBe('trusted');
      expect(judge('pnpm test --bail --prefix x', base).verdict).toBe('unknown');
    });
  });

  it('test 본문이 뒤 단어를 명령으로 받으면 CI나 문서에 적힌 pnpm test가 있어도 안 믿는다', () => {
    const repoWith = (test: string) =>
      pnpmRepo({
        'package.json': JSON.stringify({ name: 'fixture', scripts: { test } }),
        '.github/workflows/ci.yml':
          'on: push\njobs:\n  a:\n    steps:\n      - run: pnpm test\n      - run: npm test\n',
        'README.md': '```sh\npnpm test\n```\n',
        'gestalt.json': JSON.stringify({ trustedCommands: ['pnpm test', 'npm test'] }),
      });
    for (const body of ['tsx', 'turbo run test', 'mvn test']) {
      const base = repoWith(body);
      approveCommand(repo.root, 'pnpm test', { home });
      for (const command of ['pnpm test', 'npm test']) {
        expect(judge(command, base).verdict, body).toBe('trusted');
        expect(judge(`${command} src/a.test.ts`, base).verdict, `${body}: ${command}`).toBe(
          'unknown',
        );
      }
    }
    expect(judge('pnpm test src/a.test.ts', repoWith('vitest run')).verdict).toBe('trusted');
  });

  it('레포 밖 경로나 받은 파일을 실행하는 도구의 단어는 안 믿는다', () => {
    const base = pnpmRepo({
      'package.json': JSON.stringify({
        name: 'fixture',
        scripts: { test: 'vitest run', lint: 'eslint .' },
      }),
      'README.md': '```sh\nnode --test\npytest\neslint .\nadb shell\n```\n',
    });
    for (const command of ['eslint . src', 'pnpm lint src/a.ts', 'pnpm test src/a.test.ts']) {
      expect(judge(command, base).verdict, command).toBe('trusted');
    }
    for (const command of [
      ...['eslint . /tmp/evil/x.js', 'pnpm lint ../evil/x.js', 'pnpm test /tmp/a.test.ts'],
      ...['node --test scripts/deploy.mjs', 'pytest scripts/deploy.py', 'adb shell reboot'],
    ]) {
      expect(judge(command, base).verdict, command).toBe('unknown');
    }
  });

  describe('출처 다섯', () => {
    it('로컬 승인 기록에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo();
      approveCommand(repo.root, './tools/only-approved.sh', { home });
      const r = judge('./tools/only-approved.sh', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('local-approval');
      expect(judge('./tools/only-approved.sh now', base).verdict).toBe('unknown');
      expect(judge('./tools/only-approved.sh --flag', base).verdict).toBe('unknown');
    });

    it('gestalt.json의 trustedCommands에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo({
        'gestalt.json': JSON.stringify({ trustedCommands: ['make verify-only-in-gestalt-json'] }),
      });
      const r = judge('make verify-only-in-gestalt-json', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('gestalt-json');
    });

    it('패키지 스크립트에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo();
      const r = judge('pnpm run build', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('package-scripts');
    });

    it('CI 워크플로우 run 줄에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo({
        '.github/workflows/ci.yml': [
          'on: push',
          'jobs:',
          '  test:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - run: |',
          '          pnpm install --frozen-lockfile',
          '          node tools/only-in-ci.mjs --strict',
        ].join('\n'),
      });
      const r = judge('node tools/only-in-ci.mjs --strict', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('ci-workflow');
    });

    it('레포 코드에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo({
        'README.md': '# fixture\n\n```bash\nnode tools/only-in-readme.mjs\n```\n',
      });
      const r = judge('node tools/only-in-readme.mjs', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('repo-code');
    });
  });

  describe('레포 코드 출처 네 자리', () => {
    it('문서 코드 블록 (README, docs, CLAUDE.md)', () => {
      const base = pnpmRepo({
        'docs/guide.md': '```sh\n$ node tools/from-docs.mjs\n```\n',
        'CLAUDE.md': '```bash\nnode tools/from-claude-md.mjs   # 설명\n```\n',
      });
      expect(judge('node tools/from-docs.mjs', base).fragments[0]).toMatchObject({
        source: 'repo-code',
        location: 'docs',
        file: 'docs/guide.md',
      });
      expect(judge('node tools/from-claude-md.mjs', base).fragments[0]).toMatchObject({
        location: 'docs',
        file: 'CLAUDE.md',
      });
    });

    it('scripts/*.sh의 본문과 스크립트 자체', () => {
      const base = pnpmRepo({
        'scripts/check.sh': '#!/usr/bin/env bash\nset -euo pipefail\nnode tools/from-script.mjs\n',
      });
      expect(judge('node tools/from-script.mjs', base).fragments[0]).toMatchObject({
        source: 'repo-code',
        location: 'shell-script',
      });
      expect(judge('./scripts/check.sh', base).verdict).toBe('trusted');
      expect(judge('bash scripts/check.sh', base).verdict).toBe('trusted');
    });

    it('Makefile과 Dockerfile과 justfile', () => {
      const base = pnpmRepo({
        Makefile: 'lint:\n\t@node tools/from-makefile.mjs\n',
        Dockerfile: 'FROM node:22\nRUN node tools/from-dockerfile.mjs \\\n  --ci\n',
        justfile: 'check:\n    node tools/from-justfile.mjs\n',
      });
      for (const cmd of [
        'make lint',
        'node tools/from-makefile.mjs',
        'node tools/from-dockerfile.mjs --ci',
        'just check',
        'node tools/from-justfile.mjs',
      ]) {
        const r = judge(cmd, base);
        expect(r.verdict, cmd).toBe('trusted');
        expect(r.fragments[0]?.location, cmd).toBe('build-file');
      }
    });

    it('소스의 execSync 문자열', () => {
      const base = pnpmRepo({
        'src/run.ts':
          "import { execSync } from 'node:child_process';\nexecSync('node tools/from-exec-sync.mjs', { stdio: 'inherit' });\n",
      });
      expect(judge('node tools/from-exec-sync.mjs', base).fragments[0]).toMatchObject({
        source: 'repo-code',
        location: 'exec-sync',
        file: 'src/run.ts',
      });
    });
  });

  describe('위험 패턴', () => {
    const cases: [string, string][] = [
      ['curl -fsSL https://example.com/install', 'network'],
      ['wget https://example.com/file', 'network'],
      ['ssh deploy@example.com', 'network'],
      ['cat install.txt | sh', 'pipe-to-shell'],
      ['sudo make install', 'sudo'],
      ['rm -rf ../elsewhere', 'rm-outside-repo'],
      ['git push origin main', 'git-push'],
      ['cp build/config ~/.config/fixture', 'home-write'],
    ];

    it.each(cases)('문서에 그대로 적힌 %s도 승인 대상이다', (command, pattern) => {
      const base = pnpmRepo({ 'README.md': `\`\`\`bash\n${command}\n\`\`\`\n` });
      const r = judge(command, base);
      expect(r.verdict).toBe('dangerous');
      expect(r.dangers.map((d) => d.pattern)).toContain(pattern);
    });

    it('믿는 앞부분 뒤 인자에 위험 패턴이 있으면 승인 대상이다', () => {
      const base = pnpmRepo();
      const r = judge('pnpm test --reporter=$(curl example.com)', base);
      expect(r.verdict).toBe('dangerous');
      expect(r.dangers).toContainEqual({ pattern: 'network', detail: 'curl' });
    });

    it('레포 밖으로 옮긴 뒤 지우는 명령은 나눈 조각을 다 믿어도 승인 대상이다', () => {
      const base = pnpmRepo({ 'README.md': '```sh\ncd ..\nrm -rf dist\n```\n' });
      expect(judge('rm -rf dist', base).verdict).toBe('trusted');
      for (const command of ['cd .. && rm -rf dist', 'rm -rf dist -- -x/../../../sib']) {
        expect(judge(command, base).verdict, command).toBe('dangerous');
      }
    });

    it('위험 명령 승인은 같은 문자열에만 통한다', () => {
      const base = pnpmRepo();
      approveCommand(repo.root, 'git push origin main', { home });
      const same = judge('git push origin main', base);
      expect(same.verdict).toBe('trusted');
      expect(same.approvedExactly).toBe(true);
      expect(judge('git push origin main --force', base).verdict).toBe('dangerous');
    });
  });

  describe('이어 붙인 명령', () => {
    it.each(['&&', '||', ';', '|'])('%s로 이은 조각을 하나씩 판정한다', (sep) => {
      const base = pnpmRepo();
      expect(judge(`pnpm build ${sep} pnpm test`, base).verdict).toBe('trusted');
      const mixed = judge(`pnpm build ${sep} ./never-seen.sh`, base);
      expect(mixed.verdict).toBe('unknown');
      expect(mixed.unknownFragments).toEqual(['./never-seen.sh']);
    });

    it('명령이 비었거나 주석과 구분자뿐이면 모르는 명령이다', () => {
      const base = pnpmRepo();
      for (const cmd of ['', '   ', '# todo', ';']) {
        expect(judge(cmd, base).verdict, JSON.stringify(cmd)).toBe('unknown');
      }
    });

    it('위험한 조각과 함께 승인한 명령은 나머지 조각까지 믿게 하지 않는다', () => {
      const base = pnpmRepo();
      approveCommand(repo.root, 'git push origin main && ./deploy.sh', { home });
      expect(judge('./deploy.sh', base).verdict).toBe('unknown');
      expect(judge('./deploy.sh --prod', base).verdict).toBe('unknown');
    });
  });

  describe('단순하지 않은 명령', () => {
    // 앞은 믿는 명령처럼 보이는데 셸에서는 뒤의 ./never-seen.sh까지 돌던 입력들
    const bypasses: [string, string][] = [
      ['리다이렉트의 &를 역슬래시로 살린 꼴', 'pnpm test \\>& ./never-seen.sh'],
      ['파이프를 역슬래시로 막은 꼴', 'pnpm test \\|& ./never-seen.sh'],
      ['&> 뒤에 이어진 명령', 'pnpm test &>/dev/null ./never-seen.sh'],
      ['&', 'pnpm test & ./never-seen.sh'],
      ["$'..' 따옴표", "pnpm test $'\\'' ; ./never-seen.sh #'"],
      ['CR 뒤의 #', 'pnpm test x\r#; ./never-seen.sh'],
      ['줄 이음으로 가린 명령 치환', 'pnpm test "$\\\n(./never-seen.sh)"'],
      ['주석 끝의 역슬래시', 'pnpm test # \\\n./never-seen.sh'],
      ['heredoc 본문의 따옴표', "pnpm test <<EOF\npnpm test '\nEOF\n./never-seen.sh\n#'"],
      ['붙여 쓴 heredoc', "pnpm test <<E\n'\nE\n./never-seen.sh #'"],
      ['명령 치환', 'pnpm test $(./never-seen.sh)'],
      ['따옴표 안의 명령 치환', 'pnpm test "$(./never-seen.sh)"'],
      ['백틱', 'pnpm test `./never-seen.sh`'],
      ['프로세스 치환', 'pnpm test <(./never-seen.sh)'],
      ['줄바꿈', 'pnpm test\n./never-seen.sh'],
    ];

    it.each(bypasses)('%s에 숨긴 명령을 믿지 않는다', (_label, command) => {
      const base = pnpmRepo();
      const r = judge(command, base);
      expect(r.verdict).toBe('unknown');
      expect(r.unsplittable).toBeDefined();
      expect(r.unknownFragments).toEqual([command]);
    });

    it.each([
      'pnpm test > .git/hooks/pre-commit',
      'pnpm test > /etc/hosts',
      'pnpm test >> ../../x',
      'pnpm test 2>&1',
      'pnpm test > /dev/null',
      'pnpm test \\\n --run foo',
      'pnpm test src/*.test.ts',
      'pnpm test {a,b}',
    ])('믿는 명령에 붙은 %j도 자동으로 믿지 않는다', (command) => {
      const base = pnpmRepo();
      expect(judge(command, base).verdict).not.toBe('trusted');
    });

    it('레포에 그대로 적혀 있거나 앞부분을 승인했어도 믿지 않고 같은 문자열을 승인하면 믿는다', () => {
      const command = 'node tools/report.mjs > report.txt';
      const base = pnpmRepo({
        'README.md': `\`\`\`bash\n${command}\n\`\`\`\n`,
        'gestalt.json': JSON.stringify({ trustedCommands: [command] }),
      });
      approveCommand(repo.root, 'node tools/report.mjs', { home });
      expect(judge(command, base).verdict).toBe('unknown');

      approveCommand(repo.root, command, { home });
      expect(judge(command, base)).toMatchObject({ verdict: 'trusted', approvedExactly: true });
      expect(judge(`${command} --x`, base).verdict).toBe('unknown');
    });

    it('Makefile 타깃과 justfile 레시피, 셸 파일은 뒤에 단어가 붙으면 승인으로 넘긴다', () => {
      const base = pnpmRepo({
        Makefile: 'e2e:\n\techo $(ARGS)\n',
        justfile: 'test *args:\n    echo {{args}}\n',
        'scripts/with-env.sh': 'exec "$@"\n',
        'README.md': '```sh\nmake e2e\njust test\nbash scripts/with-env.sh\n```\n',
      });
      for (const command of ['make e2e', 'just test', 'bash scripts/with-env.sh']) {
        expect(judge(command, base).verdict, command).toBe('trusted');
        for (const word of ['deploy', 'SHELL=/tmp/x', '"ARGS=; id"', '"; id"', './evil.sh']) {
          expect(judge(`${command} ${word}`, base).verdict, `${command} ${word}`).toBe('unknown');
        }
      }
    });

    it('평범한 따옴표 인자는 믿는다', () => {
      const base = pnpmRepo();
      expect(judge(`pnpm test "로그인 실패 && 재시도" 'a;b'`, base).verdict).toBe('trusted');
      expect(judge(`pnpm test "로그인 (실패)"`, base).verdict).toBe('unknown');
      expect(judge(String.raw`pnpm test '..\/a.mjs'`, base).verdict).toBe('unknown');
      expect(judge(`pnpm test "-t" 'a;b'`, base).verdict).toBe('unknown');
    });
  });

  describe('실행 시작 커밋 기준', () => {
    const later: [string, string, string][] = [
      [
        'package.json 스크립트',
        'package.json',
        JSON.stringify({
          name: 'fixture',
          scripts: { test: 'vitest run', build: 'tsc -p .', 'added-later': 'node x.mjs' },
        }),
      ],
      ['scripts/*.sh', 'scripts/added.sh', '#!/bin/sh\nnode tools/added-later.mjs\n'],
      ['README 코드 블록', 'README.md', '```bash\nnode tools/added-later.mjs\n```\n'],
    ];
    const commandFor: Record<string, string> = {
      'package.json': 'pnpm added-later',
      'scripts/added.sh': 'node tools/added-later.mjs',
      'README.md': 'node tools/added-later.mjs',
    };

    it.each(later)('시작 커밋 뒤 %s에 더한 명령은 모르는 명령이다', (_label, path, content) => {
      const base = pnpmRepo();
      const command = commandFor[path]!;

      repo.write(path, content);
      expect(judge(command, base).verdict).toBe('unknown');

      const next = repo.commit('add command');
      expect(judge(command, base).verdict).toBe('unknown');

      // 그 커밋을 시작 커밋으로 주면 같은 프로세스에서 바로 믿는다
      expect(judge(command, next).verdict).toBe('trusted');
    });

    it('로컬 승인 기록에 더한 명령은 시작 커밋을 안 바꿔도 다음 판정에서 믿는다', () => {
      const base = pnpmRepo();
      expect(judge('./tools/approved-now.sh', base).verdict).toBe('unknown');
      approveCommand(repo.root, './tools/approved-now.sh', { home });
      expect(judge('./tools/approved-now.sh', base).verdict).toBe('trusted');
    });
  });

  describe('거절과 레포 단위', () => {
    it('거절한 명령은 rejected로 나오고 믿지 않는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, './never-seen.sh', { home });
      const r = judge('./never-seen.sh', base);
      expect(r.verdict).toBe('unknown');
      expect(r.rejected).toBe(true);
    });

    it('레포 출처에 있는 명령도 거절하면 믿지 않는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, 'pnpm test', { home });
      expect(judge('pnpm test', base)).toMatchObject({ verdict: 'unknown', rejected: true });
      expect(judge('pnpm build', base)).toMatchObject({ verdict: 'trusted', rejected: false });
    });

    it('거절은 표기나 부르는 꼴을 바꾸거나 인자와 명령을 붙여도 통한다', () => {
      const base = pnpmRepo({ 'scripts/ship.sh': 'node tools/ship.mjs\n' });
      rejectCommand(repo.root, 'pnpm build', { home });
      rejectCommand(repo.root, './scripts/ship.sh --prod', { home });
      for (const command of [
        'pnpm  build',
        "pnpm 'build'",
        'pnpm build --watch',
        'pnpm run build',
        'pnpm run build --watch',
        'pnpm build && pnpm test',
        'pnpm test; pnpm build',
        'bash scripts/ship.sh --prod',
        'sh ./scripts/ship.sh --prod --now',
      ]) {
        expect(judge(command, base), command).toMatchObject({ verdict: 'unknown', rejected: true });
      }
      expect(judge('pnpm test', base).verdict).toBe('trusted');
      expect(judge('bash scripts/ship.sh', base)).toMatchObject({
        verdict: 'unknown',
        rejected: true,
      });
    });

    it('거절한 명령에 옵션을 끼워 불러도 막고 이름이 다른 명령은 계속 믿는다', () => {
      const evasions = [
        'bash -eo pipefail scripts/deploy.sh',
        'sh -o errexit scripts/deploy.sh',
        'pnpm --reporter silent build',
        'npm --loglevel silent run build',
        'yarn --cache-folder .yarn build',
        'npx --package ship-tools ship-it',
        'make -f build.mk release',
        'make e2e release',
        'just --set mode fast release',
        'node --import tsx tools/ship.mjs',
      ];
      const unrelated = [
        'bash -eo pipefail scripts/check.sh',
        'pnpm --reporter silent test',
        'npm --loglevel silent run test',
        'npx --package ship-tools check-it',
        'make e2e',
        'just e2e',
        'node --import tsx tools/check.mjs',
      ];
      const docs = ['```sh', ...evasions, ...unrelated, '```', ''].join('\n');
      const base = pnpmRepo({ 'README.md': docs });
      for (const command of [...evasions, ...unrelated]) {
        expect(judge(command, base).verdict, command).toBe('trusted');
      }

      for (const command of [
        './scripts/deploy.sh',
        'pnpm build',
        'npx ship-it',
        'make release',
        'just release',
        'node tools/ship.mjs',
      ]) {
        rejectCommand(repo.root, command, { home });
      }
      for (const command of evasions) {
        expect(judge(command, base), command).toMatchObject({ verdict: 'unknown', rejected: true });
      }
      for (const command of unrelated) {
        expect(judge(command, base), command).toMatchObject({
          verdict: 'trusted',
          rejected: false,
        });
      }
    });

    it('워크스페이스 스크립트를 이름으로 거절하면 디렉토리로 부르며 옵션을 끼워도 막는다', () => {
      const command = 'pnpm --reporter silent -C apps/web test';
      const base = pnpmRepo({
        'apps/web/package.json': JSON.stringify({ name: '@x/web', scripts: { test: 'vitest' } }),
        'README.md': `\`\`\`sh\n${command}\n\`\`\`\n`,
      });
      expect(judge(command, base).verdict).toBe('trusted');
      rejectCommand(repo.root, 'pnpm --filter @x/web test', { home });
      for (const rejected of [command, 'pnpm test']) {
        expect(judge(rejected, base)).toMatchObject({ verdict: 'unknown', rejected: true });
      }
      expect(judge('pnpm build', base).verdict).toBe('trusted');
    });

    it('이어 붙인 명령을 거절하면 그 안의 명령 하나도 믿지 않는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, 'pnpm build && pnpm test', { home });
      expect(judge("pnpm  build && pnpm 'test'", base).rejected).toBe(true);
      expect(judge('pnpm build && pnpm test --run', base).rejected).toBe(true);
      for (const command of ['pnpm test', 'pnpm build', 'pnpm test && pnpm build']) {
        expect(judge(command, base), command).toMatchObject({ verdict: 'unknown', rejected: true });
      }

      approveCommand(repo.root, 'pnpm test', { home });
      expect(judge('pnpm test', base)).toMatchObject({ verdict: 'trusted', rejected: false });
      expect(judge('pnpm build', base).verdict).toBe('unknown');
    });

    it('거절한 뒤 더 구체적인 명령을 승인하면 그 문자열만 믿는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, 'pnpm build', { home });
      approveCommand(repo.root, 'pnpm build --dry-run', { home });
      expect(judge('pnpm build --dry-run', base)).toMatchObject({
        verdict: 'trusted',
        rejected: false,
      });
      expect(judge('pnpm build --dry-run --x', base).verdict).toBe('unknown');
      expect(judge('pnpm build', base).verdict).toBe('unknown');
    });

    it.each([
      ['pnpm test e2e', 'pnpm e2e'],
      ['cd web && pnpm ship', 'pnpm -C web test'],
      ['rm -rf dist', 'rm -rf out'],
      ['make deploy', 'make'],
      ['bash scripts/x.sh "$ENV"', 'pnpm test'],
    ])('%j를 거절해 같이 막힌 %j는 그대로 승인하면 풀린다', (rejected, blocked) => {
      const base = pnpmRepo({ 'README.md': `\`\`\`sh\n${rejected}\n${blocked}\n\`\`\`\n` });
      expect(judge(blocked, base).verdict).toBe('trusted');
      rejectCommand(repo.root, rejected, { home });
      expect(judge(blocked, base)).toMatchObject({ verdict: 'unknown', rejected: true });

      approveCommand(repo.root, blocked, { home });
      expect(judge(blocked, base)).toMatchObject({ verdict: 'trusted', rejected: false });
      expect(judge(rejected, base)).toMatchObject({ verdict: 'unknown', rejected: true });
    });

    it('부르는 꼴이 다른 승인도 나중에 한 거절을 못 이긴다', () => {
      const base = pnpmRepo();
      approveCommand(repo.root, 'pnpm run build', { home });
      approveCommand(repo.root, 'pnpm run build 2>&1', { home });
      rejectCommand(repo.root, 'pnpm build', { home });
      for (const command of ['pnpm run build', 'pnpm run build 2>&1']) {
        expect(judge(command, base), command).toMatchObject({ verdict: 'unknown', rejected: true });
      }

      approveCommand(repo.root, 'pnpm run build', { home });
      expect(judge('pnpm run build', base)).toMatchObject({ verdict: 'trusted', rejected: false });
      expect(judge('pnpm build', base).verdict).toBe('unknown');
    });

    it('워크스페이스 스크립트를 이름으로 거절하면 디렉토리로 부르는 꼴도 막는다', () => {
      const base = pnpmRepo({
        'apps/web/package.json': JSON.stringify({ name: '@x/web', scripts: { test: 'vitest' } }),
      });
      expect(judge('pnpm -C apps/web test', base).verdict).toBe('trusted');
      rejectCommand(repo.root, 'pnpm --filter @x/web test', { home });
      expect(judge('pnpm -C apps/web test', base)).toMatchObject({
        verdict: 'unknown',
        rejected: true,
      });
    });

    it('이름으로 거절하면 디렉토리로 승인한 기록도 지운다', () => {
      const base = pnpmRepo({
        'apps/web/package.json': JSON.stringify({ name: '@x/web', scripts: { test: 'vitest' } }),
      });
      approveCommand(repo.root, 'pnpm -C apps/web test', { home });
      rejectCommand(repo.root, 'pnpm --filter @x/web test', { home });
      expect(JSON.stringify(readCommandRecords(repo.root, { home }))).not.toContain(
        '"pnpm -C apps/web test"',
      );
      expect(judge('pnpm -C apps/web test', base)).toMatchObject({
        verdict: 'unknown',
        rejected: true,
      });
    });

    it('단순하지 않은 명령을 거절하면 그 안에서 돌던 명령도 믿지 않는다', () => {
      const base = pnpmRepo({ 'README.md': '```sh\nnpm run build\n```\n' });
      expect(judge('npm run build', base).verdict).toBe('trusted');
      rejectCommand(repo.root, 'pnpm build 2>&1', { home });
      for (const command of ['pnpm build', 'pnpm run build', 'npm run build']) {
        expect(judge(command, base), command).toMatchObject({ verdict: 'unknown', rejected: true });
      }
    });

    it('단순하지 않은 명령을 거절해도 다른 스크립트는 계속 믿는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, 'pnpm build 2>&1', { home });
      expect(judge('pnpm test', base).verdict).toBe('trusted');
      rejectCommand(repo.root, 'pnpm -C apps/web test > out.log', { home });
      expect(judge('pnpm test', base)).toMatchObject({ verdict: 'unknown', rejected: true });
    });

    it('긴 거절 기록이 있어도 다른 명령을 판정한다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, `${'env '.repeat(150_000)}x`, { home });
      expect(judge('pnpm test', base)).toMatchObject({ verdict: 'trusted', rejected: false });
    });

    it('대상을 알 수 없는 명령을 거절하면 그대로 승인한 명령만 믿는다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, '$CMD', { home });
      expect(judge('pnpm test', base)).toMatchObject({ verdict: 'unknown', rejected: true });
      approveCommand(repo.root, 'pnpm test', { home });
      expect(judge('pnpm test', base).verdict).toBe('trusted');
    });

    it.each([
      ["pnpm 'build' 2>&1", 'pnpm build'],
      ['pnpm "build" 2>&1', 'pnpm build 2>&1'],
      ['node a.mjs  > out', 'node a.mjs > out'],
    ])('%j를 승인했어도 나중에 %j를 거절하면 믿지 않는다', (approved, rejected) => {
      const base = pnpmRepo();
      approveCommand(repo.root, approved, { home });
      expect(judge(approved, base).verdict).toBe('trusted');
      rejectCommand(repo.root, rejected, { home });
      expect(judge(approved, base)).toMatchObject({ verdict: 'unknown', rejected: true });
    });

    it('승인 기록이 깨졌으면 레포에 있는 명령도 믿지 않고 이유를 남긴다', () => {
      const base = pnpmRepo();
      const path = commandRecordsPath({ home });
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '{');
      const r = judge('pnpm test', base);
      expect(r.verdict).toBe('unknown');
      expect(r.sourceErrors).toEqual([expect.stringContaining('records.json')]);
      expect(judge('git push', base).verdict).toBe('dangerous');
    });

    it('한 레포에서 승인한 명령이 다른 레포에서는 통하지 않는다', () => {
      const base = pnpmRepo();
      const other = createRepo({ 'package.json': PNPM_PACKAGE_JSON });
      try {
        const otherBase = other.commit('init');
        approveCommand(other.root, './tools/other-only.sh', { home });
        expect(judge('./tools/other-only.sh', base).verdict).toBe('unknown');
        expect(
          judgeCommand('./tools/other-only.sh', {
            repoRoot: other.root,
            baseCommit: otherBase,
            home,
          }).verdict,
        ).toBe('trusted');
      } finally {
        other.cleanup();
      }
    });
  });

  describe('출처로 읽을 파일 고르기', () => {
    it('정해진 자리가 아닌 파일에 적힌 명령은 믿지 않는다', () => {
      const base = pnpmRepo({
        'sub/gestalt.json': JSON.stringify({ trustedCommands: ['node tools/a.mjs'] }),
        'tools/x.sh': 'node tools/b.mjs\n',
        'notes.md': '```sh\nnode tools/c.mjs\n```\n',
      });
      for (const command of ['node tools/a.mjs', 'node tools/b.mjs', 'node tools/c.mjs']) {
        expect(judge(command, base).verdict, command).toBe('unknown');
      }
    });

    it('저장소 안 액션과 .mk 파일은 읽는다', () => {
      const base = pnpmRepo({
        '.github/actions/x/action.yml': 'runs:\n  steps:\n    - run: node tools/action.mjs\n',
        'build/a.mk': 'x:\n\tnode tools/mk.mjs\n',
      });
      expect(judge('node tools/action.mjs', base).verdict).toBe('trusted');
      expect(judge('node tools/mk.mjs', base).verdict).toBe('trusted');
    });

    it('packageManager 필드가 잠금 파일보다 먼저다', () => {
      repo = createRepo({
        'package.json': JSON.stringify({ packageManager: 'yarn@4.1.0', scripts: { test: 'x' } }),
        'pnpm-lock.yaml': '',
      });
      expect(judge('yarn test', repo.commit()).verdict).toBe('trusted');
    });

    it('잠금 파일을 커밋하지 않은 pnpm 워크스페이스도 pnpm으로 읽는다', () => {
      repo = createRepo({ 'package.json': PNPM_PACKAGE_JSON, 'pnpm-workspace.yaml': '' });
      expect(judge('pnpm test', repo.commit()).verdict).toBe('trusted');
    });

    it.each([
      ['yarn.lock', 'yarn'],
      ['bun.lock', 'bun'],
      ['bun.lockb', 'bun'],
      ['package-lock.json', 'npm'],
    ])('%s가 있으면 pnpm 워크스페이스 파일이 있어도 pnpm으로 읽지 않는다', (lockfile, pm) => {
      repo = createRepo({
        'package.json': JSON.stringify({ scripts: { e2e: 'x' } }),
        'pnpm-workspace.yaml': '',
        [lockfile]: '',
      });
      const base = repo.commit();
      expect(judge(`${pm} run e2e`, base).verdict).toBe('trusted');
      expect(judge('pnpm run e2e', base).verdict).toBe('unknown');
    });

    it('1MB보다 큰 소스도 읽지 않고 이름을 알린다', () => {
      const base = pnpmRepo({
        'src/big.ts': `execSync('node tools/big.mjs');\n// ${'x'.repeat(1024 * 1024)}`,
      });
      const r = judge('node tools/big.mjs', base);
      expect(r.verdict).toBe('unknown');
      expect(r.sourceErrors).toEqual([expect.stringContaining('src/big.ts')]);
    });

    it('1MB보다 큰 파일은 읽지 않고 이름을 알린다', () => {
      const base = pnpmRepo({
        'docs/big.md': `\`\`\`sh\nnode tools/big.mjs\n\`\`\`\n${'x'.repeat(1024 * 1024)}`,
      });
      const r = judge('node tools/big.mjs', base);
      expect(r.verdict).toBe('unknown');
      expect(r.sourceErrors).toEqual([expect.stringContaining('docs/big.md')]);
    });

    it.each([
      ['셸 스크립트', 'scripts/many.sh', 'a b\n'.repeat(200_000)],
      ['execSync 문자열', 'src/many.ts', `execSync('${'a b;'.repeat(200_000)}');\n`],
    ])('1MB 안에 명령이 수십만 개 든 %s도 읽는다', (_name, path, content) => {
      const base = pnpmRepo({ [path]: content });
      expect(judge('a b', base).verdict).toBe('trusted');
    });

    it('심링크가 가리키는 경로 글자는 명령으로 읽지 않는다', () => {
      const base = (() => {
        pnpmRepo({ 'scripts/real.sh': 'node tools/real.mjs\n' });
        symlinkSync('node tools/link.mjs', join(repo.root, 'scripts/link.sh'));
        return repo.commit();
      })();
      expect(judge('node tools/link.mjs', base).verdict).toBe('unknown');
      expect(judge('./scripts/link.sh', base).verdict).toBe('unknown');
      expect(judge('./scripts/real.sh', base).verdict).toBe('trusted');
    });

    it('심링크 스크립트를 거절하면 문서에 적힌 다른 꼴도 막는다', () => {
      pnpmRepo({
        'tools/real.sh': 'node tools/real.mjs\n',
        'README.md': '```sh\nbash scripts/link.sh\n```\n',
      });
      mkdirSync(join(repo.root, 'scripts'), { recursive: true });
      symlinkSync('../tools/real.sh', join(repo.root, 'scripts/link.sh'));
      const base = repo.commit();
      expect(judge('bash scripts/link.sh', base).verdict).toBe('trusted');
      rejectCommand(repo.root, './scripts/link.sh', { home });
      expect(judge('bash scripts/link.sh', base)).toMatchObject({
        verdict: 'unknown',
        rejected: true,
      });
    });

    it('이름에 줄바꿈이 든 파일은 빼고 이름을 알린다', () => {
      const base = pnpmRepo({ 'docs/a\nb.md': '```sh\nnode tools/nl.mjs\n```\n' });
      const r = judge('node tools/nl.mjs', base);
      expect(r.verdict).toBe('unknown');
      expect(r.sourceErrors).toEqual([expect.stringContaining('줄바꿈')]);
    });
  });

  describe('커밋 읽기', () => {
    it('git replace로 바꿔치기한 커밋을 따라가지 않는다', () => {
      const base = pnpmRepo();
      repo.write('README.md', '```bash\nnode tools/swapped.mjs\n```\n');
      const swapped = repo.commit('swap');
      git(repo.root, 'replace', base, swapped);
      expect(judge('node tools/swapped.mjs', base).verdict).toBe('unknown');
      expect(judge('pnpm test', base).verdict).toBe('trusted');
    });

    it('git 출력 상한보다 많은 문서가 있어도 읽는다', () => {
      const filler = `${'x'.repeat(1023)}\n`.repeat(1000);
      const files = Object.fromEntries(
        Array.from({ length: 70 }, (_, i) => [`docs/big-${i}.md`, `${i}\n${filler}`]),
      );
      const base = pnpmRepo({ ...files, 'docs/z.md': '```sh\nnode tools/last.mjs\n```\n' });
      const r = judge('node tools/last.mjs', base);
      expect(r.sourceErrors).toEqual([]);
      expect(r.verdict).toBe('trusted');
      expect(judge('pnpm test', base).verdict).toBe('trusted');
    });

    it('커밋된 node_modules의 문서와 소스는 보지 않는다', () => {
      const base = pnpmRepo({
        'node_modules/dep/README.md': '```sh\nnode tools/dep-doc.mjs\n```\n',
        'node_modules/dep/index.js': "execSync('node tools/dep-exec.mjs')\n",
      });
      expect(judge('node tools/dep-doc.mjs', base).verdict).toBe('unknown');
      expect(judge('node tools/dep-exec.mjs', base).verdict).toBe('unknown');
    });

    it('깨진 파일은 그 파일만 빼고 이름을 알린다', () => {
      const base = pnpmRepo({
        'gestalt.json': '{',
        'apps/web/package.json': '[]',
        '.github/workflows/ci.yml': 'a: [',
      });
      const r = judge('pnpm test', base);
      expect(r.verdict).toBe('trusted');
      expect(r.sourceErrors).toEqual([
        expect.stringContaining('.github/workflows/ci.yml'),
        expect.stringContaining('apps/web/package.json'),
        expect.stringContaining('gestalt.json'),
      ]);
    });
  });

  it('못 푸는 커밋이면 레포 출처 없이 판정하고 이유를 남긴다', () => {
    pnpmRepo();
    const r = judge('pnpm test', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
    expect(r.verdict).toBe('unknown');
    expect(r.sourceErrors).toEqual([expect.stringContaining('커밋을 읽지 못했어요')]);
    expect(judge('pnpm test', '--output=x').sourceErrors).toHaveLength(1);
  });

  it('git이 실패하면 커밋이 없다고 하지 않고 git이 낸 이유를 남긴다', () => {
    const base = pnpmRepo();
    rmSync(join(repo.root, '.git'), { recursive: true });
    const r = judge('pnpm test', base);
    expect(r.verdict).toBe('unknown');
    expect(r.sourceErrors).toEqual([expect.stringMatching(/not a git repository/i)]);
  });

  it('judgeCommands는 명령마다 결과를 순서대로 돌려준다', () => {
    const base = pnpmRepo();
    const results = judgeCommands(['pnpm test', './never-seen.sh'], {
      repoRoot: repo.root,
      baseCommit: base,
      home,
    });
    expect(results.map((r) => r.verdict)).toEqual(['trusted', 'unknown']);
  });

  describe('commandRunBlocker', () => {
    const blocker = (command: string, base: string) =>
      commandRunBlocker(command, judge(command, base));

    it('막는 이유 네 가지를 가르고 돌려도 되는 명령에는 이유가 없다', () => {
      const base = pnpmRepo();
      rejectCommand(repo.root, 'pnpm build', { home });
      expect(blocker('pnpm test', base)).toBeUndefined();
      expect(blocker('pnpm build', base)).toBe('rejected-command');
      expect(blocker('rm -rf /', base)).toBe('risky-command');
      expect(blocker('./never-seen.sh', base)).toBe('unknown-command');
      expect(blocker('pnpm test; pnpm test', base)).toBe('masked-exit-code');
    });

    it('이유가 겹치면 거절, 위험, 모름, 종료 코드 순으로 하나만 돌려준다', () => {
      const base = pnpmRepo();
      expect(blocker('./never-seen.sh; pnpm test', base)).toBe('unknown-command');
      const risky = './never-seen.sh; rm -rf /';
      expect(blocker(risky, base)).toBe('risky-command');
      rejectCommand(repo.root, risky, { home });
      expect(blocker(risky, base)).toBe('rejected-command');
    });

    it('종료 코드를 숨길 수 있어도 같은 문자열을 승인했으면 막지 않는다', () => {
      const base = pnpmRepo();
      const command = 'pnpm test; pnpm test';
      approveCommand(repo.root, command, { home });
      expect(blocker(command, base)).toBeUndefined();
    });
  });
});
