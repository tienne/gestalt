import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [
  process.env['CHROME_PATH'],
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

export const CHROME = CANDIDATES.find((p): p is string => Boolean(p) && existsSync(p!));
/** Node 22부터 WebSocket이 전역에 있다. 없으면 브라우저 테스트를 건너뛴다 */
export const HAS_BROWSER = CHROME !== undefined && typeof WebSocket !== 'undefined';

const LAUNCH_MS = 30_000;
const REPLY_MS = 40_000;

function killGroup(proc: ChildProcess): void {
  if (proc.pid !== undefined) process.kill(-proc.pid, 'SIGKILL');
}

type Params = Record<string, unknown>;
interface CdpMessage {
  id?: number;
  method?: string;
  params?: Params;
  result?: Params;
  error?: { message: string };
  sessionId?: string;
}

/** 헤드리스 크롬을 CDP로 모는 가장 작은 드라이버. iframe과 Worker가 낸 요청까지 모은다 */
export class Chrome {
  readonly requests: { url: string; method: string }[] = [];
  private seq = 0;
  private readonly waiting = new Map<number, (m: CdpMessage) => void>();
  private page = '';

  private constructor(
    private readonly proc: ChildProcess,
    private readonly ws: WebSocket,
    private readonly dir: string,
  ) {}

  static async launch(): Promise<Chrome> {
    const dir = mkdtempSync(join(tmpdir(), 'ui-doc-chrome-'));
    const proc = spawn(
      CHROME!,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${dir}`,
        '--no-first-run',
        '--no-sandbox',
        '--disable-gpu',
        // 창이 없는 크롬은 렌더러 우선순위를 낮춰서 바쁜 컴퓨터에서는 몇십 초씩 차례가 안 온다
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-background-timer-throttling',
        // 코어가 꽉 차면 페이지가 통째로 멎을 때가 있는데 급하지 않은 작업을 끄면 멎지 않는다. macOS가 우선순위
        // 낮은 스레드에 차례를 안 줘서 그 스레드를 기다리는 크롬이 멎는 것으로 추정한다
        '--disable-best-effort-tasks',
        '--window-size=1400,1000',
        'about:blank',
      ],
      // 본체만 끄면 렌더러가 남을 때가 있어 프로세스 묶음을 따로 만들고 묶음째 끈다
      { stdio: ['ignore', 'ignore', 'pipe'], detached: true },
    );
    const url = await new Promise<string>((ok, no) => {
      let log = '';
      const late = setTimeout(() => {
        killGroup(proc);
        no(new Error(`크롬이 ${LAUNCH_MS}ms 안에 안 떴다: ${log.slice(-500)}`));
      }, LAUNCH_MS);
      proc.stderr!.on('data', (b: Buffer) => {
        log += b.toString();
        const m = /DevTools listening on (ws:\S+)/.exec(log);
        if (!m) return;
        clearTimeout(late);
        ok(m[1]!);
      });
      proc.on('exit', () => no(new Error(`크롬이 바로 끝났다: ${log.slice(-500)}`)));
    });
    const ws = new WebSocket(url);
    await new Promise((ok, no) => {
      ws.addEventListener('open', ok, { once: true });
      ws.addEventListener('error', no, { once: true });
    });
    const chrome = new Chrome(proc, ws, dir);
    ws.addEventListener('message', (ev) => chrome.receive(JSON.parse(String(ev.data))));
    return chrome;
  }

  private receive(m: CdpMessage): void {
    if (m.id !== undefined) {
      this.waiting.get(m.id)?.(m);
      this.waiting.delete(m.id);
      return;
    }
    const p = m.params ?? {};
    if (m.method === 'Target.attachedToTarget') {
      const session = p['sessionId'] as string;
      void this.watch(session);
    } else if (m.method === 'Network.requestWillBeSent') {
      const r = p['request'] as { url: string; method: string };
      this.requests.push({ url: r.url, method: r.method });
    }
  }

  /** 새 iframe이나 Worker가 붙으면 코드가 돌기 전에 네트워크 기록부터 켠다 */
  private async watch(session: string): Promise<void> {
    await this.send('Network.enable', {}, session).catch(() => undefined);
    await this.send(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      session,
    ).catch(() => undefined);
    await this.send('Runtime.runIfWaitingForDebugger', {}, session).catch(() => undefined);
  }

  async send(method: string, params: Params = {}, sessionId = this.page): Promise<Params> {
    const id = ++this.seq;
    const reply = new Promise<CdpMessage>((ok, no) => {
      const late = setTimeout(() => {
        this.waiting.delete(id);
        no(new Error(`${method}: ${REPLY_MS}ms 동안 답이 없다`));
      }, REPLY_MS);
      this.waiting.set(id, (m) => {
        clearTimeout(late);
        ok(m);
      });
    });
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    const m = await reply;
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result ?? {};
  }

  async open(url: string): Promise<void> {
    if (!this.page) {
      const { targetInfos } = (await this.send('Target.getTargets')) as {
        targetInfos: { type: string; targetId: string }[];
      };
      const target = targetInfos.find((t) => t.type === 'page')!;
      const got = await this.send('Target.attachToTarget', {
        targetId: target.targetId,
        flatten: true,
      });
      this.page = got['sessionId'] as string;
      await this.send('Page.enable');
      await this.watch(this.page);
    }
    this.requests.length = 0;
    await this.send('Page.navigate', { url });
    await this.until(`document.readyState === 'complete' && location.href !== 'about:blank'`);
  }

  async eval<T>(expression: string): Promise<T> {
    const r = (await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? '브라우저 식이 던졌다');
    }
    return r.result.value;
  }

  async until(expression: string, ms = 40_000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await this.eval<boolean>(`Boolean(${expression})`).catch(() => false)) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error(`${ms}ms 안에 참이 되지 않았다: ${expression}`);
  }

  async mouse(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) {
    await this.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });
  }

  async screenshot(): Promise<Buffer> {
    const r = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    return Buffer.from(r['data'] as string, 'base64');
  }

  async close(): Promise<void> {
    const gone = new Promise((ok) => this.proc.once('exit', ok));
    this.ws.close();
    killGroup(this.proc);
    await gone;
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
