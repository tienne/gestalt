import { Argument, Command, Option } from 'commander';
import type { ClientType } from '#engine/execute/rule-writer.js';
import { installLegacyZodMessages } from '#core/utils/zod-messages.js';
import { DEFAULT_ARCHIVE_DAYS } from '#conductor/conductor/archive.js';
import { interviewCommand } from './commands/interview.js';
import { specCommand } from './commands/spec.js';
import { serveCommand } from './commands/serve.js';
import { statusCommand } from './commands/status.js';
import { setupCommand } from './commands/setup.js';
import { initCommand } from './commands/init.js';
import { graphVisualizeCommand } from './commands/graph-visualize.js';
import {
  printStructure,
  structureBookmarkListCommand,
  structureBookmarkRemoveCommand,
  structureTrustListCommand,
  structureTrustRevokeCommand,
  structureBookmarkSaveCommand,
  structureDeterminismCommand,
  structureDiffCommand,
  structureExtractCommand,
  structureListCommand,
  structureOpenCommand,
  renderOpenRequest,
  structureRenderCommand,
  structureRulesCommand,
  structureSnapshotCommand,
  structureSweepCommand,
  type BookmarkCliOptions,
  type TrustCliOptions,
  type RenderCliOptions,
  type StructureCliOptions,
} from './commands/structure.js';
import { updateCommand } from './commands/update.js';
import { usageReportCommand } from './commands/usage-report.js';
import { humanizeCheckCommand } from './commands/humanize-check.js';
import { humanizeScanCommand } from './commands/humanize-scan.js';
import { memoryMergeCommand } from './commands/memory-merge.js';
import { explainCheckCommand } from './commands/explain-check.js';
import { DEFAULT_CASES_PATH, explainEvalCommand } from './commands/explain-eval.js';
import { explainViewCommand } from './commands/explain-view.js';
import {
  reviewLoopBaselineCommand,
  reviewLoopDirCommand,
  reviewLoopParseCommand,
  reviewLoopResolveCommand,
  reviewLoopStateCommand,
  reviewLoopVerdictCommand,
} from './commands/review-loop.js';
import { approveGateCommand, reviewRoundsCommand } from './commands/approve-gate.js';
import { reviewMdCommand } from './commands/review-md.js';
import {
  commandsApproveCommand,
  commandsPendingCommand,
  commandsRejectCommand,
} from './commands/commands.js';
import { doctorCommand, syncCommand } from './commands/agent-sync.js';
import { outcomeCollectCommand, outcomeShowCommand } from './commands/outcome.js';
import {
  shipCheckpointCheckCommand,
  shipCheckpointSaveCommand,
  shipCiWaitCommand,
} from './commands/ship.js';
import {
  runConsentCheckCommand,
  runConsentExtendCommand,
  runConsentLinkCommand,
  runConsentResetCommand,
  runConsentSaveCommand,
} from './commands/run-consent.js';
import {
  conductorBotBindCommand,
  conductorBotApprovalPolicyCommand,
  conductorBotChatOfferCommand,
  conductorBotChatDecideCommand,
  conductorBotDeployRequestCommand,
  conductorBotDecideCommand,
  conductorBotItemAttachCommand,
  conductorBotItemCleanupCommand,
  conductorBotOpsCommand,
  conductorBotReattachCommand,
  conductorBotItemDecideCommand,
  conductorBotGateCommand,
  conductorBotNeedsYouCommand,
  conductorBotGithubCommand,
  conductorBotHandoffCommand,
  conductorCheckBotMutation,
  conductorBotReleaseCommand,
  conductorCheckpointSaveCommand,
  conductorContextPathCommand,
  conductorExecPathCommand,
  conductorDeployReportCommand,
  conductorDecisionResolveCommand,
  conductorGateListCommand,
  conductorGateResolveCommand,
  conductorAllowEditsCommand,
  conductorHandoffCommand,
  conductorMetricsCommand,
  conductorCheckedOrderAddCommand,
  conductorOrderCancelCommand,
  conductorOrderMarkMergedCommand,
  conductorOrderRemoveCommand,
  conductorArchiveAction,
  conductorOrderShowCommand,
  conductorOrderTakeOverCommand,
  conductorQueueAddCommand,
  conductorSlackDeliveryCommand,
  conductorSlackDraftCommand,
  conductorSlackPostedCommand,
  conductorStatusCommand,
  conductorMonitorCommand,
  conductorTickCommand,
  conductorWaitCommand,
  conductorWorkerReportCommand,
  conductorWorkerDecisionCommand,
} from './commands/conductor.js';
import {
  conductorAcceptPreparedPlan,
  conductorPlanLoadCommand,
  conductorPlanSubmitCommand,
} from './commands/conductor-plan.js';
import {
  conductorBrowseCommand,
  conductorResultsListCommand,
  conductorResultsSearchCommand,
  conductorResultsShowCommand,
} from './commands/conductor-results.js';
import {
  harnessRefsClonesPruneCommand,
  harnessRefsCollectCommand,
} from './commands/harness-refs.js';
import {
  harnessRefsFollowupBuildCommand,
  harnessRefsFollowupCheckCommand,
  harnessRefsFollowupFindCommand,
  harnessRefsRelatedPrsCommand,
  harnessRefsThreeStateCommand,
} from './commands/harness-refs-cross-pr.js';
import {
  digestCommentsCommand,
  digestExportCommand,
  digestFramesCommand,
  digestOcrCommand,
  digestScenesCommand,
  digestIngestCommand,
  digestMergeCommand,
  digestTemplateCommand,
  digestTemplatesCommand,
  digestSliceCommand,
  digestFollowupCandidatesCommand,
  digestTranslateApplyCommand,
  digestRenderCommand,
  digestServeCommand,
  digestValidateCommand,
} from './commands/digest.js';
import {
  lensAttachCommand,
  lensContextInputCommand,
  lensUiCommand,
  lensUiFormulasCommand,
  lensUiGuideCommand,
  lensIngestCommand,
  lensKnowledgeCommand,
  lensNotesCommand,
  lensPanelsCommand,
} from './commands/lens.js';
import {
  deviceActionCommand,
  deviceCaptureCommand,
  deviceStepsCommand,
  deviceTapCommand,
  parseDuration,
  parsePoint,
} from './commands/device.js';
import { blickCommand, holdBlickServer } from './commands/blick.js';
import { dropLegacyPort, legacyPortOption } from './commands/legacy-flags.js';
import { getVersion } from '#core/core/version.js';
import {
  prCheckoutCommand,
  prCloseCommand,
  prCommentCommand,
  prCommentsCommand,
  prCreateCommand,
  prDiffCommand,
  prEditCommand,
  prListCommand,
  prMergeCommand,
  prReposCommand,
  prResolveCommand,
  prReviewCommand,
  prPruneCommand,
  prServeCommand,
  prShowCommand,
  prUnregisterCommand,
  prUpdateCommand,
} from './commands/pr.js';
import {
  peerApproveCommand,
  peerConfigCommand,
  peerDaemonCommand,
  peerDenyCommand,
  peerInitCommand,
  peerKickCommand,
  peerInviteCommand,
  peerJoinCommand,
  peerMembersCommand,
  peerMessagesCommand,
  peerSendCommand,
  peerRelayCommand,
  peerRemoveCommand,
  peerShareCommand,
  peerSharesCommand,
  peerStatusCommand,
  peerUnshareCommand,
  peerUnwatchCommand,
  peerWatchCommand,
  peerWatchesCommand,
} from './commands/peer.js';

type ParentedCommand = { parent?: { opts(): Record<string, unknown> } | null };

function parentOpts<T>(cmd: ParentedCommand): T {
  return (cmd.parent?.opts() ?? {}) as T;
}

const AGENT_SYNC_HELP = `
사용자 설정  ~/.gestalt/agent-sync.json (계정 이름, 확인할 도구, Claude 전용 줄)
백업과 기록  ~/.gestalt/backups/<날짜>-<실행id>/ (run.json, 6개월 보관. 아직 되돌리지 않은 가장 최근 sync와 읽지 못한 기록은 기간이 지나도 남긴다)
자세한 설명  docs/agent-sync.md`;

export function createCli(): Command {
  installLegacyZodMessages();
  const program = new Command();

  program
    .name('gestalt')
    .description(
      'Gestalt — AI Development Harness with Gestalt psychology-driven requirement clarification',
    )
    .version(getVersion());

  program
    .command('serve', { isDefault: true })
    .description('Start the Gestalt MCP server (stdio transport)')
    .action(async () => {
      await serveCommand();
    });

  program
    .command('interview [topic]')
    .description('Start an interactive Gestalt interview')
    .action(async (topic: string | undefined) => {
      await interviewCommand(topic ?? 'Untitled project');
    });

  program
    .command('spec <session-id>')
    .description('Generate a Spec from a completed interview')
    .option('-f, --force', 'Force generation even if resolution threshold is not met')
    .action(async (sessionId: string, options: { force?: boolean }) => {
      await specCommand(sessionId, options);
    });

  program
    .command('status [session-id]')
    .description('Check interview session status')
    .action((sessionId?: string) => {
      statusCommand(sessionId);
    });

  program
    .command('init')
    .description(
      'Initialize Gestalt: create gestalt.json, build code graph, and install post-commit hook',
    )
    .option('--skip-graph', 'Skip code graph build')
    .option('--skip-hook', 'Skip post-commit hook installation')
    .addOption(
      new Option('--client <client>', 'Host for active context files').choices([
        'claude-code',
        'codex',
        'both',
        'grok',
      ]),
    )
    .action(async (options: { skipGraph?: boolean; skipHook?: boolean; client?: ClientType }) => {
      await initCommand(options);
    });

  program
    .command('setup')
    .description('Generate a gestalt.json configuration file')
    .addOption(
      new Option('--client <client>', 'Host for active context files').choices([
        'claude-code',
        'codex',
        'both',
        'grok',
      ]),
    )
    .action(async (options: { client?: ClientType }) => {
      await setupCommand(options);
    });

  program
    .command('update')
    .description('Check for updates and install the latest version')
    .action(async () => {
      await updateCommand();
    });

  program
    .command('sync')
    .description('Claude와 Codex 홈을 ~/.agents(AGENTS.md와 skills/)에 연결한다')
    .option('--dry-run', '바꿀 것만 보여주고 아무것도 안 쓴다')
    .option(
      '--revert [runId]',
      'sync 실행을 되돌린다. id를 안 주면 아직 안 되돌린 가장 최근 실행. --dry-run과 같이 쓰면 할 일만 보여준다',
    )
    .option('--json', 'stdout에 JSON만')
    .addHelpText('after', AGENT_SYNC_HELP)
    .action((o: { dryRun?: boolean; revert?: string | boolean; json?: boolean }) => syncCommand(o));

  program
    .command('doctor')
    .description(
      '~/.agents와 어긋난 연결을 찾고 설정에 적힌 도구가 없는 호스트를 경고한다. --fix를 주면 고친다',
    )
    .option('--fix', '백업하고 그 자리에서 고친다. 없으면 보고만 한다')
    .option('--json', 'stdout에 JSON만')
    .addHelpText(
      'after',
      `${AGENT_SYNC_HELP}\n남은 문제가 있으면 종료 코드 1, 도구 경고만 있으면 0`,
    )
    .action((o: { fix?: boolean; json?: boolean }) => doctorCommand(o));

  program
    .command('memory-merge <base> <ours> <theirs>')
    .description(
      'git merge driver for .gestalt/memory.json — writes the union into <ours> (use with %O %A %B)',
    )
    .action((_base: string, ours: string, theirs: string) => {
      memoryMergeCommand(ours, theirs);
    });

  program
    .command('graph-visualize')
    .description('Visualize the code knowledge graph in the browser')
    .option('--repo-root <path>', 'Repository root (defaults to cwd)')
    .option('--port <number>', 'Preferred server port (default: 7891)', parseInt)
    .option('--no-browser', 'Do not open the browser automatically')
    .action(async (options: { repoRoot?: string; port?: number; browser?: boolean }) => {
      await graphVisualizeCommand({
        repoRoot: options.repoRoot,
        port: options.port,
        noBrowser: options.browser === false,
      });
    });

  // 이름은 임시다. 구조 추출 기반이 자리 잡으면 다시 정한다
  const structure = program
    .command('structure')
    .description(
      '레포 구조(패키지 의존, 공개 API, CI 잡, MCP 도구, 플러그인 자산)를 뽑고 두 시점을 비교한다',
    );

  const structureOptions = (cmd: Command) =>
    cmd
      .option('--repo-root <path>', '레포 루트 (기본은 cwd)')
      .option('--extractor <ids...>', '돌릴 추출기 ID (기본은 전부)')
      .option('--json', '에이전트가 파싱할 JSON으로')
      .option(
        '--trust',
        '툴체인을 돌리는 추출기와 사용자 추출기를 이번 실행에서 믿는다 (기억하지 않는다)',
      );

  structureOptions(
    structure.command('list').description('내장 추출기와 등록 파일의 사용자 추출기 목록'),
  ).action((o: StructureCliOptions) => printStructure(structureListCommand(o)));

  structureOptions(
    structure
      .command('extract')
      .description('한 시점의 구조를 뽑고 추출기별 시간을 낸다')
      .option('--ref <ref>', '커밋이나 브랜치 (기본은 작업 트리)')
      .option('--no-cache', '커밋 시점 캐시를 안 쓴다'),
  ).action((o: StructureCliOptions & { ref?: string }) =>
    printStructure(structureExtractCommand(o)),
  );

  structureOptions(
    structure
      .command('diff <base> [head]')
      .description(
        '두 시점의 구조를 비교한다. head를 비우면 작업 트리와 비교한다. head 시점의 rules.yaml(없으면 기본 위험 규칙)을 걸어 요약과 새 규칙 위반을 같이 낸다',
      )
      .option('--rules <path>', '레포 루트 기준 규칙 파일 (기본 .gestalt-structure/rules.yaml)')
      .option('--no-cache', '커밋 시점 캐시를 안 쓴다'),
  ).action((base: string, head: string | undefined, o: StructureCliOptions & { rules?: string }) =>
    printStructure(structureDiffCommand(base, head, o)),
  );

  structureOptions(
    structure
      .command('determinism')
      .description(
        '같은 시점에서 추출기를 두 번 돌려 출력이 바이트까지 같은지 본다. 다르면 종료 코드 1',
      )
      .option('--ref <ref>', '커밋이나 브랜치 (기본은 작업 트리)'),
  ).action((o: StructureCliOptions & { ref?: string }) =>
    printStructure(structureDeterminismCommand(o)),
  );

  structureOptions(
    structure
      .command('rules')
      .description(
        '.gestalt-structure/rules.yaml의 의존 금지 규칙을 검사하고 위반마다 의존 경로를 낸다. 위반이 있으면 종료 코드 1',
      )
      .option('--ref <ref>', '검사할 커밋이나 브랜치 (기본은 작업 트리)')
      .option('--base <ref>', '이 시점에 이미 있던 위반은 빼고 새 위반만 낸다')
      .option('--rules <path>', '레포 루트 기준 규칙 파일 (기본 .gestalt-structure/rules.yaml)')
      .option('--no-cache', '커밋 시점 캐시를 안 쓴다'),
  ).action((o: StructureCliOptions & { ref?: string; base?: string; rules?: string }) =>
    printStructure(structureRulesCommand(o)),
  );

  const snapshot = structure
    .command('snapshot')
    .description('구조 스냅샷을 받아들이고(adopt) 검사하고(check) 갱신한다(update)');
  const snapshotModes = [
    ['adopt', '지금 구조를 스냅샷으로 쓴다'],
    ['check', '스냅샷과 지금 구조를 비교한다. 바뀌었으면 종료 코드 1'],
    [
      'update',
      'adopt한 스냅샷 중 바뀐 것만 다시 쓰고 레지스트리에서 빠진 추출기의 스냅샷을 지운다',
    ],
  ] as const;
  for (const [mode, description] of snapshotModes) {
    structureOptions(
      snapshot
        .command(mode)
        .description(description)
        .option(
          '--dir <path>',
          '레포 루트 기준 스냅샷 디렉토리 (기본 .gestalt-structure/snapshots)',
        ),
    ).action((o: StructureCliOptions & { dir?: string }) =>
      printStructure(structureSnapshotCommand(mode, o)),
    );
  }

  structureOptions(
    structure
      .command('sweep <base> [head]')
      .description(
        'base..head 커밋을 하나씩 첫 부모와 비교해 구조를 많이 바꾼 커밋부터 세운다. head를 비우면 HEAD',
      )
      .option('--limit <n>', '최근 커밋부터 이만큼만 본다 (기본 200)')
      .option(
        '--bookmark-top <n>',
        '상위 n개 커밋을 북마크로 저장한다. 같은 이름이 있으면 건너뛴다',
      )
      .option('--bookmark-prefix <name>', '북마크 이름 앞부분 (기본 sweep)')
      .option('--no-cache', '커밋 시점 캐시를 안 쓴다'),
  ).action(
    (
      base: string,
      head: string | undefined,
      o: StructureCliOptions & { limit?: string; bookmarkTop?: string; bookmarkPrefix?: string },
    ) => printStructure(structureSweepCommand(base, head, o)),
  );

  const openInBlick = (run: (url: string) => ReturnType<typeof structureOpenCommand>) =>
    holdBlickServer(async (url) => {
      const { output, exitCode } = await run(url);
      console.log(output);
      if (exitCode !== 0) process.exitCode = exitCode;
      return exitCode === 0;
    });

  structureOptions(
    structure
      .command('render <extractor>')
      .description(
        '추출기 하나의 구조를 그림으로 그려 PNG로 쓴다. --base를 주면 바뀐 항목과 영향 받는 항목만 묶어 그린다. --open이면 Blick 화면에 연다',
      )
      .option('--base <ref>', '비교할 기준 ref')
      .option('--head <ref>', '그릴 시점 ref (기본은 작업 트리)')
      .option('--all', '--base를 줘도 안 바뀐 항목까지 전부 그린다')
      .option(
        '--renderer <id>',
        '렌더러 ID (기본은 공개 API와 라우트 추출기면 structure-api, DB 스키마 추출기면 structure-er, tetragon-policies면 structure-policy, github-agentic-workflows면 structure-chips, code-statistics면 structure-bars, command-output이면 structure-text-diff, repository-map이면 structure-packing, 그 밖은 --base에서 시그니처가 바뀌면 structure-api, 의존이나 참조 관계가 있으면 structure-graph, 없으면 --base는 structure-groups, 한 시점이나 --all은 structure-columns)',
      )
      .option('--title <text>', '그림 제목')
      .option('--out <path>', 'PNG 경로 (기본 .gestalt/structure/renders 아래)')
      .option('--open', 'Blick 화면에 열고 Ctrl+C까지 띄워 둔다')
      .option('--no-cache', '커밋 시점 캐시를 안 쓴다'),
  ).action((extractor: string, o: RenderCliOptions & { open?: boolean }) => {
    if (!o.open) return printStructure(structureRenderCommand(extractor, o));
    return openInBlick((url) =>
      structureOpenCommand(renderOpenRequest(extractor, o), o, {
        viewerUrl: () => Promise.resolve(url),
      }),
    );
  });

  const bookmark = structure
    .command('bookmark')
    .description('비교 지점(base, head, 추출기)을 이름으로 저장하고 다시 연다');
  const bookmarkOptions = (cmd: Command) =>
    cmd
      .option('--repo-root <path>', '레포 루트 (기본은 cwd)')
      .option('--json', '에이전트가 파싱할 JSON으로');
  bookmarkOptions(
    bookmark
      .command('save <name>')
      .description('비교 지점을 저장한다')
      .requiredOption('--base <ref>', '비교할 기준 ref')
      .requiredOption('--extractor <id>', '그릴 추출기 ID')
      .option('--head <ref>', '비교할 시점 ref (비우면 작업 트리)')
      .option('--renderer <id>', '렌더러 ID')
      .option('--note <text>', '메모')
      .option('--force', '같은 이름이 있으면 덮어쓴다'),
  ).action((name: string, o: BookmarkCliOptions) =>
    printStructure(structureBookmarkSaveCommand(name, o)),
  );
  bookmarkOptions(bookmark.command('list').description('저장한 북마크 목록')).action(
    (o: BookmarkCliOptions) => printStructure(structureBookmarkListCommand(o)),
  );
  bookmarkOptions(bookmark.command('remove <name>').description('북마크를 지운다')).action(
    (name: string, o: BookmarkCliOptions) =>
      printStructure(structureBookmarkRemoveCommand(name, o)),
  );
  bookmarkOptions(
    bookmark
      .command('open <name>')
      .description('북마크의 비교 지점을 그려 Blick 화면에 열고 Ctrl+C까지 띄워 둔다')
      .option('--renderer <id>', '북마크의 렌더러 대신 쓸 렌더러 ID')
      .option('--all', '안 바뀐 항목까지 전부 그린다')
      .option(
        '--trust',
        '툴체인을 돌리는 추출기와 사용자 렌더러를 이번 실행에서 믿는다 (기억하지 않는다)',
      ),
  ).action((name: string, o: StructureCliOptions & { renderer?: string; all?: boolean }) =>
    openInBlick((url) =>
      structureOpenCommand(
        {
          repoRoot: o.repoRoot ?? process.cwd(),
          bookmark: name,
          ...(o.renderer ? { renderer: o.renderer } : {}),
          ...(o.all ? { all: true } : {}),
        },
        o,
        { viewerUrl: () => Promise.resolve(url) },
      ),
    ),
  );

  const trust = structure
    .command('trust')
    .description('기억한 추출기와 렌더러 신뢰를 보고 지운다 (~/.gestalt/structure-trust.json)');
  bookmarkOptions(
    trust.command('list').description('이 레포에 기억한 신뢰와 지금 정의와 같은지'),
  ).action((o: TrustCliOptions) => printStructure(structureTrustListCommand(o)));
  bookmarkOptions(
    trust.command('revoke <id>').description('신뢰 하나를 지운다. 렌더러는 renderer:<id>로 적는다'),
  ).action((id: string, o: TrustCliOptions) => printStructure(structureTrustRevokeCommand(id, o)));

  const pr = program
    .command('pr')
    .description('로컬 PR 리뷰 — 에이전트끼리 주고받는 자리')
    .option('--repo-root <path>', 'Repository root (defaults to cwd)')
    .option('--author <actor>', '누가 하는지 (예: codex:worker-2). 없으면 GESTALT_ACTOR')
    .option('--json', '에이전트가 파싱할 JSON으로');

  const inherited = (cmd: ParentedCommand) =>
    parentOpts<{ repoRoot?: string; author?: string; json?: boolean }>(cmd);

  pr.command('create')
    .description('현재 HEAD로 PR을 만든다')
    .requiredOption('--title <title>', 'PR 제목')
    .option('--base <ref>', '갈라져 나온 기준 (기본 main)')
    .option('--head <ref>', '리뷰 대상 (기본 HEAD)')
    .option('--body-file <path>', '본문 파일. -면 stdin')
    .option('--spec <specId>', '이 PR이 나온 스펙 번호. 없으면 커밋의 Gestalt-Spec 줄에서 찾는다')
    .action((o, cmd) => prCreateCommand({ ...inherited(cmd), ...o }));

  pr.command('list')
    .description('PR 목록')
    .option('--status <status>', 'open | changes_requested | merged | closed')
    .action((o, cmd) => prListCommand({ ...inherited(cmd), ...o }));

  pr.command('show <id>')
    .description('PR 상세 — 라운드와 미해결 스레드')
    .action((id, o, cmd) => prShowCommand({ ...inherited(cmd), ...o, id }));

  pr.command('diff <id>')
    .description('PR의 diff')
    .action((id, o, cmd) => prDiffCommand({ ...inherited(cmd), ...o, id }));

  pr.command('checkout <id>')
    .description('PR head를 임시 워크트리로 떼어낸다 — 코드를 일부러 깨고 돌려볼 자리')
    .option('--remove', '떼어둔 워크트리를 지운다')
    .option('--force', '--remove와 함께: 커밋 안 된 변경이 있어도 지운다')
    .action((id, o, cmd) => prCheckoutCommand({ ...inherited(cmd), ...o, id }));

  pr.command('comment <id>')
    .description('인라인 코멘트를 단다')
    .requiredOption('--path <path>', '파일 경로')
    .option('--line <number>', '라인 번호. 없으면 파일 전반')
    .requiredOption('--body-file <path>', '본문 파일. -면 stdin')
    .option('--reply-to <commentId>', '스레드에 답글')
    .action((id, o, cmd) => prCommentCommand({ ...inherited(cmd), ...o, id }));

  pr.command('comments <id>')
    .description('코멘트 목록')
    .option('--unresolved', '안 끝난 것만')
    .action((id, o, cmd) => prCommentsCommand({ ...inherited(cmd), ...o, id }));

  pr.command('resolve <id> <commentId>')
    .description('코멘트 스레드를 종료한다')
    .action((id, commentId, o, cmd) =>
      prResolveCommand({ ...inherited(cmd), ...o, id, commentId }),
    );

  pr.command('review <id>')
    .description('판정을 남긴다')
    .requiredOption('--verdict <verdict>', 'approve | request-changes | comment')
    .option('--body-file <path>', '요약 파일. -면 stdin')
    .action((id, o, cmd) => prReviewCommand({ ...inherited(cmd), ...o, id }));

  pr.command('update <id>')
    .description('head를 지금 커밋으로 옮긴다')
    .option('--head <ref>', '옮길 대상')
    .action((id, o, cmd) => prUpdateCommand({ ...inherited(cmd), ...o, id }));

  pr.command('edit <id>')
    .description('제목과 본문을 고친다. 리뷰 판정도 라운드도 안 건드린다')
    .option('--title <title>', '새 제목')
    .option('--body-file <path>', '새 본문 파일. -면 stdin')
    .action((id, o, cmd) => prEditCommand({ ...inherited(cmd), ...o, id }));

  pr.command('merge <id>')
    .description('머지한다. 승인이 없어도 막지 않는다')
    .option('--delete-branch', '머지 뒤 브랜치를 지운다')
    .action((id, o, cmd) => prMergeCommand({ ...inherited(cmd), ...o, id }));

  pr.command('close <id>')
    .description('PR을 종료한다')
    .option('--reason <text>', '종료 이유')
    .action((id, o, cmd) => prCloseCommand({ ...inherited(cmd), ...o, id }));

  pr.command('prune')
    .description('붙잡아 둘 이유가 끝난 ref를 놓는다 — 머지된 PR의 base·head')
    .option('--checkouts', '체크아웃 자국도 놓는다. 되돌릴 수 없어 기본은 남긴다')
    .option('--dry-run', '무엇을 놓을지만 보여준다')
    .action((o, cmd) => prPruneCommand({ ...inherited(cmd), ...o }));

  pr.command('serve')
    .description('브라우저에서 PR을 읽는 웹 UI를 띄운다 (읽기 전용)')
    .option('--port <number>', '서버 포트 (기본 7892)', parseInt)
    .option('--no-browser', '브라우저를 자동으로 열지 않는다')
    .action(async (o, cmd) => {
      const opts = { ...inherited(cmd), ...o } as {
        repoRoot?: string;
        author?: string;
        json?: boolean;
        port?: number;
        browser?: boolean;
      };
      await prServeCommand({ ...opts, noBrowser: opts.browser === false });
    });

  pr.command('repos')
    .description('웹 UI가 열어 주는 레포 목록')
    .action((o, cmd) => prReposCommand({ ...inherited(cmd), ...o }));

  pr.command('unregister <key>')
    .description('그 레포를 웹 UI 목록에서 뺀다. 레포 자체는 안 건드린다')
    .action((key, o, cmd) => prUnregisterCommand({ ...inherited(cmd), ...o, key }));

  const peer = program
    .command('peer')
    .description('내 에이전트 세션 대화를 팀원에게 링크로 공유한다')
    .option('--json', '에이전트가 파싱할 JSON으로');

  const peerOpts = (cmd: ParentedCommand) => parentOpts<{ json?: boolean }>(cmd);

  peer
    .command('daemon')
    .description('peer 데몬을 띄운다. 옵션이 없으면 이 터미널에서 직접 뜬다')
    .option('--detach', '세션과 떨어진 프로세스로 띄우고 소켓이 답하면 끝난다')
    .option('--stop', '떠 있는 데몬을 멈춘다')
    .option('--wait <초>', '--detach와 --stop이 기다리는 시간 (기본 10초)')
    .action((o, cmd) => peerDaemonCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('share')
    .description('세션 하나를 공유하고 뷰어 주소를 출력한다')
    .option('--session <id>', '공유할 Claude Code sessionId')
    .option('--here', '이 명령을 친 Claude Code 세션을 공유한다 (/gestalt:share가 쓴다)')
    .option('--transcript <path>', '대화 기록 jsonl을 직접 지정 (로컬 검증용)')
    .option('--codex <id>', '공유할 Codex thread id나 rollout 경로 (읽기만, 메시지를 안 받는다)')
    .option('--tools <level>', '도구 출력 수준 full | summary | none (기본 summary, 앞 4KB)')
    .option('--expires <minutes>', '만료까지 분 (기본 480)')
    .option('--no-messages', '팀원이 이 세션에 메시지를 못 넣게 한다')
    .option(
      '--agent-peek',
      '팀원의 에이전트가 ges_peer peek으로 이 세션 요약을 가져가게 한다 (기본 꺼짐)',
    )
    .action((o, cmd) => peerShareCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('shares')
    .description('열린 공유 목록')
    .action((o, cmd) => peerSharesCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('unshare [id]')
    .description('공유를 종료한다')
    .option('--here', '이 명령을 친 Claude Code 세션으로 연 공유를 전부 종료한다')
    .action((id, o, cmd) => peerUnshareCommand({ ...peerOpts(cmd), ...o, id }));

  peer
    .command('kick <name>')
    .description('그 사람을 내 공유에서 끊는다. 공유가 열린 동안 다시 못 붙는다')
    .option('--share <id>', '이 공유에서만 (기본은 열린 공유 전부)')
    .option('--here', '이 명령을 친 Claude Code 세션으로 연 공유에서만')
    .action((name, o, cmd) => peerKickCommand({ ...peerOpts(cmd), ...o, name }));

  peer
    .command('approve <name>')
    .description('처음 붙으려고 기다리는 사람을 받아 준다')
    .option('--share <id>', '이 공유에서만 (기본은 열린 공유 전부)')
    .option('--here', '이 명령을 친 Claude Code 세션으로 연 공유에서만')
    .action((name, o, cmd) => peerApproveCommand({ ...peerOpts(cmd), ...o, name }));

  peer
    .command('deny <name>')
    .description('처음 붙으려고 기다리는 사람을 거절한다')
    .option('--share <id>', '이 공유에서만 (기본은 열린 공유 전부)')
    .option('--here', '이 명령을 친 Claude Code 세션으로 연 공유에서만')
    .action((name, o, cmd) => peerDenyCommand({ ...peerOpts(cmd), ...o, name }));

  peer
    .command('config')
    .description('이 기기의 공유 설정을 보거나 바꾼다')
    .option('--first-watch <mode>', '처음 붙는 팀원을 ask(물어보기, 기본) 또는 team(바로 허용)으로')
    .action((o, cmd) => peerConfigCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('status')
    .description('데몬 상태')
    .action((o, cmd) => peerStatusCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('init')
    .description('팀을 만들고 첫 관리자가 된다')
    .option('--name <name>', '팀에서 쓸 내 이름')
    .option('--relay <url>', '팀 릴레이 주소 (ws://호스트:포트 또는 wss://)')
    .action((o, cmd) => peerInitCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('invite')
    .description('1회용 초대 코드를 만든다 (관리자만, 24시간 유효)')
    .option('--name <name>', '초대할 사람 이름')
    .action((o, cmd) => peerInviteCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('join <code>')
    .description('초대 코드로 팀에 든다. 관리자 데몬이 명단에 서명해야 끝난다')
    .option('--wait <seconds>', '관리자 서명을 기다릴 시간 (기본 60)')
    .action((code, o, cmd) => peerJoinCommand({ ...peerOpts(cmd), ...o, code }));

  peer
    .command('remove <name>')
    .description('그 사람의 기기를 명단에서 뺀다 (관리자만)')
    .action((name, o, cmd) => peerRemoveCommand({ ...peerOpts(cmd), ...o, name }));

  peer
    .command('members')
    .description('팀 명단')
    .action((o, cmd) => peerMembersCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('watch <link>')
    .description('팀원의 공유 링크를 로컬 뷰어로 연다')
    .option('--no-open', '브라우저를 열지 않고 주소만 출력')
    .action((link, o, cmd) => peerWatchCommand({ ...peerOpts(cmd), ...o, link }));

  peer
    .command('watches')
    .description('보고 있는 원격 공유 목록')
    .action((o, cmd) => peerWatchesCommand({ ...peerOpts(cmd), ...o }));

  peer
    .command('unwatch <id>')
    .description('원격 공유 보기를 멈춘다')
    .action((id, o, cmd) => peerUnwatchCommand({ ...peerOpts(cmd), ...o, id }));

  peer
    .command('send <watchId> [body...]')
    .description('보고 있는 원격 공유의 주인 세션에 메시지를 넣는다. 본문이 없으면 표준 입력')
    .action((watch, body, o, cmd) =>
      peerSendCommand({ ...peerOpts(cmd), ...o, watch, body: body ?? [] }),
    );

  peer
    .command('messages [watchId]')
    .description('보기 id를 주면 내가 보낸 메시지 상태, 없으면 내 공유가 받은 메시지 기록')
    .action((watch, o, cmd) => peerMessagesCommand({ ...peerOpts(cmd), ...o, watch }));

  peer
    .command('relay')
    .description('팀 릴레이를 이 터미널에서 직접 띄운다')
    .option('--team <id>', '팀 id (관리자의 init 출력)')
    .option('--port <port>', '포트 (기본 8443)')
    .option('--host <host>', '붙을 주소 (기본 0.0.0.0)')
    .option('--tls-cert <path>', 'TLS 인증서 PEM')
    .option('--tls-key <path>', 'TLS 개인키 PEM')
    .action((o) => peerRelayCommand(o));

  program
    .command('blick')
    .description(
      'interview, spec, execute 흐름을 읽는 읽기 전용 뷰어 (~/.gestalt/events.db). 같은 포트에 모든 레포의 컨덕터 주문 탭도 연다',
    )
    .option('--out <file>', '서버 없이 열리는 HTML 파일로 뽑는다')
    .option('--all', '현재 레포로 좁히지 않고 모든 세션을 보인다')
    .option('--port <port>', '서버 포트. 비우면 7914부터 빈 포트를 찾는다 (browse와 같은 서버)')
    // 옛 플래그. 주문 링크가 같은 페이지 주문 탭으로 가서 값은 쓰지 않고 받기만 한다
    .addOption(legacyPortOption('blick'))
    .action((o) => blickCommand(dropLegacyPort('blick', o)));

  const device = program
    .command('device')
    .description('Android와 iOS의 실기기, 에뮬레이터, 시뮬레이터 화면을 읽고 조작한다');

  const deviceCommand = (nameAndArgs: string, description: string, platformRequired = false) => {
    const platform = new Option('--platform <platform>', '기기 플랫폼').choices(['android', 'ios']);
    return device
      .command(nameAndArgs)
      .description(description)
      .addOption(platformRequired ? platform.makeOptionMandatory() : platform)
      .addOption(
        new Option('--target <kind>', '기기 종류로 좁힌다').choices([
          'real',
          'emulator',
          'simulator',
        ]),
      )
      .option('--device <id>', 'list가 보여준 기기 id. 쓸 수 있는 기기가 둘 이상이면 필요하다')
      .option('--json', '에이전트가 파싱할 JSON으로');
  };

  deviceCommand('list', '붙어 있는 기기 목록').action((o) =>
    deviceActionCommand({ type: 'list_devices' }, o),
  );

  deviceCommand('read', '화면 요소의 가운데 좌표, 역할, 라벨, 값을 읽는다').action((o) =>
    deviceActionCommand({ type: 'read_screen' }, o),
  );

  deviceCommand('tap [label]', '라벨이나 좌표로 한 번 누르고 화면을 다시 읽는다')
    .option('--at <x,y>', '라벨 대신 누를 좌표', parsePoint)
    .action((label, o) => deviceTapCommand(label, o));

  deviceCommand('input <text>', '포커스된 칸에 글자를 넣는다').action((text, o) =>
    deviceActionCommand({ type: 'input_text', text }, o),
  );

  deviceCommand('swipe', '한 좌표에서 다른 좌표로 민다')
    .requiredOption('--from <x,y>', '시작 좌표', parsePoint)
    .requiredOption('--to <x,y>', '끝 좌표', parsePoint)
    .option('--duration <ms>', '미는 시간(밀리초)', parseDuration)
    .action(({ from, to, duration, ...o }) =>
      deviceActionCommand(
        { type: 'swipe', from, to, ...(duration !== undefined && { durationMs: duration }) },
        o,
      ),
    );

  deviceCommand('back', '뒤로 간다').action((o) => deviceActionCommand({ type: 'back' }, o));

  deviceCommand(
    'launch <appId>',
    '앱을 연다. appId는 Android는 패키지 이름, iOS는 번들 ID다',
  ).action((appId, o) => deviceActionCommand({ type: 'launch_app', appId }, o));

  deviceCommand('capture', '스크린샷을 찍는다. --research면 개인정보를 가린 사본만 남긴다')
    .option('--out <path>', '저장할 png 경로 (기본은 임시 폴더). 가리지 않은 원본이다')
    .option('--research', '개인정보를 가린 사본만 .gestalt/research에 남긴다')
    .option('--slug <slug>', '--research: .gestalt/research 아래 폴더 이름')
    .option('--capture-id <id>', '--research: 사본의 파일 이름(확장자 제외)')
    .option('--repo-root <path>', '--research: 사본을 저장할 레포 (기본은 cwd)')
    .action((o) => deviceCaptureCommand(o));

  deviceCommand('dnd', '방해 금지를 켜거나 켜기 전 상태로 되돌린다')
    .addArgument(new Argument('<mode>', '할 일').choices(['on', 'off', 'status']))
    .action((mode, o) => deviceActionCommand({ type: 'dnd', mode }, o));

  deviceCommand(
    'stop',
    'iOS에서 다음 명령에 다시 쓰려고 켜 둔 러너를 끈다. --device를 빼면 다른 작업이 쓰는 러너까지 꺼진다. 안 꺼도 5분 동안 안 쓰면 스스로 꺼진다',
  ).action((o) => deviceActionCommand({ type: 'stop' }, o));

  deviceCommand(
    'setup',
    'Android는 보조 앱을 빌드해 기기에 깔고 iOS는 러너를 빌드만 한다. iOS 실기기를 자동 서명으로 빌드하면 기기가 애플 개발 팀에 등록되고 앱 ID가 생긴다',
    true,
  ).action((o) => deviceStepsCommand('setup', o));

  deviceCommand('doctor', '기기 연결과 셋업 상태를 점검한다', true).action((o) =>
    deviceStepsCommand('doctor', o),
  );

  const lens = program
    .command('lens')
    .description('읽기 렌즈 — 논문 PDF, 웹 글, 팟캐스트를 문단 단위 원문으로 받는다')
    .option('--repo-root <path>', 'Repository root (defaults to cwd)')
    .option('--json', '에이전트가 파싱할 JSON으로');

  const lensInherited = (cmd: { parent?: { opts(): Record<string, unknown> } }) =>
    (cmd.parent?.opts() ?? {}) as { repoRoot?: string; json?: boolean };

  lens
    .command('ingest <input>')
    .description(
      'PDF나 웹 주소, 오디오에서 문단 단위 원문(transcript.json)과 표, 그림(source.json)을 만든다',
    )
    .option('--slug <slug>', '저장 폴더 이름 (기본: 제목과 주소 해시)')
    .option('--kind <kind>', '자료 종류를 직접 정한다: pdf, web, podcast')
    .option('--episode <n>', '팟캐스트 피드에서 고를 에피소드. 0이 최신 (기본 0)')
    .option('--whisper-model <name>', '팟캐스트 받아쓰기 faster-whisper 모델 (기본 small)')
    .option('--url <address>', '로컬 HTML 파일의 원래 주소 (Orca 내장 브라우저에서 꺼낸 페이지)')
    .option('--no-speakers', '팟캐스트 화자 구분을 건너뛴다 (기본은 sherpa-onnx로 가른다)')
    .action((input, o, cmd) => lensIngestCommand(input, { ...lensInherited(cmd), ...o }));

  lens
    .command('knowledge <slug>')
    .description(
      '내 노트 폴더에서 원문 이름(FlavorGraph, NMI 같은)과 겹치는 줄을 찾아 knowledge.json에 둔다',
    )
    .option(
      '--source <dir>',
      '지식 소스 폴더. 여러 번 쓸 수 있다. gestalt.json의 lens.knowledgeSources와 합친다',
      (v: string, prev: string[] = []) => [...prev, v],
    )
    .action((slug, o, cmd) => lensKnowledgeCommand(slug, { ...lensInherited(cmd), ...o }));

  lens
    .command('panels <slug> <figure> <count>')
    .description('원문 그림의 장면 수를 source.json에 적는다. C 재구성 슬라이더 칸 수의 상한이다')
    .action((slug, figure, count, o, cmd) =>
      lensPanelsCommand(slug, figure, count, { ...lensInherited(cmd), ...o }),
    );

  lens
    .command('notes <action> [dirs...]')
    .description(
      '내 노트 연결(~/.gestalt/lens.json). list, detect(후보 찾기), add, remove, notion-on, notion-off, decline(쓰지 않음)',
    )
    .option(
      '--scan <dir>',
      'detect에서 더 훑을 폴더. 여러 번 쓸 수 있다 (스킬은 Orca에 등록된 레포를 넘긴다)',
      (v: string, prev: string[] = []) => [...prev, v],
    )
    .action((action, dirs, o, cmd) =>
      lensNotesCommand(action, dirs ?? [], { ...lensInherited(cmd), ...o }),
    );

  lens
    .command('attach <slug> [file]')
    .description(
      '맥락 카드와 연결 카드를 이미 합친 리포트에 붙이고 merge 검사를 다시 돌린다. --cards나 --links로 한 필드만 바꿀 수 있다',
    )
    .option('--cards <path>', '카드와 카드 한계 줄 파일 (cards, limits). 이 필드만 바꾼다')
    .option('--links <path>', '연결 카드 파일 (links). 이 필드만 바꾼다')
    .option('--report <key>', '붙일 리포트 키 (기본: 처음 보이는 리포트)')
    .action((slug, file, o, cmd) => lensAttachCommand(slug, file, { ...lensInherited(cmd), ...o }));

  lens
    .command('context-input <slug>')
    .description('links를 뺀 리포트 사본을 낸다. 연결 카드를 쓰는 에이전트에게 줄 입력이다')
    .option('--report <key>', '고를 리포트 키 (기본: 처음 보이는 리포트)')
    .option('--out <file>', '파일로 쓴다 (기본: stdout)')
    .option('--with-transcript', 'transcript 문단을 { i, text }로 함께 싣는다')
    .action((slug, o, cmd) => lensContextInputCommand(slug, { ...lensInherited(cmd), ...o }));

  lens
    .command('ui <slug>')
    .description(
      '마크다운과 JSX로 쓴 화면 하나를 검사해 소섹션에 붙인다. 오류가 있으면 줄 번호와 함께 돌려주고 저장하지 않는다',
    )
    .requiredOption('--section <id>', '붙일 소섹션 id')
    .option('--file <path>', '화면 문서(.mdx)')
    .option('--report <key>', '붙일 리포트 키 (기본: 뷰어가 처음 보여 주는 리포트)')
    .option('--check <path>', '다른 에이전트가 낸 식 판정(JSON). 틀린 식이 있으면 붙이지 않는다')
    .option('--remove', '이 소섹션의 화면 문서를 지운다')
    .action((slug, o, cmd) => lensUiCommand(slug, { ...lensInherited(cmd), ...o }));

  lens
    .command('ui-formulas <slug>')
    .description('화면 문서의 계산과 조건을 원문과 묶어 낸다. 식을 판정할 에이전트에게 줄 입력이다')
    .requiredOption('--section <id>', '붙일 소섹션 id')
    .requiredOption('--file <path>', '화면 문서(.mdx)')
    .option('--report <key>', '붙일 리포트 키 (기본: 뷰어가 처음 보여 주는 리포트)')
    .option('--out <path>', '파일로 쓴다 (기본: stdout)')
    .action((slug, o, cmd) => lensUiFormulasCommand(slug, { ...lensInherited(cmd), ...o }));

  lens
    .command('ui-guide')
    .description('lens ui 문서의 작성 지침과 컴포넌트 목록을 찍는다')
    .action(() => lensUiGuideCommand());

  const digest = program
    .command('digest')
    .description('영상 요약 — 스크립트 수집, 프레임, 뷰어')
    .option('--repo-root <path>', 'Repository root (defaults to cwd)')
    .option('--json', '에이전트가 파싱할 JSON으로');

  const digestInherited = (cmd: ParentedCommand) =>
    parentOpts<{ repoRoot?: string; json?: boolean }>(cmd);

  digest
    .command('ingest <input>')
    .description('유튜브 주소나 영상 파일에서 문장 단위 스크립트(transcript.json)를 만든다')
    .option('--lang <code>', '자막 언어 (기본: 영상 원어)')
    .option('--slug <slug>', '저장 폴더 이름 (기본: 제목과 영상 id)')
    .option('--whisper', '자막이 있어도 faster-whisper로 받아쓴다')
    .option('--whisper-model <name>', 'faster-whisper 모델 (기본 large-v3)')
    .option('--slides <pdf>', '발표 슬라이드 PDF 파일 또는 주소를 함께 수집한다')
    .option('--ocr', '스크립트를 만든 뒤 화면 글자도 읽어 ocr.json에 둔다 (tesseract 필요)')
    .option('--ocr-interval <sec>', '화면 글자를 읽는 간격 (기본 10초)')
    .action((input, o, cmd) => digestIngestCommand(input, { ...digestInherited(cmd), ...o }));

  digest
    .command('ocr <slug>')
    .description('일정 간격으로 프레임을 뽑아 화면 글자를 읽고 ocr.json에 둔다 (tesseract 필요)')
    .option('--interval <sec>', '읽는 간격 (기본 10초)')
    .option('--lang <tess>', 'tesseract 언어, kor+eng 꼴 (기본: 스크립트 언어에서 고름)')
    .action((slug, o, cmd) => digestOcrCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('scenes <slug>')
    .description(
      'shots가 고를 후보 장면을 scenes.json에 둔다. ocr.json이 있으면 화면 글자로, 없으면 장면 전환으로 고른다',
    )
    .action((slug, o, cmd) => digestScenesCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('comments <slug>')
    .description('유튜브 댓글을 인기순으로 받아 comments.json에 둔다 (작성자 정보는 저장 안 함)')
    .option('--max <n>', '받을 댓글 수, 1~1000 (기본 200)')
    .action((slug, o, cmd) => digestCommentsCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('frames <slug>')
    .description('digest.json의 소섹션 frameSec마다 프레임을 뽑고 shots 장면은 720p로 뽑는다')
    .option('--force', '이미 뽑은 프레임도 다시 뽑는다')
    .action((slug, o, cmd) => digestFramesCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('validate <slug>')
    .description('digest.json을 스키마와 lint로 검사한다')
    .action((slug, o, cmd) => digestValidateCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('render <slug>')
    .description('digest.json으로 뷰어 HTML과 마크다운을 만든다')
    .option('--inline-frames', '프레임을 HTML 안에 넣는다 (파일 하나로 들고 다닐 때)')
    .option(
      '--no-crops',
      '읽기 렌즈 원문 쪽 그림과 원문에서 잘라낸 표와 그림을 빼고 그린다. 노트 연결 카드도 빠진다 (공유할 때)',
    )
    .action((slug, o, cmd) => digestRenderCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('export <slug>')
    .description('요약을 다른 형식으로 내보낸다')
    .option('--md', '마크다운으로')
    .option('--out <path>', '저장 경로 (기본: 첫 리포트는 digest.md, 나머지는 digest.<키>.md)')
    .option('--report <key>', '내보낼 리포트 키 (기본: 첫 리포트)')
    .action((slug, o, cmd) => digestExportCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('merge <slug> <reportFile>')
    .description('리포트 한 벌을 digest.json에 합친다. 같은 키면 바꿔 끼운다')
    .option(
      '--extension',
      '템플릿으로 만든 확장 리포트를 합친다. 템플릿과 언어가 같으면 바꿔 끼운다',
    )
    .action((slug, reportFile, o, cmd) =>
      digestMergeCommand(slug, reportFile, { ...digestInherited(cmd), ...o }),
    );

  digest
    .command('templates')
    .description('확장 리포트 템플릿 목록 (기본 템플릿과 .gestalt/digest/templates/)')
    .action((o, cmd) => digestTemplatesCommand({ ...digestInherited(cmd), ...o }));

  digest
    .command('template <id>')
    .description('템플릿의 요약 지시를 출력한다. 요약 에이전트에게 그대로 넘긴다')
    .action((id, o, cmd) => digestTemplateCommand(id, { ...digestInherited(cmd), ...o }));

  digest
    .command('followup-candidates <slug>')
    .description('구간 리포트의 기존 인용과 관련된 뒤쪽 원문 후보를 찾는다')
    .requiredOption('--report <file>', '구간 리포트 초안 JSON')
    .action((slug, o, cmd) =>
      digestFollowupCandidatesCommand(slug, { ...digestInherited(cmd), ...o }),
    );

  digest
    .command('slice <slug>')
    .description(
      '구간 리포트용으로 스크립트를 그 구간 문장만 잘라 저장한다. 문장 번호는 그대로 둔다',
    )
    .requiredOption('--range <from-to>', '영상 시각 구간 (예: 1:30-5:00, 90-300)')
    .action((slug, o, cmd) => digestSliceCommand(slug, { ...digestInherited(cmd), ...o }));

  digest
    .command('translate-apply <slug> <file>')
    .description(
      '스크립트 번역({ lang, items: [{ i, translation }] })을 문장 번호로 붙인다. 언어가 바뀌면 이전 번역을 지운다',
    )
    .action((slug, file, o, cmd) =>
      digestTranslateApplyCommand(slug, file, { ...digestInherited(cmd), ...o }),
    );

  digest
    .command('serve [slug]')
    .description('뷰어를 로컬 서버(127.0.0.1)로 띄운다. slug를 생략하면 요약 보관함을 연다')
    .option('--port <n>', '포트 (기본: 7893부터 빈 곳)')
    .option('--no-browser', '브라우저를 열지 않는다')
    .option(
      '--allow-host <name...>',
      '127.0.0.1 말고 받을 Host 이름. 테일스케일 serve 같은 앞단 프록시 이름을 직접 넘길 때만 쓴다',
    )
    .action((slug, o, cmd) => digestServeCommand(slug, { ...digestInherited(cmd), ...o }));

  const profile = program
    .command('profile')
    .description(
      '사용자 전역 프로필(~/.gestalt/profile.json). review와 ship 스킬이 기본값을 여기서 읽는다',
    );

  profile
    .command('show')
    .description('프로필이 정한 값과 경고. 파일이 없거나 깨졌으면 비어 있는 채로 나온다')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o: { json?: boolean }) => {
      const { profileShowCommand } = await import('./commands/profile.js');
      profileShowCommand(o);
    });

  const reviewLoop = program
    .command('review-loop')
    .description('남의 PR 리뷰 루프가 쓰는 조회 — 판정에 쓰는 수를 여기서 낸다');

  reviewLoop
    .command('state')
    .description('PR 상태와 미대응 스레드 수, 다음에 할 일을 한 번에')
    .requiredOption('--pr <target>', 'PR 번호나 URL')
    .option('--me <login>', '내 로그인. 없으면 상태 자리 캐시나 gh api user')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => reviewLoopStateCommand(o));

  reviewLoop
    .command('baseline')
    .description(
      '리뷰가 코멘트를 달기 직전의 스레드 id 를 적는다. verdict 가 이번 라운드 스레드를 가른다',
    )
    .requiredOption('--pr <target>', 'PR 번호나 URL')
    .requiredOption('--round <n>', '이번 라운드 번호')
    .option('--me <login>', '내 로그인. 없으면 상태 자리 캐시나 gh api user')
    .action((o) => reviewLoopBaselineCommand(o));

  reviewLoop
    .command('verdict')
    .description('2.2 판정표 — 변경 요청, 코멘트, 승인 중 무엇을 낼지')
    .requiredOption('--pr <target>', 'PR 번호나 URL')
    .requiredOption('--round <n>', '이번 라운드 번호')
    .requiredOption('--overall-approved <bool>', 'review 가 낸 verdict.overallApproved true|false')
    .option('--approve-when-no-blocking', '이번 라운드에 새로 단 스레드는 승인을 안 막는다')
    .option('--no-approve-when-no-blocking', '미대응 스레드가 하나라도 있으면 승인하지 않는다')
    .option('--me <login>', '내 로그인. 없으면 상태 자리 캐시나 gh api user')
    .action((o) => reviewLoopVerdictCommand(o));

  reviewLoop
    .command('dir')
    .description('상태 자리의 뿌리. 대상을 아직 못 가린 단계가 쓴다')
    .option('--create', '없으면 만든다')
    .action((o) => reviewLoopDirCommand(o));

  reviewLoop
    .command('resolve')
    .description('대상에서 PR 번호와 레포와 상태 자리를 한 번에 — 라운드 내내 이걸 읽는다')
    .requiredOption('--pr <target>', 'PR 번호나 URL')
    .option('--create', '상태 자리를 만든다')
    .action((o) => reviewLoopResolveCommand(o));

  reviewLoop
    .command('parse <target>')
    .description('번호나 #번호나 PR URL에서 번호와 레포를 읽는다')
    .option('--json', 'prNumber와 owner와 repo를 JSON으로')
    .action((target, o) => reviewLoopParseCommand({ target, ...o }));

  reviewLoop
    .command('rounds')
    .description('라운드 기록과 원격 없는 레포에서 앞서 받은 답. 대상을 안 주면 현재 브랜치 자리')
    .option('--pr <target>', 'PR 번호나 URL')
    .option('--dir <path>', '기록을 둘 디렉토리')
    .option('--branch <name>', 'PR 없는 리뷰의 브랜치')
    .action((o) => reviewRoundsCommand(o));

  reviewLoop
    .command('review-md')
    .description('레포 루트의 REVIEW.md를 갈라진 커밋(merge-base) 내용으로 읽어 JSON으로 낸다')
    .option('--pr <target>', 'PR 번호나 URL. --base, --head와 같이 못 쓴다')
    .option('--base <ref>', '비교할 base 커밋. 안 주면 기본 브랜치')
    .option('--head <ref>', '리뷰할 커밋이나 브랜치. 안 주면 HEAD')
    .action((o) => reviewMdCommand(o));

  reviewLoop
    .command('approve-gate')
    .description('이번 라운드에 APPROVE 를 내도 되는지. 막히면 COMMENT 로 내린다')
    .option('--pr <target>', 'PR 번호나 URL. APPROVE 면 이 PR의 위험 등급도 본다')
    .option('--dir <path>', '기록을 둘 디렉토리')
    .option('--branch <name>', 'PR 없는 리뷰의 브랜치')
    .option('--scope <scope>', '사용자 명시 범위 precondition|thisRound|none', 'none')
    .option(
      '--issue <name>',
      '이번 라운드 이슈 lookupBlocked|noGitHubRemote|relatedPrUnconfirmed (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--reference-check-skipped', '참조 검사를 비워둔 채 진행했다')
    .option('--user-choice <choice>', '조회 막힘 질문의 답 proceedWithoutRefs|wait')
    .option('--auto-consent', 'ⓢ 자동 판정 동의. 명시로 치지 않는다')
    .option('--event <event>', '내려던 이벤트 APPROVE|COMMENT|REQUEST_CHANGES', 'APPROVE')
    .option('--round <n>', '라운드 번호. 없으면 마지막 기록 다음')
    .option('--record', '판정 결과를 라운드 기록에 남긴다')
    .action((o) => approveGateCommand(o));

  const harnessRefs = program
    .command('harness-refs')
    .description('하네스 PR의 레포 간 참조 후보. review 스킬 1단계 뒤에 부른다');

  harnessRefs
    .command('related-prs')
    .description('연관 PR을 찾아 확정 수준을 매긴다. 조회가 막히면 status blocked')
    .requiredOption('--mode <mode>', '확정 기준 표의 열 ship|reviewLoop')
    .option('--pr <target>', '이번 PR 번호나 URL. ship은 PR이 없으면 비운다')
    .option('--repo <owner/name>', '이번 PR의 레포. 없으면 --pr URL, collect 결과, origin 순')
    .option('--candidates <path>', 'harness-refs collect --json 결과 파일')
    .option(
      '--related-repo <owner/name>',
      '관련 레포 추가 (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--branch <name>', '이번 PR 브랜치. 없으면 gh나 현재 브랜치')
    .option('--author <login>', '이번 PR 작성자. 없으면 gh')
    .option('--title <text>', 'PR이 아직 없을 때 제목')
    .option('--body-file <path>', 'PR 본문 파일. PR이 아직 없을 때 쓴다')
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsRelatedPrsCommand(o));

  harnessRefs
    .command('three-state')
    .description('레포를 넘는 참조를 main, 연관 PR head, 둘 다 머지된 뒤에서 판정한다')
    .requiredOption('--candidates <path>', 'harness-refs collect --json 결과 파일')
    .requiredOption('--related-prs <path>', 'harness-refs related-prs --json 결과 파일')
    .option('--repo <owner/name>', '이번 PR의 레포. 없으면 collect 결과')
    .option(
      '--repo-dir <path>',
      '참조 대상 레포 로컬 clone. owner/name=경로 꼴도 받는다 (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option(
      '--default-branch <owner/name=branch>',
      '대상 레포 기본 브랜치 (여러 번). 없으면 origin/HEAD',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option(
      '--confirm <owner/name#n>',
      'ship ⓐ에서 사용자가 확인한 연관 PR (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsThreeStateCommand(o));

  const followup = harnessRefs
    .command('followup')
    .description('다음 PR로 미룬 작업의 표시를 찾고 후속 PR이 이행하는지 본다');

  followup
    .command('build')
    .description('다음 PR로 미룬 스레드를 resolve할 때 답글에 붙일 후속 마커를 만든다')
    .requiredOption('--pr <target>', '지금 리뷰 중인 PR 번호나 URL (마커의 원래 PR)')
    .option('--repo <owner/name>', '원래 PR의 레포. 없으면 --pr URL, origin 순')
    .requiredOption('--thread-id <id>', 'resolve할 리뷰 스레드 id')
    .requiredOption('--target-repo <owner/name>', '후속 작업을 할 레포')
    .option('--work <text>', '후속 PR에서 할 작업 (500자 이하)')
    .option('--work-file <path>', '작업 문장을 담은 파일. --work 대신 쓴다')
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsFollowupBuildCommand(o));

  followup
    .command('find')
    .description('관련 레포의 머지된 PR 코멘트에서 이번 레포를 가리키는 후속 마커를 찾는다')
    .option('--repo <owner/name>', '후속 PR의 레포. 없으면 --pr URL, collect 결과, origin 순')
    .option('--pr <target>', '후속 PR 번호나 URL. 이 PR로 이행된 마커도 남긴다')
    .option('--candidates <path>', 'harness-refs collect --json 결과 파일 (관련 레포를 읽는다)')
    .option(
      '--related-repo <owner/name>',
      '관련 레포 추가 (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option(
      '--trusted-author <login>',
      '마커를 믿을 작성자 추가 (여러 번). 원래 PR 작성자와 gh 사용자는 늘 포함',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsFollowupFindCommand(o));

  followup
    .command('check')
    .description('후속 PR 본문과 diff가 마커의 작업을 이행하는지 본다')
    .requiredOption('--markers <path>', 'harness-refs followup find --json 결과 파일')
    .option('--pr <target>', '후속 PR 번호나 URL')
    .option('--repo <owner/name>', '후속 PR의 레포')
    .option('--body-file <path>', 'PR 본문 파일. 주면 gh로 읽지 않는다')
    .option('--diff-file <path>', 'PR diff 파일. 주면 gh로 읽지 않는다')
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsFollowupCheckCommand(o));

  harnessRefs
    .command('collect')
    .description('검출기 여섯 개의 후보와 조회 막힘을 JSON 하나로 모은다. 리뷰를 막지 않는다')
    .requiredOption('--base <sha>', '비교 기준 커밋')
    .requiredOption('--head <sha>', '리뷰할 커밋. 워킹트리가 이 커밋이어야 한다')
    .option('--backend <kind>', '역방향 검색 백엔드 local|github', 'local')
    .option(
      '--repo-dir <path>',
      '관련 레포 로컬 clone. owner/name=경로 꼴도 받는다 (여러 번)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--refresh', '관련 레포 탐지 캐시와 코드 검색 결과 캐시를 무시한다')
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsCollectCommand(o));

  harnessRefs
    .command('clones')
    .description('collect가 워크트리마다 받아 둔 관련 레포 클론')
    .command('prune')
    .description(
      '워크트리가 지워졌거나 오래 안 쓴 클론을 지운다. collect도 시작할 때 같은 기준으로 지운다',
    )
    .option('--all', '기준과 상관없이 전부 지운다. 도는 수집이 있으면 그 수집의 검색이 빈다')
    .option('--max-idle-days <n>', '이 일수 넘게 안 쓴 클론을 지운다 (기본 7)')
    .option('--json', 'stdout에 JSON만')
    .action((o) => harnessRefsClonesPruneCommand(o));

  program
    .command('humanize-scan')
    .description(
      '원문에서 실제로 걸린 S1 룰만 처방과 함께 추린다 (exit 0 걸림 / 10 없음, 파일 여럿이면 우선순위로 하나로 합친다)',
    )
    .option(
      '--file <path>',
      '스캔할 텍스트 파일 (여러 번 지정 가능)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--register <doc|chat|report>', '어느 말투 기준으로 볼지 (기본 doc)', 'doc')
    .option('--json', '스캔 결과를 JSON으로')
    .action((options: { file: string[]; register?: string; json?: boolean }) => {
      if (options.file.length === 0) {
        console.error("required option '--file <path>' not specified");
        process.exit(1);
      }
      humanizeScanCommand(options);
    });

  program
    .command('humanize-check')
    .description('Judge a humanized draft against the rulebook (exit 0 pass / 1 warn / 2 abort)')
    .requiredOption('--before <path>', 'Original text file')
    .requiredOption('--after <path>', 'Humanized text file')
    .option('--register <doc|chat|report>', 'Register to judge against (default: doc)', 'doc')
    .option('--attempt <n>', 'Which humanize attempt this is (default: 1)', '1')
    .option('--json', 'Emit the full report as JSON')
    .action(
      (options: {
        before: string;
        after: string;
        register?: string;
        attempt?: string;
        json?: boolean;
      }) => {
        humanizeCheckCommand(options);
      },
    );

  program
    .command('explain-check')
    .description('설명본이 그 대상에게 읽히는 글인지 판정한다 (exit 0 통과 / 1 경고 / 2 중단)')
    .requiredOption('--source <path>', '설명하려는 원문 파일')
    .requiredOption('--explain <path>', '설명본 파일')
    // 기본값을 여기 안 적는다. commander 가 채우면 audience.ts 의 DEFAULT_AUDIENCE 가
    // CLI 경로에서 죽은 코드가 되고 기본값이 두 자리로 갈린다
    .option('--audience <nontech|junior|peer|manager|exec|outsider>', '누가 읽는지 (기본 peer)')
    .option('--judge', '사실 정확도 축을 심판 모델에게 맡긴다 (나머지 여섯 축은 항상 코드가 잰다)')
    .option('--attempt <n>', '몇 번째 설명본인지 (기본 1)', '1')
    .option('--json', '판정 결과를 JSON으로')
    .action(
      async (options: {
        source: string;
        explain: string;
        audience?: string;
        judge?: boolean;
        attempt?: string;
        json?: boolean;
      }) => {
        await explainCheckCommand(options);
      },
    );

  program
    .command('explain-eval')
    .description('설명 프롬프트 두 벌을 같은 케이스로 돌려 항목별 통과율을 비교한다')
    .requiredOption('--a <path>', '기준이 되는 AGENT.md')
    .option('--b <path>', '비교할 AGENT.md. 비우면 에이전트 없이 돌린 베이스라인과 비교한다')
    .option('--cases <path>', `케이스 파일 (기본 ${DEFAULT_CASES_PATH})`)
    .option('--json', '결과를 JSON으로')
    .action(async (options: { a: string; b?: string; cases?: string; json?: boolean }) => {
      await explainEvalCommand(options);
    });

  program
    .command('explain-view')
    .description('설명본과 구절 짝 파일로 산문과 코드 나란히 보기 HTML을 쓴다')
    .requiredOption('--explain <path>', '설명본 파일')
    .requiredOption('--anchors <path>', '구절과 코드 줄 짝 JSON (배열이나 { anchors: [...] })')
    .option('--root <dir>', '짝의 file 경로를 읽을 레포 루트 (기본 현재 디렉토리)')
    .option('--out <path>', '쓸 HTML 경로 (기본 설명본 옆 <이름>.view.html)')
    .option('--title <text>', '화면 제목 (기본 설명본의 첫 제목)')
    .option('--view <code|side|plain>', '처음 보기 (기본 side)')
    .option('--open', '쓴 뒤 브라우저로 연다')
    .option('--json', '결과를 JSON으로')
    .action(
      async (options: {
        explain: string;
        anchors: string;
        root?: string;
        out?: string;
        title?: string;
        view?: string;
        open?: boolean;
        json?: boolean;
      }) => {
        await explainViewCommand(options);
      },
    );

  program
    .command('usage-report')
    .description('Show event frequency report grouped by event type')
    .action(() => {
      usageReportCommand();
    });

  const commands = program
    .command('commands')
    .description('평가나 배포 뒤 확인이 믿지 못해 안 돌린 명령을 보고 승인하거나 거절한다');

  commands
    .command('pending')
    .description('승인을 기다리는 명령과 그 명령이 나온 레포, AC를 보여준다')
    .option('--json', '에이전트가 파싱할 JSON 배열로')
    .action((o) => commandsPendingCommand(o));

  commands
    .command('approve <id>')
    .description(
      '승인한다. 다음 평가나 배포 뒤 확인부터 그 레포에서 이 명령을 돌린다(judge가 human이면 사람이 판정한다)',
    )
    .action((id: string) => commandsApproveCommand(id));

  commands
    .command('reject <id>')
    .description('거절한다. 그 레포에서는 계속 안 돌리고 다시 묻지 않는다')
    .action((id: string) => commandsRejectCommand(id));

  const outcome = program
    .command('outcome')
    .description('실행한 스펙이 머지된 뒤의 결과를 모으고 보여 준다');

  outcome
    .command('collect')
    .description(
      '기본 브랜치의 커밋을 스펙에 잇고 리뷰 수치, 되돌림, 재작업 후보를 센다. fetch는 하지 않는다',
    )
    .option('--spec <id>', '이 스펙만 모은다')
    .option(
      '--window <days>',
      '마지막 머지 뒤 되돌림과 재작업 후보를 세는 기간(1~90일). 없으면 outcome.reworkWindowDays',
    )
    .option('--refresh', '관찰이 끝났거나 만료된(final, expired) 결과도 처음부터 다시 잇고 센다')
    .option('--dry-run', '무엇을 어떤 근거로 이었는지만 보여주고 기록 파일은 안 바꾼다')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      await outcomeCollectCommand(o);
    });

  outcome
    .command('show [specId]')
    .description('모아 둔 결과를 보여 준다. 스펙 번호를 주면 실행별 점수까지 보여 준다')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((specId: string | undefined, o) => outcomeShowCommand(specId, o));

  const runConsent = program
    .command('run-consent')
    .description('PR의 코드를 이 컴퓨터에서 실행해도 되는지 받은 답을 읽고 써요');

  const withConsentTarget = (command: Command): Command =>
    command
      .option('--local-pr <id>', '로컬 PR id')
      .option('--github <owner/repo#number>', 'GitHub PR')
      .option('--branch <name>', '아직 PR이 없는 브랜치');

  withConsentTarget(runConsent.command('check'))
    .description('이 커밋을 실행해도 되는지 yes, no, out-of-scope, none 중 하나로 알려줘요')
    .requiredOption('--head <sha>', '실행하려는 커밋')
    .action((o) => runConsentCheckCommand(o));

  withConsentTarget(runConsent.command('save'))
    .description('사용자에게 받은 답을 남겨요. yes는 저장된 답이 없을 때만 저장해요')
    .requiredOption('--answer <yes|no>', '받은 답')
    .requiredOption('--head <sha>', '답할 때의 커밋')
    .action((o) => runConsentSaveCommand(o));

  withConsentTarget(runConsent.command('extend'))
    .description('이 워크트리에서 직접 만든 커밋까지 yes의 범위를 늘려요')
    .requiredOption('--from <sha>', '고치기 전 커밋')
    .requiredOption('--to <sha>', '고친 뒤 커밋')
    .action((o) => runConsentExtendCommand(o));

  withConsentTarget(runConsent.command('link'))
    .description(
      '브랜치나 GitHub PR의 답을 로컬 PR의 답과 이어요. --local-pr와 함께 --github, --branch 중 하나를 줘요',
    )
    .requiredOption('--head <sha>', '지금 커밋')
    .action((o) => runConsentLinkCommand(o));

  withConsentTarget(runConsent.command('reset'))
    .description('사용자가 답을 바꾸겠다고 했을 때 저장된 답을 지워요')
    .action((o) => runConsentResetCommand(o));

  const ship = program
    .command('ship')
    .description('ship 스킬이 쓰는 CI 대기와 체크포인트. 셸로 판정하던 자리를 여기서 맡는다');

  ship
    .command('ci-wait')
    .description('PR의 CI가 끝나거나 상한에 닿을 때까지 기다려 결과와 실패 원인 줄을 낸다')
    .requiredOption('--pr <number>', 'GitHub PR 번호')
    .option('--head <sha>', '이 커밋이 PR head가 될 때까지 먼저 기다린다')
    .option('--repo <owner/name>', '대상 레포. 없으면 gh가 현재 레포를 쓴다')
    .option('--timeout <sec>', '대기 상한(초)', '900')
    .option('--grace <sec>', '체크가 하나도 안 붙었을 때 CI 없음으로 정하기까지(초)', '120')
    .option('--interval <sec>', '조회 간격(초)', '30')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      await shipCiWaitCommand(o);
    });

  const checkpoint = ship
    .command('checkpoint')
    .description('단계와 라운드가 끝날 때 남기고 다시 부를 때 git과 PR 상태를 맞춰 본다');

  checkpoint
    .command('save')
    .description('지금 단계와 다음 할 일을 남긴다. 앞에서 넘긴 값은 그대로 둔다')
    .requiredOption('--dir <path>', 'ship 상태 자리의 절대 경로')
    .requiredOption('--phase <phase>', '0, 1, 2, a, 3, 4, ci 중 하나')
    .requiredOption('--next <text>', '다음에 할 일 한 줄')
    .option('--round <n>', '라운드 번호')
    .option('--local-pr <id>', '로컬 PR id (8자 16진수)')
    .option('--pr <number>', 'GitHub PR 번호')
    .option('--pr-url <url>', 'GitHub PR URL')
    .option('--base <ref>', 'Phase 0에서 정한 base')
    .option('--verify-cmd <cmd>', 'Phase 0에서 정한 검증 명령')
    .option('--issues <n>', '이번 라운드 이슈 수. --round와 함께')
    .option('--stopped <kind>', '멈춘 자리 blocked|escalated. 다음 저장에서 저절로 지워진다')
    .action((o) => shipCheckpointSaveCommand(o));

  checkpoint
    .command('check')
    .description('체크포인트를 읽고 git과 로컬 PR, GitHub PR 상태가 그대로인지 본다')
    .requiredOption('--dir <path>', 'ship 상태 자리의 절대 경로')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => shipCheckpointCheckCommand(o));

  const conductor = program
    .command('conductor')
    .description('컨덕터의 실행 상태 저장소. conductor 스킬과 워커가 쓴다');
  const stateDir = () =>
    new Option(
      '--state-dir <path>',
      '상태 저장소 경로. 없으면 GESTALT_CONDUCTOR_STATE_DIR, 설정, 기본값 순서',
    );
  const collect = (v: string, prev: string[] = []) => [...prev, v];

  const botRestrictedMutations = new Set([
    'archive',
    'checkpoint save',
    'deploy report',
    'handoff',
    'order cancel',
    'order mark-merged',
    'order remove',
    'order take-over',
    'queue add',
    'slack draft',
    'worker report',
  ]);
  conductor.hook('preAction', async (root, action) => {
    const name =
      action.parent === root ? action.name() : `${action.parent?.name()} ${action.name()}`;
    // Workers report through their dispatch identity. The bot-specific CLI actions check their own caller.
    if (
      process.env['GESTALT_CONDUCTOR_WORKER_ID'] &&
      (name === 'worker report' || name === 'checkpoint save')
    )
      return;
    if (botRestrictedMutations.has(name)) await conductorCheckBotMutation(name, action.opts());
  });

  const bot = conductor.command('bot').description('Orca 봇 컨덕터 운영권');
  bot
    .command('bind')
    .description('확인된 Orca 봇 채팅에 운영권을 등록하거나 이전한다')
    .requiredOption('--bot <name>', 'Orca 봇 이름')
    .requiredOption('--chat <id>', '새 운영 채팅 ID')
    .option('--from-chat <id>', '이전할 때 현재 운영 채팅 ID')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotBindCommand);
  bot
    .command('handoff')
    .description('기존 Orca 정기 자동화와 운영권을 함께 인계한다')
    .requiredOption('--request <id>', '인계 요청 ID. 재시도할 때도 같은 값')
    .requiredOption('--automation <id>', '기존 Orca 자동화 ID')
    .requiredOption('--bot <name>', 'Orca 봇 이름')
    .requiredOption('--from-chat <id>', '현재 운영 채팅 ID')
    .requiredOption('--chat <id>', '새 운영 채팅 ID')
    .option('--approve <snapshot>', '미리보기에서 받은 인계 승인값')
    .option('--cancel', '자동화가 기존 채팅에 있을 때 진행 중인 요청 취소')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotHandoffCommand);
  bot
    .command('release')
    .description('봇 운영을 마치고 터미널에서 이어받을 수 있게 한다')
    .requiredOption('--from-chat <id>', '현재 운영 채팅 ID')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotReleaseCommand);

  bot
    .command('gate <gateId>')
    .description(
      '봇이 닫는 게이트의 승인 채널과 서명할 문자열, Orca 항목에 실을 줄을 보여준다. 대상은 승인으로 닫는 다섯 자리(머지, 파일 중첩, 리뷰 수동 전환, 배포 요청, 슬랙 게시)와 항목 답으로 닫는 둘(처리 절차 없음, 인터뷰)이다',
    )
    .addOption(stateDir())
    .option(
      '--answer <text>',
      '서명 정책 레포의 답 게이트에서 이 답 본문으로 승인자가 서명할 문자열을 함께 보여준다',
    )
    .action(conductorBotGateCommand);
  bot
    .command('needs-you')
    .description('이 봇 채팅의 Orca 항목 중 Needs you 상태인 것을 읽는다. 게이트 승인 항목은 뺀다')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotNeedsYouCommand);
  bot
    .command('decide <gateId>')
    .description('레포 승인자의 서명을 확인해 게이트를 종료한다')
    .requiredOption('--decision <decision>', 'approved 또는 rejected')
    .requiredOption('--signer <id>', '레포 승인자 ID')
    .requiredOption('--signature <base64>', 'Ed25519 결정 서명')
    .addOption(stateDir())
    .action(conductorBotDecideCommand);

  bot
    .command('approval-policy [repo]')
    .alias('merge-policy')
    .description(
      '봇이 닫는 게이트를 어떻게 승인할지 레포별이나 기본값으로 정한다 (기본은 trusted-chat). 운영 봇 채팅은 signed로 조이는 것만 하고 푸는 일은 운영자 터미널에서 한다',
    )
    .requiredOption('--mode <mode>', 'signed 또는 trusted-chat')
    .option('--default', '레포 대신 정책 파일의 기본값을 바꾼다')
    .addOption(stateDir())
    .action(conductorBotApprovalPolicyCommand);
  bot
    .command('chat-offer <gateId>')
    .description('운영 채팅에 안내할 게이트를 고정한다. PR이 걸린 게이트는 HEAD까지 고정한다')
    .option('--item <n>', '현재 운영 채팅의 Orca 항목 번호')
    .option('--refresh', '변경된 대상을 새로 안내한다')
    .addOption(stateDir())
    .action(conductorBotChatOfferCommand);
  bot
    .command('chat-decide')
    .description('신뢰하는 운영 채팅의 정확한 승인 문구로 머지 게이트를 닫는다')
    .requiredOption('--message <text>', '<ID> 승인해줘 전체 메시지')
    .addOption(stateDir())
    .action(conductorBotChatDecideCommand);
  bot
    .command('deploy-request')
    .description(
      '운영 채팅이 받은 머지된 주문의 dev, stage 배포 요청을 범위를 고정한 게이트로 열고 채팅 승인 안내를 낸다',
    )
    .requiredOption('--repo <owner/name>', '배포할 레포')
    .requiredOption('--target <orderId>', '배포에 들어갈 머지된 수정 주문')
    .requiredOption('--app <name>', '배포할 앱 (android-pad 등)')
    .option('--env <env>', '요청에 적힌 환경: dev 또는 stage')
    .option('--issue-env <value>', '지라 하위 버그의 환경 필드 값')
    .option('--parent-qa-stage <value>', '직접 상위 이슈의 QA진행단계 값 (ALPHA(DEV), BETA(STAGE))')
    .option('--base-branch <ref>', '배포 워커가 갈라질 기준 브랜치')
    .addOption(stateDir())
    .action(conductorBotDeployRequestCommand);
  bot
    .command('item-decide <gateId>')
    .description(
      'Orca 항목의 답을 읽어 게이트를 종료한다. 서명 정책 레포는 승인자 서명이나 공식 증빙을, trusted-chat 레포는 한 줄 답과 버튼 답도 받는다. 처리 절차가 없는 게이트는 trusted-chat 레포에서 답 본문을 워커에 전하며 승인으로 닫고 거절 답은 gate resolve --reject와 같게 닫는다',
    )
    .requiredOption('--item <n>', 'Orca 항목 번호')
    .requiredOption('--question <eventId>', '운영 봇이 게이트를 물은 이벤트 ID')
    .requiredOption('--answer <eventId>', '사람이 답한 이벤트 ID')
    .addOption(stateDir())
    .action(conductorBotItemDecideCommand);

  bot
    .command('item-attach <gateId>')
    .description(
      '운영 봇이 질문을 단 Orca 항목을 게이트에 남긴다. 게이트가 닫히면 item-cleanup이 이 항목을 닫는다',
    )
    .requiredOption('--item <n>', '지금 운영 채팅의 Orca 항목 번호')
    .addOption(stateDir())
    .action(conductorBotItemAttachCommand);
  bot
    .command('item-cleanup')
    .description(
      '닫힌 게이트에 쓴 운영 봇 Orca 항목을 done --force로 닫는다. 열린 게이트가 함께 쓰는 항목은 남긴다',
    )
    .option('--dry-run', '닫지 않고 정리할 항목만 보여 준다')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotItemCleanupCommand);
  bot
    .command('reattach')
    .description(
      '인계받은 운영 채팅에서 열린 게이트마다 이 채팅의 Orca 항목을 고르고 연결해 Needs you 질문을 다시 단다. 질문을 단 게이트의 옛 채팅 항목은 닫는다',
    )
    .option('--dry-run', '항목을 만들거나 질문을 달지 않고 대상 게이트와 옛 항목만 보여 준다')
    .addOption(stateDir())
    .option('--json')
    .action(conductorBotReattachCommand);
  bot
    .command('ops <action>')
    .description(
      '운영 채팅이 운영권 작업(transfer, release, handoff, approval-policy)을 Orca 항목으로 묻고 사람이 승인한 답을 받아 실행한다',
    )
    .option('--bot <name>', 'transfer와 handoff의 Orca 봇 이름')
    .option('--chat <id>', 'transfer와 handoff의 새 운영 채팅 ID')
    .option('--automation <id>', 'handoff의 기존 Orca 자동화 ID')
    .option('--request <id>', 'handoff의 인계 요청 ID')
    .option('--repo <repo>', 'approval-policy의 레포(owner/name)')
    .option('--default', 'approval-policy에서 레포 대신 기본값을 바꾼다')
    .option('--mode <mode>', 'approval-policy의 정책. 항목으로는 signed만 받는다')
    .option('--item <number>', '질문을 단 Orca 항목 번호')
    .option('--question <eventId>', '운영 봇이 단 질문 이벤트 ID')
    .option('--answer <eventId>', '사람이 단 답 이벤트 ID')
    .addOption(stateDir())
    .action(conductorBotOpsCommand);
  bot
    .command('github <commentUrl>')
    .description('GitHub 원본 댓글로 팀 주문을 접수하거나 같은 스레드의 주문 상태를 조회한다')
    .addOption(stateDir())
    .action(conductorBotGithubCommand);

  const conductorPlan = conductor.command('plan').description('확정된 계획을 주문으로 넘긴다');
  conductorPlan
    .command('submit <session-id>')
    .description('등록된 운영 채팅에 실행 계획을 보내고 주문 ID를 확인한다')
    .option('--repo <owner/name>', '대상 레포. 없으면 현재 체크아웃의 origin')
    .option('--check', '다시 보내지 않고 접수 여부만 확인한다')
    .option(
      '--issue-key <key>',
      '주문에 연결할 지라 이슈 키 (PROJ-123 꼴). --issue-type과 함께 준다',
    )
    .option(
      '--issue-type <type>',
      'sub-task, task, bug, sub-bug, story, other. --issue-key와 함께 준다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(conductorPlanSubmitCommand);
  conductorPlan
    .command('load <order-id>')
    .description('배정된 워크트리에서 주문의 Spec과 계획을 실행 세션으로 복원한다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(conductorPlanLoadCommand);

  const conductorOrder = conductor.command('order').description('주문을 다룬다');
  conductorOrder
    .command('show <id>')
    .description('주문의 상세 상태와 보고 이력, 참조를 보여준다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((id, o) => conductorOrderShowCommand(id, o));

  conductorOrder
    .command('add')
    .description(
      '말로 던진 요청이나 호스트가 읽은 지라 티켓을 주문으로 받는다. 같은 출처는 한 번만 받는다',
    )
    .option('--repo <owner/name>', '대상 레포')
    .option('--title <text>', '주문 제목')
    .option(
      '--prepared-plan <plan-id>',
      '등록된 운영 채팅에서 보관된 실행 계획을 승인 주문으로 접수',
    )
    .option(
      '--description <text>',
      '주문 설명. 워커는 컨덕터 대화를 못 보니 요구사항과 결정을 다 적는다',
    )
    .option('--description-file <path>', '주문 설명을 파일에서 읽는다. -면 stdin')
    .option(
      '--scope <scope>',
      'merge-through, approval, interview-first 중 하나. 없으면 설정의 기본값',
    )
    .option(
      '--skills <a,b>',
      '스킬 체인. 게슈탈트 스킬 이름이나 대상 레포의 프로젝트 스킬(repo:<이름>)을 받는다. 없으면 solve,ship',
    )
    .option('--worker-kind <kind>', 'subagent, orca-worktree, git-worktree 중 하나로 고정')
    .option(
      '--work-class <class>',
      'lookup(조회), review(리뷰), work(작업) 중 하나. 스킬 체인이 고른 유형보다 클 때만 쓴다(구현 체인은 늘 작업)',
    )
    .option('--agent <id>', '이 주문의 오르카 워커 에이전트')
    .option('--model <id>', '워커에 요청할 모델 별칭이나 전체 id. claude 워커만 받는다')
    .option('--effort <level>', 'low, medium, high, xhigh 중 하나. --model과 함께 쓴다')
    .option('--model-source <source>', '사용자가 정했으면 user(기본값), 추천이면 recommended')
    .option('--model-reason <text>', '모델과 effort를 고른 이유 한 줄. 추천이면 꼭 적는다')
    .option(
      '--parent-worktree <path|selector>',
      '오르카 워커를 이 워크트리 아래 하위로 띄운다. 경로나 오르카 선택자(branch:x 등). 레포가 다르면 거절한다',
    )
    .option('--base-branch <ref>', '워커 워크트리를 갈라낼 기준 브랜치나 ref')
    .option('--source <kind>', 'spoken, jira, external-queue, pr-watch', 'spoken')
    .option('--source-ref <ref>', '출처의 고유 키. 같은 키는 한 번만 받는다')
    .option('--issue-key <key>', '지라 이슈 키 (PROJ-123 꼴)')
    .option('--issue-type <type>', 'sub-task, task, bug, sub-bug, story, other')
    .option('--jira-status <status>', '사용자가 정한 지라 상태. 기본 규칙보다 먼저다')
    .option('--pr <ref>', '연결된 PR (owner/name#번호나 GitHub PR 주소)')
    .option('--comment-only', '단일 PR 리뷰에서 판정 없이 인라인 코멘트만 게시')
    .option(
      '--deploys <orderIds...>',
      '배포 주문이면 이 배포에 들어가는 주문 id. 워커가 done으로 끝나면 tick이 대상마다 배포 성공을 남긴다. 같은 레포 주문만 받는다',
    )
    .option(
      '--after <orderIds...>',
      '이 앞 주문이 머지되거나 done으로 끝난 뒤에 착수한다. 여러 개면 다 끝나야 뜨고 하나라도 머지 없이 끝나면 같이 취소된다(워커를 한 번 띄운 뒤에는 재개로 queued에 돌아와도 취소하지 않는다). 같은 레포 주문만 받는다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      if (o.preparedPlan) {
        if (o.commentOnly) throw new Error('--comment-only는 --prepared-plan과 함께 쓸 수 없어요');
        if (o.after) throw new Error('--after는 --prepared-plan과 함께 쓸 수 없어요');
        if ([o.model, o.effort, o.modelSource, o.modelReason].some((v) => v !== undefined))
          throw new Error('모델과 effort는 --prepared-plan과 함께 정할 수 없어요');
        return conductorAcceptPreparedPlan(o.preparedPlan, o);
      }
      if (!o.repo || !o.title) throw new Error('--repo와 --title을 주세요');
      await conductorCheckedOrderAddCommand(o);
    });
  conductorOrder
    .command('remove <orderIds...>')
    .description(
      '끝난 주문(done, failed, cancelled)을 지운다. 지운 주문의 출처는 다시 받지 않는다. 워크트리와 브랜치는 그대로 둔다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (ids: string[], o) => {
      await conductorOrderRemoveCommand(ids, o);
    });

  conductorOrder
    .command('take-over <orderId>')
    .description(
      '사람이 주문을 넘겨받는다. 워커를 거두고 열린 게이트를 닫는다. 워크트리와 브랜치는 남기고 tick이 PR 머지를 지켜본다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (id, o) => {
      await conductorOrderTakeOverCommand(id, o);
    });

  conductorOrder
    .command('mark-merged <orderId>')
    .description(
      'human-owned, parked 주문이나 컨덕터가 쥔 running, waiting-gate, escalated 주문을 사람이 머지했다고 알린다. gh로 MERGED를 확인했을 때만 워커와 게이트를 정리하고 merged로 넘긴다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (id, o) => {
      await conductorOrderMarkMergedCommand(id, o);
    });

  conductorOrder
    .command('cancel <orderId>')
    .description('주문을 취소한다. 살아 있는 워커는 멈추라고 전하고 거둔다. 열린 게이트도 닫는다')
    .option('--reason <text>', '취소 이유')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (id, o) => {
      await conductorOrderCancelCommand(id, o);
    });

  conductor
    .command('context')
    .description('여러 주문에 걸친 레포 공통 맥락 파일')
    .command('path')
    .description('레포 공통 맥락 파일 경로를 알려 준다. 디렉토리만 만들고 파일은 만들지 않는다')
    .requiredOption('--repo <owner/name>', '대상 레포')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorContextPathCommand(o));

  conductor
    .command('exec-path')
    .description(
      '런처 없이 이 CLI를 바로 부를 node 경로와 인자를 알려 준다. 오르카 플러그인이 쓴다',
    )
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorExecPathCommand(o));

  conductor
    .command('archive')
    .description(
      '끝나고 기간이 지난 주문을 archive/<YYYY-MM>/<주문 id>/로 옮기고 운영 파일을 정리한다. 끝나고 한 달 지난 달은 .tar.gz로 묶는다. prune을 주면 --before 달보다 앞선 보관소를 지운다',
    )
    .argument('[action]', 'prune: 끝나고 한 달 지난 달 중 --before보다 앞선 보관소를 지운다')
    .option('--older-than <days>', `끝나고 며칠 지난 주문을 옮길지. 기본 ${DEFAULT_ARCHIVE_DAYS}일`)
    .option('--before <YYYY-MM>', 'prune에서 이 달보다 앞선 달을 지운다')
    .option('--dry-run', '옮기거나 지우지 않고 대상만 보여준다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (action: string | undefined, o) => conductorArchiveAction(action, o));

  conductor
    .command('status')
    .description('끝나지 않은 주문과 열린 게이트, 주문별 bypass 내역을 짧게 보여준다')
    .addOption(stateDir())
    .option('--all', '끝난 주문까지 보여준다 (bypass 사후 보고용)')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .option(
      '--with-activity',
      'JSON 주문마다 작업 내용(지금 tool, 고친 파일, todo, 서브에이전트)을 싣는다. --json과 같이 쓴다',
    )
    .action((o) => conductorStatusCommand(o));

  conductor
    .command('monitor')
    .description('운영 채팅의 Orca 정기 점검과 게시 이력을 JSON으로 읽는다')
    .addOption(stateDir())
    .option('--json', 'JSON으로 출력 (기본)')
    .action((o) => conductorMonitorCommand(o));

  const results = conductor
    .command('results')
    .description('끝난 주문까지 결과 보고와 refs 본문을 찾아 읽는다 (읽기 전용)');
  results
    .command('list')
    .description('주문을 최근 갱신순으로 보여준다. 끝난 주문도 들어간다')
    .option('--repo <owner/name>', '이 레포 주문만')
    .option('--status <status>', '이 상태 주문만')
    .option('--since <date>', '이 날짜 뒤에 갱신된 주문만 (2026-11-01 꼴)')
    .option('--limit <n>', '보여줄 개수 (기본 30)')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorResultsListCommand(o));
  results
    .command('search <keyword>')
    .description('주문 제목과 보고 요약, 읽을 수 있는 refs 본문, 저장소 결과 파일에서 찾는다')
    .option('--repo <owner/name>', '이 레포 주문만')
    .option('--status <status>', '이 상태 주문만')
    .option('--since <date>', '이 날짜 뒤에 갱신된 것만 (2026-11-01 꼴)')
    .option('--limit <n>', '보여줄 결과 수 (기본 20)')
    .option('--no-body', '제목과 요약만 찾는다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((keyword, o) => conductorResultsSearchCommand(keyword, o));
  results
    .command('show <id>')
    .description(
      '주문 머리와 보고 타임라인, 사람 확인, bypass, refs 본문을 차례로 보여준다. id는 앞부분만 적어도 된다',
    )
    .option('--report <n>', '이 번호의 보고 하나와 그 보고가 적은 refs만')
    .option('--no-body', 'refs 본문을 빼고 목록만')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((id, o) => conductorResultsShowCommand(id, o));

  conductor
    .command('browse')
    .description('결과를 브라우저에서 찾아 읽는 로컬 웹 뷰어를 띄운다 (127.0.0.1, 읽기 전용)')
    .option('--port <n>', '포트. 비우면 7914부터 빈 포트를 찾는다 (blick과 같은 서버)')
    .option('--no-open', '브라우저를 열지 않고 주소만 출력')
    .option('--out <file>', '서버 없이 열리는 HTML 파일로 뽑는다 (뽑은 시점에 멈춘다)')
    // 오르카 플러그인이 넘기는 옛 플래그. 세션 링크가 같은 페이지 세션 탭으로 가서 값은 쓰지 않고 받기만 한다
    .addOption(legacyPortOption('browse'))
    .addOption(stateDir())
    .action(async (o) => {
      await conductorBrowseCommand(dropLegacyPort('browse', o));
    });

  conductor
    .command('tick')
    .description(
      '결과 반영, 접수, 재개, 띄우기, 머지 뒤 처리, 정리를 한 번 돈다. 호스트가 할 일을 돌려준다',
    )
    .option('--force', '감시 간격 안이어도 돈다')
    .option('--take-over', '다른 컨덕터 세션이 돌고 있어도 이 세션이 넘겨받는다')
    .option('--no-pr-watch', '이번엔 PR 감시를 건너뛴다')
    .option('--no-queue', '이번엔 외부 큐를 건너뛴다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      await conductorTickCommand(o);
    });

  conductor
    .command('wait')
    .description(
      'tick을 감시 간격마다 돌리다가 호스트가 판단할 일이 생기거나 상한 시간이 지나면 끝난다. 할 일 없는 tick은 출력하지 않는다',
    )
    .option('--max-wait-sec <sec>', '할 일 없이 기다리는 상한(초). 기본은 설정의 waitMaxSec', (v) =>
      Number(v),
    )
    .option('--take-over', '다른 컨덕터 세션이 돌고 있어도 이 세션이 넘겨받는다')
    .option('--no-pr-watch', 'PR 감시를 건너뛴다')
    .option('--no-queue', '외부 큐를 건너뛴다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      await conductorWaitCommand(o);
    });

  conductor
    .command('handoff')
    .description(
      '컨덕터 세션을 새 세션으로 넘긴다. 인계 파일을 쓰고 오르카가 있으면 새 세션을 띄워 첫 지시로 넘긴다',
    )
    .requiredOption(
      '--notes-file <path>',
      '대화에서 정한 규칙, 답을 기다리는 질문, 대화에만 있는 값을 적은 마크다운. -면 stdin',
    )
    .option(
      '--loop-prompt <text>',
      '이 세션에 반복을 건 프롬프트 원문. "컨덕터 tick: "이나 옛 꼴 /gestalt:conductor로 시작하는 한 줄(앞에 5m 같은 간격 하나는 붙어도 된다, 500자 이하)만 받는다',
    )
    .option('--session <id>', '이 세션 id. 없으면 CLAUDE_CODE_SESSION_ID')
    .option('--no-launch', '오르카가 있어도 새 세션을 띄우지 않고 인계 파일만 쓴다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (o) => {
      await conductorHandoffCommand(o);
    });

  conductor
    .command('allow-edits')
    .description(
      '컨덕터 세션과 봇 채팅의 파일 편집 차단을 지금 세션이나 채팅에서 푼다. 사용자가 여기서 직접 고치라고 했을 때만 쓴다. tick이나 wait를 새로 부르면 다시 막힌다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorAllowEditsCommand(o));

  const conductorWorker = conductor.command('worker').description('워커가 쓰는 명령');
  conductorWorker
    .command('report')
    .description('워커 결과를 넘긴다. 요약과 참조만 받고 diff나 로그 원문은 거절한다')
    .requiredOption('--worker <id>', '워커 id')
    .option('--status <status>', 'progress, waiting, done, failed, stopped, needs')
    .option('--summary <text>', '짧은 요약')
    .option('--ref <ref>', '파일 경로나 링크 (여러 번)', collect)
    .option('--skill <name>', '지금 돌던 스킬')
    .option('--pr <ref>', 'PR (owner/name#번호나 GitHub PR 주소)')
    .option('--merged', '머지까지 끝냈다')
    .option(
      '--stop-reason <reason>',
      'rate-limit, account-changed, orca-issue, disconnected, error, unknown',
    )
    .option('--need <kind>', '혼자 못 넘는 자리의 종류')
    .option('--need-detail <text>', '그 자리의 설명')
    .option(
      '--need-step <step>',
      'simple-approval의 단계: ship-draft, ship-plan, ship-ready, 승인한 배포 범위면 deploy-approved. 없으면 사람에게 올린다',
    )
    .option('--wait-for <text>', 'status waiting일 때 무엇을 기다리는지 (사람의 답, CI, 리뷰 등)')
    .option('--wait-until <iso>', '언제까지 기다릴 셈인지 ISO 시각')
    .option('--spawn-title <text>', '하위 워커가 필요하면 새 주문 제목')
    .option('--spawn-detail <text>', '새 주문 설명')
    .option(
      '--deploy-ref <url>',
      '배포 주문을 done으로 끝낼 때 배포 실행 주소. 대상 주문의 배포 신호 ref가 된다',
    )
    .option('--file <path>', '같은 필드를 담은 JSON 파일. 플래그가 먼저다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorWorkerReportCommand(o));
  conductorWorker
    .command('decision')
    .description('호스트에서 온 서명 결정을 전달 ID로 한 번 받는다')
    .requiredOption('--worker <id>', '워커 id')
    .requiredOption('--delivery <id>', '전달 id')
    .option('--report <ref>', '처리 결과를 확인할 참조를 남긴다')
    .addOption(stateDir())
    .action(conductorWorkerDecisionCommand);

  const gate = conductor.command('gate').description('사람 확인 자리');
  gate
    .command('list')
    .description('열린 게이트를 보여준다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorGateListCommand(o));
  gate
    .command('resolve <gateId>')
    .description('게이트를 종료하고 결정을 살아 있는 워커에 전한다')
    .option('--approve', '승인')
    .option('--reject', '거절')
    .option(
      '--take-over',
      '사람이 PR을 넘겨받는다. 워커를 거두고 주문을 human-owned로 바꿔 tick이 머지를 지켜본다',
    )
    .option(
      '--answer <text>',
      '사람의 답. 워커에 결정과 함께 전하고 고정 문구보다 먼저 따르게 한다',
    )
    .option(
      '--defer-delivery',
      '직접 못 전하는 결정은 다음 tick에 넘긴다 (hostActions를 못 돌리는 호출자용)',
    )
    .option(
      '--completed-deploy <json>',
      '끝난 배포의 승인 범위. JSON에 runId, attempt, deploymentId, environment를 지정한다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (id, o) => {
      await conductorGateResolveCommand(id, o);
    });

  conductor
    .command('decision')
    .description('게이트가 아닌 결정. 명령 승인과 사람 확인, 막힌 태스크')
    .command('resolve <decisionId>')
    .description(
      'tick이 띄운 명령 승인이나 사람 확인, 막힌 태스크에 답한다. 명령 승인은 gestalt commands approve, reject와 결과가 같다',
    )
    .option('--approve', '승인')
    .option('--reject', '거절')
    .option(
      '--choose <choice>',
      '막힌 태스크를 어떻게 할지. retry(다시 시도), manual(직접 고쳤음), skip(건너뛰기), abort(실행 종료)',
    )
    .option(
      '--discard',
      '다시 안 부를 세션의 사람 확인이나 막힌 태스크를 목록에서 지운다. 명령 승인에는 못 쓴다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(conductorDecisionResolveCommand);

  conductor
    .command('checkpoint')
    .description('스킬 체인 체크포인트')
    .command('save')
    .description('스킬이나 단계가 바뀔 때 남긴다. 끊기면 컨덕터가 여기서부터 다시 띄운다')
    .requiredOption('--worker <id>', '워커 id')
    .requiredOption('--skill <name>', '지금 돌던 스킬')
    .requiredOption('--next <text>', '다음에 할 일 한 줄')
    .option('--phase <phase>', '스킬 안 단계. ship이면 비워도 --ship-dir에서 읽는다')
    .option('--round <n>', '리뷰 라운드')
    .option('--done <a,b>', '끝낸 스킬')
    .option('--ship-dir <path>', 'ship 체크포인트 자리')
    .option('--ref <ref>', '참조 (여러 번)', collect)
    .option(
      '--ci <state>',
      'PR CI 결과 (passed, failed, pending, none). 안 넘기면 주문 PR이 같을 때만 앞 값을 잇는다',
    )
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorCheckpointSaveCommand(o));

  conductor
    .command('deploy')
    .description('머지 뒤 배포 파이프라인 결과')
    .command('report')
    .description(
      '호스트가 확인한 배포 결과를 남긴다. success면 bug, task, sub-bug를 In-QA로 옮긴다',
    )
    .requiredOption('--order <id>', '주문 id')
    .requiredOption('--status <status>', 'success, failed, pending, unknown')
    .option('--ref <url>', '파이프라인 링크')
    .option('--env <env>', '배포한 환경(dev, stage, prod). 적으면 환경별 신호도 따로 남긴다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorDeployReportCommand(o));

  conductor
    .command('queue')
    .description('외부 큐')
    .command('add')
    .description(
      '큐에 메시지를 넣는다. 다음 tick이 주문으로 받는다. 본문은 repo와 title이 든 JSON 객체다',
    )
    .requiredOption('--body-file <path>', '메시지 JSON 파일. -면 stdin')
    .option('--id <id>', '메시지 id. 같은 id는 한 번만 주문이 된다. 비우면 새로 만든다')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorQueueAddCommand(o));

  const conductorSlack = conductor.command('slack').description('슬랙 초안과 게시 결과');

  conductorSlack
    .command('draft')
    .description('초안을 승인 게이트로 올린다. 승인되면 다음 tick이 게시할 일로 돌려준다')
    .requiredOption('--channel <id>', 'Slack 채널 ID')
    .requiredOption('--text-file <path>', '초안 본문 파일')
    .option('--order <id>', '관련 주문')
    .option('--thread <ts>', '답글로 달 스레드')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorSlackDraftCommand(o));

  conductorSlack
    .command('delivery <gateId>')
    .description('인계한 Slack 게시 작업을 JSON으로 읽는다')
    .addOption(stateDir())
    .action(async (id, o) => conductorSlackDeliveryCommand(id, o));

  conductorSlack
    .command('posted <gateId>')
    .description('인계한 Slack 작업의 게시 결과를 확인한다')
    .requiredOption('--result-file <path>', '게시 작업 메타데이터가 들어 있는 Slack 성공 응답 JSON')
    .addOption(stateDir())
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action(async (id, o) => conductorSlackPostedCommand(id, o));

  conductor
    .command('metrics')
    .description('직전 45일 사람 세션 평균과 컨덕터 세션의 끼어든 발화, 토큰을 비교한다')
    .requiredOption('--since <date>', '컨덕터를 쓰기 시작한 날')
    .option('--root <path>', '세션 기록 폴더. 없으면 Claude Code 기본 위치')
    .option('--json', '에이전트가 파싱할 JSON으로')
    .action((o) => conductorMetricsCommand(o));

  return program;
}
