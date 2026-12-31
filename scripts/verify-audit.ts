#!/usr/bin/env tsx
/**
 * 운영 의존성의 high 이상 취약점을 예외 목록(scripts/audit-allowlist.json)과 대조한다.
 *
 * 목록에 없는 high 이상 권고가 있으면 실패한다. 예외 항목도 더는 보고되지 않거나 이유가 비었거나 패치가 나왔으면 실패한다.
 * 레지스트리를 조회하므로 gate, postbuild, test:related, gate:fast에는 넣지 않는다.
 * 레지스트리 장애로 상관없는 작업이 막히면 안 되기 때문이다.
 * 대신 .github/workflows/audit.yml이 하루 한 번 돌린다. 예외 등록 방법은 docs/nx.md의 "정기 audit"에 있다.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { isDirectRun } from './lib/cli-entry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIT_TIMEOUT_MS = 120_000;
const AUDIT_MAX_BUFFER = 64 * 1024 * 1024;

export const ALLOWLIST_PATH = 'scripts/audit-allowlist.json';

const KNOWN_SEVERITIES = new Set(['info', 'low', 'moderate', 'high', 'critical']);
const BLOCKING_SEVERITIES = new Set(['high', 'critical']);
/** 패치가 없는 권고에 npm 레지스트리가 넣는 범위 */
const NO_PATCH = '<0.0.0';

export interface Advisory {
  id: string;
  package: string;
  severity: string;
  title: string;
  patched: string;
}

export interface AuditException {
  id: string;
  package: string;
  reason: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * audit JSON에서 high 이상 권고를 뽑는다.
 * 조회가 실패하면 pnpm은 advisories 대신 error를 준다. 이걸 0건으로 읽으면 장애가 통과로 보이므로 던진다
 */
export function blockingAdvisories(report: unknown): Advisory[] {
  if (!isRecord(report) || !isRecord(report['advisories'])) {
    const error = isRecord(report) && isRecord(report['error']) ? report['error'] : {};
    const message = typeof error['message'] === 'string' ? `: ${error['message']}` : '';
    throw new Error(`pnpm audit 결과에 advisories가 없다${message}`);
  }
  return Object.entries(report['advisories']).flatMap(([key, value]) => {
    const raw = isRecord(value) ? value : {};
    const severity = raw['severity'];
    const name = raw['module_name'];
    if (
      typeof severity !== 'string' ||
      !KNOWN_SEVERITIES.has(severity) ||
      typeof name !== 'string'
    ) {
      throw new Error(`pnpm audit 결과의 권고 ${key}에서 severity나 module_name을 못 읽었다`);
    }
    if (!BLOCKING_SEVERITIES.has(severity)) return [];
    const text = (field: string) => (typeof raw[field] === 'string' ? raw[field] : '');
    return [
      {
        id: text('github_advisory_id') || key,
        package: name,
        severity,
        title: text('title'),
        patched: text('patched_versions'),
      },
    ];
  });
}

function readException(value: unknown): AuditException | undefined {
  if (!isRecord(value)) return undefined;
  const { id, package: name, reason } = value;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof reason !== 'string') {
    return undefined;
  }
  return { id, package: name, reason };
}

/** audit JSON과 예외 목록을 대조해 문제를 돌려준다. 빈 배열이면 통과다 */
export function findAuditProblems(report: unknown, list: unknown): string[] {
  const advisories = blockingAdvisories(report);
  if (!Array.isArray(list)) return ['예외 목록은 배열이어야 한다'];

  const problems: string[] = [];
  const allowed = new Set<string>();
  const keyOf = (entry: { id: string; package: string }) => `${entry.id} ${entry.package}`;

  for (const [i, value] of list.entries()) {
    const entry = readException(value);
    if (!entry) {
      problems.push(`예외 목록 ${i}번 항목: id, package, reason은 문자열이어야 한다`);
      continue;
    }
    const key = keyOf(entry);
    const where = `예외 목록 ${i}번 항목(${key})`;
    if (entry.reason.trim() === '')
      problems.push(`${where}: reason에 이 권고를 예외로 두는 이유를 적는다`);
    if (allowed.has(key)) problems.push(`${where}: 같은 권고와 패키지의 항목이 두 번 있다`);
    allowed.add(key);

    const reported = advisories.filter((advisory) => keyOf(advisory) === key);
    if (reported.length === 0) {
      problems.push(`${where}: high 이상으로 더는 보고되지 않는다. 항목을 지운다`);
    }
    const patched = reported.find((advisory) => advisory.patched !== NO_PATCH);
    if (patched) {
      problems.push(
        `${where}: 패치된 버전(${patched.patched || '범위 모름'})이 있다. 예외로 두지 말고 올린다`,
      );
    }
  }

  for (const advisory of advisories) {
    if (allowed.has(keyOf(advisory))) continue;
    problems.push(
      `${advisory.package}: ${advisory.severity} ${advisory.id} ${advisory.title} (패치된 버전 ${advisory.patched === NO_PATCH ? '없음' : advisory.patched || '모름'})`,
    );
  }
  return problems;
}

/**
 * pnpm의 auditConfig(ignoreGhsas, ignoreCves)에 적은 권고는 --json 출력에서 빠져 예외 목록을 거치지 않는다.
 * pnpm 9는 package.json에서, 10은 pnpm-workspace.yaml에서도 읽으므로 두 곳을 다 막는다
 */
export function findBypassProblems(manifest: unknown, workspace: unknown): string[] {
  const pnpm = isRecord(manifest) && isRecord(manifest['pnpm']) ? manifest['pnpm'] : {};
  const places = [
    ...('auditConfig' in pnpm ? ['package.json의 pnpm.auditConfig'] : []),
    ...(isRecord(workspace) && 'auditConfig' in workspace
      ? ['pnpm-workspace.yaml의 auditConfig']
      : []),
  ];
  return places.map((place) => `${place}: 지우고 예외는 ${ALLOWLIST_PATH}에 적는다`);
}

/** 취약점이 있으면 pnpm audit이 1로 끝나므로 종료 코드 대신 stdout이 JSON인지 본다 */
export function parseAuditOutput(stdout: string, stderr: string): unknown {
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    const detail = (stderr || stdout).trim().slice(0, 500);
    throw new Error(`pnpm audit이 JSON을 내지 않았다: ${detail}`);
  }
}

function runAudit(root: string): unknown {
  const result = spawnSync('pnpm', ['audit', '--prod', '--json'], {
    cwd: root,
    encoding: 'utf8',
    timeout: AUDIT_TIMEOUT_MS,
    maxBuffer: AUDIT_MAX_BUFFER,
  });
  if (result.error) throw result.error;
  return parseAuditOutput(result.stdout, result.stderr);
}

export interface AuditSources {
  report: unknown;
  allowlist: unknown;
  manifest: unknown;
  workspace: unknown;
}

export function readSources(
  root = ROOT,
  audit: (root: string) => unknown = runAudit,
): AuditSources {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  return {
    allowlist: JSON.parse(read(ALLOWLIST_PATH)) as unknown,
    manifest: JSON.parse(read('package.json')) as unknown,
    workspace: parseYaml(read('pnpm-workspace.yaml')) as unknown,
    report: audit(root),
  };
}

export function main(load: () => AuditSources = () => readSources()): number {
  try {
    const { report, allowlist, manifest, workspace } = load();
    const problems = [
      ...findBypassProblems(manifest, workspace),
      ...findAuditProblems(report, allowlist),
    ];
    if (problems.length > 0) {
      process.stderr.write(`verify:audit 실패 ${problems.length}건\n`);
      for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
      return 1;
    }
    process.stdout.write('verify:audit 통과: 예외 목록 밖의 high 이상 취약점이 없다\n');
    return 0;
  } catch (e) {
    process.stderr.write(
      `verify:audit을 끝내지 못했다: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    return 1;
  }
}

if (isDirectRun(import.meta.url)) process.exit(main());
