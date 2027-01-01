import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceActionResult } from '#device/device/service.js';
import { createCli } from '../../../src/cli/index.js';

const run = vi.hoisted(() => vi.fn());
vi.mock('#device/device/service.js', () => ({
  DeviceService: class {
    run = run;
  },
}));
const runSetup = vi.hoisted(() => vi.fn());
vi.mock('#device/device/setup.js', () => ({ runSetup }));
const runDoctor = vi.hoisted(() => vi.fn());
vi.mock('#device/device/doctor.js', () => ({ runDoctor }));

const DONE: DeviceActionResult = { action: 'back', status: 'done', warnings: [] };
const POINT = { x: 10, y: 20 };

let out: string[];
let err: string[];

beforeEach(() => {
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void out.push(line));
  vi.spyOn(console, 'error').mockImplementation((line: string) => void err.push(line));
  run.mockResolvedValue(DONE);
});

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const cli = (...args: string[]) => createCli().parseAsync(['node', 'gestalt', 'device', ...args]);

describe('gestalt device', () => {
  it('하위 명령 열두 개를 보여준다', () => {
    const device = createCli().commands.find((command) => command.name() === 'device');
    expect(device?.commands.map((command) => command.name())).toEqual([
      'list',
      'read',
      'tap',
      'input',
      'swipe',
      'back',
      'launch',
      'capture',
      'dnd',
      'stop',
      'setup',
      'doctor',
    ]);
  });

  it.each([
    [['list'], { type: 'list_devices' }],
    [['read'], { type: 'read_screen' }],
    [['tap', '결제하기'], { type: 'tap', targetLabel: '결제하기' }],
    [['tap', '--at', '10,20'], { type: 'tap', coordinates: POINT }],
    [['input', '안녕'], { type: 'input_text', text: '안녕' }],
    [
      ['swipe', '--from', '10,20', '--to', '3,4'],
      { type: 'swipe', from: POINT, to: { x: 3, y: 4 } },
    ],
    [
      ['swipe', '--from', '10,20', '--to', '3,4', '--duration', '300'],
      { type: 'swipe', from: POINT, to: { x: 3, y: 4 }, durationMs: 300 },
    ],
    [['back'], { type: 'back' }],
    [['stop'], { type: 'stop' }],
    [['launch', 'com.example.app'], { type: 'launch_app', appId: 'com.example.app' }],
    [['capture'], { type: 'capture', purpose: 'default' }],
    [
      ['capture', '--out', '/tmp/a.png'],
      { type: 'capture', purpose: 'default', outputPath: '/tmp/a.png' },
    ],
    [
      ['capture', '--research', '--slug', 'demo', '--capture-id', 'home'],
      { type: 'capture', purpose: 'research', slug: 'demo', captureId: 'home' },
    ],
    [['dnd', 'on'], { type: 'dnd', mode: 'on' }],
  ])('%j를 공통 실행기에 넘긴다', async (args, action) => {
    await cli(...args, '--platform', 'android', '--target', 'emulator', '--device', 'emulator-1');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toEqual(action);
    expect(run.mock.calls[0]![1]).toMatchObject({
      target: { platform: 'android', kind: 'emulator', deviceId: 'emulator-1' },
    });
    expect(process.exitCode).toBe(0);
  });

  it('섞어 쓰면 안 되는 옵션은 기기를 부르지 않고 실패한다', async () => {
    const cases = [
      ['tap'],
      ['tap', '다음', '--at', '1,2'],
      ['capture', '--slug', 'demo'],
      ['capture', '--capture-id', 'home'],
      ['capture', '--research', '--out', 'a.png'],
    ];
    for (const args of cases) {
      process.exitCode = undefined;
      await cli(...args);
      expect(process.exitCode).toBe(1);
    }
    expect(run).not.toHaveBeenCalled();
    expect(err).toHaveLength(cases.length);
  });

  it('안 눌린 것과 눌렸는지 모르는 것을 종료값으로 가른다', async () => {
    run.mockResolvedValue({
      ...DONE,
      status: 'not_sent',
      failReason: { code: 'device_not_found', message: '기기가 없어요' },
    });
    await cli('back');
    expect(process.exitCode).toBe(1);
    expect(err).toEqual(['기기가 없어요 (device_not_found)']);

    run.mockResolvedValue({ ...DONE, status: 'unknown' });
    await cli('back');
    expect(process.exitCode).toBe(2);
    expect(err.at(-1)).toContain('화면을 확인하세요');
  });

  it('화면을 한 줄에 요소 하나씩, 누를 수 있는 가운데 좌표로 보여준다', async () => {
    run.mockResolvedValue({
      ...DONE,
      screen: {
        elements: [
          {
            label: '다음',
            value: null,
            role: 'button',
            frame: { x: 0, y: 0, width: 100, height: 50 },
            enabled: false,
          },
        ],
        screenSize: { width: 1080, height: 2400 },
        orientation: 'portrait',
        foregroundApp: 'com.example.app',
        source: 'adb',
      },
    });
    await cli('read');
    expect(out).toEqual([
      'com.example.app  1080x2400 portrait  요소 1개',
      '50,25  button  "다음"  꺼져 있음',
    ]);
  });

  it('찍은 파일과 누른 자리, 방해 금지 상태를 표준 출력에, 경고를 표준 에러에 찍는다', async () => {
    const show = async (result: Partial<DeviceActionResult>, ...args: string[]) => {
      out.length = 0;
      run.mockResolvedValue({ ...DONE, ...result });
      await cli(...args);
      return out;
    };
    const warnings = ['늦게 바뀔 수 있어요'];
    expect(await show({ capturePath: '/tmp/a.png', warnings }, 'capture')).toEqual(['/tmp/a.png']);
    expect(err).toEqual(['경고: 늦게 바뀔 수 있어요']);
    expect(await show({ capturePath: '/tmp/b.png', pii: 'none' }, 'capture')).toEqual([
      '/tmp/b.png',
      'pii: none',
    ]);
    const pressedTarget = { label: '다음', coordinates: POINT };
    expect((await show({ pressedTarget }, 'tap', '다음'))[0]).toBe('누른 자리: "다음" 10,20');
    expect(await show({ dnd: { on: true } }, 'dnd', 'on')).toEqual(['방해 금지: 켜짐']);
    expect(await show({ dnd: { on: false } }, 'dnd', 'off')).toEqual(['방해 금지: 꺼짐']);
    expect(await show({ stopped: ['SIM-1'] }, 'stop')).toEqual(['껐어요: SIM-1']);
    expect(await show({ stopped: [] }, 'stop')).toEqual(['켜 둔 세션이 없어요']);
    expect((await show({ devices: [] }, 'list'))[0]).toContain('찾는 기기가 없어요');
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    '%s를 받으면 중단 신호를 주고 정리가 끝난 뒤 130으로 끝낸다',
    async (name) => {
      const before = process.listeners(name);
      let cleaned = false;
      run.mockImplementation(
        (_action: unknown, { signal }: { signal: AbortSignal }) =>
          new Promise((done) => {
            signal.addEventListener('abort', () => {
              setTimeout(() => {
                cleaned = true;
                done({ ...DONE, status: 'not_sent' });
              }, 10);
            });
          }),
      );
      const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
        expect(cleaned).toBe(true);
        return undefined as never;
      });
      const pending = cli('capture');
      await vi.waitFor(() => expect(run).toHaveBeenCalled());
      // 실제 신호를 보내면 테스트 러너의 처리기까지 돈다
      const added = process.listeners(name).filter((listener) => !before.includes(listener));
      expect(added).toHaveLength(1);
      added[0]!(name);
      added[0]!(name);
      await pending;
      expect(exit).toHaveBeenCalledWith(130);
      expect(err).toEqual(['하던 일을 정리하고 끝낼게요']);
      expect(process.listeners(name)).toEqual(before);
    },
  );

  it('셋업과 점검에 플랫폼과 종류를 그대로 넘기고 종료값을 따른다', async () => {
    const report = { target: { platform: 'ios' }, device: null, steps: [], exitCode: 0 };
    runSetup.mockResolvedValue(report);
    runDoctor.mockResolvedValue({ ...report, exitCode: 1 });
    const target = { platform: 'ios', kind: 'simulator', deviceId: undefined };

    await cli('setup', '--platform', 'ios', '--target', 'simulator');
    expect(runSetup).toHaveBeenCalledWith(target);
    expect(process.exitCode).toBe(0);

    await cli('doctor', '--platform', 'ios', '--target', 'simulator');
    expect(runDoctor).toHaveBeenCalledWith(target);
    expect(process.exitCode).toBe(1);
  });
});
