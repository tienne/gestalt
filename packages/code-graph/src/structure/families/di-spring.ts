import type { ExtractorContext } from '../extractor.js';
import { DEFAULT_EXCLUDE } from '../extractors/shared.js';
import { bracketBody, matchBracket, stringLiterals, stripCComments } from './parsers.js';
import {
  decapitalize,
  type DiDependency,
  diKind,
  type DiModel,
  emptyDi,
  genericParts,
  type Lifetime,
  splitParams,
  typeText,
} from './di-model.js';

/**
 * Spring 빈 그래프를 Java와 Kotlin 소스에서 읽는다. 컴포넌트 스캔 대상 애노테이션, `@Bean` 메서드,
 * Spring Data 리포지토리 인터페이스를 빈으로 보고 생성자(Lombok 생성자 포함), `@Autowired` 필드,
 * `@Bean` 메서드 파라미터를 의존으로 본다. 후보가 여럿이면 Spring처럼 `@Qualifier`,
 * `@Primary`, 파라미터 이름 순으로 고르고 그래도 여럿이면 unresolved로 남긴다
 */

const STEREOTYPES = new Set([
  'Component',
  'Service',
  'Repository',
  'Controller',
  'RestController',
  'Configuration',
]);
const SPRING_DATA_BASE =
  /^(?:Jpa|Crud|ListCrud|PagingAndSorting|ListPagingAndSorting|Mongo|Reactive\w*|R2dbc|Elasticsearch|Couchbase|Neo4j|Cassandra|Redis|Kotlin\w*)?Repository$/;
const OPTIONAL_WRAPPERS = new Set(['Optional', 'ObjectProvider', 'Provider', 'ObjectFactory']);
const COLLECTIONS = new Set(['List', 'Set', 'Collection', 'Iterable', 'MutableList', 'MutableSet']);
const SCOPE_ANNOTATIONS: Record<string, string> = {
  RequestScope: 'request',
  SessionScope: 'session',
  ApplicationScope: 'application',
};
const SPRING_LIFETIMES: Record<string, Lifetime> = {
  singleton: 'singleton',
  prototype: 'transient',
  request: 'scoped',
  session: 'scoped',
  application: 'scoped',
  websocket: 'scoped',
};

const ANNOTATION = String.raw`@[\w.]+(?:\s*\((?:[^()]|\([^()]*\))*\))?`;
const DECL = new RegExp(
  String.raw`((?:${ANNOTATION}\s*)*)((?:(?:public|private|protected|internal|abstract|final|open|data|sealed|static)\s+)*)(class|interface)\s+(\w+)(\s*<[^>{(]*>)?`,
  'g',
);

interface JvmClass {
  name: string;
  file: string;
  kotlin: boolean;
  isInterface: boolean;
  annotations: string;
  supers: string[];
  primary?: string;
  body: string;
}

interface Bean {
  name: string;
  aliases: string[];
  type: string;
  impl: string;
  kind: 'class' | 'factory';
  primary: boolean;
  scope?: string;
  stereotype?: string;
  factory?: string;
  /** 의존 파라미터 원문과 주입 방식 */
  params: { text: string; injection: DiDependency['injection'] }[];
  owner: string;
  file: string;
}

const annotationsOf = (block: string) =>
  [...block.matchAll(new RegExp(ANNOTATION, 'g'))].map((m) => {
    const name = /^@([\w.]+)/.exec(m[0])![1]!.split('.').pop()!;
    const open = m[0].indexOf('(');
    return { name, args: open === -1 ? '' : bracketBody(m[0], open) };
  });

/** 중괄호 안쪽을 비워 클래스 몸통의 맨 위 선언만 남긴다 */
function topLevel(body: string): string {
  let out = '';
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    if (ch === '{') {
      const close = matchBracket(body, i);
      out += '{}';
      i = close === -1 ? body.length : close + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function readClasses(file: string, text: string): JvmClass[] {
  const kotlin = file.endsWith('.kt');
  const out: JvmClass[] = [];
  for (const m of text.matchAll(DECL)) {
    let p = m.index + m[0].length;
    let primary: string | undefined;
    const ctor =
      /^\s*(?:(?:private|internal|protected|public)?\s*(?:@\w+\s*)*constructor\s*)?\(/.exec(
        text.slice(p),
      );
    if (kotlin && ctor) {
      const open = p + ctor[0].length - 1;
      primary = bracketBody(text, open);
      const close = matchBracket(text, open);
      p = close === -1 ? text.length : close + 1;
    }
    const brace = text.indexOf('{', p);
    const lineEnd = text.indexOf('\n', p);
    const headerEnd =
      kotlin &&
      lineEnd !== -1 &&
      (brace === -1 || lineEnd < brace) &&
      !/[:,]\s*$/.test(text.slice(p, lineEnd))
        ? lineEnd
        : brace;
    const header = text.slice(p, headerEnd === -1 ? text.length : headerEnd);
    const body = headerEnd === brace && brace !== -1 ? bracketBody(text, brace) : '';
    out.push({
      name: m[4]!,
      file,
      kotlin,
      isInterface: m[3] === 'interface',
      annotations: m[1]!,
      supers: supersOf(header, kotlin),
      primary,
      body,
    });
  }
  return out;
}

function supersOf(header: string, kotlin: boolean): string[] {
  const parts: string[] = [];
  if (kotlin) {
    const colon = /^\s*:\s*([\s\S]*)$/.exec(header.replace(/\bwhere\b[\s\S]*$/, ''));
    if (colon) parts.push(...splitParams(colon[1]!));
  } else {
    const ext = /\bextends\s+([\s\S]+?)(?=\bimplements\b|$)/.exec(header);
    const impl = /\bimplements\s+([\s\S]+)$/.exec(header);
    if (ext) parts.push(...splitParams(ext[1]!));
    if (impl) parts.push(...splitParams(impl[1]!));
  }
  return parts.map(
    (s) => genericParts(typeText(s.replace(/\([\s\S]*\)$/, '').replace(/\bby\b[\s\S]*$/, ''))).base,
  );
}

/** `@Service("x")`, `@Bean(name = {"a", "b"})`에서 이름들 */
function namesIn(args: string): string[] {
  if (!args.trim()) return [];
  const labeled = /\b(?:value|name)\s*=\s*([\s\S]+)$/.exec(args);
  return stringLiterals(labeled ? labeled[1]! : args);
}

function scopeOf(annotations: { name: string; args: string }[]): string | undefined {
  for (const a of annotations) {
    if (SCOPE_ANNOTATIONS[a.name]) return SCOPE_ANNOTATIONS[a.name];
    if (a.name !== 'Scope') continue;
    const literal = stringLiterals(a.args)[0];
    if (literal) return literal;
    const constant = /SCOPE_(\w+)/.exec(a.args)?.[1];
    if (constant) return constant.toLowerCase();
  }
  return undefined;
}

/** 클래스 빈의 의존 파라미터. 명시 생성자, Lombok 생성자, `@Autowired` 필드 순 */
function classParams(c: JvmClass): Bean['params'] {
  const out: Bean['params'] = [];
  const top = topLevel(c.body);
  if (c.primary !== undefined) {
    for (const p of splitParams(c.primary)) out.push({ text: p, injection: 'constructor' });
  }
  const ctorRe = c.kotlin
    ? new RegExp(
        String.raw`((?:${ANNOTATION}\s*)*)(?:(?:public|private|protected|internal)\s+)?constructor\s*\(`,
        'g',
      )
    : new RegExp(
        String.raw`((?:${ANNOTATION}\s*)*)(?:(?:public|private|protected)\s+)?(?<![.\w])${c.name}\s*\(`,
        'g',
      );
  const ctors = [...top.matchAll(ctorRe)]
    .filter((m) => !/\bnew\s+$/.test(top.slice(Math.max(0, m.index - 4), m.index)))
    .map((m) => ({
      autowired: /@Autowired\b/.test(m[1]!),
      params: bracketBody(top, m.index + m[0].length - 1),
    }));
  // 생성자가 여럿이면 Spring처럼 @Autowired 붙은 것만 쓴다
  const single = ctors.length === 1 ? ctors[0] : ctors.find((x) => x.autowired);
  const chosen = c.primary === undefined ? single : undefined;
  if (chosen)
    for (const p of splitParams(chosen.params)) out.push({ text: p, injection: 'constructor' });
  const classAnns = annotationsOf(c.annotations).map((a) => a.name);
  const lombok =
    classAnns.includes('RequiredArgsConstructor') || classAnns.includes('AllArgsConstructor');
  if (!c.kotlin && ctors.length === 0 && lombok) {
    const allArgs = classAnns.includes('AllArgsConstructor');
    const fieldRe = new RegExp(
      String.raw`^[ \t]*((?:${ANNOTATION}\s*)*)((?:(?:private|protected|public|final|static|transient|volatile)\s+)*)([\w.<>,?\[\] ]+?)\s+(\w+)\s*(=[^;]*)?;`,
      'gm',
    );
    for (const m of top.matchAll(fieldRe)) {
      const mods = m[2]!;
      if (/\bstatic\b/.test(mods) || m[5]) continue;
      if (!allArgs && !/\bfinal\b/.test(mods) && !/@NonNull\b/.test(m[1]!)) continue;
      out.push({ text: `${m[1]} ${m[3]} ${m[4]}`, injection: 'constructor' });
    }
  }
  const autowiredField = c.kotlin
    ? new RegExp(
        String.raw`((?:${ANNOTATION}\s*)*@Autowired\b(?:\s*\([^)]*\))?(?:\s*${ANNOTATION})*)\s*(?:(?:private|protected|internal|public|lateinit)\s+)*var\s+(\w+)\s*:\s*([\w.<>,?\s]+?)(?=\s*(?:=|\n|$))`,
        'g',
      )
    : new RegExp(
        String.raw`((?:${ANNOTATION}\s*)*@Autowired\b(?:\s*\([^)]*\))?(?:\s*${ANNOTATION})*)\s*(?:(?:private|protected|public|final)\s+)*([\w.<>,?\[\]\s]+?)\s+(\w+)\s*;`,
        'g',
      );
  for (const m of top.matchAll(autowiredField)) {
    const text = c.kotlin ? `${m[1]} ${m[2]}: ${m[3]}` : `${m[1]} ${m[2]} ${m[3]}`;
    out.push({ text, injection: 'field' });
  }
  return out;
}

const BEAN_JAVA = new RegExp(
  String.raw`@Bean\b(\s*\((?:[^()]|\([^()]*\))*\))?((?:\s*${ANNOTATION})*)\s*(?:(?:public|protected|private|static|final)\s+)*(?:<[^>]*>\s*)?([\w.<>,?\[\]\s]+?)\s+(\w+)\s*\(`,
  'g',
);
const BEAN_KOTLIN = new RegExp(
  String.raw`@Bean\b(\s*\((?:[^()]|\([^()]*\))*\))?((?:\s*${ANNOTATION})*)\s*(?:(?:public|protected|private|internal|open|override)\s+)*fun\s+(\w+)\s*\(`,
  'g',
);

function beanMethods(c: JvmClass, known: Set<string>): Bean[] {
  const out: Bean[] = [];
  const re = c.kotlin ? BEAN_KOTLIN : BEAN_JAVA;
  for (const m of c.body.matchAll(re)) {
    const method = c.kotlin ? m[3]! : m[4]!;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(c.body, open);
    const params = bracketBody(c.body, open);
    const after = c.body.slice(close + 1);
    let returnType = c.kotlin ? '' : typeText(m[3]!);
    if (c.kotlin)
      returnType = typeText(/^\s*:\s*([\w.<>,?\s]+?)\s*(?:=|\{)/.exec(after)?.[1] ?? '');
    const bodyStart = /^[^{=]*([{=])/.exec(after);
    const bodyText =
      bodyStart?.[1] === '{'
        ? bracketBody(after, bodyStart.index + bodyStart[0].length - 1)
        : after.split('\n')[0]!;
    const created = [...bodyText.matchAll(/(?:\bnew\s+|(?:return|=)\s*)(\w+)\s*[(<]/g)]
      .map((x) => x[1]!)
      .find((n) => known.has(n));
    const anns = annotationsOf(`@Bean${m[1] ?? ''}${m[2] ?? ''}`);
    const names = namesIn(anns.find((a) => a.name === 'Bean')?.args ?? '');
    const type = genericParts(returnType).base || created || method;
    out.push({
      name: names[0] ?? method,
      aliases: names.slice(1),
      type,
      impl: created ?? type,
      kind: 'factory',
      primary: anns.some((a) => a.name === 'Primary'),
      scope: scopeOf(anns),
      factory: `${c.name}.${method}`,
      params: splitParams(params).map((text) => ({ text, injection: 'factory-method' as const })),
      owner: c.name,
      file: c.file,
    });
  }
  return out;
}

interface SpringParam {
  name: string;
  type: string;
  qualifier?: string;
  optional?: boolean;
  collection?: boolean;
}

export function springParam(text: string, kotlin: boolean): SpringParam | undefined {
  const anns = annotationsOf(text);
  if (anns.some((a) => a.name === 'Value')) return undefined;
  const rest = text.replace(new RegExp(ANNOTATION, 'g'), '').trim();
  const m = kotlin
    ? /^(?:(?:private|protected|internal|public|override|lateinit)\s+)*(?:val\s+|var\s+)?(\w+)\s*:\s*([^=]+?)\s*(?:=.*)?$/.exec(
        rest,
      )
    : /^(?:final\s+)?([\s\S]+?)\s+(\w+)$/.exec(rest);
  if (!m) return undefined;
  const name = kotlin ? m[1]! : m[2]!;
  const raw = typeText(kotlin ? m[2]! : m[1]!);
  let { base, args } = genericParts(raw);
  let optional =
    raw.endsWith('?') ||
    /\?$/.test((kotlin ? m[2]! : '').trim()) ||
    anns.some((a) => a.name === 'Nullable');
  if (anns.some((a) => a.name === 'Autowired' && /required\s*=\s*false/.test(a.args)))
    optional = true;
  let collection = false;
  if (OPTIONAL_WRAPPERS.has(base) && args[0]) {
    optional = true;
    ({ base, args } = genericParts(args[0]));
  }
  if (COLLECTIONS.has(base) && args[0]) {
    collection = true;
    base = genericParts(args[0]).base;
  } else if (/^(?:Mutable)?Map$/.test(base) && args[1]) {
    collection = true;
    base = genericParts(args[1]).base;
  }
  const qualifier = stringLiterals(anns.find((a) => a.name === 'Qualifier')?.args ?? '')[0];
  return {
    name,
    type: base.replace(/\?$/, ''),
    qualifier,
    optional: optional || undefined,
    collection: collection || undefined,
  };
}

function springDi(ctx: ExtractorContext): DiModel {
  const model = emptyDi();
  const classes = ctx.files.flatMap((f) =>
    readClasses(f, stripCComments(ctx.source.readFile(f) ?? '')),
  );
  const byName = new Map<string, JvmClass[]>();
  for (const c of classes) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
  const known = new Set(byName.keys());
  const beans: Bean[] = [];
  for (const c of classes) {
    const anns = annotationsOf(c.annotations);
    const stereotype = anns.find((a) => STEREOTYPES.has(a.name));
    if (stereotype && !c.isInterface) {
      beans.push({
        name: namesIn(stereotype.args)[0] ?? decapitalize(c.name),
        aliases: [],
        type: c.name,
        impl: c.name,
        kind: 'class',
        primary: anns.some((a) => a.name === 'Primary'),
        scope: scopeOf(anns),
        stereotype: stereotype.name,
        params: classParams(c),
        owner: c.name,
        file: c.file,
      });
      beans.push(...beanMethods(c, known));
    } else if (
      c.isInterface &&
      c.supers.some((s) => SPRING_DATA_BASE.test(s)) &&
      !anns.some((a) => a.name === 'NoRepositoryBean')
    ) {
      beans.push({
        name: decapitalize(c.name),
        aliases: [],
        type: c.name,
        impl: c.name,
        kind: 'factory',
        primary: false,
        factory: 'spring-data',
        params: [],
        owner: c.name,
        file: c.file,
      });
    }
  }

  const supertypes = (name: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(name)) return seen;
    seen.add(name);
    for (const c of byName.get(name) ?? []) for (const s of c.supers) supertypes(s, seen);
    return seen;
  };
  const assignable = new Map(
    beans.map((b) => [b, new Set([...supertypes(b.impl), ...supertypes(b.type)])]),
  );

  for (const bean of beans) {
    model.services.push({
      keys: [bean.name],
      name: bean.name,
      attrs: { type: bean.type, aliases: bean.aliases.length > 0 ? bean.aliases : undefined },
      file: bean.file,
    });
    model.registrations.push({
      keys: [bean.name],
      service: [bean.name],
      registrationKind: bean.kind,
      lifetime: SPRING_LIFETIMES[bean.scope ?? 'singleton'],
      scope: bean.scope ?? 'singleton',
      implementation: [bean.name],
      attrs: { primary: bean.primary || undefined, stereotype: bean.stereotype },
      file: bean.file,
    });
    const owner = byName.get(bean.owner)?.find((c) => c.file === bean.file);
    const deps: DiDependency[] = [];
    for (const p of bean.params) {
      const param = springParam(p.text, owner?.kotlin ?? false);
      if (!param) continue;
      let candidates = beans.filter((b) => assignable.get(b)!.has(param.type));
      if (param.qualifier) {
        const q = param.qualifier;
        candidates = candidates.filter((b) => b.name === q || b.aliases.includes(q));
      }
      if (candidates.length > 1 && !param.collection) {
        const primaries = candidates.filter((b) => b.primary);
        const named = candidates.filter((b) => b.name === param.name);
        if (primaries.length === 1) candidates = primaries;
        else if (named.length === 1) candidates = named;
      }
      const base = {
        injection: p.injection,
        parameter: param.name,
        requestedType: param.type,
        qualifier: param.qualifier,
        optional: param.optional,
        collection: param.collection,
      };
      if (candidates.length === 0) deps.push({ ...base, target: [param.type] });
      else if (candidates.length === 1 || param.collection) {
        for (const c of candidates) deps.push({ ...base, target: [c.name] });
      } else {
        model.unresolved.push({
          file: bean.file,
          call: `${bean.name}.${param.name}`,
          reason: `${param.type} 후보 빈이 여럿입니다: ${candidates.map((c) => c.name).join(', ')}`,
        });
      }
    }
    model.implementations.push({
      keys: [bean.name],
      name: bean.impl,
      type: bean.impl,
      factory: bean.factory,
      deps,
      file: bean.file,
    });
  }
  return model;
}

export const springDiExtractor = diKind({
  id: 'spring-di',
  description: 'Spring 빈과 생성자, 필드, @Bean 메서드가 받는 빈(Java와 Kotlin 정적 추정)',
  sources: ['**/*.java', '**/*.kt'],
  exclude: [...DEFAULT_EXCLUDE, '**/src/test/**', '**/target/**', '**/test/**'],
  version: 1,
  snapshotOption: 'snapshot',
  read: springDi,
});
