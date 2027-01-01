import { readFileSync } from 'node:fs';
import type { RunnerTree } from '#device/device/ios/runner-tree.js';

function read(name: string): RunnerTree {
  const url = new URL(`../../fixtures/ios-runner/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as RunnerTree;
}

/** 러너가 시뮬레이터에서 읽어 보낸 트리에서 겹치는 줄을 덜어 낸 것 */
export const ACCESSIBILITY_IOS27 = read('accessibility-ios27.json');
/** 같은 화면을 가로로 눕히고 키보드를 띄웠다. iOS 26은 키보드 창의 좌표를 세운 기준으로 보낸다 */
export const KEYBOARD_LANDSCAPE_IOS26 = read('keyboard-landscape-ios26.json');
export const KEYBOARD_LANDSCAPE_IOS27 = read('keyboard-landscape-ios27.json');
