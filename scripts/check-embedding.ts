/**
 * 임베딩이 라이브러리를 바꾸기 전 벡터와 맞는지 이 컴퓨터에서 확인한다.
 *
 *   pnpm tsx scripts/check-embedding.ts                 이 플랫폼이 쓰는 엔진
 *   pnpm tsx scripts/check-embedding.ts --engine wasm   Intel 맥이 쓰는 wasm 엔진
 *
 * 쓴 엔진과 유사도 최솟값, 걸린 시간을 찍고 기준에 못 미치면 1로 끝난다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createEmbedder,
  pickEmbeddingEngine,
  type EmbeddingEngine,
  type EmbeddingRuntime,
  type EmbedTexts,
} from '#core/llm/embedding-loader.js';

interface Baseline {
  dimensions: number;
  sentences: { text: string; single: number[]; batch: number[] }[];
}

const BASELINE_PATH = resolve(
  import.meta.dirname,
  '../tests/native/fixtures/embedding-baseline.json',
);
const DECIMALS = 5;

/** 옛 벡터와의 코사인 유사도 하한. single은 한 문장씩 넣을 때, batch는 배열로 한꺼번에 넣을 때의 기준이다 */
export const MIN_SIMILARITY: Record<EmbeddingEngine, { single: number; batch: number }> = {
  // 같은 모델인데도 CPU에 따라 single 최솟값이 0.9992나 0.9981(AMD EPYC 7763)로 나와서 0.995로 둔다
  native: { single: 0.995, batch: 0.995 },
  wasm: { single: 0.99, batch: 0.99 },
};

export const INTEL_MAC: EmbeddingRuntime = { platform: 'darwin', arch: 'x64' };
const NATIVE_RUNTIME: EmbeddingRuntime = { platform: 'linux', arch: 'x64' };

export function readBaseline(): Baseline {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    const y = b[i]!;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  });
  return dot / Math.sqrt(aa * bb);
}

export async function measureSimilarity(
  embed: EmbedTexts,
): Promise<{ single: number; batch: number; dimensions: number[] }> {
  const { sentences } = readBaseline();
  const single: number[][] = [];
  for (const { text } of sentences) single.push((await embed([text], 1))[0]!);
  const batch = await embed(
    sentences.map((s) => s.text),
    sentences.length,
  );
  return {
    single: Math.min(...sentences.map((s, i) => cosine(single[i]!, s.single))),
    batch: Math.min(...sentences.map((s, i) => cosine(batch[i]!, s.batch))),
    dimensions: [...single, ...batch].map((v) => v.length),
  };
}

function parseRuntime(args: string[]): EmbeddingRuntime {
  const at = args.indexOf('--engine');
  if (at === -1) return process;
  const engine = args[at + 1];
  if (engine === 'wasm') return INTEL_MAC;
  if (engine === 'native') return NATIVE_RUNTIME;
  throw new Error('--engine은 native나 wasm만 받는다');
}

async function main(): Promise<void> {
  const runtime = parseRuntime(process.argv.slice(2));
  const engine = pickEmbeddingEngine(runtime);
  const embed = createEmbedder(runtime);

  const loadStart = performance.now();
  await embed(['warm up'], 1);
  const loadMs = Math.round(performance.now() - loadStart);

  const runStart = performance.now();
  const { single, batch } = await measureSimilarity(embed);
  const runMs = Math.round(performance.now() - runStart);

  const min = MIN_SIMILARITY[engine];
  const ok = single >= min.single && batch >= min.batch;
  console.log(`컴퓨터       ${process.platform}/${process.arch}, Node ${process.version}`);
  console.log(`엔진         ${engine}`);
  console.log(`한 문장씩    최솟값 ${single.toFixed(DECIMALS)} (기준 ${min.single})`);
  console.log(`배열로       최솟값 ${batch.toFixed(DECIMALS)} (기준 ${min.batch})`);
  console.log(`걸린 시간    모델 준비 ${loadMs}ms, 문장 10개 ${runMs}ms`);
  console.log(ok ? '결과         통과' : '결과         기준에 못 미침');
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
