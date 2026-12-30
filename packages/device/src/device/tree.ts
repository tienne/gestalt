import type { Frame, Orientation, Point, ScreenSize } from './types.js';

/** 드라이버 좌표를 화면 기준으로 옮기는 값. 배율을 먼저 곱하고 offset을 더한다 */
export interface CoordinateMapping {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

/** 드라이버가 쓰는 화면 크기와 공통 형식의 화면 크기가 다를 때 쓴다 */
export function scaleBetween(source: ScreenSize, target: ScreenSize): CoordinateMapping {
  if (source.width <= 0 || source.height <= 0) {
    throw new RangeError('화면 크기는 0보다 커야 해요');
  }
  return {
    scaleX: target.width / source.width,
    scaleY: target.height / source.height,
    offsetX: 0,
    offsetY: 0,
  };
}

export function mapFrame(frame: Frame, mapping: CoordinateMapping): Frame {
  return {
    x: frame.x * mapping.scaleX + mapping.offsetX,
    y: frame.y * mapping.scaleY + mapping.offsetY,
    width: frame.width * mapping.scaleX,
    height: frame.height * mapping.scaleY,
  };
}

/** 화면 안에 보이는 부분만 남긴다. 하나도 안 보이면 null */
export function clipToScreen(frame: Frame, screen: ScreenSize): Frame | null {
  const left = Math.max(0, frame.x);
  const top = Math.max(0, frame.y);
  const right = Math.min(screen.width, frame.x + frame.width);
  const bottom = Math.min(screen.height, frame.y + frame.height);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function centerOf(frame: Frame): Point {
  return {
    x: Math.floor(frame.x + frame.width / 2),
    y: Math.floor(frame.y + frame.height / 2),
  };
}

export function isInsideScreen(point: Point, screen: ScreenSize): boolean {
  return point.x >= 0 && point.y >= 0 && point.x < screen.width && point.y < screen.height;
}

export function orientationOf(size: ScreenSize): Orientation {
  return size.width > size.height ? 'landscape' : 'portrait';
}
