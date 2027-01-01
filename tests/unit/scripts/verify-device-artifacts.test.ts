import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyDeviceArtifacts } from '../../../scripts/verify-device-artifacts.js';

// 레포에 진짜 비밀처럼 보이는 글자를 두지 않으려고 이어 붙여 만든다
const TEAM = ['ABCDE', '12345'].join('');
const LETTER_TEAM = ['ABCDE', 'FGHIJ'].join('');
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
    write('dist/packages/device/native/ios-transport/Cargo.lock', 'version = 4');
    write('dist/packages/device/native/ios-transport/src/main.rs', 'fn main() {}');
    write('dist/icon.png', Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(verifyDeviceArtifacts(root)).toBe(0);
    expect(errors).toEqual([]);
  });

  it('팀 ID를 다루는 평범한 코드와 타입 선언은 통과한다', () => {
    write(
      'dist/team.d.ts',
      'export interface Team { teamId: string; teamID?: TeamId; TEAM_ID: string }\n',
    );
    write(
      'dist/team.js',
      [
        'const teamId = config.teamId;',
        'const teamID = readTeamId();',
        'const options = { teamId: DEVELOPMENT, team_id: teamIdentifier };',
        'const TEAM_ID = process.env.APPLE_TEAM_ID;',
        "const steamId = 'ABCDE12345';",
        "const developmentTeam = '';",
      ].join('\n'),
    );
    write(
      'dist/Team.swift',
      [
        'let teamIdentifier: String',
        'var developmentTeam: String?',
        'let teamID: String = teamFromEnv',
        'var teamId: String = ""',
        'let teamID: String! = teamFromEnv',
        'let teamID: StaticString = ""',
        'let teamID: Optional<String> = nil',
      ].join('\n'),
    );
    write(
      'dist/sign.ts',
      [
        'function sign(teamId: string = DEFAULT_TEAM): void {}',
        "function clear(teamId: string = ''): void {}",
        'const teamId: string | null = config.teamId;',
        'const teamId: null | string = null;',
        "class Signer { teamId?: string = ''; }",
      ].join('\n'),
    );
    write('dist/sign.py', 'team_id: Optional[str] = None\n');
    write('dist/project.yml', 'teamID: ${TEAM_ID}\ndevelopmentTeam: ""\n');
    write(
      'dist/Runner.entitlements',
      '<key>application-identifier</key><string>$(AppIdentifierPrefix)example.app</string>' +
        '<key>keychain-access-groups</key><array><string>$(AppIdentifierPrefix)example.app</string></array>',
    );
    write('dist/notarize.sh', 'xcrun notarytool submit app.zip --team-id "$TEAM_ID"\n');
    write('dist/Config.xcconfig', 'DEVELOPMENT_TEAM[sdk=iphoneos*] = $(TEAM_ID)\n');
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
    ['dist/packages/device/native/ios-transport/target/debug/build/marker', 'x'],
    ['dist/packages/device/native/ios-transport/gestalt-ios-transport', 'x'],
    ['dist/helper.node', 'x'],
    ['dist/renamed.data', Buffer.from('feedfacf00000000', 'hex')],
    ['dist/pairing-record.plist', '<plist/>'],
    ['dist/device.plist', '<plist><dict><key>EscrowBag</key><data>QQ==</data></dict></plist>'],
    ['dist/device.json', JSON.stringify({ HostPrivateKey: 'placeholder' })],
    ['dist/device.bin', Buffer.from('bplist00\x01RootPrivateKey\x02')],
    ['dist/libhelper.so', 'x'],
    ['dist/Helper.dylib', 'x'],
    ['dist/libhelper.a', 'x'],
    ['dist/helper.o', 'x'],
    ['dist/helper.jar', 'x'],
    ['dist/helper.aar', 'x'],
    ['dist/bundle.zip', 'x'],
    ['dist/bundle.tar', 'x'],
    ['dist/bundle.tar.gz', 'x'],
    ['dist/bundle.tgz', 'x'],
    ['dist/elf.dat', Buffer.from('7f454c4602010100', 'hex')],
    ['dist/ar.dat', Buffer.from('213c617263683e0a', 'hex')],
    ['dist/gzip.dat', Buffer.from('1f8b080000000000', 'hex')],
    ['dist/tar.dat', Buffer.concat([Buffer.alloc(257), Buffer.from('ustar')])],
    ['dist/zip.dat', Buffer.from('504b030414000000', 'hex')],
    ['dist/empty-zip.dat', Buffer.from('504b0506', 'hex')],
    ['dist/bz2.dat', Buffer.from('425a6839', 'hex')],
    ['dist/xz.dat', Buffer.from('fd377a585a00', 'hex')],
    ['dist/7z.dat', Buffer.from('377abcaf271c', 'hex')],
    ['dist/profile.dat', Buffer.from('3082300006092a864886f70d010702', 'hex')],
    ['dist/jks.dat', Buffer.from('feedfeed00000002', 'hex')],
    ['dist/pkcs1.dat', Buffer.from('308204a40201000282010100', 'hex')],
    ['dist/pkcs8.dat', Buffer.from('308204bd020100300d06092a', 'hex')],
    ['dist/ec-pkcs8.dat', Buffer.from('308187020100301306072a8648ce3d', 'hex')],
    ['dist/ec-sec1.dat', Buffer.from('30770201010420ffffffff', 'hex')],
    ['dist/p384-sec1.dat', Buffer.from('3081a40201010430ffffffff', 'hex')],
    ['dist/p384-pkcs8.dat', Buffer.from('3081b6020100301006072a8648ce3d', 'hex')],
    ['dist/p521-sec1.dat', Buffer.from('3081dc0201010442ffffffff', 'hex')],
    ['dist/p521-pkcs8.dat', Buffer.from('3081ee020100301006072a8648ce3d', 'hex')],
    ['dist/ed25519.dat', Buffer.from('302e020100300506032b6570', 'hex')],
    ['dist/profile.txt', '<key>ProvisionedDevices</key><array/>'],
    ['dist/project.pbxproj', `DEVELOPMENT_TEAM = ${TEAM};`],
    ['dist/project.yml', `DEVELOPMENT_TEAM: ${TEAM}`],
    ['dist/config.js', `export const teamId = '${TEAM}';`],
    ['dist/config.json', JSON.stringify({ team_id: TEAM })],
    ['dist/export.plist', `<key>teamID</key>\n<string>${TEAM}</string>`],
    ['dist/build.log', `Signing Identity: "Apple Development: Someone (${TEAM})"`],
    ['dist/a.xcconfig', `DEVELOPMENT_TEAM[sdk=iphoneos*] = ${TEAM}`],
    ['dist/a/project.pbxproj', `DevelopmentTeam = ${TEAM};`],
    ['dist/a/project.yml', `developmentTeam: ${TEAM}`],
    ['dist/b/project.yml', `teamID: ${TEAM}`],
    ['dist/letters.yaml', `teamID: ${LETTER_TEAM}`],
    ['dist/letters.js', `const teamId = '${LETTER_TEAM}';`],
    ['dist/Team.swift', `static let teamIdentifier: String = "${TEAM}"`],
    ['dist/Optional.swift', `var developmentTeam: String? = "${TEAM}"`],
    ['dist/Implicit.swift', `let teamID: String! = "${TEAM}"`],
    ['dist/ImplicitTeam.swift', `var developmentTeam: String! = "${TEAM}"`],
    ['dist/Qualified.swift', `let teamID: Swift.String = "${TEAM}"`],
    ['dist/Static.swift', `static let teamID: StaticString = "${TEAM}"`],
    ['dist/typed.ts', `const teamId: string = '${TEAM}';`],
    ['dist/nullable.ts', `const teamId: string | null = '${TEAM}';`],
    ['dist/maybe.ts', `const teamId: string | undefined = '${TEAM}';`],
    ['dist/Optional.swift', `let teamID: Optional<String> = "${TEAM}"`],
    ['dist/Bridged.swift', `let teamID: NSString = "${TEAM}"`],
    ['dist/Raw.swift', `let teamID = #"${TEAM}"#`],
    ['dist/typed.py', `team_id: str = "${TEAM}"`],
    ['dist/optional.py', `team_id: Optional[str] = "${TEAM}"`],
    ['dist/OptionalTwice.swift', `let teamID: Optional<String>? = "${TEAM}"`],
    ['dist/QualifiedOptional.swift', `let teamID: Swift.Optional<Swift.String> = "${TEAM}"`],
    ['dist/null-first.ts', `const teamId: null | string = '${TEAM}';`],
    ['dist/optional-field.ts', `class Signer { teamId?: string = '${TEAM}'; }`],
    ['dist/env.sh', `TEAM_ID=${TEAM}`],
    ['dist/prefixed.sh', `export APPLE_TEAM_ID=${TEAM}`],
    ['dist/camel.js', `const appleTeamId = "${TEAM}";`],
    ['dist/args.md', `teamID=${TEAM}`],
    ['dist/colon.md', `teamId: ${TEAM}`],
    ['dist/dev.json', JSON.stringify({ developmentTeam: TEAM })],
    ['dist/escaped.js', JSON.stringify(JSON.stringify({ teamId: TEAM }))],
    [
      'dist/a.entitlements',
      `<key>application-identifier</key>\n<string>${TEAM}.example.app</string>`,
    ],
    [
      'dist/b.entitlements',
      `<key>com.apple.application-identifier</key><string>${TEAM}.example.app</string>`,
    ],
    [
      'dist/c.entitlements',
      `<key>keychain-access-groups</key>\n<array>\n<string>$(AppIdentifierPrefix)a</string>\n<string>${TEAM}.b</string>\n</array>`,
    ],
    ['dist/notarize.sh', `xcrun notarytool submit app.zip --team-id ${TEAM}`],
    ['dist/notarize-quoted.sh', `xcrun notarytool submit app.zip --team-id "${TEAM}"`],
    ['dist/notarize-single.sh', `xcrun notarytool submit app.zip --team-id '${TEAM}'`],
    ['dist/fastlane/Appfile', `team_id("${TEAM}")`],
    ['dist/other/Appfile', `team_id "${TEAM}"`],
    ['dist/identifier.py', `team_identifier="${TEAM}"`],
    ['dist/identifier.yml', `team_identifier: ${TEAM}`],
    ['dist/identifier.sh', `TEAM_IDENTIFIER=${TEAM}`],
    ['dist/dashed.json', JSON.stringify({ 'team-id': TEAM })],
    ['dist/a.plist', `<key>TeamID</key><string>${TEAM}</string>`],
    ['dist/b.plist', `<key>DevelopmentTeam</key><string>${TEAM}</string>`],
    ['dist/c.plist', `<key>DEVELOPMENT_TEAM</key><string>${TEAM}</string>`],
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
