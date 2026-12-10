import { helper } from './internal/helper.js';
import * as math from './math.js';

/** 덧셈 */
export function add(a: number, b: number): number;
export function add(a: string, b: string): string;
export function add(a: unknown, b: unknown): unknown {
  return helper(a, b);
}

export class Counter {
  private secret = 1;
  #hidden = 2;
  count = 0;

  constructor(readonly label: string) {}

  increment(by = 1): number {
    this.count += by + this.secret + this.#hidden;
    return this.count;
  }
}

export interface Options {
  verbose?: boolean;
}

export interface Options {
  // 병합 선언
  retries: number;
}

export type Mode = 'fast' | 'safe';

export enum Level {
  Low,
  High,
}

export const VERSION = '1.0.0';
export const typed: Options = { retries: 1 };
export const double = (n: number): number => n * 2;

export { math };
export * from './reexport.js';
export * as shapes from './shapes.js';
export type { Circle, Point, Shape } from './shapes.js';
export { readFile as read } from 'node:fs';
export type { Readable } from 'node:stream';
