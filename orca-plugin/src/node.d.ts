// 플러그인 tsconfig는 오르카 타입만 싣는다. 워커가 쓰는 Node API만 여기 적는다.

declare module 'node:child_process' {
  export type ExecFileError = Error & { code?: string | number; killed?: boolean }
  export type ExecFileOptions = {
    cwd?: string
    env?: Record<string, string | undefined>
    timeout?: number
    maxBuffer?: number
    windowsHide?: boolean
  }
  export function execFile(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown
  type Readable = { on(event: 'data', listener: (chunk: { toString(): string }) => void): unknown }
  export type ChildProcess = {
    readonly pid?: number
    readonly exitCode: number | null
    readonly signalCode: string | null
    readonly stdout: Readable | null
    readonly stderr: Readable | null
    kill(signal?: 'SIGTERM' | 'SIGKILL'): boolean
    once(event: 'error', listener: (error: Error) => void): ChildProcess
    once(event: 'exit', listener: (code: number | null) => void): ChildProcess
  }
  export function spawn(
    file: string,
    args: readonly string[],
    options: {
      cwd?: string
      env?: Record<string, string | undefined>
      stdio?: readonly ('ignore' | 'pipe')[]
      windowsHide?: boolean
    }
  ): ChildProcess
}

declare module 'node:fs' {
  export type FSWatcher = {
    close(): void
    on(event: 'error', listener: (error: Error) => void): FSWatcher
  }
  export function existsSync(path: string): boolean
  export function watch(path: string, listener: (event: string) => void): FSWatcher
  export function realpathSync(path: string): string
  export function statSync(path: string): { mtimeMs: number }
  // 아래는 테스트만 쓴다
  export function mkdtempSync(prefix: string): string
  export function writeFileSync(path: string, data: string): void
  export function appendFileSync(path: string, data: string): void
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function symlinkSync(target: string, path: string): void
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function basename(path: string): string
  export function resolve(...parts: string[]): string
  export function isAbsolute(path: string): boolean
  export function relative(from: string, to: string): string
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare const process: {
  env: Record<string, string | undefined>
  execPath: string
  platform: string
  cwd(): string
  kill(pid: number, signal?: number | string): true
}

declare module 'node:http' {
  export type IncomingMessage = {
    method?: string
    url?: string
    headers: Record<string, string | string[] | undefined>
  }
  export type ServerResponse = {
    readonly headersSent: boolean
    writeHead(status: number, headers?: Record<string, string | number>): ServerResponse
    write(chunk: string): boolean
    end(body?: string): void
  }
  export type Server = {
    listen(port: number, host: string, callback?: () => void): Server
    close(callback?: (error?: Error) => void): Server
    closeAllConnections?(): void
    address(): { port: number } | string | null
    once(event: 'error', listener: (error: Error & { code?: string }) => void): Server
    once(event: 'listening', listener: () => void): Server
    off(event: 'error', listener: (error: Error & { code?: string }) => void): Server
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server
  export type ClientResponse = {
    statusCode?: number
    headers: Record<string, string | string[] | undefined>
    setEncoding(encoding: 'utf8'): void
    on(event: 'data', listener: (chunk: string) => void): ClientResponse
    on(event: 'end', listener: () => void): ClientResponse
    resume(): void
  }
  export type ClientRequest = {
    on(event: 'error', listener: (error: Error) => void): ClientRequest
    setTimeout(ms: number, listener: () => void): ClientRequest
    destroy(): void
    end(): void
  }
  export function request(
    options: { host: string; port: number; path: string; method: string; headers?: Record<string, string> },
    callback: (res: ClientResponse) => void
  ): ClientRequest
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): {
    update(data: string): { digest(encoding: 'base64'): string }
  }
}
