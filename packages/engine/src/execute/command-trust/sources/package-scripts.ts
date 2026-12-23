import { posix } from 'node:path';
import { isPlainObject } from '#core/core/json-file.js';
import type { PackageManager } from '../../structural-commands.js';
import { entriesFromLine, scriptTrailingWords, type TrustedEntry } from './entry.js';
import { parseJsonObject } from './parse-json.js';

/**
 * 스크립트와 이름이 같으면 `pnpm <이름>`이 스크립트 대신 도는 pnpm 명령. pnpm이 npm으로 넘기는 명령도 든다.
 * `version` 스크립트가 있다고 `pnpm version major`를 믿지 않게 `run`이 붙은 꼴만 올린다.
 * 버전에 따라 스크립트가 먼저 도는 이름(`deploy`, `clean`)도 어느 쪽이 돌지 몰라 넣는다
 */
const PNPM_COMMANDS = new Set([
  'access',
  'add',
  'adduser',
  'approve-builds',
  'audit',
  'bin',
  'bugs',
  'c',
  'cache',
  'cat-file',
  'cat-index',
  'ci',
  'clean',
  'config',
  'create',
  'dedupe',
  'deploy',
  'deprecate',
  'dist-tag',
  'dlx',
  'docs',
  'doctor',
  'edit',
  'env',
  'exec',
  'fetch',
  'find-hash',
  'get',
  'help',
  'home',
  'i',
  'ignored-builds',
  'import',
  'info',
  'init',
  'install',
  'install-clean',
  'install-test',
  'issues',
  'it',
  'la',
  'licenses',
  'link',
  'list',
  'll',
  'ln',
  'login',
  'logout',
  'ls',
  'outdated',
  'owner',
  'pack',
  'patch',
  'patch-commit',
  'patch-remove',
  'ping',
  'pkg',
  'pm',
  'prefix',
  'profile',
  'prune',
  'publish',
  'purge',
  'rb',
  'rebuild',
  'remove',
  'repo',
  'rm',
  'root',
  'run',
  'run-script',
  's',
  'se',
  'search',
  'self-update',
  'server',
  'set',
  'set-script',
  'setup',
  'show',
  'star',
  'stars',
  'store',
  'tasks',
  'team',
  'token',
  'un',
  'uni',
  'uninstall',
  'unlink',
  'unpublish',
  'unstar',
  'up',
  'update',
  'upgrade',
  'v',
  'version',
  'view',
  'whoami',
  'why',
  'with',
  'xmas',
]);

/** yarn 1과 그 뒤 버전의 명령을 합쳤다 */
const YARN_COMMANDS = new Set([
  'access',
  'add',
  'audit',
  'autoclean',
  'bin',
  'cache',
  'check',
  'config',
  'constraints',
  'create',
  'dedupe',
  'dlx',
  'exec',
  'explain',
  'generate-lock-entry',
  'global',
  'help',
  'import',
  'info',
  'init',
  'install',
  'licenses',
  'link',
  'list',
  'login',
  'logout',
  'node',
  'npm',
  'outdated',
  'owner',
  'pack',
  'patch',
  'patch-commit',
  'plugin',
  'policies',
  'prune',
  'publish',
  'rebuild',
  'remove',
  'run',
  'search',
  'set',
  'stage',
  'tag',
  'team',
  'unlink',
  'unplug',
  'up',
  'upgrade',
  'upgrade-interactive',
  'version',
  'versions',
  'why',
  'workspace',
  'workspaces',
]);

/** run이 붙은 꼴에 줄여 부르는 꼴을 더한다. 이름이 그 패키지 매니저의 명령이면 안 더한다 */
function withShorthand(
  commands: ReadonlySet<string>,
  name: string,
  runForms: string[][],
  shorthands: string[][],
): string[][] {
  return commands.has(name) || name.startsWith('-') ? runForms : [...runForms, ...shorthands];
}

/** npm에서 run 없이 부를 수 있는 스크립트 */
const NPM_DIRECT = new Set(['test', 'start', 'stop', 'restart']);

function rootScriptForms(pm: PackageManager, name: string): string[][] {
  switch (pm) {
    case 'pnpm':
      return withShorthand(PNPM_COMMANDS, name, [['pnpm', 'run', name]], [['pnpm', name]]);
    case 'yarn':
      return withShorthand(YARN_COMMANDS, name, [['yarn', 'run', name]], [['yarn', name]]);
    case 'bun':
      return [['bun', 'run', name]];
    case 'npm': {
      const forms = [
        ['npm', 'run', name],
        ['npm', 'run-script', name],
      ];
      if (NPM_DIRECT.has(name)) forms.push(['npm', name]);
      return forms;
    }
  }
}

function workspaceScriptForms(
  pm: PackageManager,
  pkg: string,
  dir: string,
  name: string,
): string[][] {
  switch (pm) {
    case 'pnpm': {
      const selectors = [
        ['--filter', pkg],
        ['-F', pkg],
        ['-C', dir],
        ['--dir', dir],
      ];
      return withShorthand(
        PNPM_COMMANDS,
        name,
        selectors.map((s) => ['pnpm', ...s, 'run', name]),
        selectors.map((s) => ['pnpm', ...s, name]),
      );
    }
    case 'yarn':
      return withShorthand(
        YARN_COMMANDS,
        name,
        [['yarn', 'workspace', pkg, 'run', name]],
        [['yarn', 'workspace', pkg, name]],
      );
    case 'bun':
      return [['bun', 'run', '--filter', pkg, name]];
    case 'npm':
      return [
        ['npm', '-w', pkg, 'run', name],
        ['npm', `--workspace=${pkg}`, 'run', name],
      ];
  }
}

/** 스크립트를 부르는 꼴과 스크립트 본문의 명령 */
export function entriesFromPackageJson(
  text: string,
  file: string,
  pm: PackageManager,
  errors: string[] = [],
): TrustedEntry[] {
  const parsed = parseJsonObject(text, file, errors);
  if (!parsed) return [];
  const scripts = parsed['scripts'];
  if (!isPlainObject(scripts)) return [];

  const dir = posix.dirname(file);
  const pkgName = typeof parsed['name'] === 'string' ? parsed['name'] : null;
  const base = { source: 'package-scripts' as const, file };
  const out: TrustedEntry[] = [];

  const scriptForms = (name: string): string[][] => {
    if (dir === '.') return rootScriptForms(pm, name);
    return pkgName ? workspaceScriptForms(pm, pkgName, dir, name) : [];
  };

  for (const [name, body] of Object.entries(scripts)) {
    if (typeof body !== 'string') continue;
    const trailingWords = scriptTrailingWords(name, body);
    for (const tokens of scriptForms(name)) out.push({ ...base, trailingWords, tokens });
    entriesFromLine(body, base, out);
  }
  return out;
}
