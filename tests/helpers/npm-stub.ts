import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Stub acquisition only; execute the real bundled resolver after npm's `--`. */
export function writeNpmStub(dir: string, opts: { packageBin: string; log?: string }): string {
  mkdirSync(dir, { recursive: true });
  const stub = join(dir, 'npm');
  writeFileSync(
    stub,
    String.raw`#!${process.execPath}
const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
// 진짜 npm 캐시를 건드리지 않게 테스트가 준 폴더만 알려준다.
if (process.argv[2] === 'config') {
  console.log(process.env.NPM_STUB_CACHE ?? '');
  process.exit(0);
}
const log = ${JSON.stringify(opts.log)};
if (log) fs.appendFileSync(log, JSON.stringify({
  args: process.argv.slice(2), cwd: process.cwd(),
  envKeys: Object.keys(process.env),
}) + '\n');
if (process.env.NPM_STUB_SELF_KILL === '1') process.kill(process.pid, 'SIGKILL');
if (process.env.NPM_STUB_WAIT_DIR) {
  const dir = process.env.NPM_STUB_WAIT_DIR;
  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(signal, () => {
    fs.writeFileSync(path.join(dir, 'npm-stopped'), signal);
    process.exit(0);
  });
  fs.writeFileSync(path.join(dir, 'npm-ready'), JSON.stringify({pid: process.pid, cwd: process.cwd()}));
  setInterval(() => {}, 1000);
} else {
  if (process.env.FAIL_NPM === '1' || (process.env.OFFLINE_MISS === '1' && process.argv.includes('--offline'))) process.exit(1);
  // npm exec처럼 node_modules만 남은 npx 폴더에서는 설치를 건너뛰고 실패한다.
  const half = process.env.NPM_STUB_NPX_DIR;
  if (half && fs.existsSync(path.join(half, 'node_modules')) && !fs.existsSync(path.join(half, 'package.json'))) process.exit(1);
  const i = process.argv.indexOf('--');
  if (i < 0) process.exit(2);
  const result = cp.spawnSync(process.argv[i + 1], process.argv.slice(i + 2), {
    stdio: 'inherit', env: {...process.env, PATH: ${JSON.stringify(opts.packageBin)} + path.delimiter + (process.env.PATH ?? '')},
  });
  process.exit(result.status ?? 1);
}
`,
    { mode: 0o755 },
  );
  return stub;
}
