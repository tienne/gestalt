import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, { steps: { run?: string }[] }>;
}

interface Dependabot {
  updates: { 'package-ecosystem': string; schedule: { interval: string } }[];
}

const load = <T>(file: string) => parse(readFileSync(join(ROOT, file), 'utf8')) as T;

const commandsOf = (workflow: Workflow) =>
  Object.values(workflow.jobs).flatMap((job) => job.steps.map((step) => step.run ?? ''));

it('audit 잡은 schedule에서만 돌고 Dependabot 설정이 npm과 github-actions를 다룬다', () => {
  const audit = load<Workflow>('.github/workflows/audit.yml');
  // workflow_dispatch는 사람이 직접 누를 때만 돈다
  expect(Object.keys(audit.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
  expect(commandsOf(audit)).toContain('pnpm verify:audit');

  const ci = load<Workflow>('.github/workflows/ci.yml');
  const ciCommands = commandsOf(ci);
  expect(ciCommands).toContain('pnpm typecheck');
  expect(ciCommands.filter((command) => /\baudit\b/.test(command))).toEqual([]);

  const dependabot = load<Dependabot>('.github/dependabot.yml');
  expect(dependabot.updates.map((u) => [u['package-ecosystem'], u.schedule.interval])).toEqual([
    ['npm', 'weekly'],
    ['github-actions', 'weekly'],
  ]);
});
