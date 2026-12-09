import type { Sharp } from 'sharp';

/**
 * 그림을 PNG로 굽고 두 PNG가 같은 그림인지 본다. sharp(libvips와 librsvg)를 쓴다.
 * 입력 SVG는 scene.ts가 만든 것만 받는다. 렌더러가 쓴 SVG를 그대로 구우면 librsvg가
 * `<image href="file://...">` 같은 외부 자원을 읽을 수 있어서다
 */

type SharpFactory = (input: Buffer) => Sharp;

let sharpPromise: Promise<SharpFactory> | undefined;

/** 네이티브 모듈이라 그릴 때만 읽는다. CLI 기동 시간에 안 얹으려는 것이다 */
function loadSharp(): Promise<SharpFactory> {
  sharpPromise ??= import('sharp').then((m) => m.default as unknown as SharpFactory);
  return sharpPromise;
}

/** SVG를 PNG로 굽는다. 같은 SVG와 같은 머신이면 같은 픽셀이다 */
export async function svgToPng(svg: string): Promise<Buffer> {
  const sharp = await loadSharp();
  return sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
}

export interface PngComparison {
  /** 크기가 같고 모든 픽셀이 같으면 true */
  same: boolean;
  width: number;
  height: number;
  /** 크기가 다르면 다른 쪽 크기 */
  otherWidth: number;
  otherHeight: number;
  /** 다른 픽셀 수. 크기가 다르면 넓은 쪽 픽셀 전부로 센다 */
  differentPixels: number;
  /** 다른 픽셀 비율(0~1) */
  ratio: number;
}

async function rgba(png: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const sharp = await loadSharp();
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/**
 * 두 PNG를 픽셀로 비교한다. 파일 바이트를 비교하지 않는 까닭은 인코더 설정이나 메타데이터만 달라도
 * 바이트가 달라져서다. 같은 그림이면 같다고 보고 구조가 바뀌어 그림이 달라지면 다르다고 판정한다
 */
export async function comparePng(a: Buffer, b: Buffer): Promise<PngComparison> {
  const [x, y] = await Promise.all([rgba(a), rgba(b)]);
  const base = {
    width: x.width,
    height: x.height,
    otherWidth: y.width,
    otherHeight: y.height,
  };
  if (x.width !== y.width || x.height !== y.height) {
    const total = Math.max(x.width * x.height, y.width * y.height);
    return { ...base, same: false, differentPixels: total, ratio: 1 };
  }
  let different = 0;
  const pixels = x.width * x.height;
  for (let p = 0; p < pixels; p++) {
    const o = p * 4;
    if (
      x.data[o] !== y.data[o] ||
      x.data[o + 1] !== y.data[o + 1] ||
      x.data[o + 2] !== y.data[o + 2] ||
      x.data[o + 3] !== y.data[o + 3]
    ) {
      different++;
    }
  }
  return {
    ...base,
    same: different === 0,
    differentPixels: different,
    ratio: pixels === 0 ? 0 : different / pixels,
  };
}
