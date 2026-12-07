import { createServer } from 'node:http'
import { assert, test } from 'orca/testing'
import { STAGE_MAX_ORDERS } from './protocol'
import type { StageCanvas } from './stage-canvas'
import {
  STAGE_CACHE_MAX,
  STAGE_MAX_BODY,
  STAGE_MIN_GAP_MS,
  STAGE_MISS_MS,
  STAGE_RETRY_MS,
  StageSync,
  fingerprint,
  httpGet,
  parseStageOrders,
  type HttpReply,
  type StageOrdersReject
} from './stage-sync'

const BASE = 'http://127.0.0.1:7914'
const canvas = (width: number): StageCanvas => ({ cards: [], edges: [], width, height: 50 })

/** browse 서버 흉내. /api/order-view는 스탬프가 같으면 204, /api/order-stage/:id는 모르는 주문이면 404다 */
function fakeViewer() {
  const calls: string[] = []
  const state = {
    stamp: 's1',
    hashes: { a: 'h1', b: 'h2' } as Record<string, string>,
    canvases: { a: canvas(1), b: canvas(2) } as Record<string, StageCanvas>,
    down: false
  }
  const get = async (base: string, path: string): Promise<HttpReply> => {
    assert.equal(base, BASE)
    calls.push(path)
    if (state.down) throw new Error('연결이 거부됐어요')
    if (path.startsWith('/api/order-view')) {
      const since = /[?&]since=([^&]+)/.exec(path)?.[1]
      if (since !== undefined && decodeURIComponent(since) === state.stamp) return { status: 204, body: '' }
      return { status: 200, body: JSON.stringify({ stamp: state.stamp, list: '', hashes: state.hashes }) }
    }
    const id = decodeURIComponent(path.slice('/api/order-stage/'.length))
    if (!Object.hasOwn(state.canvases, id)) return { status: 404, body: '' }
    return { status: 200, body: JSON.stringify({ hash: state.hashes[id], canvas: state.canvases[id] }) }
  }
  return { calls, state, get }
}

function setup() {
  const v = fakeViewer()
  const clock = { t: 0 }
  let bases = 0
  const sync = new StageSync({
    base: async () => {
      bases++
      return BASE
    },
    get: v.get,
    now: () => clock.t
  })
  return { v, clock, sync, bases: () => bases }
}

test('처음엔 해시 표를 받고 프레임이 든 해시와 다른 주문만 받아 준다', async () => {
  const { v, sync } = setup()
  const out = await sync.stages({ a: null, b: 'h2' })
  assert.deepEqual(Object.keys(out), ['a'])
  assert.deepEqual(out['a'], { hash: 'h1', canvas: canvas(1) })
  assert.deepEqual(v.calls, ['/api/order-view', '/api/order-stage/a', '/api/order-stage/b'])
})

test('1초 안에 다시 물으면 뷰어에 안 묻고 같은 해시면 빈 결과를 준다', async () => {
  const { v, clock, sync } = setup()
  await sync.stages({ a: null })
  const before = v.calls.length
  clock.t = STAGE_MIN_GAP_MS - 1
  assert.deepEqual(await sync.stages({ a: 'h1' }), {})
  assert.equal(v.calls.length, before)
})

test('스탬프가 같으면 204를 받고 받아 둔 캔버스를 다시 쓴다', async () => {
  const { v, clock, sync } = setup()
  await sync.stages({ a: null })
  clock.t = STAGE_MIN_GAP_MS
  v.calls.length = 0
  const out = await sync.stages({ a: null })
  assert.deepEqual(out['a'], { hash: 'h1', canvas: canvas(1) })
  assert.deepEqual(v.calls, ['/api/order-view?since=s1'])
})

test('스탬프가 바뀌면 해시가 바뀐 주문만 다시 받는다', async () => {
  const { v, clock, sync } = setup()
  await sync.stages({ a: null, b: null })
  v.state.stamp = 's2'
  v.state.hashes = { a: 'h1b', b: 'h2' }
  v.state.canvases = { a: canvas(9), b: canvas(2) }
  clock.t = STAGE_MIN_GAP_MS
  v.calls.length = 0
  const out = await sync.stages({ a: 'h1', b: 'h2' })
  assert.deepEqual(out, { a: { hash: 'h1b', canvas: canvas(9) } })
  assert.deepEqual(v.calls, ['/api/order-view?since=s1', '/api/order-stage/a'])
})

test('겹친 호출은 뷰어에 한 번만 묻는다', async () => {
  const { v, sync } = setup()
  const [x, y] = await Promise.all([sync.stages({ a: null }), sync.stages({ a: null })])
  assert.deepEqual(x, y)
  assert.deepEqual(v.calls, ['/api/order-view', '/api/order-stage/a'])
})

test('뷰어가 모르는 주문은 모름으로 돌려주고 단계를 묻지 않는다', async () => {
  const { v, sync } = setup()
  const out = await sync.stages({ zz: null })
  assert.ok(out['zz'] && 'error' in out['zz'])
  assert.match(out['zz'].error, /아직 몰라요/)
  assert.deepEqual(v.calls, ['/api/order-view'])
})

test('해시 표에 있어도 상세가 404면 모름이다', async () => {
  const { v, sync } = setup()
  v.state.hashes = { a: 'h1', gone: 'hx' }
  const out = await sync.stages({ gone: null })
  assert.ok(out['gone'] && 'error' in out['gone'])
  assert.match(out['gone'].error, /아직 몰라요/)
})

test('같은 오류가 이어지면 프레임에 다시 보내지 않는다', async () => {
  const { clock, sync } = setup()
  const first = await sync.stages({ zz: null })
  clock.t = STAGE_MIN_GAP_MS
  assert.deepEqual(await sync.stages({ zz: first['zz']!.hash }), {})
})

test('뷰어 주소를 못 얻으면 10초 동안 다시 띄우지 않는다', async () => {
  const clock = { t: 0 }
  let bases = 0
  const sync = new StageSync({
    base: async () => {
      bases++
      throw new Error('뷰어를 못 띄웠어요')
    },
    get: async () => assert.fail('주소 없이 묻지 않는다'),
    now: () => clock.t
  })
  const out = await sync.stages({ a: null })
  assert.ok(out['a'] && 'error' in out['a'])
  assert.match(out['a'].error, /못 띄웠어요/)
  clock.t = STAGE_MIN_GAP_MS
  await sync.stages({ a: null })
  assert.equal(bases, 1)
  clock.t = STAGE_RETRY_MS + 1
  await sync.stages({ a: null })
  assert.equal(bases, 2)
})

test('뷰어가 내려가면 스탬프를 버리고 주소부터 다시 받는다', async () => {
  const { v, clock, sync, bases } = setup()
  await sync.stages({ a: null })
  v.state.down = true
  clock.t = STAGE_MIN_GAP_MS
  const out = await sync.stages({ a: 'h1' })
  assert.ok(out['a'] && 'error' in out['a'])
  assert.match(out['a'].error, /결과 뷰어에 못 닿았어요/)
  v.state.down = false
  v.calls.length = 0
  clock.t = STAGE_MIN_GAP_MS * 2
  await sync.stages({ a: 'h1' })
  assert.equal(bases(), 2)
  assert.equal(v.calls[0], '/api/order-view')
})

test('stage.sync 입력은 꼴이 하나라도 어긋나면 그 이유와 함께 받지 않는다', () => {
  const isId = (id: string) => /^[a-z0-9-]+$/.test(id)
  assert.deepEqual(
    parseStageOrders(
      {
        orders: [
          { id: 'a', stage: null, live: false },
          { id: 'b', stage: 'h', live: 'x' },
          { id: 'a', stage: 'h2', live: null }
        ]
      },
      isId
    ),
    {
      orders: [
        { id: 'a', stage: null, live: false },
        { id: 'b', stage: 'h', live: 'x' }
      ]
    }
  )
  const bad: Array<[unknown, StageOrdersReject]> = [
    [null, 'shape'],
    [{}, 'shape'],
    [{ orders: 'a' }, 'shape'],
    [{ orders: [null] }, 'shape'],
    [{ orders: [{ id: '../x', stage: null, live: false }] }, 'id'],
    [{ orders: [{ id: 'a', stage: 1, live: false }] }, 'hash'],
    [{ orders: [{ id: 'a', stage: null, live: true }] }, 'hash'],
    [{ orders: [{ id: 'a', stage: 'h'.repeat(513), live: false }] }, 'hash'],
    [{ orders: Array.from({ length: STAGE_MAX_ORDERS + 1 }, (_, i) => ({ id: `o${i}`, stage: null, live: false })) }, 'too-many']
  ]
  for (const [input, reject] of bad) assert.deepEqual(parseStageOrders(input, isId), { reject }, JSON.stringify(input)?.slice(0, 60))
})

test('127.0.0.1 뷰어 주소가 아니면 묻지 않는다', async () => {
  for (const base of ['http://localhost:7914', 'http://10.0.0.1:7914', 'https://127.0.0.1:7914', 'http://127.0.0.1:7914/x', 'http://127.0.0.1']) {
    await assert.rejects(httpGet(base, '/api/order-view'), /뷰어 주소 꼴이 아니에요/)
  }
})

test('지문은 같은 글자에 같은 값을 주고 한 글자만 달라도 바뀐다', () => {
  assert.equal(fingerprint('{"a":1}'), fingerprint('{"a":1}'))
  assert.notEqual(fingerprint('{"a":1}'), fingerprint('{"a":2}'))
})

test('단계를 묻기 전에는 해시 표를 달라고 해도 뷰어를 띄우지 않는다', async () => {
  const { v, sync, bases } = setup()
  assert.deepEqual(await sync.currentHashes(['a']), {})
  assert.equal(bases(), 0)
  assert.deepEqual(v.calls, [])
})

test('단계를 물은 뒤에는 상세를 받지 않고 해시 표만 보고 모르는 주문은 오류 해시를 준다', async () => {
  const { v, clock, sync } = setup()
  const first = await sync.stages({ a: null })
  clock.t = STAGE_MIN_GAP_MS
  v.calls.length = 0
  const hashes = await sync.currentHashes(['a', 'b', 'zz'])
  assert.deepEqual(v.calls, ['/api/order-view?since=s1'])
  assert.equal(hashes['a'], first['a']!.hash)
  assert.equal(hashes['b'], 'h2')
  const unknown = await sync.stages({ zz: null })
  assert.equal(hashes['zz'], unknown['zz']!.hash, '모르는 주문의 해시는 stages가 주는 오류 해시와 같다')
  assert.deepEqual(await sync.currentHashes([]), {})
})

test('뷰어에 못 닿으면 해시 표도 stages와 같은 오류 해시를 준다', async () => {
  const { v, clock, sync } = setup()
  await sync.stages({ a: null })
  v.state.down = true
  clock.t = STAGE_MIN_GAP_MS
  const hashes = await sync.currentHashes(['a'])
  clock.t = STAGE_MIN_GAP_MS + 1
  const out = await sync.stages({ a: null })
  assert.equal(hashes['a'], out['a']!.hash)
  assert.match(hashes['a']!, /^!결과 뷰어에 못 닿았어요/)
})

test('방금 받은 주소로도 뷰어에 못 닿으면 10초 동안 다시 띄우지 않는다', async () => {
  const clock = { t: 0 }
  let bases = 0
  const sync = new StageSync({
    base: async () => {
      bases++
      return BASE
    },
    get: async () => {
      throw new Error('연결이 거부됐어요')
    },
    now: () => clock.t
  })
  const out = await sync.stages({ a: null })
  assert.match((out['a'] as { error: string }).error, /결과 뷰어에 못 닿았어요/)
  clock.t = STAGE_MIN_GAP_MS
  await sync.stages({ a: null })
  assert.equal(bases, 1)
  clock.t = STAGE_RETRY_MS + 1
  await sync.stages({ a: null })
  assert.equal(bases, 2)
})

test('뷰어 응답 꼴이 어긋나면 연결 오류와 문구를 가르고 스탬프를 버린다', async () => {
  for (const reply of [
    { status: 500, body: '' },
    { status: 200, body: '{깨진' },
    { status: 200, body: JSON.stringify({ hashes: { a: 'h1' } }) }
  ]) {
    const v = fakeViewer()
    const clock = { t: 0 }
    let broken = false
    let bases = 0
    const sync = new StageSync({
      base: async () => {
        bases++
        return BASE
      },
      get: async (base, path) => (broken && path.startsWith('/api/order-view') ? reply : v.get(base, path)),
      now: () => clock.t
    })
    await sync.stages({ a: null })
    broken = true
    clock.t = STAGE_MIN_GAP_MS
    const out = await sync.stages({ a: 'h1' })
    const error = (out['a'] as { error: string }).error
    assert.match(error, /^결과 뷰어 응답을 못 읽었어요/, reply.body)
    assert.equal(bases, 1, '이미 쓰던 주소에서 처음 실패했으면 바로 다시 받아 본다')
    broken = false
    v.calls.length = 0
    clock.t = STAGE_MIN_GAP_MS * 2
    await sync.stages({ a: 'h1' })
    assert.equal(bases, 2)
    assert.equal(v.calls[0], '/api/order-view', '스탬프를 버렸으니 since 없이 묻는다')
  }
})

test('404나 오류가 난 단계는 표가 그대로인 동안 잠시 다시 묻지 않는다', async () => {
  const { v, clock, sync } = setup()
  v.state.hashes = { a: 'h1', gone: 'hx' }
  await sync.stages({ gone: null })
  const stageCalls = () => v.calls.filter((c) => c === '/api/order-stage/gone').length
  assert.equal(stageCalls(), 1)
  clock.t = STAGE_MIN_GAP_MS
  await sync.stages({ gone: null })
  assert.equal(stageCalls(), 1)
  clock.t = STAGE_MISS_MS + 1
  await sync.stages({ gone: null })
  assert.equal(stageCalls(), 2)
  v.state.hashes = { a: 'h1', gone: 'hy' }
  v.state.stamp = 's2'
  clock.t = STAGE_MISS_MS + 1 + STAGE_MIN_GAP_MS
  await sync.stages({ gone: null })
  assert.equal(stageCalls(), 3, '표 해시가 바뀌면 바로 다시 묻는다')
})

test('받는 사이 상세가 바뀌어 해시가 어긋나도 1초마다 다시 받지 않고 새 표가 오면 그대로 쓴다', async () => {
  const v = fakeViewer()
  const clock = { t: 0 }
  const stageCalls = () => v.calls.filter((c) => c === '/api/order-stage/a').length
  const sync = new StageSync({
    base: async () => BASE,
    get: async (base, path) => {
      const r = await v.get(base, path)
      return path === '/api/order-stage/a' ? { status: 200, body: JSON.stringify({ hash: 'h9', canvas: canvas(9) }) } : r
    },
    now: () => clock.t
  })
  const out = await sync.stages({ a: null })
  assert.deepEqual(out['a'], { hash: 'h9', canvas: canvas(9) })
  clock.t = STAGE_MIN_GAP_MS
  assert.deepEqual(await sync.stages({ a: 'h9' }), {})
  assert.equal(stageCalls(), 1)
  v.state.hashes = { a: 'h9', b: 'h2' }
  v.state.stamp = 's2'
  clock.t = STAGE_MIN_GAP_MS * 2
  assert.deepEqual(await sync.stages({ a: 'h9' }), {})
  assert.equal(stageCalls(), 1, '새 표 해시가 받아 둔 캔버스와 같으면 다시 받지 않는다')
})

test('받아 둔 단계는 상한을 넘으면 가장 오래 안 쓴 것부터 버린다', async () => {
  const { v, clock, sync } = setup()
  const ids = Array.from({ length: STAGE_CACHE_MAX + 1 }, (_, i) => `o${i}`)
  for (const id of ids) {
    v.state.hashes[id] = `h-${id}`
    v.state.canvases[id] = canvas(1)
  }
  for (const id of ids) await sync.stages({ [id]: null })
  clock.t = STAGE_MIN_GAP_MS
  v.calls.length = 0
  await sync.stages({ [ids[ids.length - 1]!]: null })
  await sync.stages({ o0: null })
  assert.deepEqual(v.calls, ['/api/order-view?since=s1', '/api/order-stage/o0'])
})

test('표에 없는 상태나 종류, CI, 리뷰 판정이 든 캔버스는 그리지 않고 오류로 돌려준다', async () => {
  const card = (extra: Record<string, unknown>) => ({ id: 'c', name: 'c', kind: 'skill', state: 'idle', active: false, x: 0, y: 0, ...extra })
  const ship = (extra: Record<string, unknown>) => ({ kind: 'ship', ship: { rounds: null, ci: null, ...extra } })
  for (const bad of [
    { state: 'constructor' },
    { state: 'paused' },
    { kind: 'script' },
    { kind: 'toString' },
    { x: 'left' },
    { order: { id: 'o', href: '#', steps: [{ name: 's', state: '__proto__' }] } },
    ship({ ci: 'skipped' }),
    ship({ ci: 'constructor' }),
    ship({ rounds: [{ round: 1, verdict: 'dismissed', comments: 0 }] }),
    ship({ rounds: [null] }),
    // 빈 값은 null만 받는다. 칸이 없거나 빈 글자면 타임라인과 폰 띠가 캔버스의 판정 전 라운드를 판정 난 수로 세고 CI 모름에서 data-unknown을 뺀다
    ship({ ci: undefined }),
    ship({ ci: '' }),
    ship({ rounds: [{ round: 1, comments: 0 }] }),
    ship({ rounds: [{ round: 1, verdict: '', comments: 0 }] })
  ]) {
    const { v, sync } = setup()
    v.state.canvases['a'] = { cards: [card(bad)], edges: [], width: 1, height: 1 } as unknown as StageCanvas
    const out = await sync.stages({ a: null })
    assert.ok(out['a'] && 'error' in out['a'], JSON.stringify(bad))
    assert.match(out['a'].error, /단계 캔버스 응답 꼴이 달라요/)
  }
  for (const good of [
    {},
    ship({}),
    ship({ ci: 'passed', rounds: [{ round: 1, verdict: null, comments: 0 }, { round: 2, verdict: 'request_changes', comments: 3 }] })
  ]) {
    const { v, sync } = setup()
    v.state.canvases['a'] = { cards: [card(good)], edges: [{ from: 'c', to: 'c' }], width: 1, height: 1 } as unknown as StageCanvas
    const ok = await sync.stages({ a: null })
    assert.ok(ok['a'] && 'canvas' in ok['a'], JSON.stringify(good))
  }
})

/** 127.0.0.1에 잠깐 띄우는 서버. body를 한 번에 보내도 받는 쪽은 여러 조각으로 나눠 받는다 */
async function serve(body: string, run: (base: string) => Promise<void>): Promise<void> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  try {
    await run(`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`)
  } finally {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('뷰어가 시한보다 짧은 간격으로 조금씩 흘려 보내도 전체 시한이 지나면 끊는다', async () => {
  let drip: ReturnType<typeof setInterval> | undefined
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    drip = setInterval(() => res.write('.'), 20)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  try {
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`
    await assert.rejects(httpGet(base, '/api/order-view', 150), /제때 답하지 않았어요/)
  } finally {
    clearInterval(drip)
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('뷰어 응답은 글자 수가 아니라 바이트로 4MiB를 넘으면 받지 않는다', async () => {
  // 한글 한 글자는 UTF-8로 3바이트라 글자 수로는 상한 안이어도 바이트로는 넘는다
  const big = '가'.repeat(Math.floor(STAGE_MAX_BODY / 3) + 1)
  assert.ok(big.length < STAGE_MAX_BODY)
  await serve(big, async (base) => {
    await assert.rejects(httpGet(base, '/api/order-view'), /너무 커요/)
  })
})

test('조각 경계가 한글 가운데를 지나도 응답 글자가 그대로 온다', async () => {
  // 받는 쪽 조각은 64KiB 단위라 3바이트 글자가 조각 사이에 걸친다
  const text = '가나다'.repeat(100_000)
  await serve(text, async (base) => {
    const r = await httpGet(base, '/api/order-view')
    assert.equal(r.status, 200)
    assert.equal(r.body, text)
  })
})

test('새 주문 경로에 404를 주는 옛 뷰어면 옛 경로로 묻고 뷰어를 다시 받으면 새 경로부터 묻는다', async () => {
  const calls: string[] = []
  let broken = false
  const clock = { t: 0 }
  const sync = new StageSync({
    base: async () => BASE,
    get: async (_base, path) => {
      calls.push(path)
      if (path.startsWith('/api/order-')) return { status: 404, body: '' }
      if (path.startsWith('/api/view')) {
        if (broken) return { status: 500, body: '' }
        if (path.includes('since=s1')) return { status: 204, body: '' }
        return { status: 200, body: JSON.stringify({ stamp: 's1', list: '', hashes: { a: 'h1' } }) }
      }
      return { status: 200, body: JSON.stringify({ hash: 'h1', canvas: canvas(1) }) }
    },
    now: () => clock.t
  })
  const out = await sync.stages({ a: null })
  assert.deepEqual(out['a'], { hash: 'h1', canvas: canvas(1) })
  assert.deepEqual(calls, ['/api/order-view', '/api/view', '/api/stage/a'])

  clock.t += STAGE_MIN_GAP_MS
  calls.length = 0
  await sync.stages({ a: 'h1' })
  assert.deepEqual(calls, ['/api/view?since=s1'], '한 번 옛 뷰어로 본 뒤로는 옛 경로만 묻는다')

  // 응답을 못 읽어 주소를 버리면 다음 뷰어는 새 CLI일 수 있어서 새 경로부터 다시 묻는다
  broken = true
  clock.t += STAGE_MIN_GAP_MS
  await sync.stages({ a: 'h1' })
  broken = false
  clock.t += STAGE_MIN_GAP_MS
  calls.length = 0
  await sync.stages({ a: 'h1' })
  assert.equal(calls[0], '/api/order-view')
})
