import type { AdbResult, AdbRunner } from '#device/device/android/adb.js';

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

  matching(pattern: RegExp): string[] {
    return this.commands.filter((command) => pattern.test(command));
  }
}
