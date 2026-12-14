import { round2 } from '../round.js';
/**
 * 장면 안 아이콘. 이미지 파일을 쓰지 않고 24칸 격자에 SVG path로 그린다.
 * 선은 `iso-g-line`(잉크 선), 면은 `iso-g-fill`(노드 색 옅은 면), `iso-g-deep`(노드 색 짙은 면), `iso-g-ink`(잉크 면) 클래스로만 칠해서
 * 색은 CSS 토큰이 정한다. 상자 윗면 위에 세우는 큰 아이콘과 이름표 안 작은 아이콘이 같은 모양을 쓴다.
 */

export const ISO_GLYPHS = {
  globe:
    '<circle cx="12" cy="12" r="9" class="iso-g-deep"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18M5 7.5h14M5 16.5h14" class="iso-g-line"/><circle cx="12" cy="12" r="9" class="iso-g-line"/>',
  server:
    '<rect x="4" y="3" width="16" height="8" rx="2" class="iso-g-fill"/><rect x="4" y="13" width="16" height="8" rx="2" class="iso-g-fill"/><path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 15a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" class="iso-g-line"/><circle cx="8" cy="7" r="1.2" class="iso-g-led"/><circle cx="8" cy="17" r="1.2" class="iso-g-led"/><path d="M12 7h5M12 17h5" class="iso-g-line"/>',
  laptop:
    '<path d="M5 5h14v10H5z" class="iso-g-deep"/><path d="M5 5h14v10H5zM2 18h20l-2 2H4z" class="iso-g-line"/><path d="M2 18h20l-2 2H4z" class="iso-g-fill"/>',
  database:
    '<path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" class="iso-g-fill"/><ellipse cx="12" cy="6" rx="7" ry="3" class="iso-g-deep"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" class="iso-g-line"/><ellipse cx="12" cy="6" rx="7" ry="3" class="iso-g-line"/>',
  user: '<circle cx="12" cy="8" r="4" class="iso-g-fill"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z" class="iso-g-deep"/><circle cx="12" cy="8" r="4" class="iso-g-line"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z" class="iso-g-line"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2" class="iso-g-deep"/><path d="M8 10V7a4 4 0 0 1 8 0v3" class="iso-g-line"/><rect x="5" y="10" width="14" height="11" rx="2" class="iso-g-line"/><circle cx="12" cy="15.5" r="1.5" class="iso-g-ink"/>',
  unlock:
    '<rect x="5" y="10" width="14" height="11" rx="2" class="iso-g-fill"/><path d="M8 10V7a4 4 0 0 1 7.6-1.7" class="iso-g-line"/><rect x="5" y="10" width="14" height="11" rx="2" class="iso-g-line"/>',
  shield:
    '<path d="M12 3l8 3v6c0 4.6-3.4 8-8 9-4.6-1-8-4.4-8-9V6z" class="iso-g-deep"/><path d="M12 3l8 3v6c0 4.6-3.4 8-8 9-4.6-1-8-4.4-8-9V6zM8.5 12l2.5 2.5 4.5-5" class="iso-g-line"/>',
  key: '<path d="M12 10.3h10v3.4h-1.6v3h-2.8v-3H12z" class="iso-g-fill"/><path d="M12 10.3h10v3.4h-1.6v3h-2.8v-3H12" class="iso-g-line"/><circle cx="7.5" cy="12" r="5.2" class="iso-g-deep"/><circle cx="7.5" cy="12" r="5.2" class="iso-g-line"/><circle cx="7.5" cy="12" r="1.7" class="iso-g-ink"/>',
  envelope:
    '<rect x="3" y="6" width="18" height="13" rx="1.5" class="iso-g-fill"/><path d="M3 7.5l9 6 9-6" class="iso-g-line"/><rect x="3" y="6" width="18" height="13" rx="1.5" class="iso-g-line"/>',
  sealed:
    '<rect x="3" y="6" width="18" height="13" rx="1.5" class="iso-g-deep"/><path d="M3 7.5l9 6 9-6" class="iso-g-line"/><rect x="3" y="6" width="18" height="13" rx="1.5" class="iso-g-line"/><rect x="9.5" y="12" width="5" height="4.5" rx="1" class="iso-g-ink"/>',
  card: '<rect x="3" y="6" width="18" height="12" rx="2" class="iso-g-deep"/><path d="M3 10h18" class="iso-g-line"/><rect x="3" y="6" width="18" height="12" rx="2" class="iso-g-line"/><rect x="6" y="13" width="5" height="2.5" rx=".6" class="iso-g-ink"/>',
  bank: '<path d="M3 9l9-5 9 5z" class="iso-g-deep"/><path d="M5 10v8M9.7 10v8M14.3 10v8M19 10v8" class="iso-g-line"/><path d="M3 9l9-5 9 5zM3 20h18" class="iso-g-line"/>',
  bolt: '<path d="M13 2L5 13h6l-1 9 8-11h-6z" class="iso-g-deep"/><path d="M13 2L5 13h6l-1 9 8-11h-6z" class="iso-g-line"/>',
  hourglass:
    '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" class="iso-g-line"/><path d="M9.5 19h5l-2.5-3z" class="iso-g-ink"/>',
  gear: '<circle cx="12" cy="12" r="6" class="iso-g-deep"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" class="iso-g-line"/><circle cx="12" cy="12" r="6" class="iso-g-line"/><circle cx="12" cy="12" r="2" class="iso-g-ink"/>',
  cloud:
    '<path d="M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9.5z" class="iso-g-fill"/><path d="M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9.5z" class="iso-g-line"/>',
  phone:
    '<rect x="7" y="2" width="10" height="20" rx="2" class="iso-g-deep"/><rect x="7" y="2" width="10" height="20" rx="2" class="iso-g-line"/><path d="M10.5 18.5h3" class="iso-g-line"/>',
  eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" class="iso-g-fill"/><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" class="iso-g-line"/><circle cx="12" cy="12" r="3" class="iso-g-ink"/>',
  warning:
    '<path d="M12 3l10 18H2z" class="iso-g-deep"/><path d="M12 3l10 18H2zM12 10v5" class="iso-g-line"/><circle cx="12" cy="18" r="1.1" class="iso-g-ink"/>',
  check:
    '<circle cx="12" cy="12" r="9" class="iso-g-deep"/><path d="M7.5 12.5l3 3 6-6.5" class="iso-g-line"/>',
  signal: '<path d="M4 20v-3M9 20v-7M14 20v-11M19 20V4" class="iso-g-line"/>',
  doc: '<path d="M6 3h8l4 4v14H6z" class="iso-g-fill"/><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" class="iso-g-line"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2" class="iso-g-deep"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" class="iso-g-line"/><rect x="6" y="6" width="12" height="12" rx="2" class="iso-g-line"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" class="iso-g-ink"/>',
} as const;

export type IsoGlyph = keyof typeof ISO_GLYPHS;

export const ISO_GLYPH_NAMES = Object.keys(ISO_GLYPHS) as IsoGlyph[];

/** 아이콘 하나를 (cx, cy) 가운데에 size 픽셀 크기로 놓는다 */
/** 글리프 배율은 소수 셋째 자리까지만 남겨 스냅숏이 흔들리지 않게 한다 */
const SCALE_PRECISION = 1000;
const r3 = (n: number): number => Math.round(n * SCALE_PRECISION) / SCALE_PRECISION;

export function glyphAt(name: IsoGlyph, cx: number, cy: number, size: number, cls = ''): string {
  const k = size / 24;
  const tx = round2(cx - size / 2);
  const ty = round2(cy - size / 2);
  return `<g class="iso-glyph${cls ? ` ${cls}` : ''}" transform="translate(${tx} ${ty}) scale(${r3(k)})" aria-hidden="true">${ISO_GLYPHS[name]}</g>`;
}
