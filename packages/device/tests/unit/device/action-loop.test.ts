import { describe, expect, it, vi } from 'vitest';
import { runSendAction } from '#device/device/action-loop.js';
import { LocalTransportError } from '#device/device/local-transport.js';
import { DeviceError, type Element, type ScreenTree } from '#device/device/types.js';
import { FakeDriver } from './fake-driver.js';

const FAST = { settleMs: 0 };

function element(label: string, frame: Partial<Element['frame']> = {}): Element {
  return {
    label,
    value: null,
    role: 'button',
    frame: { x: 100, y: 200, width: 200, height: 100, ...frame },
    enabled: true,
  };
}

function screenOf(...elements: Element[]): ScreenTree {
  return {
    elements,
    screenSize: { width: 1080, height: 2400 },
    orientation: 'portrait',
    foregroundApp: 'com.example.app',
    source: 'adb',
  };
}

function tapLabel(driver: FakeDriver, targetLabel: string) {
  return runSendAction(driver, 'device-1', { type: 'tap', targetLabel }, FAST);
}

describe('조작 루프', () => {
  it('라벨 탭 결과에 다시 읽은 화면을 싣는다', async () => {
    const driver = new FakeDriver({ screen: screenOf(element('다음')) });
    const after = screenOf(element('완료'));
    const tap = driver.tap.bind(driver);
    driver.tap = async (...args) => {
      const sent = await tap(...args);
      driver.screen = after;
      return sent;
    };
    const result = await tapLabel(driver, '다음');
    expect(result).toEqual({
      status: 'done',
      pressedTarget: { label: '다음', coordinates: { x: 200, y: 250 } },
      warnings: [],
      screenAfter: after,
    });
    expect(driver.calls.map(({ method }) => method)).toEqual(['readScreen', 'tap', 'readScreen']);
  });

  it('탭한 뒤 화면이 늦게 바뀌면 바뀐 화면이 나올 때까지 다시 읽는다', async () => {
    const before = screenOf(element('다음'));
    const after = screenOf(element('완료'));
    const screens = [before, before, before, after];
    const driver = new FakeDriver({ screen: before });
    const read = driver.readScreen.bind(driver);
    driver.readScreen = async (deviceId) => {
      driver.screen = screens.shift()!;
      return read(deviceId);
    };
    const result = await tapLabel(driver, '다음');
    expect(result).toMatchObject({ status: 'done', warnings: [], screenAfter: after });
    expect(driver.callCount('tap')).toBe(1);
  });

  it('탭한 뒤에도 화면이 그대로면 다시 누르지 않고 경고를 남긴다', async () => {
    const driver = new FakeDriver({ screen: screenOf(element('다음')) });
    const result = await tapLabel(driver, '다음');
    expect(result.status).toBe('done');
    expect(result.warnings).toEqual([expect.stringContaining('또 누르지 말고')]);
    expect(driver.callCount('tap')).toBe(1);
  });

  it('unknown이면 다시 보내지 않는다', async () => {
    const failReason = { code: 'timeout' as const, message: '답이 없어요' };
    const driver = new FakeDriver({
      screen: screenOf(element('다음')),
      sendResult: { status: 'unknown', failReason },
    });
    const result = await tapLabel(driver, '다음');
    expect(result).toMatchObject({ status: 'unknown', failReason });
    expect(result.pressedTarget).toBeDefined();
    expect(driver.callCount('tap')).toBe(1);
  });

  it('결제와 삭제 라벨도 바로 누르고 누른 요소를 남긴다', async () => {
    for (const label of ['결제하기', '삭제', '예약 확정', '게시']) {
      const driver = new FakeDriver({ screen: screenOf(element(label)) });
      const result = await tapLabel(driver, label);
      expect(result).toMatchObject({
        status: 'done',
        pressedTarget: { label, coordinates: { x: 200, y: 250 } },
      });
      expect(driver.callCount('tap')).toBe(1);
    }

    const driver = new FakeDriver();
    const coordinates = { x: 10, y: 20 };
    const result = await runSendAction(driver, 'device-1', { type: 'tap', coordinates }, FAST);
    expect(result.pressedTarget).toEqual({ coordinates });
    expect(driver.callCount('tap')).toBe(1);
  });

  it('라벨이 없으면 누르지 않고 비슷한 라벨을 알린다', async () => {
    const driver = new FakeDriver({ screen: screenOf(element('로그인하기')) });
    const result = await tapLabel(driver, '로그인');
    expect(result.status).toBe('not_sent');
    expect(result.failReason?.message).toContain('로그인하기');
    expect(driver.callCount('tap')).toBe(0);
  });

  it('같은 라벨이 떨어져 있으면 누르지 않고 좌표를 알린다', async () => {
    const driver = new FakeDriver({
      screen: screenOf(element('담기'), element('담기', { y: 900 })),
    });
    const result = await tapLabel(driver, '담기');
    expect(result.status).toBe('not_sent');
    expect(result.failReason?.message).toContain('200,250 / 200,950');
    expect(driver.callCount('tap')).toBe(0);
  });

  it('버튼 안의 글자가 같은 라벨이면 한 자리로 본다', async () => {
    const inner = { x: 150, y: 220, width: 40, height: 20 };
    const driver = new FakeDriver({ screen: screenOf(element('확인'), element('확인', inner)) });
    const result = await tapLabel(driver, '확인');
    expect(result.pressedTarget?.coordinates).toEqual({ x: 170, y: 230 });
  });

  it('조작 뒤 화면을 못 읽어도 조작 결과는 그대로 둔다', async () => {
    const driver = new FakeDriver();
    driver.readScreen = async () => {
      throw new Error('화면이 움직여요');
    };
    const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);
    expect(result.status).toBe('done');
    expect(result.screenAfter).toBeUndefined();
    expect(result.warnings[0]).toContain('화면이 움직여요');
  });

  it('iOS 입력 뒤 여러 화면을 읽어 좌표가 안정된 화면을 싣는다', async () => {
    const search = (y: number) =>
      screenOf({ ...element('검색', { y }), role: 'text_field', value: '한글' });
    let reads = 0;
    const driver = new FakeDriver({ platform: 'ios' });
    vi.spyOn(driver, 'readScreen').mockImplementation(async () => {
      reads++;
      return search(reads <= 2 ? 800 : 405 + (reads % 2) / 2);
    });

    const result = await runSendAction(
      driver,
      'device-1',
      { type: 'input_text', text: '한글' },
      FAST,
    );

    expect(result).toMatchObject({ status: 'done', warnings: [] });
    const y = result.screenAfter?.elements[0]?.frame.y;
    expect(y).toBeGreaterThanOrEqual(405);
    expect(y).toBeLessThan(406);
    expect(driver.callCount('inputText')).toBe(1);
  });

  it.each([true, false])(
    'iOS 입력 뒤 키보드가 사라진 화면을 확인한다 (다시 뜸: %s)',
    async (returns) => {
      const keyboardKey = element('완료', { y: 1800 });
      const search = (value: string, y: number): Element => ({
        ...element('검색', { y }),
        role: 'text_field',
        value,
      });
      const before = screenOf(search('', 391), keyboardKey);
      const withoutKeyboard = screenOf(search('한글', 786));
      const withKeyboard = screenOf(search('한글', 391), element('검색 결과'), keyboardKey);
      // 200ms에 처음 본 중간 화면을 2,100ms에 다시 읽는다. 응답은 키보드가 돌아온 뒤에 받는다.
      const samplesMs = [100, 200, 600, 1_000, 1_400, 1_800, 2_100, 2_250, 2_350];
      let reads = 0;
      let elapsedMs = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsedMs);
      const driver = new FakeDriver({ platform: 'ios' });
      vi.spyOn(driver, 'readScreen').mockImplementation(async () => {
        elapsedMs = samplesMs[reads++] ?? elapsedMs + 400;
        if (reads === 1) return before;
        if (returns && elapsedMs >= 2_350) return withKeyboard;
        return withoutKeyboard;
      });

      try {
        const result = await runSendAction(
          driver,
          'device-1',
          { type: 'input_text', text: '한글' },
          FAST,
        );

        expect(result).toEqual({
          status: 'done',
          warnings: [],
          screenAfter: returns ? withKeyboard : withoutKeyboard,
        });
        expect(elapsedMs).toBe(returns ? 4_750 : 2_350);
        expect(driver.callCount('inputText')).toBe(1);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('iOS 입력 응답을 잃어도 기존 상태를 유지하고 읽기에는 상한을 준다', async () => {
    const failReason = { code: 'connection_failed', message: '응답이 끊겼어요' } as const;
    const screen = screenOf(element('한글'));
    const driver = new FakeDriver({
      platform: 'ios',
      sendResult: { status: 'unknown', failReason },
    });
    const read = vi
      .spyOn(driver, 'readScreen')
      .mockRejectedValueOnce(new DeviceError('failed', '화면 크기를 알 수 없어요'))
      .mockRejectedValueOnce(
        new DeviceError('connection_failed', '연결이 끊겼어요', {
          cause: new LocalTransportError('connection_failed', '연결이 끊겼어요', true),
        }),
      )
      .mockResolvedValueOnce(screen)
      .mockRejectedValueOnce(new DeviceError('timeout', '정해진 시간 안에 답이 없어요'));

    const result = await runSendAction(
      driver,
      'device-1',
      { type: 'input_text', text: '한글' },
      FAST,
    );

    expect(result).toMatchObject({ status: 'unknown', failReason, screenAfter: screen });
    expect(result.warnings).toEqual([expect.stringContaining('화면이 안정됐는지')]);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls.every(([, budget]) => budget !== undefined && budget <= 5_000)).toBe(
      true,
    );
    expect(driver.callCount('inputText')).toBe(1);
  });

  it.each([false, true])('iOS 입력의 전체 읽기 상한을 지킨다 (같은 화면: %s)', async (same) => {
    let elapsedMs = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsedMs);
    const driver = new FakeDriver({ platform: 'ios' });
    const screen = () => screenOf(element('입력 중', { y: same ? 200 : elapsedMs / 10 }));
    const read = vi.spyOn(driver, 'readScreen').mockImplementation(async () => {
      elapsedMs += same ? 2_500 : 1_250;
      return screen();
    });

    try {
      const result = await runSendAction(
        driver,
        'device-1',
        { type: 'input_text', text: '한글' },
        FAST,
      );

      expect(result).toEqual({
        status: 'done',
        warnings: [expect.stringContaining('화면이 안정됐는지')],
        screenAfter: screen(),
      });
      expect(read.mock.calls.map(([, budget]) => budget)).toEqual(
        same ? [5_000, 2_500] : [5_000, 3_750, 2_500, 1_250],
      );
      expect(driver.callCount('inputText')).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('iOS 입력 뒤 읽기 상한에 닿으면 마지막 화면과 완료 상태를 남긴다', async () => {
    const first = screenOf(element('입력 중'));
    const driver = new FakeDriver({ platform: 'ios' });
    const read = vi
      .spyOn(driver, 'readScreen')
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DeviceError('timeout', '정해진 시간 안에 답이 없어요'));

    const result = await runSendAction(
      driver,
      'device-1',
      { type: 'input_text', text: '한글' },
      FAST,
    );

    expect(result).toEqual({
      status: 'done',
      warnings: [expect.stringContaining('화면이 안정됐는지')],
      screenAfter: first,
    });
    expect(driver.callCount('inputText')).toBe(1);
    const [firstBudget, nextBudget] = read.mock.calls.map(([, timeout]) => timeout!);
    expect(nextBudget).toBeGreaterThan(0);
    expect(nextBudget).toBeLessThan(firstBudget!);
  });

  it('iOS 뒤로 가기 뒤 그대로면 완료 상태와 함께 화면 확인을 안내한다', async () => {
    const root = screenOf(element('설정'));
    const driver = new FakeDriver({ platform: 'ios', screen: root });

    const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);

    expect(result).toEqual({
      status: 'done',
      warnings: [expect.stringContaining('앱에 뒤로 가기나 닫기 버튼이 보이는지 확인')],
      screenAfter: root,
    });
    expect(driver.callCount('back')).toBe(1);
  });

  it('iOS 뒤로 가기 뒤 늦게 바뀌어도 안내 없이 돌아간 화면을 싣는다', async () => {
    const detail = screenOf(element('일반'));
    const root = screenOf(element('설정'));
    const driver = new FakeDriver({ platform: 'ios', screen: root });
    vi.spyOn(driver, 'readScreen').mockResolvedValueOnce(detail).mockResolvedValueOnce(detail);

    const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);

    expect(result).toEqual({ status: 'done', warnings: [], screenAfter: root });
    expect(driver.callCount('back')).toBe(1);
  });

  it.each([false, true])(
    'iOS 뒤로 가기의 읽기 상한에 닿아도 마지막 화면과 안내를 남긴다 (러너 시간 초과: %s)',
    async (transportTimeout) => {
      let elapsedMs = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsedMs);
      const root = screenOf(element('설정'));
      const driver = new FakeDriver({ platform: 'ios' });
      const read = vi.spyOn(driver, 'readScreen').mockImplementation(async (_, budget) => {
        if (budget !== undefined) elapsedMs += 2_500;
        if (transportTimeout && elapsedMs === 5_000) {
          throw new DeviceError('timeout', '정해진 시간 안에 답이 없어요');
        }
        return root;
      });

      try {
        const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);

        expect(result).toEqual({
          status: 'done',
          warnings: [
            expect.stringContaining('조작한 뒤 화면을 다시 못 읽었어요'),
            expect.stringContaining('앱에 뒤로 가기나 닫기 버튼이 보이는지 확인'),
          ],
          screenAfter: root,
        });
        expect(read.mock.calls.map(([, budget]) => budget)).toEqual([undefined, 5_000, 2_500]);
        expect(driver.callCount('back')).toBe(1);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('iOS 입력 화면을 읽을 시간이 150ms도 남지 않으면 새로 읽지 않는다', async () => {
    let elapsedMs = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsedMs);
    const first = screenOf(element('입력 중'));
    const driver = new FakeDriver({ platform: 'ios' });
    const read = vi.spyOn(driver, 'readScreen').mockImplementation(async () => {
      elapsedMs += 4_900;
      return first;
    });

    try {
      const result = await runSendAction(
        driver,
        'device-1',
        { type: 'input_text', text: '한글' },
        FAST,
      );

      expect(result).toEqual({
        status: 'done',
        warnings: [expect.stringContaining('화면이 안정됐는지')],
        screenAfter: first,
      });
      expect(read).toHaveBeenCalledTimes(1);
      expect(driver.callCount('inputText')).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('iOS에서 뒤로 가기 전 화면만 못 읽어도 동작은 한 번 보낸다', async () => {
    const root = screenOf(element('설정'));
    const driver = new FakeDriver({ platform: 'ios', screen: root });
    vi.spyOn(driver, 'readScreen').mockRejectedValueOnce(
      new DeviceError('failed', '화면이 움직여요'),
    );

    const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);

    expect(result).toEqual({
      status: 'done',
      warnings: [expect.stringContaining('뒤로 가기 전 화면을 못 읽었어요')],
      screenAfter: root,
    });
    expect(driver.callCount('back')).toBe(1);
  });

  it('Android 뒤로 가기는 지금처럼 보낸 뒤 화면을 한 번 읽는다', async () => {
    const root = screenOf(element('설정'));
    const driver = new FakeDriver({ screen: root });

    const result = await runSendAction(driver, 'device-1', { type: 'back' }, FAST);

    expect(result).toEqual({ status: 'done', warnings: [], screenAfter: root });
    expect(driver.calls.map(({ method }) => method)).toEqual(['back', 'readScreen']);
  });

  it('못 보냈으면 화면을 다시 읽지 않고 누른 자리도 싣지 않는다', async () => {
    const failReason = { code: 'rejected', message: '거절했어요' } as const;
    const driver = new FakeDriver({
      screen: screenOf(element('다음')),
      sendResult: { status: 'not_sent', failReason },
    });
    expect(await tapLabel(driver, '다음')).toEqual({
      status: 'not_sent',
      warnings: [],
      failReason,
    });
    expect(driver.callCount('readScreen')).toBe(1);
  });

  it('보낸 직후에 중단하면 결과는 남기고 화면을 다시 읽지 않는다', async () => {
    const driver = new FakeDriver();
    const stop = new AbortController();
    driver.back = async () => {
      stop.abort();
      return { status: 'done' };
    };
    const options = { ...FAST, signal: stop.signal };
    const result = await runSendAction(driver, 'device-1', { type: 'back' }, options);
    expect(result).toEqual({ status: 'done', warnings: [] });
    expect(driver.callCount('readScreen')).toBe(0);
  });

  it('빈 라벨은 아무것도 누르지 않는다', async () => {
    const driver = new FakeDriver({ screen: screenOf(element(''), element(' ')) });
    const result = await tapLabel(driver, '  ');
    expect(result).toMatchObject({ status: 'not_sent', failReason: { code: 'invalid_input' } });
    expect(driver.callCount('tap')).toBe(0);
  });

  it('켜진 요소를 먼저 누르고 꺼진 요소뿐이면 경고를 붙인다', async () => {
    const off = { ...element('다음', { y: 900 }), enabled: false };
    const both = await tapLabel(new FakeDriver({ screen: screenOf(off, element('다음')) }), '다음');
    expect(both.pressedTarget?.coordinates).toEqual({ x: 200, y: 250 });
    expect(both.warnings.join()).not.toContain('꺼져 있는');

    const only = await tapLabel(new FakeDriver({ screen: screenOf(off) }), '다음');
    expect(only.pressedTarget?.coordinates).toEqual({ x: 200, y: 950 });
    expect(only.warnings[0]).toContain('꺼져 있는 요소');
  });

  it('풀어 쓴 한글과 겹친 공백은 같은 라벨로 본다', async () => {
    const label = '주소  찾기\n'.normalize('NFD');
    const result = await tapLabel(
      new FakeDriver({ screen: screenOf(element(label)) }),
      '주소 찾기',
    );
    expect(result).toMatchObject({ status: 'done', pressedTarget: { label } });
  });

  it('화면을 읽는 사이에 중단하면 누르지 않는다', async () => {
    const stop = new AbortController();
    const driver = new FakeDriver({ screen: screenOf(element('결제하기')) });
    const read = driver.readScreen.bind(driver);
    driver.readScreen = async (id) => {
      stop.abort();
      return read(id);
    };
    const result = await runSendAction(
      driver,
      'device-1',
      { type: 'tap', targetLabel: '결제하기' },
      { ...FAST, signal: stop.signal },
    );
    expect(result.status).toBe('not_sent');
    expect(driver.callCount('tap')).toBe(0);
  });
});
