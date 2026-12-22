import { describe, expect, it } from 'vitest';
import { isSameCommand, rejectionCovers } from '#engine/execute/command-trust/rejections.js';

const covers = (rejected: string, command: string) => rejectionCovers(rejected, command, []);

describe('rejectionCovers', () => {
  it.each([
    // 부르는 꼴
    ['pnpm ship', 'npm run ship'],
    ['pnpm ship', 'pnpm -s ship'],
    ['pnpm ship', 'pnpm --silent run ship --prod'],
    ['pnpm ship', 'npm --prefix . run ship'],
    ['pnpm ship', '/usr/local/bin/pnpm ship'],
    ['pnpm ship', 'X=1 command pnpm ship'],
    ['npm run ship -- --prod', 'pnpm ship --prod'],
    ['pnpm -C apps/web ship', 'pnpm --dir=apps/web run ship'],
    ['./scripts/ship.sh', 'bash -e scripts/ship.sh'],
    ['./ship.sh', 'sh ship.sh'],
    ['npm -w a run test', 'npm --workspace=a test'],
    ['yarn workspace a test', 'yarn workspace a run test'],
    // 거절한 쪽이 단순하지 않은 명령
    ['pnpm ship 2>&1', 'pnpm ship'],
    ['pnpm ship 2>&1', 'pnpm run ship'],
    ['pnpm ship 2>&1', 'pnpm ship --prod'],
    ['pnpm ship > out.log && pnpm test', 'pnpm ship && pnpm test'],
    ['pnpm test tests/*.ts', "pnpm test 'tests/*.ts'"],
    ["pnpm sh''ip 2>&1", 'pnpm ship'],
    ['pnpm sh\\\nip', 'pnpm ship'],
    ['pnpm sh\\ip', 'pnpm ship'],
    ['./scripts/ship.sh 2>&1', 'bash scripts/ship.sh'],
    ['pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['pnpm ship > out-$(date +%F).log', 'pnpm ship'],
    ['pnpm ship > $(basename $(pwd)).log', 'pnpm ship'],
    ['pnpm ship > `date`.log', 'pnpm ship'],
    ['pnpm ship 2> >(tee err.log)', 'pnpm ship'],
    [
      'pnpm vitest -t "a > b" --project "unit" --bail 2>&1',
      'pnpm vitest -t "a > b" --project unit --bail',
    ],
    ['pnpm ship # later', 'pnpm ship'],
    ['bash <<EOF\npnpm ship\nEOF', 'bash  <<EOF\npnpm ship\nEOF'],
    // 부르는 쪽이 단순하지 않은 명령
    ['pnpm ship -m "a b"', 'pnpm ship -m "a b" 2>&1'],
    ["pnpm ship -k 'a or b'", "pnpm ship -k 'a or b' > out.log"],
    ['pnpm ship "x;y"', 'pnpm ship "x;y" 2>&1'],
    ['pnpm ship "(z)"', 'pnpm ship "(z)" 2>&1'],
    ['pnpm ship', '(pnpm ship)'],
    ['pnpm ship', 'pnpm test\npnpm ship'],
    ['pnpm ship', 'pnpm >x ship'],
    ['pnpm "ship" 2>&1', 'pnpm ship 2>&1'],
    ['pnpm ship', "pnpm $'ship' 2>&1"],
    // 리다이렉트가 가리키는 자리에 숨긴 명령
    ['pnpm ship', 'echo x > $(pnpm ship)'],
    ['pnpm ship', 'bash <<< "pnpm ship"'],
    // 따옴표 안의 #를 주석으로 잘못 읽으면 뒤에 오는 명령이 비교에서 빠진다
    ['pnpm ship', 'echo "a #" $X; pnpm ship'],
    ['pnpm ship', "echo $'it\\'s #'; pnpm ship"],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(covers(rejected, command)).toBe(true);
  });

  it.each([
    ['pnpm ship 2>&1', 'pnpm test'],
    ['pnpm ship 2>&1', 'pnpm shipping'],
    ['pnpm ship --prod 2>&1', 'pnpm ship'],
    ['pnpm test > a.log && git push', 'pnpm test'],
    ['pnpm test && git push', 'pnpm test'],
    ['pnpm -C apps/web test', 'pnpm test'],
    ['npm -w a run test', 'npm -w b run test'],
    ['yarn workspace a test', 'yarn workspace b test'],
    ['pnpm ship', 'node ship'],
    ['echo " # step" && pnpm ship 2>&1', 'echo done'],
    ['git commit -m "fix #12" && git push 2>&1', 'git commit -m "fix typo"'],
    ['bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(covers(rejected, command)).toBe(false);
  });
});

describe('isSameCommand', () => {
  it('따옴표와 공백만 다르면 같고 구분자나 단어가 다르면 다르다', () => {
    expect(isSameCommand('pnpm  ship', "pnpm 'ship'")).toBe(true);
    expect(isSameCommand('a && b', 'a || b')).toBe(false);
    expect(isSameCommand('a "b c"', 'a b c')).toBe(false);
  });

  it('단순하지 않은 명령은 공백만 달라도 다른 명령이다', () => {
    expect(isSameCommand('node a.mjs > out', 'node a.mjs > out')).toBe(true);
    expect(isSameCommand('node a.mjs  > out', 'node a.mjs > out')).toBe(false);
  });
});
