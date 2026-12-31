import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { maskSecretsKeepLines, SECRET_MASK } from '#core/utils/secret-mask.js';

// 따옴표는 JSON 문자열 안처럼 이스케이프돼 있을 수 있다
const QUOTE = String.raw`\\{0,3}["'\x60]`;
const COOKIE_NAME = String.raw`[\w.!#$%&*+^|~[\]-]{1,256}`;
// AUTH_COOKIE, sessionCookie, cookieHeader처럼 앞뒤에 낱말이 붙은 이름도 받는다
const COOKIE_KEY = String.raw`(?:\b(?:set-)?|(?<![\w-])[\w-]{0,60})cookie[\w-]{0,30}`;
// 공백이 든 따옴표 값은 뒤에 ;나 줄 끝, 바깥 따옴표가 올 때만 값으로 본다
const QUOTED_VALUE = String.raw`=\\{0,3}"(?:[^"\s;\\]{0,4096}\\{0,3}"|[^"\n\\]{0,4096}\\{0,3}"(?=[ \t]*(?:;|\n|$|\\{0,3}['\x60])))`;
const LONE_BACKSLASH = String.raw`\\+(?![\\"'\x60])`;
const PLAIN_CHAR = String.raw`[^"'\x60\\\n]`;
// 값까지만 가린다. 같은 줄 뒤의 단언이나 URL이 지워지면 증거로 다시 돌려볼 수 없다
const PAIRS = `(?=${COOKIE_NAME}=)(?:${QUOTED_VALUE}|${LONE_BACKSLASH}|${PLAIN_CHAR})+`;

const COOKIE_HEADER = new RegExp(
  String.raw`(${COOKIE_KEY}(?:${QUOTE})?\]?[ \t]*[:=][ \t]*)${PAIRS}`,
  'gi',
);
// 값을 연 따옴표(\2)가 다시 나올 때까지 가린다. 값 안의 다른 따옴표에서 멈추면 뒤쪽 쿠키가 남는다
const UNTIL_QUOTE = String.raw`(?=${COOKIE_NAME}=)(?:${QUOTED_VALUE}|(?!\2)(?:\\+["'\x60]|[^\n]))+`;
const COOKIE_VALUE = new RegExp(
  String.raw`(${COOKIE_KEY}(?:(?:${QUOTE})?\]?[ \t]*(?:=>|[:=])|${QUOTE}[ \t]*,)\s{0,80}(${QUOTE}))${UNTIL_QUOTE}`,
  'gi',
);
// 헤더를 통째로 감싼 따옴표가 있으면 같은 따옴표가 나올 때까지 가린다
const COOKIE_WRAPPED = new RegExp(
  String.raw`((${QUOTE})(?:set-)?cookie:[ \t]*)(?=${COOKIE_NAME}=)(?:(?!\2)(?:\\+["'\x60]|[^\n]))+`,
  'gi',
);
// 앞에 따옴표나 괄호가 없는 헤더 줄은 값에 따옴표가 있어도 줄 끝까지 가린다
const COOKIE_LINE = new RegExp(
  String.raw`^([^"'\x60(){}\n]{0,200}?\b(?:set-)?cookie:[ \t]+)(?=${COOKIE_NAME}=)[^\x60\n]+`,
  'gim',
);

// curl에서 값을 안 받는 짧은 옵션만 앞에 묶인다. 아무 글자나 받으면 -Dbuild.x=1 같은 다른 옵션이 걸린다
const CURL_COOKIE = String.raw`-[0-9#aBfgGiIjJklLMnNOpqRsSvVZ]{0,10}b[ \t]*|--cookie(?:[ \t]+|=)`;
const COOKIE_CURL_QUOTED = new RegExp(
  String.raw`((?<=\s)(?:${CURL_COOKIE})(["']))${UNTIL_QUOTE}`,
  'g',
);
// 따옴표 없는 curl 인자는 공백에서 멈춰 뒤 URL을 남긴다
const COOKIE_CURL_BARE = new RegExp(
  String.raw`(?<=\s)(${CURL_COOKIE})(?=[\w.-]+=)(?:=(?:"[^"\n]{0,4096}"|'[^'\n]{0,4096}')|(?<=;)[ \t]+(?=[\w.-]{1,256}=)|[^\s"'])+`,
  'g',
);

// 따옴표 문자열은 한 덩어리로 넘겨 값 안의 ]에서 끊기지 않게 한다
const LIST_BODY = String.raw`(?:"[^"\n]{0,4096}"|'[^'\n]{0,4096}'|\x60[^\x60\n]{0,4096}\x60|[^\]]){0,4096}`;
const COOKIE_LIST = new RegExp(
  String.raw`${COOKIE_KEY}(?:${QUOTE})?\]?[ \t]*(?:=>|[:=,])\s{0,80}(?:[\w.$]{1,80}\(\s{0,80})?(?:[A-Za-z]{1,40}(?:\(\d{1,10}\))?[ \t]{1,4})?\[${LIST_BODY}`,
  'gi',
);
const COOKIE_ITEM = new RegExp(String.raw`((${QUOTE}))${UNTIL_QUOTE}`, 'g');
const COOKIE_BARE_ITEM = new RegExp(String.raw`([[,][ \t]*)${PAIRS}`, 'g');

function maskCookies(text: string): string {
  const mask = `$1${SECRET_MASK}`;
  return (
    text
      // 배열을 먼저 가려야 헤더 규칙이 같은 줄 뒤의 단언까지 지우지 않는다
      .replace(COOKIE_LIST, (list) =>
        list.replace(COOKIE_ITEM, mask).replace(COOKIE_BARE_ITEM, mask),
      )
      .replace(COOKIE_WRAPPED, mask)
      .replace(COOKIE_LINE, mask)
      .replace(COOKIE_VALUE, mask)
      .replace(COOKIE_CURL_QUOTED, mask)
      .replace(COOKIE_CURL_BARE, mask)
      .replace(COOKIE_HEADER, mask)
  );
}

// 앞에 글자가 붙어도 되는 자리: 글자로 찍힌 줄바꿈과 색 코드(\n, \u001b[90m), 붙여 쓴 짧은 옵션(-I)
const HOME_START = String.raw`(?:(?<![\w.-])|(?<=\\[nrt])|(?<=\\(?:u001[bB]|[xX]1[bB]|033|e)\[[\d;]{0,20}m)|(?<=(?:^|\s)-[A-Za-z]))`;

function maskHome(text: string): string {
  const home = homedir().replace(/\/+$/, '');
  if (home.length < 2) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`${HOME_START}${escaped}(?![\\w-])`, 'gm'), '~');
}

/**
 * 실제 명령 출력이라 토큰이나 계정 이름이 섞일 수 있다. PR 코멘트로 나가기 전에 거치는 마지막 자리다.
 * 자주 쓰는 표기만 알아본다. `cookies: { session: '...' }`처럼 이름과 값이 나뉜 객체는 못 가린다.
 */
export function maskEvidence(text: string): string {
  return maskHome(maskSecretsKeepLines(maskCookies(stripVTControlCharacters(text))).text);
}
