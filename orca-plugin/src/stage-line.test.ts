import { assert, test } from 'orca/testing'
import { layoutChain, layoutSplit, type StageCardInput } from './stage-canvas'
import { activeCard, renderStageLine, renderStageStrip, stageGroups, stageNumbers, STAGE_NARROW_PX, STAGE_NARROW_QUERY } from './stage-line'

const card = (id: string, extra: Partial<StageCardInput> = {}): StageCardInput => ({
  id,
  kind: 'skill',
  name: id,
  state: 'idle',
  active: false,
  ...extra
})

function chain() {
  return layoutChain([
    card('iv', {
      kind: 'interview',
      name: 'Interview',
      state: 'done',
      qa: { key: 'interview', items: [{ question: '어느 화면인가요?', answer: '<b>목록</b> 화면' }] }
    }),
    card('sp', { kind: 'spec', name: 'Spec', state: 'done', qa: { key: 'spec', items: null } }),
    card('ex', {
      kind: 'execute',
      name: 'Execute',
      state: 'running',
      active: true,
      execute: { sessionId: 's1', done: 2, total: 5, href: 'http://127.0.0.1:7931/#session/s1' }
    }),
    card('sh', {
      kind: 'ship',
      name: 'Ship',
      state: 'idle',
      ship: {
        rounds: [
          { round: 1, verdict: 'request_changes', comments: 3 },
          { round: 2, verdict: null, comments: 0 }
        ],
        ci: 'passed'
      }
    })
  ])
}

function split() {
  const child = (id: string, state: StageCardInput['state'] = 'idle') =>
    card(id, {
      kind: 'order',
      name: `자식 ${id}`,
      state,
      active: state === 'running',
      order: {
        id: `${id}-0000-aaaa`,
        status: state,
        href: `#order/${id}`,
        steps: [
          { name: 'execute', state: 'done' },
          { name: 'ship', state }
        ]
      }
    })
  return layoutSplit(
    [
      { card: child('u3'), dependsOn: ['u1', 'u2'] },
      { card: child('u1', 'done'), dependsOn: [] },
      { card: child('u2', 'running'), dependsOn: [] }
    ],
    card('ship', { kind: 'ship', name: 'Ship', state: 'idle', ship: { rounds: null, ci: null } })
  )
}

const order = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]!)

test('사이드바 폭은 터미널 사이드바 미디어 쿼리와 같은 480px이다', () => {
  assert.equal(STAGE_NARROW_PX, 480)
  assert.equal(STAGE_NARROW_QUERY, '(max-width: 480px)')
})

test('단일 주문은 묶음 제목 줄 없이 스킬 체인 순서대로 늘어놓는다', () => {
  const groups = stageGroups(chain())
  assert.equal(groups.length, 1)
  assert.equal(groups[0]!.head, null)
  assert.deepEqual(
    groups[0]!.cards.map((c) => c.id),
    ['iv', 'sp', 'ex', 'sh']
  )
  const html = renderStageLine(chain())
  assert.deepEqual(order(html, /data-line-card="([^"]+)"/g), ['iv', 'sp', 'ex', 'sh'])
  assert.ok(!html.includes('line-head'))
})

test('분할 부모는 자식 주문을 의존 깊이마다 묶어 그 묶음의 제목 줄 아래에 두고 ship 카드는 맨 아래에 둔다', () => {
  const groups = stageGroups(split())
  assert.deepEqual(
    groups.map((g) => g.head),
    ['깊이 1, 주문 2개', '깊이 2, 주문 1개', '부모 주문 마무리']
  )
  assert.deepEqual(
    groups.map((g) => g.cards.map((c) => c.id)),
    [['u1', 'u2'], ['u3'], ['ship']]
  )
  const html = renderStageLine(split())
  const heads = html.indexOf('깊이 1, 주문 2개')
  assert.ok(heads >= 0 && heads < html.indexOf('data-line-card="u1"'))
  assert.ok(html.indexOf('깊이 2, 주문 1개') < html.indexOf('data-line-card="u3"'))
  assert.ok(html.lastIndexOf('data-line-card=') === html.indexOf('data-line-card="ship"'))
  assert.ok(html.includes('data-child-order="u2-0000-aaaa"'))
})

test('리뷰 n/m은 판정이 난 라운드 수와 연 라운드 수이고 CI는 체크포인트 값을 그대로 쓴다', () => {
  const ship = chain().cards.find((c) => c.id === 'sh')!
  assert.deepEqual(stageNumbers(ship), ['리뷰 1/2', 'CI 통과'])
  const ex = chain().cards.find((c) => c.id === 'ex')!
  assert.deepEqual(stageNumbers(ex), ['태스크 2/5'])
})

test('로컬에 없는 리뷰 라운드와 CI, 태스크 수는 추정하지 않고 모름으로 그린다', () => {
  const ship = split().cards.find((c) => c.id === 'ship')!
  const nums = stageNumbers(ship)
  assert.equal(nums.length, 2)
  assert.match(nums[0]!, /data-unknown>리뷰 모름</)
  assert.match(nums[1]!, /data-unknown>CI 모름</)
  const ex = layoutChain([card('ex', { kind: 'execute', execute: { sessionId: null, done: null, total: null } })]).cards[0]!
  assert.match(stageNumbers(ex)[0]!, /data-unknown>태스크 모름</)
})

test('사이드바 타임라인은 지금 도는 카드에 표시를 달고 질문 답변은 접어서 싣는다', () => {
  assert.equal(activeCard(chain())?.id, 'ex')
  const html = renderStageLine(chain())
  assert.match(html, /data-line-card="ex" data-line-active/)
  assert.ok(html.includes('<details class="line-qa" data-line-key="iv"><summary>질문 답변 1개</summary>'))
  assert.ok(html.includes('질문 답변 모름'))
  assert.ok(html.includes('&lt;b&gt;목록&lt;/b&gt;'), '워커가 받은 답은 이스케이프한다')
  assert.ok(html.includes('href="http://127.0.0.1:7931/#session/s1"'))
  assert.ok(html.startsWith('<ol class="stage-line" aria-label="단계 타임라인">'))
  assert.match(html, /data-line-card="ex" data-line-active aria-current="step"/)
  assert.equal([...html.matchAll(/aria-current/g)].length, 1, '도는 카드 하나에만 단다')
})

test('사이드바 타임라인은 127.0.0.1 주소와 #으로 시작하는 주소만 링크로 그린다', () => {
  const linked = (href: string) =>
    renderStageLine(
      layoutChain([
        card('ex', { kind: 'execute', execute: { sessionId: 's1', done: 1, total: 2, href } }),
        card('u1', { kind: 'order', order: { id: 'u1', status: 'running', href, steps: [] } })
      ])
    )
  for (const href of ['https://example.com/', 'javascript:alert(1)', '#a"b', 'http://127.0.0.1:7931/ x']) {
    const html = linked(href)
    assert.ok(!html.includes('<a '), href)
    assert.ok(!html.includes('example.com') && !html.includes('javascript:'), href)
  }
  assert.ok(linked('#order/u1').includes('href="#order/u1"'))
})

test('표에 없는 상태가 든 카드는 속성에 표 밖 값을 넣지 않고 중립 색과 모름으로 그린다', () => {
  const canvas = layoutChain([card('x', { state: 'constructor' as never }), card('y', { state: '"><img>' as never })])
  const line = renderStageLine(canvas)
  const strip = renderStageStrip(canvas)
  assert.deepEqual(order(line, /data-role="([^"]*)"/g), ['neutral', 'neutral'])
  assert.deepEqual(order(strip, /class="tone-([^"]*)"/g), ['neutral', 'neutral'])
  assert.ok(!line.includes('<img>') && !strip.includes('<img>'))
  assert.equal([...line.matchAll(/class="line-state">모름</g)].length, 2)
})

test('폰 단계 띠는 단계별 상태와 숫자만 싣고 질문 답변이나 캔버스, 링크는 싣지 않는다', () => {
  for (const canvas of [chain(), split()]) {
    const html = renderStageStrip(canvas)
    assert.ok(html.startsWith('<ol class="strip">'))
    for (const banned of ['blick-canvas', 'blick-world', 'line-qa', 'data-line-key', '<details', '<a ', 'href=', '어느 화면인가요', '목록']) {
      assert.ok(!html.includes(banned), banned)
    }
  }
  const strip = renderStageStrip(chain())
  assert.deepEqual(order(strip, /class="strip-name">([^<]+)</g), ['Interview', 'Spec', 'Execute', 'Ship'])
  assert.ok(strip.includes('<li class="tone-accent" data-active>'))
  assert.ok(strip.includes('<span class="strip-num">리뷰 1/2</span>'))
  const splitStrip = renderStageStrip(split())
  assert.deepEqual(order(splitStrip, /class="strip-depth">([^<]+)</g), ['깊이 1', '깊이 1', '깊이 2'])
})

test('단계가 없으면 빈 타임라인과 빈 띠를 알린다', () => {
  const empty = { cards: [], edges: [], width: 0, height: 0 }
  assert.ok(renderStageLine(empty).includes('아직 단계가 없어요'))
  assert.ok(renderStageStrip(empty).includes('아직 단계가 없어요'))
})
