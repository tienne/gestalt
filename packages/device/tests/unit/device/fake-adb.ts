import { createHash } from 'node:crypto';
import type { AdbResult, AdbRunner } from '#device/device/android/adb.js';
import type { RunningCommand } from '#device/device/command.js';

export interface FakeAdbReply {
  stdout?: string | Buffer;
  stderr?: string;
  code?: number;
}

/** 깔린 보조 앱을 묻는 명령 */
export const HELPER_QUERY = /pm path io\.github\.tienne\.gestalt\.devicehelper /;

/** 이 내용의 apk가 깔려 있을 때 기기가 하는 답. null이면 안 깔려 있는 것이다 */
export function installedApk(content: string | null): FakeAdbReply {
  if (content === null) return {};
  const hash = createHash('sha256').update(content).digest('hex');
  return { stdout: `${hash}  /data/app/~~x==/helper-1/base.apk\n` };
}

type Rule = [pattern: RegExp, reply: FakeAdbReply | Error | (() => FakeAdbReply)];

/** 명령을 이어 붙인 문자열에 처음 맞는 규칙으로 답한다. 맞는 규칙이 없으면 빈 출력으로 성공한다 */
export class FakeAdb implements AdbRunner {
  readonly commands: string[] = [];
  readonly stdins: (string | undefined)[] = [];
  /** 띄운 명령에서 기다린 글자 */
  readonly markers: string[] = [];
  startFailure: Error | null = null;
  stopped = 0;

  constructor(private readonly rules: Rule[] = []) {}

  async run(args: readonly string[], options: { stdin?: string } = {}): Promise<AdbResult> {
    const command = args.join(' ');
    this.commands.push(command);
    this.stdins.push(options.stdin);
    const reply = this.rules.find(([pattern]) => pattern.test(command))?.[1] ?? {};
    if (reply instanceof Error) throw reply;
    const { stdout = '', stderr = '', code = 0 } = typeof reply === 'function' ? reply() : reply;
    return { stdout: Buffer.from(stdout), stderr, code };
  }

  /** 떠 있는 명령은 바로 준비된 것으로 친다. 멈췄는지는 stopped로 본다 */
  start(args: readonly string[], options: { stdin?: string } = {}): RunningCommand {
    this.commands.push(args.join(' '));
    this.stdins.push(options.stdin);
    return {
      waitForOutput: async (marker) => {
        this.markers.push(marker);
        if (this.startFailure) throw this.startFailure;
      },
      stop: async () => {
        this.stopped += 1;
      },
    };
  }

  matching(pattern: RegExp): string[] {
    return this.commands.filter((command) => pattern.test(command));
  }
}
