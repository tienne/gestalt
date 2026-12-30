#!/usr/bin/env tsx
/**
 * npm 패키지에 실릴 파일에 서명된 앱, 인증서와 키, 프로비저닝 프로파일, 팀 ID가 섞였는지 본다.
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
  [/\.(?:jks|keystore|p12|pfx|p8|pem|cer|crt|der|certSigningRequest)$/i, '인증서나 키'],
  [/\.(?:mobileprovision|provisionprofile)$/i, '프로비저닝 프로파일'],
];

const TEAM_ID = '[A-Z0-9]{10}(?![A-Za-z0-9])';

const FORBIDDEN_TEXT: [RegExp, string][] = [
  // 코드가 머리말만 언급하는 것과 가르려고 뒤에 내용이 이어질 때만 잡는다
  [
    /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----(?:\\[rn]|\s)*[A-Za-z0-9+/=]{16}/,
    '인증서나 키',
  ],
  [/<key>(?:ProvisionedDevices|DeveloperCertificates)<\/key>/, '프로비저닝 프로파일'],
  [new RegExp(`DEVELOPMENT_TEAM["']?\\s*[:=]\\s*["']?${TEAM_ID}`), '팀 ID'],
  [new RegExp(`\\b[Tt]eam_?(?:I[Dd]|id|Identifier)["']?\\s*[:=]\\s*["'\`]${TEAM_ID}`), '팀 ID'],
  [
    new RegExp(
      `<key>(?:teamID|TeamIdentifier|ApplicationIdentifierPrefix|com\\.apple\\.developer\\.team-identifier)</key>\\s*(?:<array>\\s*)?<string>${TEAM_ID}`,
    ),
    '팀 ID',
  ],
  [
    new RegExp(
      `(?:Apple|iPhone|Mac) (?:Development|Distribution|Developer)[^\\n]{0,80}\\(${TEAM_ID}\\)`,
    ),
    '팀 ID',
  ],
];

/** 확장자를 바꿔 실어도 내용으로 잡는다 */
function binaryKind(content: Buffer): string | null {
  const head = content.subarray(0, 8).toString('hex');
  if (head.startsWith('6465780a')) return '빌드한 앱'; // dex
  if (/^(?:cffaedfe|cefaedfe|cafebabe|cafed00d)/.test(head)) return '빌드한 앱'; // Mach-O, Java class
  if (/^(?:feedfeed|cececece)/.test(head)) return '인증서나 키'; // JKS, JCEKS
  // DER로 적은 PKCS12와 X.509, 그리고 CMS로 감싼 프로파일
  if (/^3082....(?:020103|3082)/.test(head)) return '인증서나 키';
  if (/^3082....0609/.test(head)) return '프로비저닝 프로파일';
  const isZip = head.startsWith('504b0304');
  if (isZip && /AndroidManifest\.xml|classes\.dex|Payload\//.test(content.toString('latin1'))) {
    return '빌드한 앱';
  }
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
    console.log('[device-artifacts] 배포 파일에 서명물과 팀 ID 없음');
    return 0;
  }
  console.error(`[device-artifacts] 배포하면 안 되는 파일 ${hits.length}개`);
  for (const { file, kind } of hits) console.error(`  ${file} (${kind})`);
  console.error('파일을 빼거나 내용을 고친 뒤 다시 빌드한다. 이 검사에는 허용 목록이 없다.');
  return 1;
}

if (isDirectRun(import.meta.url)) process.exit(verifyDeviceArtifacts());
