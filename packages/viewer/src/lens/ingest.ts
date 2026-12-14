import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { log } from '#core/core/log.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { isPrivateAddress } from '../research/source-create.js';
import {
  LENS_SOURCE_SCHEMA_VERSION,
  lensSourcePath,
  lensSourceSchema,
  pdfTextNotices,
  type LensSource,
} from '../digest/lens-source.js';
import { MIN_WORD_CONFIDENCE } from '../digest/ocr.js';
import { moveStaleDigest } from '../digest/ingest.js';
import { parseTranscript, type LensKind, type Transcript } from '../digest/schema.js';
import { DigestStore, isValidSlug, slugFromMeta } from '../digest/store.js';
import { CommandError, runCommand, type RunCommand } from '../digest/ytdlp.js';
import { AUDIO_EXTS, detectLensKind, pdfUrlOf } from './kind.js';
import { PDF_EXTRACT_PY } from './pdf-extract-py.js';
import {
  assignSpeakers,
  audioExt,
  DIARIZE_PY,
  pickEpisode,
  PODCAST_WHISPER_PY,
  type SpeakerTurn,
} from './podcast.js';
import { WEB_EXTRACT_PY } from './web-extract-py.js';
import { DIARIZE_MODELS, lensModelsDir, lensPython, missingModuleHint } from './python.js';
import { round2 } from '#design-system/visual/round.js';

export interface LensIngestOptions {
  repoRoot: string;
  slug?: string;
  /** 판단을 건너뛰고 이 종류로 읽는다 */
  kind?: LensKind;
  run?: RunCommand;
  fetchImpl?: typeof fetch;
  python?: string;
  /** 팟캐스트 피드에서 고를 에피소드. 0이 최신이다 */
  episode?: number;
  /** 팟캐스트 받아쓰기 모델. 기본 small */
  whisperModel?: string;
  /**
   * 로컬 HTML 파일의 원래 주소. Orca 내장 브라우저에서 꺼낸 페이지를 받을 때 쓴다.
   * 원문 링크와 slug, 본문 추출 기준 주소가 이 값을 따른다
   */
  sourceUrl?: string;
  /** 팟캐스트 받아쓰기 뒤에 화자를 가른다. 모델이 없으면 처음 한 번 받는다 */
  speakers?: boolean;
  /** 피드 오디오 주소의 호스트를 IP로 푼다. 테스트가 DNS 없이 돌도록 바꿔 끼운다 */
  lookup?: HostLookup;
  /** 피드 오디오 주소를 검사한 IP로만 받는다. 테스트가 네트워크 없이 돌도록 바꿔 끼운다 */
  pinnedFetch?: PinnedFetch;
}

export type HostLookup = (host: string) => Promise<string[]>;

/** 고정 접속에 넘기는 요청 옵션. 내려받기가 쓰는 것만 둔다 */
export interface PinnedInit {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** 믿을 인증서를 바꾼다. 테스트가 자체 서명 인증서로 TLS 이름 검증을 확인할 때만 쓴다 */
  ca?: string;
}

/** url을 GET하되 DNS를 다시 풀지 않고 address로만 연결한다. 리다이렉트는 따라가지 않는다 */
export type PinnedFetch = (url: string, address: string, init?: PinnedInit) => Promise<Response>;

export interface LensIngestResult {
  slug: string;
  kind: LensKind;
  title: string;
  transcriptPath: string;
  sourcePath: string;
  units: number;
  pages: number;
  tables: Array<{ id: string; grid: 'ok' | 'loose' }>;
  figures: Array<{ id: string; cropped: boolean }>;
  warnings: string[];
  /** 문단 번호가 바뀌어 옛 digest.json을 옮긴 자리 */
  staleDigest?: { movedTo: string; previousSegmentCount: number | null };
}

/** 추출 스크립트가 stdout 마지막 줄로 내는 꼴 */
interface PdfExtract {
  title: string;
  /** 첫 쪽에서 글자가 가장 큰 줄들. 메타데이터 제목이 없는 논문(arXiv 대부분)에 쓴다 */
  layoutTitle?: string;
  pageCount: number;
  ocrUnavailable?: boolean;
  pages: LensSource['pages'];
  units: Array<{
    i: number;
    page: number;
    role: 'para' | 'heading' | 'caption';
    ref?: string;
    text: string;
    rects: Array<{ page: number; bbox: [number, number, number, number] }>;
  }>;
  tables: LensSource['tables'];
  figures: LensSource['figures'];
}

const MAX_DOWNLOAD_BYTES = 300 * 1024 * 1024;
const MAX_FEED_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const EXTRACT_TIMEOUT_MS = 600_000;
/** 이보다 긴 PDF는 추출하지 않는다. 쪽마다 그림을 그려 메모리와 디스크를 쪽 수만큼 쓴다 */
export const PDF_MAX_PAGES = 300;
const USER_AGENT = 'gestalt-lens/1.0 (+https://github.com/tienne/gestalt)';

export const shortHash = (s: string): string =>
  createHash('sha256').update(s).digest('hex').slice(0, 8);

/** 한글이 본문 글자의 20%를 넘으면 ko, 아니면 en으로 본다. 요약 언어가 아니라 원문 언어다 */
export function guessLang(texts: string[]): string {
  const all = texts.join(' ');
  const letters = all.match(/[\p{L}]/gu)?.length ?? 0;
  const hangul = all.match(/[가-힣]/g)?.length ?? 0;
  return letters > 0 && hangul / letters > 0.2 ? 'ko' : 'en';
}

const defaultLookup: HostLookup = async (host) =>
  (await dnsLookup(host, { all: true })).map((r) => r.address);

/**
 * 호스트가 루프백, 링크 로컬, 사설 대역으로 풀리면 막고 검사한 주소를 돌려준다. 메타데이터 주소(169.254.169.254)도 여기 걸린다.
 * 연결은 돌려준 주소로만 하므로 검사 뒤에 DNS 답이 사설 주소로 바뀌어도(rebinding) 그리로 가지 않는다
 */
async function resolvePublicHost(url: string, lookup: HostLookup): Promise<string[]> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`http(s)가 아닌 주소로 넘어가서 받지 않았어요: ${url}`);
  }
  const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1');
  const addresses = isIP(host) ? [host] : await lookup(host);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error(`피드의 오디오 주소가 내부망을 가리켜서 받지 않았어요: ${url}`);
  }
  return addresses;
}

/** 몸통을 실으면 Response 생성자가 던지는 상태 코드 */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

function toResponse(res: IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  const status = res.statusCode ?? 502;
  if (NULL_BODY_STATUS.has(status)) {
    res.destroy();
    return new Response(null, { status, headers });
  }
  const body = Readable.toWeb(res) as ReadableStream<Uint8Array>;
  return new Response(body, { status, statusText: res.statusMessage ?? '', headers });
}

/**
 * node:http(s)의 lookup을 갈아 끼워 address로만 연결한다. 호스트명은 URL 그대로 둬서
 * Host 헤더와 TLS SNI, 인증서 검증은 원래 이름으로 한다. 소켓 풀이 다른 IP로 맺은 연결을 다시 쓰지 않게 agent를 끈다
 */
export const pinnedFetch: PinnedFetch = (url, address, init = {}) =>
  new Promise((resolvePromise, reject) => {
    const target = new URL(url);
    const family = isIP(address);
    if (family === 0) {
      reject(new Error(`고정할 주소가 IP가 아니에요: ${address}`));
      return;
    }
    const host = target.hostname.replace(/^\[(.*)\]$/, '$1');
    // Node 20부터 autoSelectFamily가 켜져 있으면 all: true로 불러 배열을 기대한다
    const lookup = ((_host, opts, cb) => {
      if (opts.all) cb(null, [{ address, family }]);
      else cb(null, address, family);
    }) as LookupFunction;
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(
      target,
      {
        method: 'GET',
        headers: { ...init.headers, Host: target.host },
        signal: init.signal,
        agent: false,
        lookup,
        ...(target.protocol === 'https:' && !isIP(host) ? { servername: host } : {}),
        ...(init.ca ? { ca: init.ca } : {}),
      },
      (res) => resolvePromise(toResponse(res)),
    );
    req.on('error', reject);
    req.end();
  });

/**
 * 검사한 주소를 차례로 붙어 본다. 연결이 안 되는 주소(IPv6 경로가 없는 망 같은)면 다음 주소로 넘어가고
 * 응답이 오면 상태 코드와 상관없이 그 응답을 쓴다. 끊으라고 했으면 다음 주소로 가지 않는다
 */
async function firstReachable(
  url: string,
  addresses: string[],
  init: PinnedInit,
  pinned: PinnedFetch,
): Promise<Response> {
  let last: unknown;
  for (const address of addresses) {
    try {
      return await pinned(url, address, init);
    } catch (err) {
      if (init.signal?.aborted) throw err;
      last = err;
    }
  }
  throw last;
}

/**
 * lookup이 있으면 리다이렉트를 직접 따라가며 홉마다 호스트를 다시 풀고 검사한 공개 주소로 고정해 접속한다.
 * fetch에 맡기면 중간 주소를 못 보고 마지막 응답만 받는다
 */
async function fetchFollowing(
  url: string,
  init: PinnedInit,
  fetchImpl: typeof fetch,
  guard: { lookup: HostLookup; pinnedFetch: PinnedFetch } | undefined,
): Promise<Response> {
  if (!guard) return fetchImpl(url, { ...init, redirect: 'follow' });
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const addresses = await resolvePublicHost(current, guard.lookup);
    const res = await firstReachable(current, addresses, init, guard.pinnedFetch);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    await res.body?.cancel().catch(() => undefined);
    current = new URL(location, current).href;
  }
  throw new Error(`리다이렉트가 ${MAX_REDIRECTS}번을 넘어서 멈췄어요: ${url}`);
}

/** 응답 본문을 조각으로 읽는다. 누적 크기가 상한을 넘으면 연결을 끊고 멈춘다 */
async function readCapped(
  res: Response,
  limit: number,
  tooBig: string,
  onChunk: (chunk: Uint8Array) => void,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error(tooBig);
    }
    onChunk(value);
  }
}

/**
 * 주소를 받아 파일로 저장한다. 크기 상한을 넘으면 멈추고 받던 파일을 지운다.
 * lookup을 넘기면 사설 주소로 가는 요청을 막고 검사한 IP로만 접속한다. 이때는 fetchImpl 대신 pinnedFetch를 쓴다.
 * 피드에서 뽑은 주소처럼 사용자가 직접 고르지 않은 주소에만 쓴다
 */
export async function download(
  url: string,
  dest: string,
  fetchImpl: typeof fetch = fetch,
  opts: { lookup?: HostLookup; pinnedFetch?: PinnedFetch; maxBytes?: number } = {},
): Promise<{ contentType: string }> {
  const limit = opts.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const tooBig = `파일이 ${Math.round(limit / 1024 / 1024)}MB를 넘어요: ${url}`;
  const res = await fetchFollowing(
    url,
    { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT } },
    fetchImpl,
    opts.lookup ? { lookup: opts.lookup, pinnedFetch: opts.pinnedFetch ?? pinnedFetch } : undefined,
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`내려받기 실패(${res.status}): ${url}`);
  }
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > limit) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(tooBig);
  }
  const fd = openSync(dest, 'w');
  let complete = false;
  try {
    await readCapped(res, limit, tooBig, (chunk) => writeSync(fd, chunk));
    complete = true;
  } finally {
    closeSync(fd);
    if (!complete) rmSync(dest, { force: true });
  }
  return { contentType: res.headers.get('content-type') ?? '' };
}

/** 피드 XML을 받는다. 주소는 사용자가 넘긴 것이라 사설 주소를 막거나 IP를 고정하지 않고 크기만 묶는다 */
async function fetchFeed(url: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`피드를 못 받았어요(${res.status}): ${url}`);
  }
  const chunks: Uint8Array[] = [];
  await readCapped(res, MAX_FEED_BYTES, `피드가 10MB를 넘어요: ${url}`, (c) => chunks.push(c));
  return Buffer.concat(chunks).toString('utf-8');
}

async function runPython(
  run: RunCommand,
  python: string,
  script: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<string> {
  try {
    // -I는 cwd와 사용자 site 경로를 import 경로에서 뺀다. 남의 레포 안 같은 이름 모듈이 대신 돌지 않게 한다
    const { stdout } = await run(python, ['-I', '-c', script, ...args], { cwd, timeoutMs });
    return stdout;
  } catch (e) {
    const hint = e instanceof CommandError ? missingModuleHint(e.stderr) : null;
    if (hint) throw new Error(hint, { cause: e });
    throw e;
  }
}

function lastJsonLine<T>(stdout: string, what: string): T {
  const last = stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(last) as T;
  } catch {
    throw new Error(`${what} 결과를 JSON으로 못 읽었어요: ${stdout.trim().slice(0, 200)}`);
  }
}

/** 쪽 그림과 크롭 폴더를 새로 갈아 끼운다. 다시 수집할 때 지난 크롭이 남지 않게 한다 */
function replaceAssets(from: string, to: string, dirs: string[]): void {
  for (const d of dirs) {
    rmSync(join(to, d), { recursive: true, force: true });
    if (existsSync(join(from, d))) cpSync(join(from, d), join(to, d), { recursive: true });
  }
}

function saveAll(
  store: DigestStore,
  transcript: unknown,
  source: unknown,
): {
  transcriptPath: string;
  sourcePath: string;
  transcript: Transcript;
  source: LensSource;
  staleDigest?: LensIngestResult['staleDigest'];
} {
  const t = parseTranscript(transcript);
  if (!t.ok) throw t.error;
  const s = lensSourceSchema.safeParse(source);
  if (!s.success) {
    throw new Error(
      `source.json 형식 오류: ${s.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  const staleDigest = moveStaleDigest(store, t.value);
  const transcriptPath = store.saveTranscript(t.value);
  const sourcePath = lensSourcePath(store, t.value.slug);
  writeJsonAtomic(sourcePath, s.data);
  return {
    transcriptPath,
    sourcePath,
    transcript: t.value,
    source: s.data,
    ...(staleDigest ? { staleDigest } : {}),
  };
}

async function ingestPdf(
  input: string,
  opts: LensIngestOptions,
  work: string,
): Promise<LensIngestResult> {
  const run = opts.run ?? runCommand;
  const remote = /^https?:\/\//i.test(input);
  const url = remote ? pdfUrlOf(input) : pathToFileURL(resolve(input)).href;
  const pdfPath = join(work, 'source.pdf');
  if (remote) {
    await download(url, pdfPath, opts.fetchImpl);
  } else {
    if (!existsSync(resolve(input))) throw new Error(`파일이 없어요: ${input}`);
    cpSync(resolve(input), pdfPath);
  }
  if (readFileSync(pdfPath).subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error(`PDF가 아니에요. 웹 글이면 --kind web으로 다시 돌려 주세요: ${input}`);
  }
  const out = join(work, 'out');
  mkdirSync(out, { recursive: true });
  let stdout: string;
  try {
    stdout = await runPython(
      run,
      opts.python ?? lensPython(),
      PDF_EXTRACT_PY,
      [pdfPath, out, String(PDF_MAX_PAGES), String(MIN_WORD_CONFIDENCE)],
      work,
      EXTRACT_TIMEOUT_MS,
    );
  } catch (e) {
    // 추출 스크립트가 쪽 수 상한에 걸리면 stderr에 정해 둔 꼴로 쪽 수를 남기고 멈춘다
    const m = e instanceof CommandError ? /too-many-pages (\d+)/.exec(e.stderr) : null;
    if (m) {
      throw new Error(
        `PDF가 ${m[1]!}쪽이라 한 번에 읽는 상한 ${PDF_MAX_PAGES}쪽을 넘어요. 필요한 쪽만 잘라 낸 PDF로 다시 돌려 주세요.`,
        { cause: e },
      );
    }
    throw e;
  }
  const x = lastJsonLine<PdfExtract>(stdout, 'PDF 추출');
  const warnings = pdfTextNotices(x.pages);
  if (x.ocrUnavailable && x.pages.some((p) => p.textMethod === 'unread')) {
    warnings.push('Tesseract가 없어요. 설치한 뒤 PDF를 다시 수집하면 OCR을 시도해요.');
  }
  if (x.units.length === 0) {
    throw new Error(['PDF에서 글자를 하나도 못 뽑았어요.', ...warnings].join(' '));
  }
  const firstHeading = x.units.find((u) => u.page === 1 && u.role === 'heading')?.text;
  const title = (x.title || x.layoutTitle || firstHeading || basename(input, '.pdf'))
    .trim()
    .slice(0, 200);
  const slug = opts.slug ?? slugFromMeta(shortHash(url), title);
  if (!isValidSlug(slug)) throw new Error(`slug가 올바르지 않아요: ${slug}`);
  const store = new DigestStore(opts.repoRoot);
  const dir = store.dir(slug);
  mkdirSync(join(dir, 'cache'), { recursive: true });
  replaceAssets(out, dir, ['pages', 'figures', 'tables']);
  cpSync(pdfPath, join(dir, 'cache', 'source.pdf'));

  const loose = x.tables.filter((t) => t.grid === 'loose').map((t) => t.id);
  if (loose.length > 0) {
    warnings.push(
      `칸 경계를 못 믿을 표: ${loose.join(', ')}. 뷰어가 원문에서 잘라낸 그림을 앞에 둬요`,
    );
  }
  const noCrop = x.figures.filter((f) => !f.image).map((f) => f.id);
  if (noCrop.length > 0) warnings.push(`그림 자리를 못 찾은 그림: ${noCrop.join(', ')}`);

  const saved = saveAll(
    store,
    {
      slug,
      meta: {
        source: 'pdf',
        url,
        title,
        durationSec: 0,
        lang: guessLang(x.units.map((u) => u.text)),
        captionSource: 'text',
      },
      segments: x.units.map((u) => ({
        i: u.i,
        startSec: 0,
        text: u.text,
        page: u.page,
        role: u.role,
        ...(u.ref ? { ref: u.ref } : {}),
        rects: u.rects,
      })),
    },
    {
      schemaVersion: LENS_SOURCE_SCHEMA_VERSION,
      slug,
      kind: 'pdf',
      pages: x.pages,
      tables: x.tables,
      figures: x.figures,
    },
  );
  return {
    slug,
    kind: 'pdf',
    title,
    transcriptPath: saved.transcriptPath,
    sourcePath: saved.sourcePath,
    units: saved.transcript.segments.length,
    pages: saved.source.pages.length,
    tables: saved.source.tables.map((t) => ({ id: t.id, grid: t.grid })),
    figures: saved.source.figures.map((f) => ({ id: f.id, cropped: Boolean(f.image) })),
    warnings,
    ...(saved.staleDigest ? { staleDigest: saved.staleDigest } : {}),
  };
}

interface WebExtract {
  title: string;
  author: string;
  date: string;
  site: string;
  lang: string;
  units: Array<{
    i: number;
    role: 'para' | 'heading' | 'caption';
    ref?: string;
    text: string;
    /** trafilatura가 버린 링크 목록을 원문 HTML에서 되살린 문단 */
    rescued?: boolean;
  }>;
  tables: LensSource['tables'];
}

const isoDate = (s: string | undefined): string | undefined => {
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

async function ingestWeb(
  input: string,
  opts: LensIngestOptions,
  work: string,
): Promise<LensIngestResult> {
  const run = opts.run ?? runCommand;
  const remote = /^https?:\/\//i.test(input);
  if (opts.sourceUrl !== undefined && (remote || !/^https?:\/\//i.test(opts.sourceUrl))) {
    throw new Error('--url은 로컬 HTML 파일과 함께, http(s) 주소로만 줄 수 있어요');
  }
  const url = remote ? input : (opts.sourceUrl ?? pathToFileURL(resolve(input)).href);
  const htmlPath = join(work, 'page.html');
  if (remote) {
    const { contentType } = await download(url, htmlPath, opts.fetchImpl);
    if (/application\/pdf/i.test(contentType)) {
      throw new Error(`PDF를 돌려주는 주소예요. --kind pdf로 다시 돌려 주세요: ${input}`);
    }
  } else {
    if (!existsSync(resolve(input))) throw new Error(`파일이 없어요: ${input}`);
    cpSync(resolve(input), htmlPath);
  }
  const stdout = await runPython(
    run,
    opts.python ?? lensPython(),
    WEB_EXTRACT_PY,
    [htmlPath, /^https?:/i.test(url) ? url : ''],
    work,
    EXTRACT_TIMEOUT_MS,
  );
  const x = lastJsonLine<WebExtract>(stdout, '웹 글 추출');
  if (x.units.length === 0) {
    throw new Error(
      '본문을 못 찾았어요. 로그인이 필요한 페이지거나 스크립트로 그리는 페이지일 수 있어요.',
    );
  }
  const title = (x.title || x.units.find((u) => u.role === 'heading')?.text || hostOf(url) || 'web')
    .trim()
    .slice(0, 200);
  const slug = opts.slug ?? slugFromMeta(shortHash(url), title);
  if (!isValidSlug(slug)) throw new Error(`slug가 올바르지 않아요: ${slug}`);
  const store = new DigestStore(opts.repoRoot);
  mkdirSync(join(store.dir(slug), 'cache'), { recursive: true });
  cpSync(htmlPath, join(store.dir(slug), 'cache', 'page.html'));
  const rescued = x.units.filter((u) => u.rescued).length;
  const by = x.author || x.site || hostOf(url);
  const published = isoDate(x.date);
  const saved = saveAll(
    store,
    {
      slug,
      meta: {
        source: 'web',
        url,
        title,
        ...(by ? { channel: by } : {}),
        ...(published ? { publishedAt: published } : {}),
        durationSec: 0,
        lang: /^[a-z]{2}$/i.test(x.lang)
          ? x.lang.toLowerCase()
          : guessLang(x.units.map((u) => u.text)),
        captionSource: 'text',
      },
      segments: x.units.map((u) => ({
        i: u.i,
        startSec: 0,
        text: u.text,
        role: u.role,
        ...(u.ref ? { ref: u.ref } : {}),
      })),
    },
    { schemaVersion: LENS_SOURCE_SCHEMA_VERSION, slug, kind: 'web', tables: x.tables },
  );
  return {
    slug,
    kind: 'web',
    title,
    transcriptPath: saved.transcriptPath,
    sourcePath: saved.sourcePath,
    units: saved.transcript.segments.length,
    pages: 0,
    tables: saved.source.tables.map((t) => ({ id: t.id, grid: t.grid })),
    figures: [],
    warnings: rescued > 0 ? [`링크만으로 된 목록 ${rescued}개를 원문 HTML에서 되살렸어요`] : [],
    ...(saved.staleDigest ? { staleDigest: saved.staleDigest } : {}),
  };
}

interface WhisperOut {
  language: string;
  duration: number;
  segments: Array<{ start: number; end: number; text: string }>;
}

/** 받은 파일의 sha256이 박아 둔 값과 다르면 멈춘다 */
function assertSha256(file: string, expected: string, what: string): void {
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (got !== expected) {
    throw new Error(`${what} 파일의 해시가 맞지 않아 쓰지 않았어요(받은 값 ${got.slice(0, 12)})`);
  }
}

/**
 * 임시 이름으로 복사한 뒤 바꿔 단다. 복사가 끊기면 임시 파일을 지워서 모델 자리에는 끝까지 복사된 파일만 놓인다.
 * copy는 테스트에서 복사 도중 실패를 흉내 낼 때 바꿔 끼운다
 */
export function installModel(
  from: string,
  to: string,
  copy: (src: string, dest: string) => void = cpSync,
): void {
  mkdirSync(dirname(to), { recursive: true });
  const part = `${to}.part`;
  try {
    copy(from, part);
    renameSync(part, to);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/**
 * 화자 구분 모델이 없으면 받아 둔다. 받는 곳은 sherpa-onnx의 GitHub 릴리스다.
 * 받은 파일은 work에서 해시를 확인한 뒤에만 모델 폴더로 옮긴다. 이미 있는 모델은 다시 검사하지 않는다
 */
async function ensureDiarizeModels(
  run: RunCommand,
  fetchImpl: typeof fetch,
  work: string,
): Promise<{ segmentation: string; embedding: string }> {
  const dir = lensModelsDir();
  mkdirSync(dir, { recursive: true });
  const seg = DIARIZE_MODELS.segmentation;
  const emb = DIARIZE_MODELS.embedding;
  const segmentation = join(dir, seg.file);
  const embedding = join(dir, emb.file);
  const missing = [
    ...(existsSync(segmentation) ? [] : [seg.bytes]),
    ...(existsSync(embedding) ? [] : [emb.bytes]),
  ];
  if (missing.length > 0) {
    const mb = Math.round(missing.reduce((a, b) => a + b, 0) / 1024 / 1024);
    log(`화자 구분 모델을 처음 한 번 받아요(약 ${mb}MB, sherpa-onnx GitHub 릴리스): ${dir}`);
  }
  if (!existsSync(segmentation)) {
    const archive = join(work, 'segmentation.tar.bz2');
    await download(seg.archive, archive, fetchImpl);
    assertSha256(archive, seg.sha256, '구간 분할 모델');
    const unpacked = join(work, 'segmentation');
    mkdirSync(unpacked, { recursive: true });
    await run('tar', ['xjf', archive, '--no-same-owner', '-C', unpacked], {
      cwd: work,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });
    installModel(join(unpacked, seg.file), segmentation);
  }
  if (!existsSync(embedding)) {
    const fetched = join(work, 'embedding.onnx');
    await download(emb.url, fetched, fetchImpl);
    assertSha256(fetched, emb.sha256, '화자 임베딩 모델');
    installModel(fetched, embedding);
  }
  return { segmentation, embedding };
}

/** 같은 화자로 묶는 거리 기준. 낮추면 화자가 더 잘게 갈린다. sherpa-onnx 예제의 기본값이다 */
const DIARIZE_THRESHOLD = 0.5;

export const DEFAULT_PODCAST_MODEL = 'small';

/**
 * 팟캐스트는 오디오를 받아 faster-whisper로 받아쓰고 sherpa-onnx로 화자를 가른다. 화자 구분이 실패하면 시각만 출처로 쓴다.
 * pyannote는 Hugging Face 토큰과 torch를 따로 깔아야 해서 쓰지 않는다
 */
async function ingestPodcast(
  input: string,
  opts: LensIngestOptions,
  work: string,
): Promise<LensIngestResult> {
  const run = opts.run ?? runCommand;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const remote = /^https?:\/\//i.test(input);
  let audioUrl = input;
  let title = '';
  let show = '';
  let pubDate: string | undefined;
  // 오디오 확장자로 끝나는 주소는 바로 받고 나머지 주소는 피드로 읽는다
  const isAudioUrl = remote && AUDIO_EXTS.includes(extname(new URL(input).pathname).toLowerCase());
  const fromFeed = remote && !isAudioUrl;
  if (fromFeed) {
    const ep = pickEpisode(await fetchFeed(input, fetchImpl), opts.episode ?? 0);
    audioUrl = ep.audioUrl;
    title = ep.title;
    show = ep.show;
    pubDate = ep.pubDate;
  }
  const ext = audioExt(remote ? audioUrl : input);
  const audioPath = join(work, `audio${ext}`);
  // 피드가 적은 주소는 피드 주인이 고른 것이라 내부망으로 가는지 홉마다 보고 검사한 IP로만 받는다.
  // 사용자가 직접 넘긴 주소는 막지 않는다
  if (remote) {
    await download(
      audioUrl,
      audioPath,
      fetchImpl,
      fromFeed
        ? { lookup: opts.lookup ?? defaultLookup, pinnedFetch: opts.pinnedFetch ?? pinnedFetch }
        : {},
    );
  } else {
    if (!existsSync(resolve(input))) throw new Error(`파일이 없어요: ${input}`);
    cpSync(resolve(input), audioPath);
  }
  const model = opts.whisperModel ?? DEFAULT_PODCAST_MODEL;
  const stdout = await runPython(
    run,
    opts.python ?? lensPython(),
    PODCAST_WHISPER_PY,
    [audioPath, model, ''],
    work,
    // CPU로 돌리면 오디오 길이보다 오래 걸릴 수 있다. 멈춘 프로세스만 끊을 만큼 넉넉히 둔다
    3 * 60 * 60 * 1000,
  );
  const w = lastJsonLine<WhisperOut>(stdout, '받아쓰기');
  if (w.segments.length === 0)
    throw new Error('받아쓴 문장이 없어요. 말소리가 없는 오디오일 수 있어요.');
  // 화자 구분이 실패해도 받아쓴 문장은 살린다. 화자 없이 시각만 출처로 단다
  let speakers: Array<string | undefined> = [];
  let speakerNote: string;
  if (opts.speakers) {
    try {
      const models = await ensureDiarizeModels(run, fetchImpl, work);
      const out = await runPython(
        run,
        opts.python ?? lensPython(),
        DIARIZE_PY,
        [audioPath, models.segmentation, models.embedding, String(DIARIZE_THRESHOLD)],
        work,
        3 * 60 * 60 * 1000,
      );
      speakers = assignSpeakers(w.segments, lastJsonLine<SpeakerTurn[]>(out, '화자 구분'));
      const count = new Set(speakers.filter(Boolean)).size;
      speakerNote = `화자 ${count}명으로 갈랐어요(sherpa-onnx). 이름은 붙이지 않았어요`;
    } catch (e) {
      const reason = e instanceof Error ? e.message.split('\n')[0] : String(e);
      speakerNote = `화자 구분이 실패해 시각만 출처로 달았어요: ${reason}`;
    }
  } else {
    speakerNote = `화자 구분 없이 시각만 출처로 달았어요(faster-whisper ${model})`;
  }
  const name = title || basename(input).replace(/\.[^.]+$/, '');
  const slug = opts.slug ?? slugFromMeta(shortHash(audioUrl), name);
  if (!isValidSlug(slug)) throw new Error(`slug가 올바르지 않아요: ${slug}`);
  const store = new DigestStore(opts.repoRoot);
  const cacheDir = join(store.dir(slug), 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const kept = join(cacheDir, `audio${ext}`);
  cpSync(audioPath, kept);
  let prev = 0;
  const published = isoDate(pubDate);
  const saved = saveAll(
    store,
    {
      slug,
      meta: {
        source: 'podcast',
        url: remote ? input : pathToFileURL(resolve(input)).href,
        media: pathToFileURL(kept).href,
        title: name.slice(0, 200) || 'podcast',
        ...(show ? { channel: show } : {}),
        ...(published ? { publishedAt: published } : {}),
        durationSec: round2(w.duration),
        lang: w.language || 'und',
        captionSource: 'whisper',
      },
      segments: w.segments.map((s, i) => {
        // VAD로 잘린 조각이 앞 시각보다 이르게 나오는 일이 있어 앞 문장에 맞춘다
        prev = Math.max(prev, round2(s.start));
        const speaker = speakers[i];
        return { i, startSec: prev, text: s.text, ...(speaker ? { speaker } : {}) };
      }),
    },
    { schemaVersion: LENS_SOURCE_SCHEMA_VERSION, slug, kind: 'podcast' },
  );
  return {
    slug,
    kind: 'podcast',
    title: saved.transcript.meta.title,
    transcriptPath: saved.transcriptPath,
    sourcePath: saved.sourcePath,
    units: saved.transcript.segments.length,
    pages: 0,
    tables: [],
    figures: [],
    warnings: [speakerNote],
    ...(saved.staleDigest ? { staleDigest: saved.staleDigest } : {}),
  };
}

/**
 * 읽을거리 하나를 문단 단위 원문으로 받아 `.gestalt/digest/<slug>/`에 둔다.
 * transcript.json의 문장 자리에 문단이 들어가서 digest의 merge와 render, serve를 그대로 쓴다
 */
export async function ingestLens(
  input: string,
  opts: LensIngestOptions,
): Promise<LensIngestResult> {
  const detected = opts.kind ?? detectLensKind(input);
  if (detected === 'youtube') {
    throw new Error('유튜브 영상은 렌즈가 아니라 video-digest로 요약해요: gestalt digest ingest');
  }
  if (detected === null) {
    throw new Error(`자료 종류를 모르겠어요. --kind pdf|web|podcast로 알려 주세요: ${input}`);
  }
  // 외부 명령은 레포 밖 새 임시 폴더에서 돌린다. 파이썬이 cwd의 모듈을 먼저 읽지 않게 하려는 것이다
  const work = mkdtempSync(join(tmpdir(), 'gestalt-lens-'));
  try {
    if (detected === 'pdf') return await ingestPdf(input, opts, work);
    if (detected === 'web') return await ingestWeb(input, opts, work);
    return await ingestPodcast(input, opts, work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
