import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { lintOnboarding } from '#viewer/onboarding/lint.js';
import { onboardingSchema } from '#viewer/onboarding/schema.js';
import { handleOnboardingPassthrough } from '../../../src/mcp/tools/onboarding-passthrough.js';
import type { OnboardingToolInput } from '../../../src/mcp/schemas.js';

type Json = Record<string, any>;

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function repo(): string {
  const d = resolve('.gestalt-test', `onboarding-pass-${randomUUID()}`);
  mkdirSync(join(d, '.gestalt'), { recursive: true });
  dirs.push(d);
  return d;
}
/** repoRoot 밖에 둘 폴더. 레포 표시(.git, .gestalt)가 없다 */
function outside(): string {
  const d = resolve('.gestalt-test', `onboarding-out-${randomUUID()}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}
const codes = (r: Json): string[] => r.errors.map((e: Json) => e.code);
const call = (root: string, input: Omit<OnboardingToolInput, 'repoRoot'>) =>
  handleOnboardingPassthrough({ ...input, repoRoot: root } as OnboardingToolInput, root) as Json;

const guideExample = (root: string): Json => call(root, { action: 'guide' }).example;

/** 세션이 Write로 쓰는 자리에 IR을 둔다 */
function writeStored(root: string, ir: Json): string {
  const dir = join(root, '.gestalt', 'onboarding', ir.slug);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'onboarding.json');
  writeFileSync(path, JSON.stringify(ir));
  return path;
}

describe('ges_onboarding', () => {
  it('guide는 그림 목록과 lint를 통과하는 예시를 준다', () => {
    const root = repo();
    const guide = call(root, { action: 'guide' });
    expect(guide.ok).toBe(true);
    expect(guide.featureStages).toEqual(['flow', 'example', 'why', 'more']);
    expect(guide.visuals.map((v: Json) => v.catalogId)).toContain('stepper');
    for (const v of guide.visuals) expect(v.name).not.toBe(v.catalogId);
    expect(lintOnboarding(onboardingSchema.parse(guide.example))).toEqual([]);
  });

  it('guide의 그림 예시는 전부 validate를 통과한다', () => {
    const root = repo();
    const guide = call(root, { action: 'guide' });
    for (const v of guide.visuals) {
      const ir = structuredClone(guide.example);
      ir.questions.why.visual = { catalogId: v.catalogId, data: v.example };
      writeStored(root, ir);
      const r = call(root, { action: 'validate', slug: ir.slug });
      expect({ id: v.catalogId, errors: r.errors }).toEqual({ id: v.catalogId, errors: [] });
    }
  });

  it('validate는 slug 저장본을 읽어 lint 결과를 돌려준다', () => {
    const root = repo();
    const ir = guideExample(root);
    ir.questions.why.evidence = ['missing'];
    writeStored(root, ir);
    const r = call(root, { action: 'validate', slug: ir.slug });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e: Json) => e.code)).toContain('EVIDENCE_REF_UNKNOWN');
  });

  it('스키마가 안 맞으면 경로를 붙여 돌려준다', () => {
    const root = repo();
    const ir = guideExample(root);
    delete ir.questions.what.head;
    writeStored(root, ir);
    const r = call(root, { action: 'validate', slug: ir.slug });
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: 'INVALID_ONBOARDING' });
    expect(r.errors.some((e: Json) => e.path.startsWith('questions.what.head'))).toBe(true);
  });

  it('slug도 irPath도 없으면 거절한다', () => {
    expect(call(repo(), { action: 'validate' }).errors[0].code).toBe('INVALID_SLUG');
  });

  it('slug와 IR의 slug가 다르면 거절한다', () => {
    const root = repo();
    const ir = guideExample(root);
    const irPath = join(root, 'ir.json');
    writeFileSync(irPath, JSON.stringify(ir));
    const r = call(root, { action: 'validate', slug: 'other', irPath });
    expect(r.errors[0].code).toBe('SLUG_MISMATCH');
  });

  it('render는 오류가 남아 있으면 아무것도 쓰지 않는다', () => {
    const root = repo();
    const ir = guideExample(root);
    delete ir.questions.what.visual;
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.errors[0].code).toBe('RENDER_BLOCKED');
    expect(r.lintErrors.map((e: Json) => e.code)).toContain('QUESTION_VISUAL_MISSING');
    expect(existsSync(join(root, '.gestalt', 'onboarding', ir.slug, 'index.html'))).toBe(false);
  });

  it('render는 .gestalt/onboarding/<slug>/index.html을 쓴다', () => {
    const root = repo();
    const ir = guideExample(root);
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.ok).toBe(true);
    expect(r.htmlPath).toBe(join(root, '.gestalt', 'onboarding', ir.slug, 'index.html'));
    expect(readFileSync(r.htmlPath, 'utf8')).toContain('data-tour-side="developer"');
    expect(r.htmlUrl).toBe(pathToFileURL(r.htmlPath).href);
    expect(r.reader).toBe('developer');
  });

  // Windows와 WSL은 주소 쿼리가 브라우저에 안 닿아서 IR의 reader가 처음 보이는 쪽을 정한다
  it('render 응답의 reader는 HTML에 박힌 기본 독자와 같다', () => {
    const root = repo();
    const ir = guideExample(root);
    ir.reader = 'nontech';
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.ok).toBe(true);
    expect(r.reader).toBe('nontech');
    expect(readFileSync(r.htmlPath, 'utf8')).toContain(
      'data-reader="nontech" data-tour-side="nontech"',
    );
  });

  it('htmlUrl은 공백과 #, ?, %, 한글이 든 경로도 뒤에 ?reader=를 붙여 열 수 있다', () => {
    const root = join(repo(), 'a b#c?d%e 온보딩');
    mkdirSync(join(root, '.gestalt'), { recursive: true });
    const ir = guideExample(root);
    writeStored(root, ir);
    const r = call(root, { action: 'render', slug: ir.slug });
    expect(r.ok).toBe(true);
    expect(r.htmlUrl).not.toMatch(/[?#\s]/);
    const opened = new URL(`${r.htmlUrl}?reader=nontech`);
    expect(opened.searchParams.get('reader')).toBe('nontech');
    expect(opened.hash).toBe('');
    opened.search = '';
    expect(fileURLToPath(opened)).toBe(r.htmlPath);
  });

  // windows 옵션은 Node 22.1부터 있다. 그 전 런타임에서는 이 경로를 POSIX로 읽어 버린다
  it.skipIf(!pathToFileURL('C:\\x', { windows: true }).href.startsWith('file:///C:'))(
    'htmlUrl을 만드는 pathToFileURL은 Windows 경로의 역슬래시와 드라이브 문자도 주소로 바꾼다',
    () => {
      const win = 'C:\\Users\\a b\\#c?d%e 온보딩\\.gestalt\\onboarding\\demo\\index.html';
      const href = pathToFileURL(win, { windows: true }).href;
      expect(href).toMatch(/^file:\/\/\/C:\/Users\/a%20b\/%23c%3Fd%25e%20/);
      const opened = new URL(`${href}?reader=nontech`);
      expect(opened.searchParams.get('reader')).toBe('nontech');
      opened.search = '';
      expect(fileURLToPath(opened, { windows: true })).toBe(win);
    },
  );

  it('irPath로 받은 IR은 저장소로 옮겨 다음엔 slug로 부를 수 있다', () => {
    const root = repo();
    const ir = guideExample(root);
    const irPath = join(root, 'elsewhere.json');
    writeFileSync(irPath, JSON.stringify(ir));
    const r = call(root, { action: 'render', irPath });
    expect(r.ok).toBe(true);
    expect(JSON.parse(readFileSync(r.jsonPath, 'utf8')).slug).toBe(ir.slug);
    expect(call(root, { action: 'render', slug: ir.slug }).ok).toBe(true);
  });

  it('repoRoot에 .git도 .gestalt도 없으면 거절한다', () => {
    const root = outside();
    expect(codes(call(root, { action: 'validate', slug: 'demo' }))).toEqual(['INVALID_REPO_ROOT']);
    expect(call(root, { action: 'guide' }).ok).toBe(true);
  });

  it('IR 파일이 없거나 폴더면 IR_NOT_FOUND다', () => {
    const root = repo();
    expect(codes(call(root, { action: 'validate', slug: 'nothing' }))).toEqual(['IR_NOT_FOUND']);
    mkdirSync(join(root, 'dir.json'));
    const r = call(root, { action: 'validate', irPath: 'dir.json' });
    expect(codes(r)).toEqual(['IR_NOT_FOUND']);
    expect(r.errors[0].message).not.toContain(root);
  });

  it('5MB를 넘는 IR은 읽지 않는다', () => {
    const root = repo();
    writeFileSync(join(root, 'big.json'), ' '.repeat(5 * 1024 * 1024 + 1));
    expect(codes(call(root, { action: 'validate', irPath: 'big.json' }))).toEqual(['IR_TOO_LARGE']);
  });

  it('JSON이 아니면 파일 내용을 메시지에 싣지 않는다', () => {
    const root = repo();
    writeFileSync(join(root, 'bad.json'), 'SECRET_TOKEN=abc');
    const r = call(root, { action: 'validate', irPath: 'bad.json' });
    expect(codes(r)).toEqual(['IR_NOT_JSON']);
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });

  it('irPath가 repoRoot 밖이면 읽지 않는다', () => {
    const root = repo();
    const out = outside();
    const ir = guideExample(root);
    writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
    for (const irPath of [join(out, 'ir.json'), `../${out.split('/').pop()}/ir.json`]) {
      const r = call(root, { action: 'validate', irPath });
      expect(codes(r)).toEqual(['IR_PATH_OUTSIDE']);
      expect(JSON.stringify(r)).not.toContain(out);
    }
  });

  it('repoRoot 안의 심볼릭 링크가 밖을 가리켜도 읽지 않는다', () => {
    const root = repo();
    const out = outside();
    writeFileSync(join(out, 'ir.json'), JSON.stringify(guideExample(root)));
    symlinkSync(join(out, 'ir.json'), join(root, 'link.json'));
    expect(codes(call(root, { action: 'validate', irPath: 'link.json' }))).toEqual([
      'IR_PATH_OUTSIDE',
    ]);
  });

  it('저장 폴더 .gestalt가 밖을 가리키는 링크면 render가 쓰지 않는다', () => {
    const root = repo();
    const out = outside();
    rmSync(join(root, '.gestalt'), { recursive: true });
    mkdirSync(join(root, '.git'));
    symlinkSync(out, join(root, '.gestalt'));
    writeFileSync(join(root, 'ir.json'), JSON.stringify(guideExample(root)));
    const r = call(root, { action: 'render', irPath: 'ir.json' });
    expect(codes(r)).toEqual(['UNSAFE_PATH']);
    expect(existsSync(join(out, 'onboarding'))).toBe(false);
  });

  it('render는 스키마가 걸러낸 IR을 저장한다', () => {
    const root = repo();
    const ir = { ...guideExample(root), extra: 'dropped' };
    writeFileSync(join(root, 'ir.json'), JSON.stringify(ir));
    const r = call(root, { action: 'render', irPath: 'ir.json' });
    expect(r.ok).toBe(true);
    expect(JSON.parse(readFileSync(r.jsonPath, 'utf8'))).not.toHaveProperty('extra');
  });
});

// reason → code와 문구 표가 계약 그대로 나오는지 onboarding 도구 단위에서 본다
describe('ges_onboarding IR 읽기 실패 문구', () => {
  const validate = (root: string, irPath: string): Json =>
    call(root, { action: 'validate', irPath });

  it('폴더면 넘긴 경로를 적어 IR_NOT_FOUND다', () => {
    const root = repo();
    mkdirSync(join(root, 'dir.json'));
    expect(validate(root, 'dir.json').errors).toEqual([
      { code: 'IR_NOT_FOUND', message: 'onboarding.json이 없다: dir.json' },
    ]);
  });

  it('5MB를 넘으면 IR_TOO_LARGE다', () => {
    const root = repo();
    writeFileSync(join(root, 'big.json'), ' '.repeat(5 * 1024 * 1024 + 1));
    expect(validate(root, 'big.json').errors).toEqual([
      { code: 'IR_TOO_LARGE', message: 'onboarding.json이 5MB를 넘는다' },
    ]);
  });

  it('JSON이 아니면 파서 메시지 없이 IR_NOT_JSON이다', () => {
    const root = repo();
    writeFileSync(join(root, 'bad.json'), 'nope');
    expect(validate(root, 'bad.json').errors).toEqual([
      { code: 'IR_NOT_JSON', message: 'onboarding.json이 JSON 형식이 아니다' },
    ]);
  });

  it.skipIf(process.getuid?.() === 0)('읽기 권한이 없으면 IR_UNREADABLE이다', () => {
    const root = repo();
    const file = join(root, 'locked.json');
    writeFileSync(file, '{}');
    chmodSync(file, 0o000);
    try {
      expect(validate(root, 'locked.json').errors).toEqual([
        { code: 'IR_UNREADABLE', message: 'onboarding.json을 읽지 못했다: locked.json' },
      ]);
    } finally {
      chmodSync(file, 0o644);
    }
  });
});
