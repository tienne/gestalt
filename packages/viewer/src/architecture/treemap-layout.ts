/**
 * 투어 파일 섹션의 트리맵 배치. 폴더가 블록이고 파일이 타일이며 타일 넓이는 줄 수에 비례한다.
 * 칸 나누기는 digest의 squarify(squarified 방식)를 그대로 쓰고 여기서는 폴더 블록을 먼저 나눈 뒤
 * 블록 안에 파일 타일을 한 번 더 나누는 두 단계만 맡는다.
 * 블록 머리글 자리를 따로 떼지 않는다. 떼면 줄 수가 적은 폴더의 타일이 비율보다 작아진다
 */
import { squarify, type Box } from '../digest/svg-extended.js';
import { areaOf } from './tour-sketch.js';

export interface TreemapFileLike {
  /** 레포 기준 상대 경로 */
  path: string;
  lines: number;
}

export interface TreemapTile<T extends TreemapFileLike> {
  file: T;
  box: Box;
}

export interface TreemapBlock<T extends TreemapFileLike> {
  /** areaOf로 나눈 폴더. 맨 위 파일은 `.`이다 */
  folder: string;
  lines: number;
  box: Box;
  tiles: TreemapTile<T>[];
}

export interface TreemapLayout<T extends TreemapFileLike> {
  box: Box;
  blocks: TreemapBlock<T>[];
  /** 줄 수가 0이거나 숫자가 아니라 넓이를 줄 수 없는 파일 */
  skipped: T[];
}

export interface LayoutTreemapOptions {
  /** 파일을 블록으로 묶는 기준. 없으면 투어 구조 그림과 같은 areaOf다 */
  folderOf?: (path: string) => string;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 같은 입력이면 같은 배치다. 넓이가 같은 칸끼리는 경로 순서를 지킨다.
 * 돌려주는 블록은 폴더 이름 순서이고 블록 안 타일은 경로 순서다
 */
export function layoutTreemap<T extends TreemapFileLike>(
  files: readonly T[],
  box: Box,
  opts: LayoutTreemapOptions = {},
): TreemapLayout<T> {
  const folderOf = opts.folderOf ?? areaOf;
  const skipped: T[] = [];
  const groups = new Map<string, T[]>();
  for (const f of [...files].sort((a, b) => byText(a.path, b.path))) {
    if (!Number.isFinite(f.lines) || f.lines <= 0) {
      skipped.push(f);
      continue;
    }
    const folder = folderOf(f.path);
    const g = groups.get(folder) ?? [];
    g.push(f);
    groups.set(folder, g);
  }
  const folders = [...groups.keys()].sort(byText);
  const sums = folders.map((k) => groups.get(k)!.reduce((a, f) => a + f.lines, 0));
  const blockBoxes = squarify(sums, box);
  const blocks = folders.map((folder, i): TreemapBlock<T> => {
    const members = groups.get(folder)!;
    const b = blockBoxes[i]!;
    const tileBoxes = squarify(
      members.map((f) => f.lines),
      b,
    );
    return {
      folder,
      lines: sums[i]!,
      box: b,
      tiles: members.map((file, j) => ({ file, box: tileBoxes[j]! })),
    };
  });
  return { box, blocks, skipped };
}
