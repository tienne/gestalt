import { describe, expect, it } from 'vitest';
import {
  centerOf,
  clipToScreen,
  isInsideScreen,
  mapFrame,
  orientationOf,
  scaleBetween,
} from '#device/device/tree.js';

const SCREEN = { width: 1080, height: 2400 };

describe('화면 기준 좌표', () => {
  it('드라이버 화면 크기가 다르면 비율대로 옮긴다', () => {
    const mapping = scaleBetween({ width: 540, height: 1200 }, SCREEN);
    expect(mapFrame({ x: 10, y: 20, width: 100, height: 50 }, mapping)).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100,
    });
    expect(() => scaleBetween({ width: 0, height: 10 }, SCREEN)).toThrow(RangeError);
  });

  it('화면에 걸친 요소는 보이는 부분만 남기고 안 보이면 null이다', () => {
    expect(clipToScreen({ x: -50, y: 2300, width: 200, height: 300 }, SCREEN)).toEqual({
      x: 0,
      y: 2300,
      width: 150,
      height: 100,
    });
    expect(clipToScreen({ x: 1080, y: 0, width: 10, height: 10 }, SCREEN)).toBeNull();
    expect(clipToScreen({ x: 5, y: 5, width: 0, height: 10 }, SCREEN)).toBeNull();
  });

  it('요소의 가운데는 늘 화면 안에 있다', () => {
    const edge = centerOf({ x: 1079, y: 2399, width: 1, height: 1 });
    expect(edge).toEqual({ x: 1079, y: 2399 });
    expect(isInsideScreen(edge, SCREEN)).toBe(true);
    expect(isInsideScreen({ x: 1080, y: 0 }, SCREEN)).toBe(false);
  });

  it('가로가 길면 landscape다', () => {
    expect(orientationOf(SCREEN)).toBe('portrait');
    expect(orientationOf({ width: 2400, height: 1080 })).toBe('landscape');
  });
});
