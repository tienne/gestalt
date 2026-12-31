import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

interface Workflow {
  on: Record<string, unknown>;
  permissions?: unknown;
  jobs: Record<string, { steps: { run?: string }[] }>;
}

interface Dependabot {
  updates: { 'package-ecosystem': string; schedule: { interval: string }; ignore?: unknown }[];
}

const load = <T>(file: string) => parse(readFileSync(join(ROOT, file), 'utf8')) as T;

const commandsOf = (workflow: Workflow) =>
  Object.values(workflow.jobs).flatMap((job) => job.steps.map((step) => step.run ?? ''));

it('audit 잡은 schedule에서만 돌고 Dependabot 설정이 npm과 github-actions를 다룬다', () => {
  const audit = load<Workflow>('.github/workflows/audit.yml');
  // workflow_dispatch는 사람이 직접 누를 때만 돈다
  expect(Object.keys(audit.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
  expect(audit.on['schedule']).toEqual([{ cron: '0 19 * * *' }]);
  expect(audit.permissions).toEqual({ contents: 'read' });
  expect(Object.keys(audit.jobs)).toEqual(['audit']);

  // 실패를 덮거나 건너뛰는 키와 권한을 넓히는 키는 잡과 스텝 어디에도 없어야 한다
  const job = audit.jobs['audit']!;
  const step = job.steps.find((s) => s.run === 'pnpm verify:audit');
  expect(Object.keys(job).sort()).toEqual(['runs-on', 'steps']);
  expect(Object.keys(step ?? {}).sort()).toEqual(['name', 'run']);
  const allowedKeys = ['name', 'uses', 'with', 'run'];
  const extraKeys = job.steps.flatMap((s) =>
    Object.keys(s).filter((k) => !allowedKeys.includes(k)),
  );
  expect(extraKeys).toEqual([]);

  const ci = load<Workflow>('.github/workflows/ci.yml');
  const ciCommands = commandsOf(ci);
  expect(ciCommands).toContain('pnpm typecheck');
  expect(ciCommands.filter((command) => /\baudit\b/.test(command))).toEqual([]);

  const dependabot = load<Dependabot>('.github/dependabot.yml');
  expect(dependabot.updates.map((u) => [u['package-ecosystem'], u.schedule.interval])).toEqual([
    ['npm', 'weekly'],
    ['github-actions', 'weekly'],
  ]);
  expect(dependabot.updates.map((u) => u.ignore)).toEqual([
    [
      {
        'dependency-name': '@anthropic-ai/sdk',
        'update-types': ['version-update:semver-major'],
      },
    ],
    undefined,
  ]);
});
