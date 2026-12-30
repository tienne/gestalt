import { assert, test } from 'orca/testing'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { mobileFragment, mobilePage, screenOf, SCRIPT, shortPr, stripOrderIds, terminalFragment, terminalPage } from './mobile'
import { allowedHost, MobileServer, type MobileStages } from './mobile-server'
import { STATUS_COLORS } from './palette'
import type { ConductorView, OrderView, StageResult } from './protocol'
import type { StageCanvas, StageCard } from './stage-canvas'
import { fingerprint } from './stage-sync'

const NOW = Date.parse('2026-11-13T03:00:00.000Z')

const order = (id: string, extra: Partial<OrderView> = {}): OrderView => ({
  id,
  status: 'running',
  scope: 'pr',
  repo: 'tienne/web',
  title: id,
  bypasses: [],
  updatedAt: '2026-11-13T02:50:00.000Z',
  ...extra
})

const view = (extra: Partial<ConductorView> = {}): ConductorView => ({
  state: 'ok',
  stateDir: '/s',
  lastTickAt: '2026-11-13T02:59:00.000Z',
  orders: [],
  gates: [],
  unassignedBypasses: [],
  refreshedAt: NOW,
  ...extra
})

const has = (html: string, part: string) => assert.equal(html.includes(part), true, `${part}가 없어요`)
const lacks = (html: string, part: string) => assert.equal(html.includes(part), false, `${part}가 있어요`)

test('지라나 PR에서 온 제목과 사유는 이스케이프해서 그린다', () => {
  const html = mobileFragment(
    view({
      orders: [order('ord-a', { title: '<script>alert(1)</script>' })],
      gates: [{ id: 'g-1', type: 'merge', orderId: 'ord-a', reason: '"><img src=x onerror=alert(1)>' }]
    }),
    NOW
  )
  lacks(html, '<script>')
  lacks(html, '<img')
  has(html, '&lt;script&gt;alert(1)&lt;/script&gt;')
  has(html, '&quot;&gt;&lt;img src=x')
})

test('확인 대기는 맨 위에 모으고 처리는 다른 곳에서 한다고 알린다', () => {
  const html = mobileFragment(
    view({
      orders: [order('ord-a', { title: '결제 버튼' })],
      gates: [{ id: 'g-1', type: 'merge', orderId: 'ord-a', reason: '머지 승인', openedAt: '2026-11-13T02:00:00.000Z' }]
    }),
    NOW
  )
  has(html, '<h2>확인 대기</h2><span class="count">1</span>')
  has(html, '<div class="gate-repo">web</div>')
  has(html, '<div class="gate-title">결제 버튼</div>')
  has(html, '1시간 전')
  has(html, '데스크톱 오르카에서 해요')
  lacks(html, '<button')
  assert.equal(html.indexOf('<h2>확인 대기</h2>') < html.indexOf('<h2>레포</h2>'), true)
})

test('끝난 주문은 접힌 묶음에 최근 것부터 넣고 진행 중인 레포는 펼쳐 둔다', () => {
  const html = mobileFragment(
    view({
      orders: [
        order('ord-live'),
        order('ord-old', { status: 'done', updatedAt: '2026-11-10T00:00:00.000Z' }),
        order('ord-new', { status: 'cancelled', updatedAt: '2026-11-12T00:00:00.000Z' }),
        order('ord-api', { status: 'done', repo: 'tienne/api' })
      ]
    }),
    NOW
  )
  has(html, 'data-key="repo:tienne/web" open')
  has(html, 'data-key="repo:tienne/api">')
  has(html, '끝난 주문 2개')
  assert.equal(html.indexOf('ord-new') < html.indexOf('ord-old'), true)
  const done = html.slice(html.indexOf('data-key="done:tienne/web"'))
  lacks(done.slice(0, done.indexOf('</details>')), 'ord-live')
})

test('레포 이름 옆에 오르카 프로젝트 이름을 붙이고 레포 이름과 같으면 한 번만 쓴다', () => {
  const html = mobileFragment(
    view({
      orders: [order('ord-a'), order('ord-b', { repo: 'tienne/gestalt' })],
      projects: { 'tienne/web': '<웹> 프론트', 'tienne/gestalt': 'Gestalt' }
    }),
    NOW
  )
  has(html, '<span class="project">&lt;웹&gt; 프론트</span>')
  assert.equal(html.split('class="project"').length, 2, '레포 이름과 같은 프로젝트 이름은 안 붙인다')
})

test('PR은 카드가 레포를 알려 주니 번호만 남기고 모르는 꼴은 그대로 둔다', () => {
  assert.equal(shortPr('tienne/web#453'), '#453')
  assert.equal(shortPr('https://github.com/tienne/web/pull/12/'), '#12')
  assert.equal(shortPr('draft'), 'draft')
})

test('CLI 실패 원문과 저장소 경로는 인증 없는 폰 페이지에 싣지 않는다', () => {
  const failed = mobileFragment(view({ state: 'error', error: 'spawn /Users/someone/bin/gestalt ENOENT' }), NOW)
  has(failed, 'gestalt CLI가 실패했어요')
  lacks(failed, '/Users/someone')
  const missing = mobileFragment(view({ state: 'missing', stateDir: '/Users/someone/.gestalt/conductor' }), NOW)
  has(missing, '저장소가 아직 없어요')
  lacks(missing, '/Users/someone')
  has(mobileFragment(null, NOW), '불러오는 중')
})

test('페이지는 본문을 감싸고 같은 주소로 본문만 다시 받아 온다', () => {
  const page = mobilePage('<p>본문</p>')
  has(page, '<main id="main" data-stamp=""><p>본문</p></main>')
  has(page, 'name="viewport"')
  has(page, "'x-conductor-fragment': '1'")
})

test('루프백과 테일넷 이름으로 들어온 요청만 받는다', () => {
  assert.equal(allowedHost('127.0.0.1:8792', 8792), true)
  assert.equal(allowedHost('localhost:8792', 8792), true)
  assert.equal(allowedHost('mac.tail1234.ts.net', 8792), true)
  assert.equal(allowedHost('127.0.0.1:9999', 8792), false)
  assert.equal(allowedHost('evil.example.com:8792', 8792), false)
  assert.equal(allowedHost('ts.net.evil.com', 8792), false)
  assert.equal(allowedHost(undefined, 8792), false)
})

type Reply = { status: number; body: string; headers: Record<string, string | string[] | undefined> }

function hit(port: number, opts: { method?: string; headers?: Record<string, string>; path?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: opts.path ?? '/', method: opts.method ?? 'GET', headers: opts.headers },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }))
      }
    )
    req.on('error', reject)
    req.end()
  })
}

test('서버는 GET만 받고 낯선 Host는 막고 헤더에 따라 본문만 돌려준다', async () => {
  const server = new MobileServer(() => view({ orders: [order('ord-a', { title: '보이는 주문' })] }))
  const port = await server.start(0)
  try {
    const page = await hit(port)
    assert.equal(page.status, 200)
    has(page.body, '<!doctype html>')
    has(page.body, '보이는 주문')
    const csp = String(page.headers['content-security-policy'])
    has(csp, "default-src 'none'")
    has(csp, "script-src 'sha256-")
    lacks(csp, "script-src 'unsafe-inline'")
    const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
    assert.equal(scripts.length, 1, '페이지의 인라인 스크립트는 하나뿐이다')
    const hash = createHash('sha256').update(scripts[0]!).digest('base64')
    has(csp, `script-src 'sha256-${hash}'`)
    assert.equal(page.headers['cache-control'], 'no-store')

    const fragment = await hit(port, { headers: { 'x-conductor-fragment': '1' } })
    lacks(fragment.body, '<!doctype html>')
    has(fragment.body, '보이는 주문')

    assert.equal((await hit(port, { headers: { host: 'evil.example.com' } })).status, 403)
    assert.equal((await hit(port, { method: 'POST' })).status, 405)
  } finally {
    await server.stop()
  }
  assert.equal(server.listening, null)
})

test('터미널 화면은 경로 대신 쿼리로 가려서 테일스케일 접두사와 끝 슬래시를 몰라도 된다', () => {
  assert.equal(screenOf('/?view=terminal'), 'terminal')
  assert.equal(screenOf('/conductor?view=terminal&x=1'), 'terminal')
  assert.equal(screenOf('/'), 'home')
  assert.equal(screenOf('/terminal'), 'home')
  assert.equal(screenOf(undefined), 'home')
  has(mobilePage('<p>본문</p>'), 'href="?view=terminal"')
  const page = terminalPage('<p>본문</p>')
  has(page, 'href="?"')
  has(page, '<main id="main" class="term" data-stamp=""><p>본문</p></main>')
  has(page, "'x-conductor-fragment': '1'")
})

test('웹 터미널은 보기 전용이라 카드 이동이 없고 바깥 글은 이스케이프하며 경로와 CLI 오류 원문을 싣지 않는다', () => {
  const html = terminalFragment(
    view({
      orders: [order('ord-a', { title: '<script>alert(1)</script>', worker: 'w1', workerKind: 'orca-worktree', workspaceId: 'ws-1' })],
      gates: [{ id: 'g-1', type: 'merge', orderId: 'ord-a', reason: '"><img src=x onerror=alert(1)>' }],
      recentEvents: [{ at: '2026-11-13T02:58:00.000Z', type: 'report', orderId: 'ord-a', summary: '<b>끝</b>' }]
    }),
    NOW
  )
  lacks(html, '<script>')
  lacks(html, '<img')
  lacks(html, '<b>끝</b>')
  has(html, '&lt;script&gt;alert(1)&lt;/script&gt;')
  lacks(html, 'data-open')
  lacks(html, 'data-order')
  lacks(html, 'tabindex')
  lacks(html, '<button')
  has(html, 'data-key="ord:ord-a"')
  const failed = terminalFragment(view({ state: 'error', error: 'spawn /Users/someone/bin/gestalt ENOENT' }), NOW)
  has(failed, 'gestalt CLI가 실패했어요')
  lacks(failed, '/Users/someone')
  const missing = terminalFragment(view({ state: 'missing', stateDir: '/Users/someone/.gestalt/conductor' }), NOW)
  has(missing, '저장소가 아직 없어요')
  lacks(missing, '/Users/someone')
})

test('웹 터미널은 워커가 쓴 다음 할 일과 대기 사유, bypass, 보고 요약과 계정 이름을 싣지 않는다', () => {
  const html = terminalFragment(
    view({
      orders: [
        order('ord-a', {
          worker: 'w1',
          workerKind: 'orca-worktree',
          account: 'work-acct',
          checkpoint: { skill: 'ship', phase: 'ci', next: 'cat /Users/someone/.npmrc', completedSkills: [], savedAt: '' },
          waiting: { reason: 'ghp_waitTOKEN 만료', since: '2026-11-13T02:00:00.000Z' },
          bypasses: [{ need: 'cleanup', action: 'rm -rf /Users/someone/tmp', at: '2026-11-13T02:10:00.000Z' }]
        })
      ],
      recentEvents: [
        { at: '2026-11-13T02:20:00.000Z', type: 'report', orderId: 'ord-a', summary: 'done · ghp_reportTOKEN' },
        { at: '2026-11-13T02:21:00.000Z', type: 'waiting', orderId: 'ord-a', summary: '/Users/someone/wait' },
        { at: '2026-11-13T02:22:00.000Z', type: 'bypass', orderId: 'ord-a', summary: 'cleanup · /Users/someone/bypass' }
      ]
    }),
    NOW
  )
  for (const secret of ['/Users/someone', 'TOKEN', 'work-acct']) lacks(html, secret)
  has(html, 'ord-a')
})

test('인증 없는 웹 터미널에는 127.0.0.1 결과 뷰어를 여는 버튼을 넣지 않는다', () => {
  const html = terminalFragment(view({ orders: [order('ord-a')] }), NOW)
  assert.equal(html.includes('data-viewer'), false)
  assert.equal(html.includes('결과 페이지 열기'), false)
})

test('서버는 ?view=terminal에 터미널 페이지를 같은 규칙으로 돌려준다', async () => {
  const server = new MobileServer(() => view({ orders: [order('ord-a', { title: '터미널 주문' })] }))
  const port = await server.start(0)
  const path = '/?view=terminal'
  try {
    const page = await hit(port, { path })
    assert.equal(page.status, 200)
    has(page.body, '<title>컨덕터 터미널</title>')
    has(page.body, '터미널 주문')
    const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
    assert.equal(scripts.length, 1)
    const hash = createHash('sha256').update(scripts[0]!).digest('base64')
    has(String(page.headers['content-security-policy']), `script-src 'sha256-${hash}'`)

    const fragment = await hit(port, { path, headers: { 'x-conductor-fragment': '1' } })
    lacks(fragment.body, '<!doctype html>')
    has(fragment.body, 'GESTALT CONDUCTOR')
    lacks((await hit(port, { headers: { 'x-conductor-fragment': '1' } })).body, 'GESTALT CONDUCTOR')

    assert.equal((await hit(port, { path, headers: { host: 'evil.example.com' } })).status, 403)
    assert.equal((await hit(port, { path, method: 'POST' })).status, 405)
    assert.equal((await hit(port, { path, method: 'HEAD' })).body, '')
  } finally {
    await server.stop()
  }
})

test('배포를 기다리는 merged 주문은 배포 대기로 그리고 값이 없으면 머지됨이다', () => {
  const html = mobileFragment(
    view({
      orders: [
        order('ord-d', { status: 'merged', awaitingDeploy: true }),
        order('ord-e', { status: 'merged' })
      ]
    }),
    NOW
  )
  has(html, 'order tone-accent')
  has(html, '배포 대기')
  has(html, 'order tone-success')
  has(html, '머지됨')
})

// 오르카 테마 변수가 없는 폰에서는 정의 안 된 변수를 쓰면 그 색이 통째로 빠진다
test('두 페이지 모두 쓰는 CSS 변수를 페이지 안에서 정의하고 상태색은 Gestalt 팔레트를 쓴다', () => {
  for (const html of [mobilePage(''), terminalPage('')]) {
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!).filter((n) => !n.startsWith('--orca-'))
    assert.deepEqual([...new Set(used.filter((n) => !defined.has(n)))], [])
    for (const c of Object.values(STATUS_COLORS)) {
      assert.ok(css.includes(c.dark), `${c.dark}가 없어요`)
      assert.ok(css.includes(c.light), `${c.light}가 없어요`)
    }
  }
  assert.ok(mobilePage('').includes('.tone-accent { --tone: var(--info); }'))
})

test('진행 중인 주문에만 단계 띠 자리를 두고 띠는 펼칠 때 따로 받는다', () => {
  const v = view({ orders: [order('ord-a'), order('ord-b', { status: 'done' })] })
  const html = mobileFragment(v, NOW)
  has(html, '<details class="strip-box" data-key="stage:ord-a" data-stage="ord-a"><summary aria-label="단계, ord-a">단계</summary><div data-strip aria-live="polite">')
  lacks(html, 'data-stage="ord-b"')
  assert.deepEqual(stripOrderIds(v), ['ord-a'])
  assert.deepEqual(stripOrderIds(view({ state: 'missing', orders: [order('ord-a')] })), [])
  assert.deepEqual(stripOrderIds(null), [])
})

test('폰 페이지에는 단계 캔버스 마크업과 워커가 쓴 글이 없다', () => {
  const v = view({
    orders: [
      order('ord-a', {
        checkpoint: { skill: 'ship', phase: 'ci', next: 'cat /Users/someone/.npmrc', completedSkills: [], savedAt: '' },
        waiting: { reason: 'ghp_waitTOKEN 만료', since: '2026-11-13T02:00:00.000Z' }
      })
    ],
    recentEvents: [{ at: '2026-11-13T02:20:00.000Z', type: 'report', orderId: 'ord-a', summary: 'done · ghp_reportTOKEN' }]
  })
  const page = mobilePage(mobileFragment(v, NOW), 'st')
  for (const part of ['blick-canvas', 'blick-world', 'stage-line', 'line-qa', '/Users/someone', 'TOKEN']) lacks(page, part)
  has(page, 'data-stage="ord-a"')
})

test('갱신은 1초마다 since로 묻고 10초 통째 갱신은 걷었다', () => {
  has(SCRIPT, 'const INTERVAL = 1000;')
  lacks(SCRIPT, '10000')
  has(SCRIPT, "at('since', stamp)")
  has(SCRIPT, 'res.status === 204')
  has(SCRIPT, "at('stage', id)")
  has(SCRIPT, "res.headers.get('x-stage-hash')")
  has(SCRIPT, 'hashes[id] === undefined')
  has(SCRIPT, "addEventListener('toggle'")
  has(SCRIPT, 'window.scrollTo(0, y)')
  has(SCRIPT, 'main.replaceChildren(tpl.content)')
  has(SCRIPT, 'head.focus({ preventScroll: true })')
  for (const html of [mobilePage('', 'st'), terminalPage('', 'st')]) has(html, 'data-stamp="st"')
})

const strip = (cards: StageCanvas['cards']): StageCanvas => ({ cards, edges: [], width: 100, height: 50 })

/** 워커 StageSync 흉내. 누가 띠를 묻기 전에는 해시 표가 비어 있다 */
function fakeStages(results: Record<string, StageCanvas | { error: string }>) {
  const state = { hash: 'h1', asked: false, hashCalls: 0, stageCalls: [] as string[] }
  const source: MobileStages = {
    async currentHashes(ids) {
      state.hashCalls++
      if (!state.asked) return {}
      return Object.fromEntries(ids.filter((id) => Object.hasOwn(results, id)).map((id) => [id, state.hash]))
    },
    async stages(known) {
      state.asked = true
      const out: Record<string, StageResult> = {}
      for (const id of Object.keys(known)) {
        state.stageCalls.push(id)
        const r = results[id]
        if (!r) continue
        out[id] = 'error' in r ? { hash: `!${r.error}`, error: r.error } : { hash: state.hash, canvas: r }
      }
      return out
    }
  }
  return { state, source }
}

const FRAGMENT = { 'x-conductor-fragment': '1' }
const stampOf = (html: string) => /data-stamp="([^"]*)"/.exec(html)![1]!

function securityHeaders(r: Reply) {
  assert.equal(r.headers['cache-control'], 'no-store')
  has(String(r.headers['content-security-policy']), "frame-ancestors 'none'")
  assert.equal(r.headers['x-frame-options'], 'DENY')
}

test('폰 목록은 스탬프가 같으면 204를 주고 바뀌면 목록 조각과 띠 해시 표를 준다', async () => {
  let current = view({ orders: [order('ord-a', { title: '처음 제목' })] })
  const ship: StageCard = {
    id: 'sh',
    kind: 'ship',
    name: 'Ship',
    state: 'idle',
    active: false,
    x: 0,
    y: 0,
    ship: { rounds: [{ round: 1, verdict: 'approve', comments: 0 }], ci: null }
  }
  const fake = fakeStages({ 'ord-a': strip([ship]) })
  const server = new MobileServer(() => current, fake.source)
  const port = await server.start(0)
  try {
    const page = await hit(port)
    const first = stampOf(page.body)
    assert.ok(first.length > 0)
    const same = await hit(port, { path: `/?since=${encodeURIComponent(first)}`, headers: FRAGMENT })
    assert.equal(same.status, 204)
    assert.equal(same.body, '')
    securityHeaders(same)

    current = view({ orders: [order('ord-a', { title: '바뀐 제목' })] })
    const changed = await hit(port, { path: `/?since=${encodeURIComponent(first)}`, headers: FRAGMENT })
    assert.equal(changed.status, 200)
    has(String(changed.headers['content-type']), 'application/json')
    securityHeaders(changed)
    const body = JSON.parse(changed.body) as { stamp: string; list: string; hashes: Record<string, string> }
    assert.notEqual(body.stamp, first)
    has(body.list, '바뀐 제목')
    assert.deepEqual(body.hashes, {}, '아무도 띠를 묻기 전에는 뷰어를 띄우지 않는다')

    const got = await hit(port, { path: '/?stage=ord-a', headers: FRAGMENT })
    assert.equal(got.status, 200)
    has(String(got.headers['content-type']), 'text/plain')
    securityHeaders(got)
    assert.equal(got.headers['x-stage-hash'], fingerprint('h1'))
    has(got.body, '<ol class="strip">')
    has(got.body, '리뷰 1/1')
    has(got.body, 'CI 모름')
    lacks(got.body, 'blick-canvas')

    const withHashes = await hit(port, { path: `/?since=${encodeURIComponent(body.stamp)}`, headers: FRAGMENT })
    assert.equal(withHashes.status, 200, '띠를 물은 뒤에는 해시 표가 생겨 스탬프가 바뀐다')
    const second = JSON.parse(withHashes.body) as { stamp: string; hashes: Record<string, string> }
    assert.deepEqual(second.hashes, { 'ord-a': fingerprint('h1') })
    assert.equal((await hit(port, { path: `/?since=${encodeURIComponent(second.stamp)}`, headers: FRAGMENT })).status, 204)

    fake.state.hash = 'h2'
    const moved = await hit(port, { path: `/?since=${encodeURIComponent(second.stamp)}`, headers: FRAGMENT })
    assert.equal(moved.status, 200, '띠 해시만 바뀌어도 스탬프가 바뀐다')
    assert.deepEqual((JSON.parse(moved.body) as { hashes: Record<string, string> }).hashes, { 'ord-a': fingerprint('h2') })

    const calls = fake.state.hashCalls
    await hit(port, { path: '/?view=terminal', headers: FRAGMENT })
    assert.equal(fake.state.hashCalls, calls, '띠 자리가 없는 터미널 화면은 해시를 묻지 않는다')
  } finally {
    await server.stop()
  }
})

test('띠는 목록에 있는 주문만 주고 뷰어 오류 원문은 싣지 않는다', async () => {
  const fake = fakeStages({ 'ord-a': strip([]), 'ord-b': { error: '뷰어를 못 띄웠어요 /Users/someone/x' } })
  const server = new MobileServer(
    () => view({ orders: [order('ord-a'), order('ord-b'), order('ord-done', { status: 'done' })] }),
    fake.source
  )
  const port = await server.start(0)
  try {
    // 끝난 주문은 목록에 띠 자리가 없으니 주소를 직접 열어도 뷰어에 묻지 않는다
    for (const id of ['nope', '..%2Fx', '', '-a', 'a'.repeat(65), 'ord-done']) {
      const r = await hit(port, { path: `/?stage=${id}`, headers: FRAGMENT })
      assert.equal(r.status, 404, id)
      securityHeaders(r)
    }
    assert.deepEqual(fake.state.stageCalls, [], '꼴이 아니거나 목록에 없는 id로는 뷰어에 묻지 않는다')

    const empty = await hit(port, { path: '/?stage=ord-a' })
    has(empty.body, '아직 단계가 없어요')
    const failed = await hit(port, { path: '/?stage=ord-b' })
    assert.equal(failed.status, 200)
    has(failed.body, '단계 모름')
    lacks(failed.body, '/Users/someone')
    assert.equal(failed.headers['x-stage-hash'], fingerprint('!뷰어를 못 띄웠어요 /Users/someone/x'))

    assert.equal((await hit(port, { path: '/?stage=ord-a', method: 'HEAD' })).body, '')
    assert.equal((await hit(port, { path: '/?stage=ord-a', method: 'POST' })).status, 405)
    assert.equal((await hit(port, { path: '/?stage=ord-a', headers: { host: 'evil.example.com' } })).status, 403)
  } finally {
    await server.stop()
  }

  const bare = new MobileServer(() => view({ orders: [order('ord-a')] }))
  const barePort = await bare.start(0)
  try {
    assert.equal((await hit(barePort, { path: '/?stage=ord-a' })).status, 404, '띠를 받을 자리가 없으면 404다')
  } finally {
    await bare.stop()
  }
})

test('띠를 못 받은 모름 조각은 해시 표에 실린 값을 싣고 표에 값이 없으면 빈 해시를 싣는다', async () => {
  const silent = () => {}
  const missing: MobileStages = {
    async currentHashes(ids) {
      return Object.fromEntries(ids.map((id) => [id, '!뷰어가 모르는 주문이에요']))
    },
    async stages() {
      return {}
    }
  }
  const broken: MobileStages = {
    async currentHashes() {
      throw new Error('뷰어가 죽었어요 /Users/someone/x')
    },
    async stages() {
      throw new Error('뷰어가 죽었어요 /Users/someone/x')
    }
  }
  const cases: Array<[string, MobileStages, string]> = [
    ['표에 값이 있으면 그 값', missing, fingerprint('!뷰어가 모르는 주문이에요')],
    ['표도 못 받으면 빈 해시', broken, '']
  ]
  for (const [name, source, hash] of cases) {
    const server = new MobileServer(() => view({ orders: [order('ord-a')] }), source, silent)
    const port = await server.start(0)
    try {
      const got = await hit(port, { path: '/?stage=ord-a', headers: FRAGMENT })
      assert.equal(got.status, 200, name)
      has(got.body, '단계 모름')
      lacks(got.body, '/Users/someone')
      assert.equal(got.headers['x-stage-hash'], hash, name)
      const page = await hit(port)
      const list = await hit(port, { path: `/?since=${encodeURIComponent(`${stampOf(page.body)}x`)}`, headers: FRAGMENT })
      const hashes = (JSON.parse(list.body) as { hashes: Record<string, string> }).hashes
      assert.equal(hashes['ord-a'], hash === '' ? undefined : hash, `${name}: 받는 쪽이 견주는 표와 조각 해시가 같다`)
    } finally {
      await server.stop()
    }
  }
})

const SECRET_DECISIONS: NonNullable<ConductorView['decisions']> = [
  { id: 'cmd-1', kind: 'command-approval', question: '`curl TOKEN` 실행을 승인할까요? (/Users/someone/repo)', orderId: 'ord-a' },
  { id: 'cmd-2', kind: 'command-approval', question: 'rm -rf /Users/someone/tmp', orderId: 'ord-a' },
  { id: 'eye-1', kind: 'human-eye-check', question: '/Users/someone/shot.png', orderId: null },
  { id: 'block-1', kind: 'blocked-task', question: 'TOKEN이 없어요', orderId: 'ord-gone', orderTitle: '<b>끝난</b> 작업', orderStatus: 'done' }
]

test('폰 목록은 게이트가 없어도 결정의 종류와 개수, 이어진 주문만 싣는다', () => {
  const html = mobileFragment(view({ orders: [order('ord-a', { title: '결제 버튼' })], decisions: SECRET_DECISIONS }), NOW)
  has(html, '<h2>확인 대기</h2><span class="count">4</span>')
  has(html, '결정 · 명령 승인 2')
  has(html, '결정 · 사람 확인 1')
  has(html, '결정 · 막힌 태스크 1')
  has(html, '주문 없는 결정')
  has(html, '&lt;b&gt;끝난&lt;/b&gt; 작업')
  assert.equal(html.match(/확인 대기 2/g)?.length, 2, '레포 배지와 주문 줄 두 곳에 나온다')
  for (const hidden of ['/Users/someone', 'TOKEN', 'cmd-1', 'eye-1', 'decision resolve', '<button']) lacks(html, hidden)
})

test('웹 터미널은 결정의 종류와 이어진 주문만 싣고 질문과 결정 id, 답하는 명령은 뺀다', () => {
  const html = terminalFragment(view({ orders: [order('ord-a')], decisions: SECRET_DECISIONS }), NOW)
  for (const shown of ['명령 승인', '사람 확인', '막힌 태스크', '주문 없는 결정', 'ord-gone']) has(html, shown)
  for (const hidden of ['/Users/someone', 'TOKEN', 'cmd-1', 'eye-1', 'decision resolve', '<button']) lacks(html, hidden)
})

test('폰에는 결정 목록을 못 읽었다는 사실만 싣고 이유는 뺀다', () => {
  const failed = view({ decisions: [], decisionsError: '/Users/someone/.gestalt를 못 읽었어요' })
  for (const html of [mobileFragment(failed, NOW), terminalFragment(failed, NOW)]) {
    has(html, '기다리는 결정 목록을 다 읽지 못했어요')
    lacks(html, '/Users/someone')
  }
  has(mobileFragment(failed, NOW), '모름')
})

test('폰 페이지는 요청한 모델만 싣고 고른 이유는 싣지 않는다', () => {
  const modelRequest = { model: 'opus', source: 'user', reason: '비공개 이유' } as const
  const html = mobileFragment(view({ orders: [order('ord-a', { modelRequest })] }), NOW)
  has(html, '요청한 모델 opus · 사용자 지정')
  lacks(html, '비공개 이유')
  lacks(mobileFragment(view({ orders: [order('ord-a')] }), NOW), '요청한 모델')
})
