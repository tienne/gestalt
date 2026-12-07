#!/usr/bin/env node
// 테스트와 `orca plugin check`가 진짜 컨덕터 저장소를 건드리지 않게 gestalt CLI 대신 부르는 가짜.
// `--state-dir`로 받은 폴더의 fake-*.json을 그대로 내보낸다.
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
// 플러그인이 경로를 기억해 바로 부르는지 보려고 어느 파일로 불렸는지 같이 남긴다
const via = process.argv[1]
// 명령마다 함수 하나만 돈다. 서버를 띄우는 명령은 프로세스를 끝내지 않고 돌아온다
if (args[0] === 'conductor' && args[1] === 'exec-path') await runExecPath()
else if (args[0] === 'blick') await runBlick()
else await runConductor()

async function runExecPath() {
  // 경로 찾기는 --state-dir 없이 상태 폴더를 cwd로 두고 부른다. 그 폴더의 fake-exec-path.json을 답으로 낸다
  const cwdLog = join(process.cwd(), 'fake-calls.jsonl')
  if (existsSync(cwdLog)) appendFileSync(cwdLog, JSON.stringify({ args, cwd: process.cwd(), via }) + '\n')
  // 부하로 런처가 제한 시간을 넘기는 경우를 흉내 낸다
  if (existsSync(join(process.cwd(), 'fake-exec-path-slow'))) await new Promise((r) => setTimeout(r, 5_000))
  if (existsSync(join(process.cwd(), 'fake-exec-path-fail'))) {
    process.stderr.write('error: launcher failed\n')
    process.exit(1)
  }
  const answer = join(process.cwd(), 'fake-exec-path.json')
  if (!existsSync(answer)) {
    process.stderr.write("error: unknown command 'exec-path'\n")
    process.exit(1)
  }
  process.stdout.write(readFileSync(answer, 'utf8'))
  process.exit(0)
}

async function runBlick() {
  // Blick은 --state-dir을 안 받는다. 플러그인이 환경변수로 넘긴 저장소에 호출과 환경을 남긴다
  const blickDir = process.env.GESTALT_CONDUCTOR_STATE_DIR
  const blickLog = blickDir ? join(blickDir, 'fake-calls.jsonl') : ''
  if (blickLog && existsSync(blickLog)) appendFileSync(blickLog, JSON.stringify({ args, cwd: process.cwd(), via }) + '\n')
  // 늦게 뜨다가 결국 실패하는 Blick. 기다림이 끝난 뒤의 실패도 로그와 재시도 억제에 잡히는지 본다
  // 워커의 3초 기다림보다 넉넉히 늦어야 부하가 큰 CI에서도 기다림 안의 실패로 잡히지 않는다
  if (blickDir && existsSync(join(blickDir, 'fake-blick-slow-fail'))) {
    await new Promise((r) => setTimeout(r, 6_000))
    process.stderr.write(readFileSync(join(blickDir, 'fake-blick-slow-fail'), 'utf8'))
    process.exit(1)
  }
  if (blickDir && existsSync(join(blickDir, 'fake-blick-fail'))) {
    process.stderr.write(readFileSync(join(blickDir, 'fake-blick-fail'), 'utf8'))
    process.exit(1)
  }
  // 늦게 뜨는 Blick. 플러그인이 기다리다 Blick 포트 없이 결과 뷰어를 먼저 띄우는지 본다
  if (blickDir && existsSync(join(blickDir, 'fake-blick-slow'))) await new Promise((r) => setTimeout(r, 5_000))
  // 진짜 Blick처럼 첫 화면과 /api/view만 주고 주문 목록 API는 없다
  const { createServer } = await import('node:http')
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><title>Blick</title>')
      return
    }
    if (req.url === '/api/view') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end('{"stamp":"s"}')
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
  })
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write(`blick: http://127.0.0.1:${server.address().port}/\n1초마다 events.db를 다시 읽어요. Ctrl+C로 멈춰요.\n`)
  })
}

async function runConductor() {
  const dir = args.find((a) => a.startsWith('--state-dir='))?.slice('--state-dir='.length)
  if (!dir) {
    process.stderr.write('fake-gestalt: --state-dir가 없어요\n')
    process.exit(2)
  }
  const log = join(dir, 'fake-calls.jsonl')
  if (existsSync(log)) appendFileSync(log, JSON.stringify({ args, cwd: process.cwd(), via }) + '\n')
  if (existsSync(join(dir, 'fake-no-defer')) && args.includes('--defer-delivery')) {
    // 결정 전달을 tick에 넘기는 플래그가 없는 옛 CLI. commander는 모르는 옵션을 action 전에 거절한다
    process.stderr.write("error: unknown option '--defer-delivery'\n")
    process.exit(1)
  }
  if (existsSync(join(dir, 'fake-no-activity')) && args.includes('--with-activity')) {
    // 작업 내용 플래그가 없는 옛 CLI
    process.stderr.write("error: unknown option '--with-activity'\n")
    process.exit(1)
  }
  // 명령이 도는 사이 플러그인 업데이트로 진입 파일이 지워지는 경우
  if (existsSync(join(dir, 'fake-remove-self'))) rmSync(process.argv[1])
  if (existsSync(join(dir, 'fake-fail'))) {
    // --json 명령은 실패해도 stdout에 결과를 남길 수 있다. 그 경우를 흉내 낸다
    if (existsSync(join(dir, 'fake-fail-stdout.json'))) process.stdout.write(readFileSync(join(dir, 'fake-fail-stdout.json'), 'utf8'))
    process.stderr.write(readFileSync(join(dir, 'fake-fail'), 'utf8'))
    process.exit(1)
  }
  if (args[1] === 'browse') await runBrowse(dir)
  else {
    const file = { gate: 'fake-resolve.json', order: 'fake-remove.json', monitor: 'fake-monitor.json' }[args[1]] ?? 'fake-status.json'
    process.stdout.write(readFileSync(join(dir, file), 'utf8'))
  }
}

async function runBrowse(dir) {
  if (existsSync(join(dir, 'fake-no-blick-port')) && args.some((a) => a.startsWith('--blick-port'))) {
    // Blick 포트 플래그가 없는 옛 CLI(0.176.0 전)
    process.stderr.write(`error: unknown option '${args.find((a) => a.startsWith('--blick-port'))}'\n`)
    process.exit(1)
  }
  if (existsSync(join(dir, 'fake-browse-fail'))) {
    process.stderr.write(readFileSync(join(dir, 'fake-browse-fail'), 'utf8'))
    process.exit(1)
  }
  // 결과 뷰어는 주소를 찍고 멈출 때까지 떠 있다. 플러그인이 남은 뷰어를 이어받기 전에 첫 화면을 받아 보니 실제로 연다
  const { createServer } = await import('node:http')
  // 단계 캔버스 갱신은 fake-stage.json({ stamp, orders: { id: { hash, canvas } } })을 그대로 낸다. 받은 요청은 fake-http.jsonl에 남긴다
  const stageFile = join(dir, 'fake-stage.json')
  const httpLog = join(dir, 'fake-http.jsonl')
  const server = createServer((req, res) => {
    if (existsSync(httpLog)) appendFileSync(httpLog, JSON.stringify({ method: req.method, url: req.url, host: req.headers.host }) + '\n')
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/api/view' || url.pathname.startsWith('/api/stage/')) {
      const stage = existsSync(stageFile) ? JSON.parse(readFileSync(stageFile, 'utf8')) : { stamp: 'empty', orders: {} }
      if (url.pathname === '/api/view') {
        if (url.searchParams.get('since') === stage.stamp) {
          res.writeHead(204)
          res.end()
          return
        }
        const hashes = Object.fromEntries(Object.entries(stage.orders).map(([id, o]) => [id, o.hash]))
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ stamp: stage.stamp, list: '', hashes }))
        return
      }
      const o = stage.orders[decodeURIComponent(url.pathname.slice('/api/stage/'.length))]
      if (!o) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ hash: o.hash, canvas: o.canvas }))
      return
    }
    if (req.url === '/api/orders') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end('{"orders":[]}')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><title>컨덕터 결과</title>')
  })
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write(`컨덕터 결과 뷰어: http://127.0.0.1:${server.address().port}\nCtrl+C로 멈춰요.\n`)
  })
}
