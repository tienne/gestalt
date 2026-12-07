import { Option } from 'commander';

/**
 * 합치기 전 포트 플래그. blick은 주문 링크가 갈 browse 포트를, browse(오르카 플러그인)는 세션 링크가 갈 Blick 포트를 받았다.
 * 이제 두 탭이 같은 서버의 같은 페이지에 떠서 값은 쓰지 않고 받기만 한다. 도움말에서는 숨긴다
 */
export const LEGACY_PORT_FLAGS = {
  blick: { flag: '--conductor-port', key: 'conductorPort' },
  browse: { flag: '--blick-port', key: 'blickPort' },
} as const;

type LegacyCommand = keyof typeof LEGACY_PORT_FLAGS;

export function legacyPortOption(command: LegacyCommand): Option {
  return new Option(`${LEGACY_PORT_FLAGS[command].flag} <port>`).hideHelp();
}

/** 옛 플래그를 떼고 나머지 옵션만 넘긴다. 값이 있었으면 안 쓴다고 stderr에 한 줄 남긴다 */
export function dropLegacyPort<T extends object>(command: LegacyCommand, opts: T): T {
  const { flag, key } = LEGACY_PORT_FLAGS[command];
  const { [key]: value, ...rest } = opts as Record<string, unknown>;
  if (value !== undefined) {
    process.stderr.write(`${flag}는 이제 쓰지 않아요. 세션 탭과 주문 탭이 같은 서버에 떠요.\n`);
  }
  return rest as T;
}
