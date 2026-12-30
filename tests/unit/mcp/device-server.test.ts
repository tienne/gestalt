import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packagePath } from '#core/core/package-root.js';
import { createMcpServer, startMcpServer } from '../../../src/mcp/server.js';
import type * as deviceTool from '../../../src/mcp/tools/device.js';
import type * as researchTool from '../../../src/mcp/tools/research-passthrough.js';

const handleDevice = vi.hoisted(() => vi.fn());
const stopDeviceWork = vi.hoisted(() => vi.fn());
vi.mock('../../../src/mcp/tools/device.js', async (original) => ({
  ...(await original<typeof deviceTool>()),
  handleDevice,
  stopDeviceWork,
}));
const handleResearchPassthrough = vi.hoisted(() => vi.fn());
vi.mock('../../../src/mcp/tools/research-passthrough.js', async (original) => ({
  ...(await original<typeof researchTool>()),
  handleResearchPassthrough,
}));
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
  StdioServerTransport: class {
    start = async () => {};
    send = async () => {};
    close = async () => {};
  },
}));

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const dbs: string[] = [];
function overrides() {
  const dbPath = `.gestalt-test/device-server-${randomUUID()}.db`;
  dbs.push(dbPath);
  // 이 레포가 아닌 곳의 스킬을 쓰는 설정이다
  return { dbPath, skillsDir: '/elsewhere/skills' };
}

afterEach(() => {
  for (const db of dbs.splice(0)) {
    for (const file of [db, `${db}-wal`, `${db}-shm`]) rmSync(file, { force: true });
  }
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

type Handler = (args: object, extra: object) => Promise<unknown>;

describe('MCP 서버의 device 연결', () => {
  it('요청의 중단 신호를 넘기고 가리는 스크립트는 설정과 상관없이 패키지의 것을 쓴다', async () => {
    const { server } = await createMcpServer(overrides());
    const tools = (server as unknown as { _registeredTools: Record<string, { handler: Handler }> })
      ._registeredTools;
    const { signal } = new AbortController();
    await tools['ges_device']!.handler({ action: 'list_devices' }, { signal });
    await tools['ges_research']!.handler({ action: 'sources' }, { signal });

    const visionScript = packagePath('plugin/skills/research/scripts/pii-vision.swift');
    expect(existsSync(visionScript)).toBe(true);
    expect(handleDevice.mock.calls[0]![2]).toEqual({ visionScript, signal });
    expect(handleResearchPassthrough.mock.calls[0]![2]).toMatchObject({ visionScript });
  });

  it.each(SIGNALS)('%s를 받으면 기기 작업을 한 번만 정리한 뒤에 끝낸다', async (name) => {
    vi.stubEnv('GESTALT_NO_UPDATE_CHECK', '1');
    const before = new Map(SIGNALS.map((signal) => [signal, process.listeners(signal)]));
    const added = (signal: (typeof SIGNALS)[number]) =>
      process.listeners(signal).filter((listener) => !before.get(signal)!.includes(listener));
    let finishCleanup = () => {};
    stopDeviceWork.mockReturnValue(new Promise<void>((done) => (finishCleanup = done)));
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    try {
      await startMcpServer(overrides());
      // 실제 신호를 보내면 테스트 러너의 처리기까지 돈다
      const [stop] = added(name);
      stop!(name);
      stop!(name);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(exit).not.toHaveBeenCalled();
      finishCleanup();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
      expect(stopDeviceWork).toHaveBeenCalledTimes(1);
    } finally {
      for (const signal of SIGNALS) {
        for (const listener of added(signal)) process.off(signal, listener);
      }
    }
  });
});
