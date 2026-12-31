import {
  COMMIT_RE,
  checkRunConsent,
  extendRunConsent,
  linkRunConsent,
  resetRunConsent,
  saveRunConsent,
  type RunConsentResult,
  type RunConsentTarget,
} from '#engine/review/run-consent.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * `gestalt run-consent` — PR의 코드를 이 컴퓨터에서 실행해도 되는지 받은 답을 읽고 쓰는 명령.
 *
 * stdout에는 상태 한 단어만 낸다. 스킬은 정확히 `yes`일 때만 실행한다. 까닭은 stderr로 내고
 * 실패하면 stdout을 비운 채 1로 끝나서, 실패를 허락으로 읽을 수 없다.
 */

export interface RunConsentTargetOptions {
  localPr?: string;
  github?: string;
  branch?: string;
}

export function runConsentCheckCommand(opts: RunConsentTargetOptions & { head: string }): void {
  print(() => checkRunConsent(oneTarget(opts), commit(opts.head, '--head')));
}

export function runConsentSaveCommand(
  opts: RunConsentTargetOptions & { answer: string; head: string },
): void {
  print(() => {
    const { answer } = opts;
    if (answer !== 'yes' && answer !== 'no') {
      throw new Error(`--answer는 yes, no 중 하나예요: ${answer}`);
    }
    return saveRunConsent(oneTarget(opts), answer, commit(opts.head, '--head'));
  });
}

export function runConsentExtendCommand(
  opts: RunConsentTargetOptions & { from: string; to: string },
): void {
  print(() =>
    extendRunConsent(oneTarget(opts), commit(opts.from, '--from'), commit(opts.to, '--to')),
  );
}

export function runConsentLinkCommand(opts: RunConsentTargetOptions & { head: string }): void {
  print(() => {
    const { localPr, github, branch } = opts;
    if (localPr === undefined || (github === undefined) === (branch === undefined)) {
      throw new Error(LINK_TARGETS);
    }
    const local = oneTarget({ localPr });
    const other = oneTarget({ github, branch });
    if (local.kind !== 'local' || other.kind === 'local') throw new Error(LINK_TARGETS);
    return linkRunConsent(local, other, commit(opts.head, '--head'));
  });
}

export function runConsentResetCommand(opts: RunConsentTargetOptions): void {
  print(() => {
    resetRunConsent(oneTarget(opts));
    return { state: 'none' };
  });
}

const ONE_TARGET = '--local-pr, --github, --branch 중 하나만 주세요';
const LINK_TARGETS = '--local-pr와 함께 --github, --branch 중 하나를 주세요';

function oneTarget({ localPr, github, branch }: RunConsentTargetOptions): RunConsentTarget {
  const given = [localPr, github, branch].filter((v) => v !== undefined);
  if (given.length !== 1) throw new Error(ONE_TARGET);
  if (localPr !== undefined) {
    if (!/^[0-9a-f]{8}$/.test(localPr)) throw new Error(`로컬 PR id 형식이 아니에요: ${localPr}`);
    return { kind: 'local', id: localPr };
  }
  if (github !== undefined) {
    const m = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#([1-9][0-9]{0,14})$/.exec(github);
    if (!m) throw new Error(`--github는 owner/repo#번호로 적어 주세요: ${github}`);
    return { kind: 'github', owner: m[1]!, repo: m[2]!, number: Number(m[3]) };
  }
  if (!branch) throw new Error('--branch가 비었어요');
  return { kind: 'branch', name: branch };
}

function commit(value: string, flag: string): string {
  if (!COMMIT_RE.test(value)) {
    throw new Error(`${flag}에는 줄이지 않은 커밋 해시를 적어 주세요: ${value}`);
  }
  return value;
}

function print(fn: () => RunConsentResult): void {
  try {
    const { state, reason } = fn();
    if (reason) console.error(reason);
    console.log(state);
  } catch (e) {
    console.error(errorMessage(e));
    process.exitCode = 1;
  }
}
