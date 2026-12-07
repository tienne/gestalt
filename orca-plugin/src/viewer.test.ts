// ManagedViewer의 기록 다루기를 진짜 gestalt 없이 본다. 뷰어 대신 node 프로세스를 띄우고 응답 확인은 주입한다.
import { assert, test } from 'orca/testing'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import { probeBlick, ManagedViewer, type ViewerRecord } from './viewer'

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('기다리던 상태가 안 됐어요')
    await new Promise((r) => setTimeout(r, 10))
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** 지난 워커가 남긴 뷰어 대신 오래 사는 프로세스를 띄운다 */
function longLived(): ChildProcess {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: ['ignore', 'ignore', 'ignore'] })
}

const ended = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null
const noLaunch = async (): Promise<ChildProcess> => {
  throw new Error('새로 띄우면 안 된다')
}

test('끝난 뷰어는 다른 pid의 기록을 지우지 않는다', async () => {
  const other: ViewerRecord = { pid: 424_242, url: 'http://127.0.0.1:7999', key: 'k' }
  let loads = 0
  const saves: (ViewerRecord | null)[] = []
  const viewer = new ManagedViewer({
    // 첫 읽기는 이어받을 기록이 없고 그 뒤로는 다른 워커가 새로 남긴 기록이 보인다
    load: async () => (loads++ === 0 ? null : other),
    save: async (rec) => {
      saves.push(rec)
    },
    probe: async () => false
  })
  const out = await viewer.ensure('k', async () => spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: ['ignore', 'pipe', 'pipe'] })).then(
    () => 'resolved',
    (e: Error) => e.message
  )
  assert.match(out, /종료 코드 3/)
  await until(() => loads >= 2)
  // forget이 기록을 읽은 뒤 지울지 정하는 데 한 틱이 걸린다
  await tick()
  assert.deepEqual(saves, [])
})

test('이어받을 뷰어의 응답을 보는 사이 워커가 멈추면 그 뷰어를 끈다', async () => {
  const child = longLived()
  try {
    const rec: ViewerRecord = { pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'k' }
    const saves: (ViewerRecord | null)[] = []
    let answer: (ok: boolean) => void = () => undefined
    let probing = false
    const viewer = new ManagedViewer({
      load: async () => (saves.length ? null : rec),
      save: async (r) => {
        saves.push(r)
      },
      probe: () => {
        probing = true
        return new Promise<boolean>((r) => (answer = r))
      }
    })
    const out = viewer.ensure('k', noLaunch).then(
      () => 'resolved',
      (e: Error) => e.message
    )
    await until(() => probing)
    await viewer.stop()
    answer(true)
    assert.match(await out, /멈췄어요/)
    await until(() => ended(child))
    assert.deepEqual(saves, [null])
  } finally {
    child.kill()
  }
})

test('이어받은 뷰어가 끄기 직전에 응답하지 않으면 그 pid를 끄지 않는다', async () => {
  const child = longLived()
  try {
    const rec: ViewerRecord = { pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'k' }
    let answers = true
    const viewer = new ManagedViewer({
      load: async () => rec,
      save: async () => undefined,
      probe: async () => answers
    })
    assert.equal(await viewer.ensure('k', noLaunch), rec.url)
    // 그사이 뷰어가 끝나고 pid가 다른 프로그램에 쓰인 경우를 흉내 낸다
    answers = false
    await viewer.stop()
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(ended(child), false)
  } finally {
    child.kill()
  }
})

test('남은 기록의 pid가 살아 있는데 응답이 없으면 한 번 더 묻고 끄지 않은 채 로그를 남긴다', async () => {
  const child = longLived()
  try {
    const rec: ViewerRecord = { pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'k' }
    let probes = 0
    const logs: string[] = []
    const saves: (ViewerRecord | null)[] = []
    const viewer = new ManagedViewer({
      load: async () => (saves.length ? null : rec),
      save: async (r) => {
        saves.push(r)
      },
      probe: async () => {
        probes++
        return false
      },
      log: (l) => logs.push(l)
    })
    const out = await viewer.ensure('k', async () => spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: ['ignore', 'pipe', 'pipe'] })).then(
      () => 'resolved',
      (e: Error) => e.message
    )
    assert.match(out, /종료 코드 3/)
    assert.equal(probes, 2)
    assert.ok(logs.some((l) => l.includes(`pid ${child.pid}`) && /응답이 없어/.test(l)))
    assert.equal(ended(child), false)
    assert.deepEqual(saves, [null])
  } finally {
    child.kill()
  }
})

test('release는 뷰어를 끄고 기록을 지우되 stop과 달리 다시 띄울 수 있게 둔다', async () => {
  const saves: (ViewerRecord | null)[] = []
  let first = true
  const viewer = new ManagedViewer({
    // 처음에는 이어받을 기록이 없고 그 뒤로는 마지막으로 남긴 기록을 읽는다
    load: async () => (first ? ((first = false), null) : (saves.at(-1) ?? null)),
    save: async (r) => {
      saves.push(r)
    },
    probe: async () => true
  })
  const launch = async () => spawn(process.execPath, ['-e', "console.log('뷰어: http://127.0.0.1:7998'); setInterval(() => {}, 1e6)"], { stdio: ['ignore', 'pipe', 'pipe'] })
  await viewer.ensure('k', launch)
  const pid = (saves[0] as ViewerRecord).pid
  await viewer.release()
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  })
  assert.equal(saves.at(-1), null)
  await viewer.ensure('k', launch)
  assert.equal(saves.filter((r) => r !== null).length, 2)
  await viewer.stop()
})

test('이어받을 뷰어의 응답을 보는 사이 release를 부르면 이어받은 뒤 그 뷰어를 끄고 기록을 지운다', async () => {
  const child = longLived()
  try {
    const rec: ViewerRecord = { pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'k' }
    const saves: (ViewerRecord | null)[] = []
    let answer: (ok: boolean) => void = () => undefined
    let probing = false
    const viewer = new ManagedViewer({
      load: async () => (saves.length ? null : rec),
      save: async (r) => {
        saves.push(r)
      },
      // 이어받을 때의 응답만 붙잡아 두고 끄기 직전 확인에는 바로 답한다
      probe: () => {
        if (probing) return Promise.resolve(true)
        probing = true
        return new Promise<boolean>((r) => (answer = r))
      }
    })
    void viewer.ensure('k', noLaunch).catch(() => undefined)
    await until(() => probing)
    const released = viewer.release()
    answer(true)
    await released
    await until(() => ended(child))
    assert.deepEqual(saves, [null])
  } finally {
    child.kill()
  }
})

/** 경로마다 JSON이나 HTML을 주는 로컬 서버. 없는 경로는 404 */
async function serve(routes: Record<string, string>): Promise<{ url: string; close: () => void }> {
  const server = createServer((req, res) => {
    const type = routes[req.url ?? '']
    res.writeHead(type ? 200 : 404, { 'content-type': type ?? 'text/plain' })
    res.end(type?.startsWith('application/json') ? '{}' : '')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() }
}

test('Blick 응답 확인은 /api/view를 같이 주는 결과 뷰어를 Blick으로 보지 않는다', async () => {
  const html = 'text/html; charset=utf-8'
  const json = 'application/json; charset=utf-8'
  const blick = await serve({ '/': html, '/api/view': json })
  const browse = await serve({ '/': html, '/api/view': json, '/api/orders': json })
  const plain = await serve({ '/': html })
  try {
    assert.equal(await probeBlick(blick.url), true)
    assert.equal(await probeBlick(browse.url), false)
    assert.equal(await probeBlick(plain.url), false)
  } finally {
    blick.close()
    browse.close()
    plain.close()
  }
})
