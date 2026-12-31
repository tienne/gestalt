import { homedir } from 'node:os';
import type { ReviewIssueEvidence } from '#core/core/types.js';
import { maskSecretsKeepLines, SECRET_MASK } from '#core/utils/secret-mask.js';

// 본문 안에 백틱 펜스가 들어 있어도 닫히지 않게 한 칸 더 긴 펜스를 쓴다
function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** 원문을 text 펜스로 감싼다 */
export function fenced(text: string): string {
  const fence = fenceFor(text);
  return `${fence}text\n${text.trimEnd()}\n${fence}`;
}

// 따옴표는 JSON 문자열 안처럼 이스케이프돼 있을 수 있다
const QUOTE = String.raw`\\{0,3}["'\x60]`;
// 값까지만 가린다. 같은 줄 뒤의 단언이나 URL이 지워지면 증거로 다시 돌려볼 수 없다
const PAIRS = String.raw`(?=[\w.-]+=)(?:=\\{0,3}"[^"\s;\\]{0,4096}\\{0,3}"|\\+(?![\\"'\x60])|[^"'\x60\\\n])+`;
const COOKIE_VALUE = new RegExp(
  String.raw`(\b(?:set-)?cookie(?:(?:${QUOTE})?\]?[ \t]*[:=][ \t]*(?:${QUOTE})?|${QUOTE}[ \t]*,[ \t]*${QUOTE})|(?<=\s)(?:-b[ \t]*|--cookie(?:[ \t]+|=))["'])${PAIRS}`,
  'gi',
);
// 따옴표 없는 curl 인자는 공백에서 멈춰 뒤 URL을 남긴다
const COOKIE_BARE_ARG = /(?<=\s)(-b[ \t]*|--cookie(?:[ \t]+|=))(?=[\w.-]+=)[^\s"']+/g;
const COOKIE_LIST = new RegExp(
  String.raw`\b(?:set-)?cookie(?:${QUOTE})?\]?[ \t]*[:=,][ \t]*\[[^\]]{0,4096}`,
  'gi',
);
const COOKIE_ITEM = new RegExp(String.raw`(${QUOTE}|[[,][ \t]*)${PAIRS}`, 'g');

function maskCookies(text: string): string {
  return text
    .replace(COOKIE_LIST, (list) => list.replace(COOKIE_ITEM, `$1${SECRET_MASK}`))
    .replace(COOKIE_VALUE, `$1${SECRET_MASK}`)
    .replace(COOKIE_BARE_ARG, `$1${SECRET_MASK}`);
}

function maskHome(text: string): string {
  const home = homedir().replace(/\/+$/, '');
  if (home.length < 2) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(?<![\\w.-])${escaped}(?![\\w-])`, 'g'), '~');
}

// 실제 명령 출력이라 토큰이나 계정 이름이 섞일 수 있다. PR 코멘트로 나가기 전에 거치는 마지막 자리가 여기다
const masked = (text: string): string => maskHome(maskSecretsKeepLines(maskCookies(text)).text);

/** 리포트와 로컬 PR 코멘트가 같은 문구를 쓰도록 한 자리에서 그린다 */
export function evidenceMarkdown(evidence: ReviewIssueEvidence): string {
  if (evidence.status === 'unproven') {
    const attempted = evidence.attempted ? `\n\n시도한 내용: ${masked(evidence.attempted)}` : '';
    return `**미증명**: 실행으로 확인하지 못했습니다. ${masked(evidence.reason)}${attempted}`;
  }
  const head =
    evidence.status === 'reproduced'
      ? '**실행 증거**: 재현 테스트를 돌려 문제가 나타나는 걸 확인했습니다.'
      : '**재현 안 됨**: 재현 테스트를 돌렸지만 문제가 나타나지 않았습니다. 심각도와 판정은 그대로 둡니다.';
  return [
    head,
    `재현 테스트\n\n${fenced(masked(evidence.test))}`,
    `실행 결과 (판단에 쓴 부분만 발췌)\n\n${fenced(masked(`$ ${evidence.command}\n${evidence.output}`))}`,
  ].join('\n\n');
}
