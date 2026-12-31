import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packagePath } from '#core/core/package-root.js';

const ROOT = packagePath('packages', 'device');
/** 로컬 주소로 가는 연결을 여는 자리는 이 파일 하나다 */
const LOCAL_ONLY = 'src/device/local-transport.ts';

const NETWORK: Record<string, RegExp> = {
  ts: new RegExp(
    [
      /['"](?:node:)?(?:https?|http2|net|tls|dgram|dns)(?:\/promises)?['"]/,
      /['"](?:undici|axios|got|ky|node-fetch|ws|socket\.io-client)['"]/,
      /\bfetch\s*\(|\b(?:WebSocket|EventSource|XMLHttpRequest)\b|\bsendBeacon\b/,
      /['"](?:curl|wget|nc|ssh)['"]/,
    ]
      .map((pattern) => pattern.source)
      .join('|'),
  ),
  java: /\bjava\.net\b|\bjavax\.net\b|\bandroid\.net\.(?!Local)|\bandroid\.webkit\b|\bokhttp|permission\.INTERNET/,
  swift:
    /\bURLSession\b|\bURLRequest\b|\bNSURLConnection\b|\bCFSocket|\bCFStreamCreatePairWithSocketToHost\b|\bimport Network\b|\bgetaddrinfo\b|\bconnect\(|\bsendto\(|\bINADDR_ANY\b/,
};
const LANGUAGE: Record<string, string> = {
  mts: 'ts',
  js: 'ts',
  kt: 'java',
  xml: 'java',
  m: 'swift',
};

function networkUses(path: string, source: string): string[] {
  const extension = path.split('.').at(-1)!;
  const pattern = NETWORK[LANGUAGE[extension] ?? extension];
  if (!pattern) return [];
  return source
    .split('\n')
    .flatMap((line, index) => (pattern.test(line) ? [`${path}:${index + 1} ${line.trim()}`] : []));
}

function sources(): string[] {
  return ['src', 'native'].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).replaceAll('\\', '/')),
  );
}

describe('외부 통신', () => {
  it('기기와 로컬 밖으로 나가는 호출이 없다', () => {
    const files = sources();
    expect(files).toContain(LOCAL_ONLY);
    const uses = files
      .filter((path) => path !== LOCAL_ONLY)
      .flatMap((path) => networkUses(path, readFileSync(join(ROOT, path), 'utf8')));
    expect(uses).toEqual([]);
  });

  it('허용한 파일도 로컬 주소로만 연결한다', () => {
    const source = readFileSync(join(ROOT, LOCAL_ONLY), 'utf8');
    expect(networkUses('local.ts', source).every((use) => use.includes("'node:net'"))).toBe(true);
    expect(source).not.toMatch(/https?:\/\//);
  });

  it.each([
    ['a.ts', "import { request } from 'node:https';"],
    ['a.ts', "await fetch('https://example.com')"],
    ['a.ts', "const dns = await import('dns/promises');"],
    ['A.java', 'import java.net.Socket;'],
    ['AndroidManifest.xml', '<uses-permission android:name="android.permission.INTERNET" />'],
    ['A.swift', 'URLSession.shared.dataTask(with: url)'],
    ['A.swift', 'import Network'],
    ['A.swift', 'Darwin.connect(socket, address, size)'],
    ['A.swift', 'address.sin_addr.s_addr = INADDR_ANY'],
  ])('%s의 %s를 잡는다', (path, line) => {
    expect(networkUses(path, line)).toHaveLength(1);
  });
});
