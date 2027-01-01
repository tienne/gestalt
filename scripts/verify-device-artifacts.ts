#!/usr/bin/env tsx
/**
 * npm 패키지에 실릴 파일에 서명된 앱, 인증서와 키, 프로비저닝 프로파일, 팀 ID, 페어링 기록과 Rust 빌드물이 섞였는지 본다.
 *
 * 네이티브 프로그램은 소스만 배포한다. 섞인 채로 배포하면 되돌릴 수 없어서 검사를 끄거나
 * 대상을 좁히는 인자와 환경변수, 허용 목록을 두지 않는다. 걸리면 파일을 빼거나 고친다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from './lib/cli-entry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** files에 안 적어도 npm이 늘 싣는 파일 */
const ALWAYS_SHIPPED = /^(?:package\.json|readme|licen[cs]e|changelog)/i;

/** 폴더 이름에도 본다. .app과 .xcarchive는 폴더다 */
const FORBIDDEN_NAMES: [RegExp, string][] = [
  [/\.(?:app|ipa|apk|apks|aab|dex|xctestrun|xctest|xcarchive|xcresult|idsig)$/i, '빌드한 앱'],
  [/^(?:_CodeSignature|DerivedData)$/, '빌드한 앱'],
  [/\.(?:so|dylib|a|o|node)$/i, '빌드한 라이브러리'],
  [/^(?:gestalt-ios-transport|.+\.exe)$/i, '실행 파일'],
  [/^target$/i, 'Rust 빌드 폴더'],
  [/^pair(?:ing)?[-_. ]?records?(?:\.(?:plist|json|bin|xml))?$/i, '페어링 기록'],
  [/\.(?:zip|jar|aar|tar|tgz|gz|bz2|xz|7z)$/i, '압축 파일'],
  [/\.(?:jks|keystore|p12|pfx|p8|pem|cer|crt|der|certSigningRequest)$/i, '인증서나 키'],
  [/\.(?:mobileprovision|provisionprofile)$/i, '프로비저닝 프로파일'],
];

const TEAM_ID = '[A-Z0-9]{10}(?![A-Za-z0-9])';
/** APPLE_TEAM_ID, appleTeamId처럼 앞에 다른 말이 붙은 이름도 본다 */
const TEAM_ID_NAME =
  '(?:\\b|_|(?<=[a-z])(?=T))(?:[Tt]eam[-_]?(?:ID|Id|id|Identifier|identifier)|TEAM_?ID|TEAM_IDENTIFIER)';
/** JSON을 문자열에 넣으면 따옴표 앞에 역슬래시가 붙고 Swift의 원시 문자열은 #이 붙는다 */
const QUOTE = '#*\\\\?["\'`]';
const ASSIGN = `(?:${QUOTE})?\\s*[:=]\\s*`;

/** Swift와 TypeScript, Python은 이름과 값 사이에 타입을 적는다 */
const STRING_TYPE = '(?:Swift\\.)?(?:StaticString|NSString|String|string|str)';
const NIL = '(?:null|undefined|None)';
const DECLARED_TYPE = `(?:\\s*\\??\\s*:\\s*(?:${NIL}\\s*\\|\\s*)*(?:(?:Swift\\.|typing\\.)?Optional[<\\[]${STRING_TYPE}[>\\]]|${STRING_TYPE})[?!]?(?:\\s*\\|\\s*${NIL})*)?`;
/** 따옴표 없이 값을 적는 형식이라 글자만으로 된 팀 ID도 변수 이름과 헷갈리지 않는다 */
const UNQUOTED_CONFIG = /\.(?:ya?ml|xcconfig|pbxproj)$/i;
const UNQUOTED_TEAM_ID = new RegExp(`${TEAM_ID_NAME}${ASSIGN}${TEAM_ID}`);

const PAIRING_FIELD =
  /(?:<key>(?:HostPrivateKey|RootPrivateKey|EscrowBag)<\/key>|"(?:HostPrivateKey|RootPrivateKey|EscrowBag)"\s*:)/;

const FORBIDDEN_TEXT: [RegExp, string][] = [
  [PAIRING_FIELD, '페어링 기록'],
  // 코드가 머리말만 언급하는 것과 가르려고 뒤에 내용이 이어질 때만 잡는다
  [
    /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----(?:\\[rn]|\s)*[A-Za-z0-9+/=]{16}/,
    '인증서나 키',
  ],
  [/<key>(?:ProvisionedDevices|DeveloperCertificates)<\/key>/, '프로비저닝 프로파일'],
  // xcconfig는 DEVELOPMENT_TEAM[sdk=iphoneos*]처럼 조건을 붙여 적는다
  [
    new RegExp(
      `(?:DEVELOPMENT_TEAM(?:\\[[^\\]\\n]*\\])*|[Dd]evelopmentTeam)${DECLARED_TYPE}${ASSIGN}(?:${QUOTE})?${TEAM_ID}`,
    ),
    '팀 ID',
  ],
  [new RegExp(`${TEAM_ID_NAME}${DECLARED_TYPE}${ASSIGN}${QUOTE}${TEAM_ID}`), '팀 ID'],
  // 따옴표가 없으면 teamId: DEVELOPMENT 같은 상수 이름과 가르려고 숫자가 있을 때만 잡는다
  [new RegExp(`${TEAM_ID_NAME}${ASSIGN}(?=[A-Z]*\\d)${TEAM_ID}`), '팀 ID'],
  [
    new RegExp(
      `<key>(?:[Tt]eamID|TeamIdentifier|DevelopmentTeam|DEVELOPMENT_TEAM|ApplicationIdentifierPrefix|com\\.apple\\.developer\\.team-identifier)</key>\\s*(?:<array>\\s*)?<string>${TEAM_ID}`,
    ),
    '팀 ID',
  ],
  // entitlements는 앱 ID 앞에 팀 ID를 붙인다. 배열은 몇 번째 항목이든 본다
  [
    new RegExp(
      `<key>(?:(?:com\\.apple\\.)?application-identifier|keychain-access-groups)</key>\\s*(?:<array>\\s*(?:<string>[^<]*</string>\\s*)*)?<string>${TEAM_ID}\\.`,
    ),
    '팀 ID',
  ],
  [new RegExp(`--team-?id(?:\\s+|=)(?:${QUOTE})?(?=[A-Z]*\\d)${TEAM_ID}`), '팀 ID'],
  // fastlane의 Appfile은 team_id("...")나 team_id "..."로 적는다
  [new RegExp(`\\bteam_id\\s*\\(?\\s*${QUOTE}${TEAM_ID}`), '팀 ID'],
  [
    new RegExp(
      `(?:Apple|iPhone|Mac) (?:Development|Distribution|Developer)[^\\n]{0,80}\\(${TEAM_ID}\\)`,
    ),
    '팀 ID',
  ],
];

/** 확장자를 바꿔 실어도 내용으로 잡는다 */
function binaryKind(content: Buffer): string | null {
  const head = content.subarray(0, 16).toString('hex');
  if (head.startsWith('6465780a')) return '빌드한 앱'; // dex
  if (
    /^(?:cffaedfe|cefaedfe|feedfacf|feedface|cafebabe|cafebabf|bebafeca|bfbafeca|7f454c46)/.test(
      head,
    )
  ) {
    return '실행 파일'; // Mach-O, Java class, ELF
  }
  if (head.startsWith('cafed00d')) return '빌드한 앱'; // dex
  if (head.startsWith('213c617263683e')) return '빌드한 라이브러리'; // ar
  if (head.startsWith('4d5a') && content.length >= 64) {
    const offset = content.readUInt32LE(60);
    if (content.subarray(offset, offset + 4).equals(Buffer.from([0x50, 0x45, 0, 0]))) {
      return '실행 파일'; // PE
    }
  }
  if (/^(?:feedfeed|cececece)/.test(head)) return '인증서나 키'; // JKS, JCEKS
  // DER로 적은 것. 앞은 RSA 개인 키와 PKCS12, X.509이고 뒤는 길이가 짧은 EC와 Ed25519 개인 키다
  if (/^3082....(?:0201(?:00|03)|3082)/.test(head)) return '인증서나 키';
  if (/^30(?:81)?..0201(?:0104|0030(?:05|1[0-9a-f])06)/.test(head)) return '인증서나 키';
  if (/^3082....0609/.test(head)) return '프로비저닝 프로파일'; // CMS로 감싼 프로파일
  // zip, gzip, bzip2, xz, 7z. 안을 다 풀어 보지 않으므로 압축 파일은 싣지 못하게 한다
  if (/^(?:504b0304|504b0506|1f8b08|425a68|fd377a585a00|377abcaf271c)/.test(head)) {
    return '압축 파일';
  }
  if (content.subarray(257, 262).toString('latin1') === 'ustar') return '압축 파일'; // tar
  return null;
}

export interface ArtifactHit {
  file: string;
  kind: string;
}

function shippedFiles(root: string): string[] {
  const { files = [] } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    files?: string[];
  };
  if (files.length === 0) throw new Error('package.json에 files가 없어 무엇이 실리는지 모른다');
  const listed = files.flatMap((entry) => {
    const path = join(root, entry);
    // 글롭이나 아직 안 만든 dist를 조용히 넘기면 안 본 채로 통과한다
    if (!existsSync(path)) throw new Error(`files에 적힌 ${entry}를 못 찾았다. 빌드부터 한다`);
    if (statSync(path).isFile()) return [path];
    return readdirSync(path, { recursive: true, withFileTypes: true })
      .filter((item) => !item.isDirectory())
      .map((item) => join(item.parentPath, item.name));
  });
  const always = readdirSync(root, { withFileTypes: true })
    .filter((item) => item.isFile() && ALWAYS_SHIPPED.test(item.name))
    .map((item) => join(root, item.name));
  return [...new Set([...listed, ...always])];
}

export function artifactKind(path: string, read: () => Buffer): string | null {
  const parts = path.split('/');
  const named = FORBIDDEN_NAMES.find(([pattern]) => parts.some((part) => pattern.test(part)));
  if (named) return named[1];
  const content = read();
  const text = content.toString('latin1');
  if (text.startsWith('bplist00') && /(?:HostPrivateKey|RootPrivateKey|EscrowBag)/.test(text)) {
    return '페어링 기록';
  }
  if (UNQUOTED_CONFIG.test(path) && UNQUOTED_TEAM_ID.test(text)) return '팀 ID';
  return binaryKind(content) ?? FORBIDDEN_TEXT.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

export function findDeviceArtifacts(root: string): ArtifactHit[] {
  return shippedFiles(root).flatMap((path) => {
    const file = relative(root, path).split(sep).join('/');
    const kind = artifactKind(file, () => readFileSync(path));
    return kind ? [{ file, kind }] : [];
  });
}

/** 종료값을 돌려준다. 걸린 내용 자체는 비밀일 수 있어 파일과 종류만 적는다 */
export function verifyDeviceArtifacts(root: string = ROOT): number {
  let hits: ArtifactHit[];
  try {
    hits = findDeviceArtifacts(root);
  } catch (e) {
    console.error(`[device-artifacts] 검사하지 못했다: ${(e as Error).message}`);
    return 1;
  }
  if (hits.length === 0) {
    console.log('[device-artifacts] 배포 파일 검사 통과');
    return 0;
  }
  console.error(`[device-artifacts] 배포하면 안 되는 파일 ${hits.length}개`);
  for (const { file, kind } of hits) console.error(`  ${file} (${kind})`);
  console.error('파일을 빼거나 내용을 고친 뒤 다시 빌드한다. 이 검사에는 허용 목록이 없다.');
  return 1;
}

if (isDirectRun(import.meta.url)) process.exit(verifyDeviceArtifacts());
