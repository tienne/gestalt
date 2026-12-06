import { assert, test } from 'orca/testing'
import type { StageCanvas } from './stage-canvas'
import { STAGE_MAX_ORDERS, STAGE_MIN_GAP_MS, STAGE_RETRY_MS, StageSync, fingerprint, httpGet, parseStageOrders, type HttpReply } from './stage-sync'

const BASE = 'http://127.0.0.1:7914'
const canvas = (width: number): StageCanvas => ({ cards: [], edges: [], width, height: 50 })

/** browse 서버 흉내. /api/view는 스탬프가 같으면 204, /api/stage/:id는 모르는 주문이면 404다 */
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
    if (path.startsWith('/api/view')) {
      const since = /[?&]since=([^&]+)/.exec(path)?.[1]
      if (since !== undefined && decodeURIComponent(since) === state.stamp) return { status: 204, body: '' }
      return { status: 200, body: JSON.stringify({ stamp: state.stamp, list: '', hashes: state.hashes }) }
    }
    const id = decodeURIComponent(path.slice('/api/stage/'.length))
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
  assert.deepEqual(v.calls, ['/api/view', '/api/stage/a', '/api/stage/b'])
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
  assert.deepEqual(v.calls, ['/api/view?since=s1'])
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
  assert.deepEqual(v.calls, ['/api/view?since=s1', '/api/stage/a'])
})

test('겹친 호출은 뷰어에 한 번만 묻는다', async () => {
  const { v, sync } = setup()
  const [x, y] = await Promise.all([sync.stages({ a: null }), sync.stages({ a: null })])
  assert.deepEqual(x, y)
  assert.deepEqual(v.calls, ['/api/view', '/api/stage/a'])
})

test('뷰어가 모르는 주문은 모름으로 돌려주고 단계를 묻지 않는다', async () => {
  const { v, sync } = setup()
  const out = await sync.stages({ zz: null })
  assert.ok(out['zz'] && 'error' in out['zz'])
  assert.match(out['zz'].error, /아직 몰라요/)
  assert.deepEqual(v.calls, ['/api/view'])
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
  assert.equal(v.calls[0], '/api/view')
})

test('stage.sync 입력은 꼴이 하나라도 어긋나면 받지 않는다', () => {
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
    [
      { id: 'a', stage: null, live: false },
      { id: 'b', stage: 'h', live: 'x' }
    ]
  )
  const bad: unknown[] = [
    null,
    {},
    { orders: 'a' },
    { orders: [{ id: '../x', stage: null, live: false }] },
    { orders: [{ id: 'a', stage: 1, live: false }] },
    { orders: [{ id: 'a', stage: null, live: true }] },
    { orders: [{ id: 'a', stage: 'h'.repeat(513), live: false }] },
    { orders: Array.from({ length: STAGE_MAX_ORDERS + 1 }, (_, i) => ({ id: `o${i}`, stage: null, live: false })) }
  ]
  for (const input of bad) assert.equal(parseStageOrders(input, isId), null, JSON.stringify(input)?.slice(0, 60))
})

test('127.0.0.1 뷰어 주소가 아니면 묻지 않는다', async () => {
  for (const base of ['http://localhost:7914', 'http://10.0.0.1:7914', 'https://127.0.0.1:7914', 'http://127.0.0.1:7914/x', 'http://127.0.0.1']) {
    await assert.rejects(httpGet(base, '/api/view'), /뷰어 주소 꼴이 아니에요/)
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
  assert.deepEqual(v.calls, ['/api/view?since=s1'])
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
