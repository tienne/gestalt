import type { AdbResult, AdbRunner } from '#device/device/android/adb.js';
import type { RunningCommand } from '#device/device/command.js';

export interface FakeAdbReply {
  stdout?: string | Buffer;
  stderr?: string;
  code?: number;
}

type Rule = [pattern: RegExp, reply: FakeAdbReply | Error | (() => FakeAdbReply)];

/** 명령을 이어 붙인 문자열에 처음 맞는 규칙으로 답한다. 맞는 규칙이 없으면 빈 출력으로 성공한다 */
export class FakeAdb implements AdbRunner {
  readonly commands: string[] = [];
  readonly stdins: (string | undefined)[] = [];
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
      waitForOutput: async () => {},
      stop: async () => {
        this.stopped += 1;
      },
    };
  }

  matching(pattern: RegExp): string[] {
    return this.commands.filter((command) => pattern.test(command));
  }
}
