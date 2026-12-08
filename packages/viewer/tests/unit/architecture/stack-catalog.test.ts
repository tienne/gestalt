import { describe, expect, it } from 'vitest';
import {
  EVIDENCED_LAYERS,
  MATCHER_KINDS,
  STACK_CATALOG,
  STACK_CATALOG_BY_ID,
  STACK_CATEGORIES,
} from '#viewer/architecture/stack-catalog.js';
import {
  goModuleMatches,
  matchStack,
  normalizePip,
  parseMatcher,
} from '#viewer/architecture/stack-match.js';

const HANGUL = /[가-힣]/;

describe('스택 카탈로그', () => {
  it('항목마다 이름과 역할, 고를 때, 대안, 매처가 다 차 있다', () => {
    const empty = STACK_CATALOG.flatMap((e) => [
      ...(e.name.trim() === '' ? [`${e.id}.name`] : []),
      ...(e.role.trim() === '' ? [`${e.id}.role`] : []),
      ...(e.when.trim() === '' ? [`${e.id}.when`] : []),
      ...(e.alternatives.length === 0 ? [`${e.id}.alternatives`] : []),
      ...(e.matchers.length === 0 ? [`${e.id}.matchers`] : []),
    ]);
    expect(empty).toEqual([]);
  });

  it('역할과 고를 때 문구는 한글이다', () => {
    const notKorean = STACK_CATALOG.filter((e) => !HANGUL.test(e.role) || !HANGUL.test(e.when));
    expect(notKorean.map((e) => e.id)).toEqual([]);
  });

  it('매처는 npm, pip, go, env, file 다섯 종류만 쓴다', () => {
    const bad = STACK_CATALOG.flatMap((e) =>
      e.matchers.filter((m) => parseMatcher(m) === undefined).map((m) => `${e.id}:${m}`),
    );
    expect(bad).toEqual([]);
    const kinds = new Set(
      STACK_CATALOG.flatMap((e) => e.matchers.map((m) => parseMatcher(m)!.kind)),
    );
    expect([...kinds].every((k) => (MATCHER_KINDS as readonly string[]).includes(k))).toBe(true);
  });

  it('id가 겹치지 않고 범주는 정의된 것만 쓴다', () => {
    expect(new Set(STACK_CATALOG.map((e) => e.id)).size).toBe(STACK_CATALOG.length);
    const missing = STACK_CATALOG.filter((e) => STACK_CATEGORIES[e.category] === undefined);
    expect(missing.map((e) => e.id)).toEqual([]);
  });

  it('대안은 카탈로그 안의 다른 항목만 가리킨다', () => {
    const dangling = STACK_CATALOG.flatMap((e) =>
      e.alternatives
        .filter((a) => a === e.id || !STACK_CATALOG_BY_ID.has(a))
        .map((a) => `${e.id}->${a}`),
    );
    expect(dangling).toEqual([]);
  });

  it('레이어 증거 매처는 그 항목의 매처 안에 있다', () => {
    const stray = STACK_CATALOG.flatMap((e) =>
      EVIDENCED_LAYERS.flatMap((layer) =>
        (e.layers?.[layer] ?? [])
          .filter((m) => !e.matchers.includes(m))
          .map((m) => `${e.id}.${layer}:${m}`),
      ),
    );
    expect(stray).toEqual([]);
  });
});

describe('매처', () => {
  it('종류를 모르거나 값이 비면 undefined다', () => {
    expect(parseMatcher('npm:react')).toEqual({ kind: 'npm', value: 'react' });
    expect(parseMatcher('gem:rails')).toBeUndefined();
    expect(parseMatcher('npm:')).toBeUndefined();
  });

  it('pip 이름은 대소문자와 밑줄, 점을 하나로 본다', () => {
    expect(normalizePip('Flask_SQLAlchemy')).toBe('flask-sqlalchemy');
    expect(normalizePip('zope.interface')).toBe('zope-interface');
    expect(normalizePip('a-_b')).toBe('a-b');
    expect(normalizePip('a__b')).toBe(normalizePip('a-b'));
  });

  it('go 모듈은 경로 마디 단위로만 맞춘다', () => {
    expect(goModuleMatches('github.com/gin-gonic/gin', 'github.com/gin-gonic/gin')).toBe(true);
    expect(goModuleMatches('github.com/gin-gonic/gin/render', 'github.com/gin-gonic/gin')).toBe(
      true,
    );
    expect(goModuleMatches('github.com/gin-gonic/ginx', 'github.com/gin-gonic/gin')).toBe(false);
  });

  it('신호마다 맞은 매처와 출처를 근거로 남긴다', () => {
    const matches = matchStack({
      npm: [
        { name: 'react', source: 'web/package.json' },
        { name: 'vitest', source: 'web/package.json', dev: true },
      ],
      pip: [{ name: 'Flask', source: 'api/requirements.txt' }],
      env: ['STRIPE_SECRET_KEY'],
      files: ['Dockerfile'],
    });
    const byId = new Map(matches.map((m) => [m.entry.id, m]));
    expect(byId.get('react')?.evidence[0]).toMatchObject({
      matcher: 'npm:react',
      source: 'web/package.json',
    });
    expect(byId.get('vitest')?.evidence[0]?.dev).toBe(true);
    expect(byId.get('flask')?.evidence[0]?.source).toBe('api/requirements.txt');
    expect(byId.has('stripe')).toBe(true);
    expect(byId.has('docker')).toBe(true);
    expect(byId.has('django')).toBe(false);
  });

  it('신호가 없으면 아무것도 안 맞는다', () => {
    expect(matchStack({})).toEqual([]);
  });
});
