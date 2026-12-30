import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyDeviceArtifacts } from '../../../scripts/verify-device-artifacts.js';

// 레포에 진짜 비밀처럼 보이는 글자를 두지 않으려고 이어 붙여 만든다
const TEAM = ['ABCDE', '12345'].join('');
const PEM = ['-----BEGIN PRIVATE', 'KEY-----'].join(' ');

describe('배포 전 검사', () => {
  let root: string;
  let errors: string[];

  function write(path: string, content: string | Buffer = 'x'): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), `gestalt-artifacts-${randomUUID()}-`));
    errors = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void errors.push(line));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    write('package.json', JSON.stringify({ files: ['dist', 'CLAUDE.md'] }));
    write('CLAUDE.md', '# 문서');
    write('dist/packages/device/native/ios-runner/Runner.swift', 'import XCTest');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('소스와 문서만 있으면 통과한다', () => {
    write('dist/a.js', `// ${PEM} 로 시작하는 글을 가린다\nconst teamId = config.teamId;`);
    write('dist/project.yml', 'DEVELOPMENT_TEAM: ""\n');
    write('dist/icon.png', Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(verifyDeviceArtifacts(root)).toBe(0);
    expect(errors).toEqual([]);
  });

  describe.each<[string, string | Buffer]>([
    ['dist/Runner.app/Info.plist', '<plist/>'],
    ['dist/Runner.ipa', 'x'],
    ['dist/helper.APK', 'x'],
    ['dist/Runner.xctestrun', 'x'],
    ['dist/debug.keystore', 'x'],
    ['dist/dev.p12', 'x'],
    ['dist/dev.cer', 'x'],
    ['dist/dev.mobileprovision', 'x'],
    ['dist/key.txt', `${PEM}\n${'A'.repeat(64)}\n`],
    ['dist/key.json', JSON.stringify({ key: `${PEM}\n${'A'.repeat(64)}` })],
    ['dist/cert.bin', Buffer.from('308203a030820288a003020102', 'hex')],
    ['dist/store.bin', Buffer.from('30820a0002010330', 'hex')],
    [
      'dist/renamed.dat',
      Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('classes.dex')]),
    ],
    ['dist/classes.bin', Buffer.from('6465780a30333500', 'hex')],
    ['dist/runner', Buffer.from('cffaedfe0c000001', 'hex')],
    ['dist/profile.txt', '<key>ProvisionedDevices</key><array/>'],
    ['dist/project.pbxproj', `DEVELOPMENT_TEAM = ${TEAM};`],
    ['dist/project.yml', `DEVELOPMENT_TEAM: ${TEAM}`],
    ['dist/config.js', `export const teamId = '${TEAM}';`],
    ['dist/config.json', JSON.stringify({ team_id: TEAM })],
    ['dist/export.plist', `<key>teamID</key>\n<string>${TEAM}</string>`],
    ['dist/build.log', `Signing Identity: "Apple Development: Someone (${TEAM})"`],
    ['CLAUDE.md', `DEVELOPMENT_TEAM=${TEAM}`],
    ['README.md', `DEVELOPMENT_TEAM=${TEAM}`],
  ])('%s', (path, content) => {
    it('서명물이나 팀 ID가 섞이면 실패한다', () => {
      write(path, content);
      expect(verifyDeviceArtifacts(root)).toBe(1);
      expect(errors.join('\n')).toContain(path);
      expect(errors.join('\n')).not.toContain(TEAM);
    });
  });

  it('배포 범위 밖의 파일은 보지 않는다', () => {
    write('packages/device/tests/key.p12');
    expect(verifyDeviceArtifacts(root)).toBe(0);
  });

  it('빌드 결과가 없으면 통과시키지 않는다', () => {
    rmSync(join(root, 'dist'), { recursive: true });
    expect(verifyDeviceArtifacts(root)).toBe(1);
    expect(errors.join('\n')).toContain('dist');
  });

  it('인자와 환경변수로 끄거나 좁힐 수 없다', () => {
    const source = readFileSync('scripts/verify-device-artifacts.ts', 'utf8');
    expect(source).not.toMatch(/process\.(?:env|argv)/);
  });
});
