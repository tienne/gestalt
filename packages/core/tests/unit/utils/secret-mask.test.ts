// 비밀값처럼 생긴 테스트 값은 시크릿 스캐너에 안 걸리게 소스에 그대로 쓰지 않고 실행할 때 조각을 이어 만든다
import { describe, expect, it } from 'vitest';
import { SECRET_MASK, maskSecrets, maskSecretsKeepLines } from '#core/utils/secret-mask.js';

const join = (...parts: string[]): string => parts.join('');
const PW = join('Sup3r', 'S3cret', '92');
const FALLBACK = join('hunter2', 'hunter2');
const BASIC = Buffer.from(join('adm', 'in:', 'pw9x')).toString('base64');
const BEARER = join('q8Zr', 'T4mW', 'p2Lx', 'K7vN');

const masks = (text: string, secret: string) => {
  const r = maskSecrets(text);
  expect(r.masked).toBeGreaterThan(0);
  expect(r.text).not.toContain(secret);
  expect(r.text).toContain(SECRET_MASK);
};
const keeps = (text: string) => expect(maskSecrets(text)).toEqual({ text, masked: 0 });

describe('maskSecrets 이어 붙인 대문자 이름', () => {
  it.each([
    `PGPASSWORD=${PW} psql -h x`,
    `MYSQLPASSWORD=${PW}`,
    `REDISPASSWORD: ${PW}`,
    `DBPWD="${PW}"`,
    `GHTOKEN=${PW}`,
    `SECRET_KEY_BASE=${PW}`,
  ])('가린다: %s', (text) => masks(text, PW));

  it.each([
    `bypassword=${PW}`,
    `Mypassword=${PW}`,
    'PGPASSWORD=$DB_PW psql',
    'PGPASSWORD=changeme',
  ])('안 가린다: %s', keeps);
});

describe('maskSecrets 폴백 리터럴', () => {
  it.each([
    `DB_PASSWORD = os.environ["X"] or "${FALLBACK}"`,
    `password = os.getenv("DB_PASSWORD", "${FALLBACK}")`,
    `const pw = process.env.DB_PASSWORD || "${FALLBACK}";`,
    `const token = config.apiToken ?? '${FALLBACK}';`,
    `dsn = environ.get("SENTRY_DSN", "${FALLBACK}")`,
  ])('가린다: %s', (text) => masks(text, FALLBACK));

  it.each([
    'const name = process.env.USER_NAME || "anonymous-user";',
    'host = os.getenv("DB_HOST", "localhost.internal")',
    'password = os.getenv("DB_PASSWORD", "your-password")',
    'const pw = process.env.DB_PASSWORD || "changeme";',
  ])('안 가린다: %s', keeps);
});

describe('maskSecrets Authorization 헤더와 명령행', () => {
  it.each([
    [`Authorization: Basic ${BASIC}`, BASIC],
    [`curl -H "Authorization: Bearer ${BEARER}" https://x`, BEARER],
    [`{"Authorization": "Bearer ${BEARER}"}`, BEARER],
    [`curl -s -u admin:${PW} https://x`, PW],
    [`curl --user admin:${PW} https://x`, PW],
    [`curl -uadmin:${PW} https://x`, PW],
    [`curl --user=admin:${PW} https://x`, PW],
    [`curl -sSu admin:${PW} https://x`, PW],
    [`curl -Lu admin:${PW} https://x`, PW],
    [`curl https://x \\\n  -u admin:${PW}`, PW],
    [`curl https://x \\\r\n  -u admin:${PW}`, PW],
    [`curl -sSu \\\n  admin:${PW} https://x`, PW],
    [`curl --user \\\n  admin:${PW} https://x`, PW],
    [`curl -u \\\r\n  admin:${PW} https://x`, PW],
    [`curl -ksSLfu admin:${PW} https://x`, PW],
    [
      `curl https://x \\\n${`  -H "X-Long: ${'a'.repeat(110)}" \\\n`.repeat(6)}  -u admin:${PW}`,
      PW,
    ],
    [`mysql -h db -u root -p${PW} app`, PW],
    [`mysqldump -p${PW} app`, PW],
  ])('가린다: %s', (text, secret) => masks(text, secret));

  it.each([
    'docker run -u 1000:1000 image',
    'Authorization: Bearer <token>',
    'Authorization: Bearer YOUR_TOKEN_HERE',
    'curl -u admin:$PASSWORD https://x',
    'mysql -h db -u root -p app',
    'mysql -u root -p$MYSQL_PWD app',
    'grep -p pattern file',
    'curl --user-agent foo:bar https://x',
    'curl --user-agent=foo:bar https://x',
    'curl -o out:file https://x',
    'curl https://x\n  docker run -u 1000:1000',
  ])('안 가린다: %s', keeps);
});

describe('maskSecrets 긴 한 줄', () => {
  // 줄바꿈 없는 압축 번들에서 폴백 리터럴이 일치할 때마다 줄 앞까지 거슬러 훑으면 제곱 시간이 된다
  it('400KB 한 줄을 1초 안에 끝낸다', { timeout: 30_000 }, () => {
    const text = 'a || "abcdefg" '.repeat(Math.ceil(400_000 / 15));
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      maskSecrets(text);
      best = Math.min(best, performance.now() - t);
    }
    expect(best).toBeLessThan(1000);
  });

  // curl 뒤 옵션 묶음이나 줄 이음이 줄줄이 붙어도 CURL_USER가 되짚기로 느려지면 안 된다
  it.each([
    ['옵션 묶음', 'curl -abcdefghij '],
    ['줄 이음', 'curl x \\\n'],
    ['u 연속', 'curl -uuuuuuuuuuu '],
    ['CRLF 줄 이음', 'curl x \\\r\n'],
  ])('%s 반복 400KB를 1초 안에 끝낸다', { timeout: 30_000 }, (_, unit) => {
    const text = unit.repeat(Math.ceil(400_000 / unit.length));
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      maskSecrets(text);
      best = Math.min(best, performance.now() - t);
    }
    expect(best).toBeLessThan(1000);
  });

  // 한 줄에 curl이 몰리면 curl마다 이은 줄 20개를 다시 훑는다. 입력 크기에 비례하지만 로컬에서도 2초쯤 걸려
  // CI 러너가 느린 걸 감안해 상한을 따로 넉넉히 둔다
  it('curl이 몰린 줄 이음 256KB를 10초 안에 끝낸다', { timeout: 60_000 }, () => {
    const unit = `${'curl '.repeat(90)}\\\n`;
    const text = unit.repeat(Math.ceil((256 * 1024) / unit.length));
    const t = performance.now();
    maskSecrets(text);
    expect(performance.now() - t).toBeLessThan(10_000);
  });

  it('21번째 이은 줄의 -u는 못 가린다 (한도)', () => {
    const lines = `  -H "X: y" \\\n`.repeat(21);
    expect(maskSecrets(`curl https://x \\\n${lines}  -u admin:${PW}`).text).toContain(PW);
    const within = `  -H "X: y" \\\n`.repeat(19);
    expect(maskSecrets(`curl https://x \\\n${within}  -u admin:${PW}`).text).not.toContain(PW);
  });
});

describe('maskSecretsKeepLines', () => {
  const BEGIN = join('-----BEGIN ', 'RSA PRIVATE', ' KEY-----');
  const END = join('-----END ', 'RSA PRIVATE', ' KEY-----');
  const BODY = join('MIIEow', 'IBAAKCAQEA', 'q9x');

  it('줄 수를 원문과 같게 두고 줄마다 가린다', () => {
    const text = ['const a = 1;', `PGPASSWORD=${PW}`, 'const b = 2;'].join('\n');
    const r = maskSecretsKeepLines(text);
    expect(r.masked).toBe(1);
    expect(r.text.split('\n')).toEqual([
      'const a = 1;',
      `PGPASSWORD=${SECRET_MASK}`,
      'const b = 2;',
    ]);
  });

  it('`\\`로 이은 줄은 묶어서 가리고 줄 수는 지킨다', () => {
    for (const eol of ['\n', '\r\n']) {
      const text = ['curl https://x \\', `  -u admin:${PW}`, 'echo done'].join(eol);
      const r = maskSecretsKeepLines(text);
      expect(r.masked, JSON.stringify(eol)).toBe(1);
      expect(r.text).not.toContain(PW);
      expect(r.text.split('\n')).toHaveLength(3);
    }
  });

  it('`\\`로만 끝나는 줄이 수십만 개여도 던지지 않고 줄 수를 지킨다', { timeout: 30_000 }, () => {
    const text = '\\\n'.repeat(200_000) + `curl -u admin:${PW}`;
    const r = maskSecretsKeepLines(text);
    expect(r.text).not.toContain(PW);
    expect(r.text.split('\n')).toHaveLength(200_001);
  });

  it('개인 키 블록은 줄마다 표식으로 바꾸고 뒤 줄은 그대로 둔다', () => {
    const text = ['a', BEGIN, BODY, BODY, END, 'b'].join('\n');
    const r = maskSecretsKeepLines(text);
    expect(r.masked).toBe(1);
    expect(r.text.split('\n')).toEqual([
      'a',
      SECRET_MASK,
      SECRET_MASK,
      SECRET_MASK,
      SECRET_MASK,
      'b',
    ]);
  });

  it('END가 없으면 글 끝까지 가린다', () => {
    const r = maskSecretsKeepLines(['a', BEGIN, BODY, 'tail'].join('\n'));
    expect(r.text.split('\n')).toEqual(['a', SECRET_MASK, SECRET_MASK, SECRET_MASK]);
  });

  it('비밀이 없으면 같은 글자를 돌려준다', () => {
    const text = 'line1\nline2\n';
    expect(maskSecretsKeepLines(text)).toEqual({ text, masked: 0 });
  });
});
