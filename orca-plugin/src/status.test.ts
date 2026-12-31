import { assert, test } from 'orca/testing'
import type { ConductorView } from './protocol'
import {
  diffGates,
  emptyView,
  findWorkspace,
  isSafeId,
  projectsOf,
  parseJsonOutput,
  parseStatus,
  statusBarOf,
  toView
} from './status'

test('parseJsonOutput은 앞뒤에 섞인 줄을 걷고 JSON만 읽는다', () => {
  assert.deepEqual(parseJsonOutput('warn: old node\n{"a":1}\n'), { a: 1 })
  assert.throws(() => parseJsonOutput('nothing'))
})

test('parseStatus는 옛 CLI 출력도 읽고 꼴이 틀린 줄은 버린다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'o1', status: 'queued', scope: 'pr', repo: 'r', title: 't', bypasses: [{ need: 'n', action: 'a', at: 'x' }] },
      { status: 'running' },
      'junk'
    ],
    gates: [{ id: 'g1', type: 'merge', orderId: null, reason: 'r' }, { type: 'merge' }]
  })
  assert.equal(raw.stateDir, undefined)
  assert.deepEqual(
    raw.orders.map((o) => o.id),
    ['o1']
  )
  assert.deepEqual(raw.unassignedBypasses, [])
  assert.deepEqual(raw.gates, [{ id: 'g1', type: 'merge', orderId: null, reason: 'r' }])
  assert.throws(() => parseStatus({ orders: [] }), /gestalt 버전/)
})

test('findWorkspace는 오르카 워크트리는 디렉토리 이름으로, git 워크트리는 경로로 찾는다', () => {
  const ws = [
    { id: 'w1', kind: 'worktree', path: '/r/o1-2/' },
    { id: 'w2', kind: 'folder', path: '/r/o1-3' },
    { id: 'w3', kind: 'worktree', path: '/tmp/wt/o2' }
  ]
  const order = { id: 'o1', status: 'running', scope: 'pr', repo: 'r', title: 't', bypasses: [] }
  assert.equal(findWorkspace({ ...order, workerKind: 'orca-worktree', worktreeName: 'o1-2' }, ws)?.id, 'w1')
  assert.equal(findWorkspace({ ...order, workerKind: 'orca-worktree', worktreeName: 'o1-3' }, ws), undefined)
  assert.equal(findWorkspace({ ...order, workerKind: 'git-worktree', workerHandle: '/tmp/wt/o2/' }, ws)?.id, 'w3')
  assert.equal(findWorkspace({ ...order, workerKind: 'subagent', workerHandle: 'subagent:x' }, ws), undefined)
})

test('statusBarOf는 확인 대기가 있으면 warning, 저장소가 없거나 CLI가 실패하면 danger다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'a', status: 'running' },
      { id: 'b', status: 'escalated' },
      { id: 'c', status: 'done' },
      { id: 'd', status: 'cancelled' }
    ],
    gates: []
  })
  const quiet = toView(raw, '/s', [], 0)
  assert.deepEqual(statusBarOf(quiet), {
    text: '주문 2 · 확인 대기 0',
    icon: 'activity',
    tone: 'neutral',
    tooltip: '진행 중인 주문 2개, 사람 확인을 기다리는 게이트 0개'
  })
  const busy: ConductorView = { ...quiet, gates: [{ id: 'g', type: 'merge', orderId: 'a', reason: '' }] }
  assert.equal(statusBarOf(busy).tone, 'warning')
  assert.equal(statusBarOf(busy).icon, 'warning')
  assert.equal(statusBarOf(busy).text, '주문 2 · 확인 대기 1')
  assert.equal(statusBarOf(emptyView('missing', '/s', 0)).text, '컨덕터 저장소 없음')
  assert.equal(statusBarOf(emptyView('missing', '/s', 0)).tone, 'danger')
  assert.equal(statusBarOf(emptyView('missing', '/s', 0)).icon, 'error')
  assert.deepEqual(statusBarOf(emptyView('error', null, 0, 'boom')), {
    text: '컨덕터 오류',
    icon: 'error',
    tone: 'danger',
    tooltip: 'boom'
  })
})

test('diffGates는 처음 보는 게이트만 고르고 알린 목록을 열린 게이트로 줄인다', () => {
  const gates = [
    { id: 'g1', type: 'merge', orderId: null, reason: '' },
    { id: 'g2', type: 'merge', orderId: null, reason: '' }
  ]
  const out = diffGates(gates, ['g1', 'g0'])
  assert.deepEqual(
    out.fresh.map((g) => g.id),
    ['g2']
  )
  assert.deepEqual(out.keep, ['g1', 'g2'])
})

test('awaitingDeploy는 true일 때만 싣고 꼴이 틀리면 버린다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'a', status: 'merged', awaitingDeploy: true },
      { id: 'b', status: 'merged', awaitingDeploy: false },
      { id: 'c', status: 'merged', awaitingDeploy: 'yes' },
      { id: 'd', status: 'merged' }
    ],
    gates: []
  })
  assert.deepEqual(
    toView(raw, '/s', [], 0).orders.map((o) => o.awaitingDeploy),
    [true, undefined, undefined, undefined]
  )
})

test('게이트의 approverReady는 불리언일 때만 싣는다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [],
    gates: [
      { id: 'g1', type: 'merge', orderId: 'a', reason: '', approverReady: true },
      { id: 'g2', type: 'merge', orderId: 'b', reason: '', approverReady: false },
      { id: 'g3', type: 'merge', orderId: 'c', reason: '', approverReady: 'yes' },
      { id: 'g4', type: 'merge', orderId: 'd', reason: '' }
    ]
  })
  assert.deepEqual(raw.gates.map((g) => g.approverReady), [true, false, undefined, undefined])
  assert.equal('approverReady' in raw.gates[3]!, false)
})

test('isSafeId는 옵션처럼 읽히는 값을 막는다', () => {
  assert.equal(isSafeId('gate-1a2b3c4d'), true)
  assert.equal(isSafeId('--approve'), false)
  assert.equal(isSafeId('a b'), false)
  assert.equal(isSafeId(''), false)
})

test('toView는 워커가 붙었는데 workerKind가 없는 주문이 있으면 옛 CLI로 표시한다', () => {
  const old = parseStatus({ lastTickAt: null, orders: [{ id: 'a', status: 'running', worker: 'wrk-1' }], gates: [] })
  assert.equal(toView(old, '/s', [], 0).outdatedCli, true)
  const fresh = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'a', status: 'running', worker: 'wrk-1', workerKind: 'orca-worktree', worktreeName: 'a-1' },
      { id: 'b', status: 'queued' }
    ],
    gates: []
  })
  assert.equal(toView(fresh, '/s', [], 0).outdatedCli, undefined, '워커가 아직 없는 주문은 따지지 않는다')
})

test('toView는 위계 필드를 싣고 워커와 부모 워크트리의 오르카 경로와 브랜치를 붙인다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      {
        id: 'p',
        status: 'running',
        workerKind: 'orca-worktree',
        worktreeName: 'p-1',
        parentWorktree: '/w/feat',
        baseBranch: 'feat/table'
      },
      { id: 'c', status: 'queued', parentOrderId: 'p', parentWorktree: 7 }
    ],
    gates: []
  })
  const ws = [
    { id: 'w-feat', kind: 'worktree', path: '/w/feat/', branch: 'feat/table' },
    { id: 'w-p', kind: 'worktree', path: '/w/feat/p-1', branch: 'gestalt/p' }
  ]
  const [p, c] = toView(raw, '/s', ws, 0).orders
  assert.equal(p?.workspaceId, 'w-p')
  assert.equal(p?.worktreePath, '/w/feat/p-1')
  assert.equal(p?.branch, 'gestalt/p')
  assert.equal(p?.parentWorktree, '/w/feat')
  assert.equal(p?.parentBranch, 'feat/table')
  assert.equal(p?.baseBranch, 'feat/table')
  assert.equal(c?.parentOrderId, 'p')
  assert.equal(c?.parentWorktree, undefined, '꼴이 틀린 값은 버린다')
})

test('레포마다 오르카 프로젝트 이름을 맡은 워크트리에서 먼저 찾고 없으면 디렉토리 이름으로 찾는다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'a', repo: 'Acme/web', workerKind: 'orca-worktree', worktreeName: 'ord-a-1' },
      { id: 'b', repo: 'Acme/lib' },
      { id: 'c', repo: 'Acme/twin' },
      { id: 'd', repo: 'Acme/nowhere' }
    ],
    gates: []
  })
  const ws = [
    { id: '1', kind: 'worktree', path: '/o/web-x/ord-a-1', project: '웹' },
    { id: '2', kind: 'worktree', path: '/src/web', project: '다른 이름' },
    { id: '3', kind: 'worktree', path: '/src/LIB/', project: '공통 라이브러리' },
    { id: '4', kind: 'worktree', path: '/a/twin', project: '하나' },
    { id: '5', kind: 'worktree', path: '/b/twin', project: '둘' }
  ]
  assert.deepEqual(projectsOf(raw.orders, ws), { 'Acme/web': '웹', 'Acme/lib': '공통 라이브러리' })
  assert.deepEqual(toView(raw, '/s', ws, 0).projects, { 'Acme/web': '웹', 'Acme/lib': '공통 라이브러리' })
})

test('parseStatus와 toView는 터미널 화면 필드를 싣고 꼴이 틀린 값은 버린다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      {
        id: 'o1',
        status: 'running',
        skillChain: ['solve', 3, 'ship'],
        checkpoint: { skill: 'ship', phase: 'ci', round: 'x', next: 'n', completedSkills: ['solve'], savedAt: 's', refs: ['/x'] },
        waiting: { reason: 'CI', since: 's', until: 'u' },
        account: 'work',
        rateLimitedAt: 'r1'
      },
      { id: 'o2', status: 'running', checkpoint: { phase: 'x' }, waiting: { since: 's' } }
    ],
    gates: [],
    conductor: { maxWorkers: 4, activeWorkers: '3', prWatchRepos: ['a/b', 1] },
    recentEvents: [{ at: 't', type: 'checkpoint', orderId: 'o1', summary: '<b>x</b>' }, { type: 'report' }, { at: 'u', type: 'waiting', summary: 'CI 대기', until: '2026-11-12T02:10:00.000Z' }]
  })
  const view = toView(raw, null, [], 0)
  const [o1, o2] = view.orders
  assert.deepEqual(o1!.skillChain, ['solve', 'ship'])
  assert.deepEqual(o1!.checkpoint, { skill: 'ship', phase: 'ci', next: 'n', completedSkills: ['solve'], savedAt: 's' })
  assert.deepEqual(o1!.waiting, { reason: 'CI', since: 's', until: 'u' })
  assert.equal(o1!.account, 'work')
  assert.equal(o1!.rateLimitedAt, 'r1')
  assert.equal(o2!.checkpoint, undefined)
  assert.equal(o2!.waiting, undefined)
  assert.deepEqual(view.conductor, { maxWorkers: 4, prWatchRepos: ['a/b'] })
  assert.deepEqual(view.recentEvents, [
    { at: 't', type: 'checkpoint', orderId: 'o1', summary: '<b>x</b>' },
    { at: 'u', type: 'waiting', summary: 'CI 대기', until: '2026-11-12T02:10:00.000Z' }
  ])
})

test('옛 CLI 출력이면 conductor와 recentEvents가 없다', () => {
  const view = toView(parseStatus({ lastTickAt: null, orders: [], gates: [] }), null, [], 0)
  assert.equal('conductor' in view, false)
  assert.equal('recentEvents' in view, false)
})

test('주문은 있는데 conductor와 recentEvents가 둘 다 없을 때만 터미널 필드가 빠졌다고 표시한다', () => {
  const orders = [{ id: 'a', status: 'running' }]
  assert.equal(toView(parseStatus({ lastTickAt: null, orders, gates: [] }), null, [], 0).terminalFieldsMissing, true)
  assert.equal(toView(parseStatus({ lastTickAt: null, orders: [], gates: [] }), null, [], 0).terminalFieldsMissing, undefined, '주문이 없으면 빠졌는지 모른다')
  assert.equal(
    toView(parseStatus({ lastTickAt: null, orders, gates: [], recentEvents: [] }), null, [], 0).terminalFieldsMissing,
    undefined,
    '빈 recentEvents라도 실렸으면 새 CLI다'
  )
})

test('parseStatus는 changedFiles 키가 있을 때만 작업 내용을 읽고 꼴이 틀린 항목은 버린다', () => {
  const base = { id: 'o1', status: 'running', scope: 'pr', repo: 'r', title: 't', bypasses: [] }
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      base,
      {
        ...base,
        id: 'o2',
        activity: { tool: 'Edit', file: 'a.ts', at: 'x' },
        changedFiles: ['a.ts', 3],
        overlapFiles: ['a.ts'],
        tasks: { items: [{ title: '하나', status: 'completed' }, { title: '둘', status: 'weird' }], done: 9, total: 9 },
        subagents: [{ name: '조사', startedAt: 'y', state: 'running' }, { name: 'x', state: 'zombie' }],
        recentTools: [{ at: 'z', tool: 'Bash', detail: 'ls', ok: false }],
        history: 'partial'
      },
      { ...base, id: 'o3', activity: null, changedFiles: null, tasks: null, subagents: null, recentTools: null, history: null }
    ],
    gates: []
  })
  assert.equal(raw.orders[0]!.work, undefined)
  assert.deepEqual(raw.orders[1]!.work, {
    activity: { tool: 'Edit', at: 'x', file: 'a.ts' },
    changedFiles: ['a.ts'],
    overlapFiles: ['a.ts'],
    tasks: { items: [{ title: '하나', status: 'completed' }], done: 1, total: 1 },
    subagents: [{ name: '조사', startedAt: 'y', state: 'running' }],
    recentTools: [{ at: 'z', tool: 'Bash', detail: 'ls', ok: false }],
    history: 'partial'
  })
  assert.deepEqual(raw.orders[2]!.work, {
    activity: null,
    changedFiles: null,
    overlapFiles: [],
    tasks: null,
    subagents: null,
    recentTools: null,
    history: null
  })
})

test('parseStatus는 주문 유형과 유형별 슬롯을 싣고 모르는 유형이나 숫자가 아닌 값은 버린다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'o1', status: 'running', workClass: 'review' },
      { id: 'o2', status: 'queued', workClass: 'deploy' }
    ],
    gates: [],
    conductor: {
      maxWorkers: 20,
      workerSlots: { lookup: { active: 0, limit: 5 }, review: { active: '1', limit: 5 }, work: { active: 2, limit: 10 }, other: { active: 1, limit: 1 } }
    }
  })
  const view = toView(raw, null, [], 0)
  assert.equal(view.orders[0]!.workClass, 'review')
  assert.equal('workClass' in view.orders[1]!, false)
  assert.deepEqual(view.conductor?.workerSlots, { lookup: { active: 0, limit: 5 }, work: { active: 2, limit: 10 } })
})

test('유형별 슬롯이 전부 꼴이 틀리면 workerSlots 칸을 싣지 않는다', () => {
  const raw = parseStatus({ lastTickAt: null, orders: [], gates: [], conductor: { maxWorkers: 4, workerSlots: { work: 'x' } } })
  assert.deepEqual(toView(raw, null, [], 0).conductor, { maxWorkers: 4 })
})

test('parseStatus는 리뷰 집계를 수가 맞을 때만 싣고 키가 없는 옛 CLI면 비워 둔다', () => {
  const base = { id: 'o1', status: 'running', scope: 'pr', repo: 'r', title: 't', bypasses: [], changedFiles: [] }
  const review = { startedAt: 'x', round: 2, total: 6, done: 3, running: 2, failed: 1 }
  const { round: _, ...noRound } = review
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      base,
      { ...base, id: 'o2', review },
      { ...base, id: 'o3', review: null },
      { ...base, id: 'o4', review: { ...review, done: 4 } },
      { ...base, id: 'o5', review: { ...review, total: 0, done: 0, running: 0, failed: 0 } },
      { ...base, id: 'o6', review: { ...review, running: -1, done: 6 } },
      { ...base, id: 'o7', review: noRound },
      { ...base, id: 'o8', review: { ...review, round: 0 } }
    ],
    gates: []
  })
  const reviews = raw.orders.map((o) => o.work?.review)
  // 라운드 번호가 없거나 0이면 번호만 빼고 싣는다
  assert.deepEqual(reviews, [undefined, review, null, null, null, null, noRound, noRound])
  assert.equal('review' in raw.orders[0]!.work!, false)
})

test('게이트의 주문 제목과 상태는 문자열일 때만 싣고 옛 CLI면 필드를 안 만든다', () => {
  const raw = parseStatus({
    lastTickAt: null,
    orders: [],
    gates: [
      { id: 'g1', type: 'merge', orderId: 'a', reason: '', orderTitle: '끝난 작업', orderStatus: 'done' },
      { id: 'g2', type: 'no-procedure', orderId: null, reason: '' },
      { id: 'g3', type: 'merge', orderId: 'c', reason: '', orderTitle: 3 },
      { id: 'g4', type: 'merge', orderId: 'd', reason: '', orderTitle: '상태만 틀림', orderStatus: 3 }
    ]
  })
  assert.deepEqual(raw.gates[0], { id: 'g1', type: 'merge', orderId: 'a', reason: '', orderTitle: '끝난 작업', orderStatus: 'done' })
  assert.equal('orderTitle' in raw.gates[1]!, false)
  assert.equal('orderStatus' in raw.gates[1]!, false)
  assert.equal('orderTitle' in raw.gates[2]!, false)
  assert.equal(raw.gates[3]!.orderTitle, '상태만 틀림')
  assert.equal('orderStatus' in raw.gates[3]!, false)
})

const decisionLine = (extra: Record<string, unknown> = {}) => ({
  id: 'block-1',
  kind: 'blocked-task',
  question: '작업 1이 막혔어요',
  options: ['진행', '중단'],
  owner: null,
  onAnswer: 'x',
  createdAt: '2026-11-12T00:00:00.000Z',
  ...extra
})
const rawWith = (extra: Record<string, unknown> = {}) =>
  parseStatus({ lastTickAt: null, orders: [{ id: 'a', status: 'running' }], gates: [], ...extra })

test('parseStatus는 결정의 owner를 이어진 주문으로 읽고 id 없는 줄은 버린다', () => {
  const raw = rawWith({
    decisions: [
      decisionLine({ owner: 'a', orderTitle: 'A', orderStatus: 'running' }),
      decisionLine({ id: 'cmd-1', kind: 'command-approval', createdAt: 3 }),
      { kind: 'blocked-task' },
      'junk'
    ],
    decisionsError: '사람 확인 목록을 못 읽었어요'
  })
  assert.deepEqual(raw.decisions, [
    { id: 'block-1', kind: 'blocked-task', question: '작업 1이 막혔어요', orderId: 'a', createdAt: '2026-11-12T00:00:00.000Z', orderTitle: 'A', orderStatus: 'running' },
    { id: 'cmd-1', kind: 'command-approval', question: '작업 1이 막혔어요', orderId: null }
  ])
  const view = toView(raw, '/s', [], 0)
  assert.deepEqual(view.decisions, raw.decisions)
  assert.equal(view.decisionsError, '사람 확인 목록을 못 읽었어요')
})

test('statusBarOf는 툴팁을 오르카가 받는 256자 안으로 줄인다', () => {
  const tooltipOf = (error: string): string => statusBarOf(emptyView('error', null, 0, error)).tooltip
  assert.equal(tooltipOf('a'.repeat(256)), 'a'.repeat(256))
  assert.equal(tooltipOf('a'.repeat(257)), `${'a'.repeat(255)}…`)
  assert.equal(tooltipOf(`${'a'.repeat(254)}😀${'b'.repeat(10)}`), `${'a'.repeat(254)}…`)
  assert.equal(statusBarOf(emptyView('missing', `/${'s'.repeat(300)}`, 0)).tooltip.length, 256)
  const failed = toView(rawWith({ decisions: null, decisionsError: 'x'.repeat(300) }), '/s', [], 0)
  assert.equal(statusBarOf(failed).tooltip.length, 256)
})

test('결정을 안 싣는 옛 CLI면 필드를 안 만들고 상태 표시줄 문구도 전과 같다', () => {
  const view = toView(rawWith(), '/s', [], 0)
  assert.equal('decisions' in view, false)
  assert.equal('decisionsError' in view, false)
  assert.equal(statusBarOf(view).tooltip, '진행 중인 주문 1개, 사람 확인을 기다리는 게이트 0개')
})

test('statusBarOf는 게이트가 없어도 기다리는 결정이 있으면 수에 넣고 warning으로 바꾼다', () => {
  const quiet = statusBarOf(toView(rawWith({ decisions: [] }), '/s', [], 0))
  assert.equal(quiet.text, '주문 1 · 확인 대기 0')
  assert.equal(quiet.tone, 'neutral')
  const bar = statusBarOf(
    toView(rawWith({ decisions: [decisionLine()], gates: [{ id: 'g', type: 'merge', orderId: 'a', reason: '' }] }), '/s', [], 0)
  )
  assert.equal(bar.text, '주문 1 · 확인 대기 2')
  assert.equal(bar.tone, 'warning')
  assert.equal(bar.tooltip, '진행 중인 주문 1개, 사람 확인을 기다리는 게이트 1개, 게이트가 아닌 결정 1개')
})

test('결정 목록을 못 읽었으면 상태 표시줄이 0으로 보이지 않는다', () => {
  const none = statusBarOf(toView(rawWith({ decisions: [], decisionsError: '못 읽었어요' }), '/s', [], 0))
  assert.equal(none.text, '주문 1 · 확인 대기 모름')
  assert.equal(none.tone, 'warning')
  assert.match(none.tooltip ?? '', /못 읽었어요/)
  const some = statusBarOf(toView(rawWith({ decisions: [decisionLine()], decisionsError: '못 읽었어요' }), '/s', [], 0))
  assert.equal(some.text, '주문 1 · 확인 대기 1+')
})

test('요청한 모델은 꼴이 맞을 때만 싣고 옛 CLI 응답에는 칸을 만들지 않는다', () => {
  const full = { model: 'opus', effort: 'high', source: 'recommended', reason: '여러 레포를 고쳐요' }
  const raw = parseStatus({
    lastTickAt: null,
    orders: [
      { id: 'full', status: 'queued', modelRequest: full },
      { id: 'odd', status: 'queued', modelRequest: { model: 'opus', effort: 3, source: 'auto', reason: null } },
      { id: 'broken', status: 'queued', modelRequest: { effort: 'high' } },
      { id: 'text', status: 'queued', modelRequest: 'opus' },
      { id: 'old', status: 'queued' }
    ],
    gates: []
  })
  const orders = toView(raw, '/s', [], 0).orders
  assert.deepEqual(orders.map((o) => o.modelRequest), [full, { model: 'opus' }, undefined, undefined, undefined])
  assert.equal(orders.slice(2).some((o) => 'modelRequest' in o), false)
})
