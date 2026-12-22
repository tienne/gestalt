import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approveCommand, rejectCommand } from '#engine/execute/command-trust/approvals.js';
import { judgeCommand, judgeCommands } from '#engine/execute/command-trust/judge.js';
import { createRepo, createTestHome, type FixtureRepo, PNPM_PACKAGE_JSON } from './fixture-repo.js';

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('judgeCommand', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let home: string;
  let cleanupHome: () => void;

  beforeEach(() => {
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
    it('pnpm test와 덧붙은 인자는 믿고 어느 출처에도 없는 명령은 모른다', () => {
      const base = pnpmRepo();
      expect(judge('pnpm test', base).verdict).toBe('trusted');
      const withArgs = judge('pnpm test --run foo', base);
      expect(withArgs.verdict).toBe('trusted');
      expect(withArgs.fragments[0]).toMatchObject({
        source: 'package-scripts',
        matched: 'pnpm test',
      });

      const never = judge('./never-seen.sh', base);
      expect(never.verdict).toBe('unknown');
      expect(never.unknownFragments).toEqual(['./never-seen.sh']);
    });
  });

  describe('출처 다섯', () => {
    it('로컬 승인 기록에만 있는 명령을 믿는다', () => {
      const base = pnpmRepo();
      approveCommand(repo.root, './tools/only-approved.sh', { home });
      const r = judge('./tools/only-approved.sh --flag', base);
      expect(r.verdict).toBe('trusted');
      expect(r.fragments[0]?.source).toBe('local-approval');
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

    it('& 뒤에 붙인 명령도 따로 본다', () => {
      const base = pnpmRepo();
      const r = judge('pnpm test & ./never-seen.sh', base);
      expect(r.verdict).toBe('unknown');
      expect(r.unknownFragments).toEqual(['./never-seen.sh']);
    });

    it('명령 치환과 백틱은 모르는 명령이다', () => {
      const base = pnpmRepo();
      for (const cmd of [
        'pnpm test $(./never-seen.sh)',
        'pnpm test `./never-seen.sh`',
        'pnpm test "$(./x)"',
      ]) {
        const r = judge(cmd, base);
        expect(r.verdict, cmd).toBe('unknown');
        expect(r.unknownFragments, cmd).toEqual([cmd]);
      }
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

  it('못 푸는 커밋이면 레포 출처 없이 판정하고 이유를 남긴다', () => {
    pnpmRepo();
    const r = judge('pnpm test', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
    expect(r.verdict).toBe('unknown');
    expect(r.sourceErrors).toHaveLength(1);
    expect(judge('pnpm test', '--output=x').sourceErrors).toHaveLength(1);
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
});
