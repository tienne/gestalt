import { assert, test } from 'orca/testing'
import { LIVE_MEMO_MS, LiveMemo } from './live-memo'

function clock(start = 1000) {
  let t = start
  return { now: () => t, add: (ms: number) => (t += ms) }
}

test('같은 주문을 시한 안에 두 번 물으면 한 번만 읽는다', async () => {
  const c = clock()
  let reads = 0
  const memo = new LiveMemo({ now: c.now, read: async (id) => `${id}-${++reads}` })
  const a = await memo.get('ord-a')
  c.add(LIVE_MEMO_MS - 1)
  const b = await memo.get('ord-a')
  assert.equal(a, 'ord-a-1')
  assert.equal(b, 'ord-a-1')
  assert.equal(reads, 1)
})

test('시한이 지나면 다시 읽는다', async () => {
  const c = clock()
  let reads = 0
  const memo = new LiveMemo({ now: c.now, read: async (id) => `${id}-${++reads}` })
  await memo.get('ord-a')
  c.add(LIVE_MEMO_MS)
  assert.equal(await memo.get('ord-a'), 'ord-a-2')
  assert.equal(reads, 2)
})

test('읽기가 실패하면 시한 안이라도 다음 물음에서 바로 다시 읽는다', async () => {
  const c = clock()
  let reads = 0
  const memo = new LiveMemo({
    now: c.now,
    read: async () => {
      reads++
      if (reads === 1) throw new Error('호스트가 안 받아요')
      return 'ok'
    }
  })
  await assert.rejects(memo.get('ord-a'), /호스트가 안 받아요/)
  assert.equal(await memo.get('ord-a'), 'ok')
  assert.equal(reads, 2)
})

test('호스트에 동시에 보내는 읽기는 상한을 넘지 않고 줄 선 읽기도 끝까지 돈다', async () => {
  let running = 0
  let peak = 0
  const gates: Array<() => void> = []
  const memo = new LiveMemo({
    limit: 2,
    read: async (id) => {
      running++
      peak = Math.max(peak, running)
      await new Promise<void>((resolve) => gates.push(resolve))
      running--
      return id
    }
  })
  const ids = ['a', 'b', 'c', 'd', 'e']
  const all = Promise.all(ids.map((id) => memo.get(id)))
  // 앞 읽기가 끝날 때마다 줄 선 읽기가 하나씩 들어온다
  for (let i = 0; i < ids.length; i++) {
    await new Promise((r) => setTimeout(r, 0))
    gates.shift()?.()
  }
  assert.deepEqual(await all, ids)
  assert.equal(peak, 2)
})
