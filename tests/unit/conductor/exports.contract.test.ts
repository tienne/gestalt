/**
 * `src/cli/commands/conductor.ts`가 내보내는 이름을 고정한다. 이 파일이 재내보내기만 남아도
 * 지금 쓰는 이름은 그대로 있어야 한다. 이름이 늘어나는 건 막지 않는다.
 */
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const FILE = resolve('src/cli/commands/conductor.ts');

const VALUES = [
  'shipReader',
  'open',
  'assertConductorSession',
  'conductorOrderAddCommand',
  'conductorOrderRemoveCommand',
  'conductorArchiveCommand',
  'conductorArchiveAction',
  'conductorArchivePruneCommand',
  'conductorOrderShowCommand',
  'conductorContextPathCommand',
  'execPathOf',
  'conductorExecPathCommand',
  'conductorMonitorCommand',
  'conductorStatusCommand',
  'conductorTickCommand',
  'tickBotCaller',
  'conductorWaitCommand',
  'conductorHandoffCommand',
  'conductorAllowEditsCommand',
  'conductorWorkerReportCommand',
  'conductorGateListCommand',
  'conductorWorkerDecisionCommand',
  'conductorGateResolveCommand',
  'conductorOrderTakeOverCommand',
  'conductorOrderCancelCommand',
  'conductorOrderMarkMergedCommand',
  'conductorCheckpointSaveCommand',
  'conductorDeployReportCommand',
  'conductorQueueAddCommand',
  'conductorSlackDraftCommand',
  'conductorSlackDeliveryCommand',
  'conductorSlackPostedCommand',
  'conductorMetricsCommand',
  'print',
  'exitWithError',
  'conductorBotBindCommand',
  'conductorBotReleaseCommand',
  'conductorBotHandoffCommand',
  'conductorBotGateCommand',
  'conductorBotApprovalPolicyCommand',
  'conductorBotChatOfferCommand',
  'conductorBotChatDecideCommand',
  'conductorBotDecideCommand',
  'conductorBotItemDecideCommand',
  'conductorBotGithubCommand',
  'conductorCheckBotMutation',
];

const TYPES = [
  'ConductorCommonOptions',
  'Ctx',
  'ConductorOrderAddOptions',
  'ConductorArchiveOptions',
  'ConductorContextPathOptions',
  'ConductorExecPathOutput',
  'ConductorStatusOptions',
  'ConductorTickOptions',
  'ConductorTickTestDeps',
  'ConductorWaitOptions',
  'ConductorHandoffOptions',
  'ConductorWorkerReportOptions',
  'ConductorGateResolveOptions',
  'ConductorOrderCancelOptions',
  'ConductorCheckpointSaveOptions',
  'ConductorDeployReportOptions',
  'ConductorQueueAddOptions',
  'ConductorSlackDraftOptions',
  'ConductorMetricsOptions',
];

/** 타입까지 포함해 모듈이 내보내는 이름. `export *`나 `export { } from`으로 옮겨도 따라간다 */
function declaredExports(): string[] {
  const config = ts.readConfigFile(resolve('tsconfig.json'), (p) => ts.sys.readFile(p));
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve('.'));
  const program = ts.createProgram([FILE], { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(FILE);
  const symbol = source && checker.getSymbolAtLocation(source);
  if (!symbol) throw new Error(`${FILE}를 모듈로 못 읽었어요`);
  return checker.getExportsOfModule(symbol).map((s) => s.name);
}

describe('conductor 명령 모듈의 export 이름', () => {
  it('지금 쓰는 이름이 다 있다', () => {
    expect(VALUES.length + TYPES.length).toBe(65);
    expect(declaredExports()).toEqual(expect.arrayContaining([...VALUES, ...TYPES]));
  });

  it('값 이름은 런타임에도 그대로 나간다', async () => {
    const mod: Record<string, unknown> = await import('../../../src/cli/commands/conductor.js');
    expect(Object.keys(mod)).toEqual(expect.arrayContaining(VALUES));
  });
});
