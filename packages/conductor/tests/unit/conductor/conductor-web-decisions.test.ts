import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { decisionHome } from './decision-fixtures.js';
import { cleanupStateDirs } from './fixtures.js';
import { seed } from './results-fixtures.js';

const row = (list: string, id: string) =>
  new RegExp(`<tr class="blick-row" data-id="${id}".*?</tr>`).exec(list)![0];

describe('browse 목록의 기다리는 결정', () => {
  let home: ReturnType<typeof decisionHome>;
  const servers: ConductorWebServer[] = [];

  beforeEach(() => {
    home = decisionHome();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
    home.cleanup();
    cleanupStateDirs();
  });

  function open(): ConductorWebServer {
    const { dir } = seed([
      {
        order: { id: 'ord-a', title: '버튼 고치기', status: 'running' },
        worker: { kind: 'git-worktree', handle: home.folder('a') },
      },
      { order: { id: 'ord-b', title: '문구 고치기', status: 'running' } },
    ]);
    const server = new ConductorWebServer({ stateDir: dir, minFoldMs: 0 });
    servers.push(server);
    return server;
  }

  it('결정이 없으면 안내가 안 붙고 주문은 원래 묶음에 있다', () => {
    const { list } = open().listView();
    expect(list).not.toContain('결정');
    expect(list).not.toContain('data-group="gate"');
  });

  it('결정이 걸린 주문만 사람 판단 대기로 가고 행에 종류가 적힌다', () => {
    const id = home.addBlocked(home.folder('a'));
    const { list } = open().listView();
    expect(row(list, 'ord-a')).toContain('data-bucket="gate"');
    expect(row(list, 'ord-a')).toContain('막힌 태스크 대기');
    expect(row(list, 'ord-b')).toContain('data-bucket="running"');
    expect(list).toContain(`<code>${id}</code>`);
    // 목록을 갈아 끼울 때 갱신 스크립트가 초점과 세로 위치를 되돌릴 자리를 이 값으로 찾는다
    expect(list).toContain('<ul tabindex="0" data-keep="decisions"');
    expect(list).toContain(`data-keep="decision:${id}"`);
    expect(list).toContain('data-keep="decisions-fold"');
    expect(list).toContain('<summary data-keep="decisions-toggle">');
    expect(list).toContain('gestalt conductor decision resolve &lt;id&gt;');
  });

  it('주문에 안 이어진 결정은 표 밖 안내에 나오고 주문 수에는 안 들어간다', () => {
    const id = home.addCommand();
    const { list } = open().listView();
    expect(list).toContain('답을 기다리는 결정 1');
    expect(list.indexOf(id)).toBeLessThan(list.indexOf('<table'));
    expect(list).toContain('이어진 주문 없음');
    expect(list).toMatch(/data-filter="gate"[^>]*>사람 대기<b[^>]*>0</);
  });

  it.each([1, 3])('결정이 %i개면 제목과 개수만 두고 접어서 그린다', (count) => {
    const ids = Array.from({ length: count }, (_, i) => home.addCommand(`pnpm run check-${i}`));
    const server = open();
    for (const html of [server.listView().list, server.snapshot()]) {
      const fold = html.match(/<details class="order-decisions"([^>]*)>(.*?)<\/details>/s)!;
      expect(fold[1]).not.toMatch(/\bopen\b/);
      const [summary, body] = fold[2]!.split('</summary>');
      expect(summary).toContain(`답을 기다리는 결정 ${count}`);
      for (const id of ids) {
        expect(summary).not.toContain(id);
        expect(body).toContain(id);
      }
    }
  });

  it('주문이 하나도 없어도 결정은 보인다', () => {
    const id = home.addCommand();
    // 이벤트 로그가 없으면 저장소를 못 연다. 주문 하나를 심었다가 지워 빈 목록을 만든다
    const { dir } = seed([
      { order: { id: 'ord-gone', status: 'done' }, worker: { status: 'finished' } },
    ]);
    ConductorStore.open(dir).removeOrder('ord-gone');
    const server = new ConductorWebServer({ stateDir: dir, minFoldMs: 0 });
    servers.push(server);
    const { list } = server.listView();
    expect(list).toContain('아직 주문이 없어요.');
    expect(list).toContain(id);
  });

  it('질문과 작업 폴더 경로는 목록과 파일 화면에 싣지 않는다', () => {
    home.addCommand('pnpm run secret-check');
    home.add(home.folder('elsewhere'));
    const server = open();
    for (const html of [server.listView().list, server.snapshot()]) {
      expect(html).toContain('답을 기다리는 결정 2');
      expect(html).not.toContain('secret-check');
      expect(html).not.toContain(home.root);
    }
  });

  it('대기 목록을 못 읽으면 그 사실을 적고 경로는 싣지 않는다', () => {
    home.breakLists();
    const { list } = open().listView();
    expect(list).toContain('기다리는 결정 목록을 다 읽지 못해서');
    expect(list).not.toContain(home.root);
  });

  it('일부만 읽었으면 못 읽었다는 안내를 접는 자리 밖에 둔다', () => {
    const id = home.addCommand();
    home.breakFile();
    const { list } = open().listView();
    const fold = list.match(/<details class="order-decisions".*?<\/details>/s)![0];
    expect(fold).toContain(id);
    expect(fold).not.toContain('다 읽지 못해서');
    expect(list.replace(fold, '')).toContain('기다리는 결정 목록을 다 읽지 못해서');
  });

  it('세 대기 목록 중 하나만 바뀌어도 스탬프가 바뀌고 새 목록을 내준다', async () => {
    const server = open();
    await server.start(0);
    const base = `http://127.0.0.1:${server.port}`;
    const adds = [
      () => home.addCommand(),
      () => home.add(home.folder('elsewhere')),
      () => home.addBlocked(home.folder('a')),
    ];
    for (const add of adds) {
      const { stamp } = server.listView();
      const url = `${base}/api/order-view?since=${stamp}`;
      expect((await fetch(url)).status).toBe(204);
      const id = add();
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { list: string }).list).toContain(id);
    }
  });
});
