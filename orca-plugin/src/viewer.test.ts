// ManagedViewer의 기록 다루기를 진짜 gestalt 없이 본다. 뷰어 대신 node 프로세스를 띄우고 응답 확인은 주입한다.
import { assert, test } from 'orca/testing'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import { COMMAND_UNREADABLE, createPsCommand, LEGACY_BLICK_COMMAND, ManagedViewer, probeLegacyBlick, retireLegacyViewer, VIEWER_COMMAND, type ViewerRecord } from './viewer'

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('기다리던 상태가 안 됐어요')
    await new Promise((r) => setTimeout(r, 10))
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** 테스트가 띄운 node 프로세스를 뷰어 명령으로 떠 있는 것처럼 본다 */
const asViewer = async () => 'node gestalt conductor browse --no-open'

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
    commandOf: asViewer,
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
    commandOf: asViewer,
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
    commandOf: asViewer,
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
    commandOf: asViewer,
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
    assert.ok(logs.some((l) => l.includes(`pid ${child.pid}`) && /결과 뷰어로 확인되지 않아/.test(l)))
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
    commandOf: asViewer,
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
    commandOf: asViewer,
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

test('옛 Blick 응답 확인은 주문 목록 API가 있는 합친 서버도 Blick으로 본다', async () => {
  const html = 'text/html; charset=utf-8'
  const json = 'application/json; charset=utf-8'
  const oldBlick = await serve({ '/': html, '/api/view': json })
  const merged = await serve({ '/': html, '/api/view': json, '/api/orders': json })
  const plain = await serve({ '/': html })
  try {
    assert.equal(await probeLegacyBlick(oldBlick.url), true)
    assert.equal(await probeLegacyBlick(merged.url), true)
    assert.equal(await probeLegacyBlick(plain.url), false)
  } finally {
    oldBlick.close()
    merged.close()
    plain.close()
  }
})

test('명령줄 패턴은 플러그인이 띄우는 인자만 알아본다', () => {
  assert.equal(VIEWER_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js conductor browse --no-open --state-dir=/s'), true)
  assert.equal(VIEWER_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js conductor browse --no-open'), true)
  // 사용자가 손으로 띄운 browse는 브라우저를 열어서 --no-open이 없다
  assert.equal(VIEWER_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js conductor browse --state-dir=/s'), false)
  assert.equal(VIEWER_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js conductor browse --no-opener'), false)
  assert.equal(VIEWER_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js blick --all'), false)
  assert.equal(LEGACY_BLICK_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js blick --all'), true)
  assert.equal(LEGACY_BLICK_COMMAND.test('/usr/bin/node /opt/gestalt/bin/gestalt.js blick'), false)
})

test('옛 뷰어 기록 정리는 명령줄과 응답이 둘 다 맞을 때만 끄고 어느 경우든 기록을 지운다', async () => {
  const cases = [
    { command: 'node gestalt blick --all', answers: true, killed: true },
    { command: 'node gestalt blick --all', answers: false, killed: false },
    { command: 'node other-server.js', answers: true, killed: false },
    // ps가 없어 명령줄을 못 읽으면 응답 확인에만 기댄다
    { command: null, answers: true, killed: true },
    // ps는 있는데 시간 초과로 못 읽었으면 우리 것으로 보지 않는다
    { command: COMMAND_UNREADABLE, answers: true, killed: false }
  ] as const
  for (const c of cases) {
    const child = longLived()
    try {
      let cleared = 0
      const killed: number[] = []
      const logs: string[] = []
      await retireLegacyViewer({
        load: async () => ({ pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'k' }),
        clear: async () => {
          cleared++
        },
        command: LEGACY_BLICK_COMMAND,
        commandOf: async () => c.command,
        probe: async () => c.answers,
        kill: (pid) => killed.push(pid),
        log: (line) => logs.push(line)
      })
      assert.equal(cleared, 1)
      assert.deepEqual(killed, c.killed ? [child.pid] : [], JSON.stringify(c))
      if (c.command === COMMAND_UNREADABLE) assert.ok(logs.some((l) => l.includes(String(child.pid)) && l.includes('명령줄')), logs.join('\n'))
    } finally {
      child.kill()
    }
  }
})

test('옛 뷰어 기록이 없으면 아무것도 지우지 않는다', async () => {
  let cleared = 0
  await retireLegacyViewer({
    load: async () => undefined,
    clear: async () => {
      cleared++
    },
    command: LEGACY_BLICK_COMMAND
  })
  assert.equal(cleared, 0)
})

test('이어받을 기록의 pid가 뷰어 명령이 아니면 주소가 응답해도 끄지 않는다', async () => {
  const child = longLived()
  try {
    const rec: ViewerRecord = { pid: child.pid!, url: 'http://127.0.0.1:7999', key: 'old' }
    const saves: (ViewerRecord | null)[] = []
    const viewer = new ManagedViewer({
      load: async () => (saves.length ? null : rec),
      save: async (r) => {
        saves.push(r)
      },
      commandOf: async () => 'node other-server.js',
      probe: async () => true
    })
    // key가 달라 응답만 보면 끌 기록이다
    await viewer.ensure('new', async () => spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: ['ignore', 'pipe', 'pipe'] })).catch(() => undefined)
    assert.deepEqual(saves, [null])
    assert.equal(ended(child), false)
    await viewer.stop()
  } finally {
    child.kill()
  }
})

test('ps 명령줄 읽기는 시간 초과일 때만 한 번 더 부르고 실패 종류마다 다른 답을 낸다', async () => {
  type Reply = { error: (Error & { code?: string | number; killed?: boolean }) | null; stdout?: string }
  const failure = (fields: { code?: string | number; killed?: boolean }) => Object.assign(new Error('ps'), fields)
  const cases: { replies: Reply[]; expected: unknown; calls: number }[] = [
    { replies: [{ error: failure({ killed: true }) }, { error: failure({ killed: true }) }], expected: COMMAND_UNREADABLE, calls: 2 },
    { replies: [{ error: failure({ killed: true }) }, { error: null, stdout: '  node gestalt conductor browse --no-open\n' }], expected: 'node gestalt conductor browse --no-open', calls: 2 },
    // pid가 없으면 ps가 1로 끝난다
    { replies: [{ error: failure({ code: 1 }) }], expected: '', calls: 1 },
    { replies: [{ error: failure({ code: 'ENOENT' }) }], expected: null, calls: 1 },
    { replies: [{ error: failure({ code: 'EACCES' }) }], expected: COMMAND_UNREADABLE, calls: 1 }
  ]
  for (const c of cases) {
    let calls = 0
    const run = ((_file: string, _args: readonly string[], _options: unknown, callback: (error: Reply['error'], stdout: string, stderr: string) => void) => {
      const reply = c.replies[calls++]!
      callback(reply.error, reply.stdout ?? '', '')
    }) as Parameters<typeof createPsCommand>[0]
    assert.equal(await createPsCommand(run)(4242), c.expected, JSON.stringify(c.replies))
    assert.equal(calls, c.calls)
  }
})
