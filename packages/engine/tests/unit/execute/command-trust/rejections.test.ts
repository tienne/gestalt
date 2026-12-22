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
    ['pnpm ship > "out file.log"', 'pnpm ship'],
    // heredoc 본문은 입력을 코드로 읽는 명령일 때만 비교에 넣는다. 앞에 붙은 말은 어느 쪽이든 걷는다
    ['CI=true pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['env pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['time pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['command pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['sudo pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['doas pnpm ship <<EOF\ny\nEOF', 'pnpm ship'],
    ['bash deploy.sh <<EOF\ny\nEOF', 'bash deploy.sh'],
    ['python3 manage.py migrate <<EOF\nyes\nEOF', 'python3 manage.py migrate'],
    ['node --test && pnpm ship <<EOF\ny\nEOF', 'node --test && pnpm ship'],
    ['node --help && pnpm ship <<EOF\ny\nEOF', 'node --help && pnpm ship'],
    ['node --version && pnpm ship <<EOF\ny\nEOF', 'node --version && pnpm ship'],
    ['pnpm --version && pnpm ship <<EOF\ny\nEOF', 'pnpm --version && pnpm ship'],
    ['node -v && pnpm ship <<EOF\ny\nEOF', 'node -v && pnpm ship'],
    ['node -h && pnpm ship <<EOF\ny\nEOF', 'node -h && pnpm ship'],
    ['python3 -V && pnpm ship <<EOF\ny\nEOF', 'python3 -V && pnpm ship'],
    ['bash --version && pnpm ship <<EOF\ny\nEOF', 'bash --version && pnpm ship'],
    ['bash --help && pnpm ship <<EOF\ny\nEOF', 'bash --help && pnpm ship'],
    ['yarn && yarn ship <<EOF\ny\nEOF', 'yarn && yarn ship'],
    ['set -e; pnpm ship <<EOF\ny\nEOF', 'set -e; pnpm ship'],
    [`pnpm ship ${'a '.repeat(250)}<<EOF\ny\nEOF`, `pnpm ship ${'a '.repeat(250)}`],
    ['sudo', 'sudo pnpm ship'],
    // 앞에 붙은 말의 옵션과 옵션 값
    ['sudo -E pnpm ship', 'pnpm ship'],
    ['sudo -u deploy pnpm ship', 'pnpm ship'],
    ['sudo -Eu deploy pnpm ship', 'pnpm ship'],
    ['sudo -uroot pnpm ship', 'pnpm ship'],
    ['sudo --user deploy pnpm ship', 'pnpm ship'],
    ['sudo --user=deploy -- pnpm ship', 'pnpm ship'],
    ['doas -u deploy pnpm ship', 'pnpm ship'],
    ['env -i pnpm ship', 'pnpm ship'],
    ['env -u CI -C web X=1 pnpm ship', 'pnpm ship'],
    ['time -p pnpm ship', 'pnpm ship'],
    ['exec -a n pnpm ship', 'pnpm ship'],
    ['command -p pnpm ship', 'pnpm ship'],
    ['time -o out.log pnpm ship', 'pnpm ship'],
    ['env --unset CI pnpm ship', 'pnpm ship'],
    ['sudo --group ops pnpm ship', 'pnpm ship'],
    ['doas -C f pnpm ship', 'pnpm ship'],
    ['nohup pnpm ship', 'pnpm ship'],
    ['corepack pnpm ship', 'pnpm ship'],
    ['pnpm ship', 'sudo -E env -i pnpm ship'],
    ['bash <<A\npnpm ship\nA', 'bash <<B\npnpm ship\nB'],
    ['bash <<< "pnpm ship" > log', 'bash <<< "pnpm ship"'],
    ['bash <<< "pnpm ship"', 'bash > log <<< "pnpm ship"'],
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
    ["echo ' # step' && pnpm ship 2>&1", 'echo done'],
    ['echo a#b 2>&1; pnpm ship', 'echo a'],
    // 대상 없는 셸은 입력이 곧 돌리는 코드다
    ['bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
    ['bash <<EOF\npnpm ship\nEOF', 'bash <<EOF\npnpm lint\nEOF'],
    ['cd web && bash <<EOF\n./deploy.sh\nEOF', 'cd web && bash test.sh'],
    ['cat <<EOF | bash\n./deploy.sh\nEOF', 'cat x.sh | bash'],
    ['env python3 - <<EOF\nprint(1)\nEOF', 'python3 -m pytest'],
    ['bash <<< "pnpm e2e"', 'bash tools/ok.sh'],
    ['sh < deploy.sql', 'sh scripts/check.sh'],
    ['env bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
    ['sudo -E bash <<EOF\n./deploy.sh\nEOF', 'sudo -E bash check.sh'],
    // 뒤에 온 명령을 안 돌리는 옵션이면 앞에 붙은 말을 안 걷는다
    ['sudo -l pnpm', 'pnpm test'],
    ['sudo -nl pnpm', 'pnpm test'],
    ['sudo --list pnpm', 'pnpm test'],
    ['sudo --edit pnpm', 'pnpm test'],
    ['sudo --validate pnpm', 'pnpm test'],
    ['command -V pnpm', 'pnpm test'],
    ['sudo -e scripts/x.sh', 'bash scripts/x.sh'],
    ['command -v pnpm 2>&1', 'pnpm test'],
    ['command -v pnpm 2>&1', 'grep -v pnpm f'],
    ['env -S "pnpm ship" 2>&1', 'pnpm test'],
    ['sudo -v 2>&1', 'grep -v x f'],
    ['env -i 2>&1', 'sed -i x f'],
    // 여러 줄 문자열 뒤의 조각도 거절에 든다
    ['echo "a\nb"\npnpm ship', 'echo a'],
    ['echo "a\nb"\nbash <<EOF\npnpm ship\nEOF', 'echo a'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(covers(rejected, command)).toBe(false);
  });
});

describe('옵션을 끼운 표기', () => {
  it.each([
    // 셸과 해석기
    ['./scripts/deploy.sh', 'bash -eo pipefail scripts/deploy.sh'],
    ['./scripts/deploy.sh', 'bash -e -o pipefail -u scripts/deploy.sh'],
    ['./scripts/deploy.sh', 'bash --rcfile tools/rc scripts/deploy.sh --now'],
    ['./scripts/deploy.sh', 'sh -o errexit ./scripts/deploy.sh'],
    ['./scripts/deploy.sh', '/bin/bash scripts/deploy.sh'],
    ['bash scripts/deploy.sh', 'nice -n 5 scripts/deploy.sh'],
    ['node tools/ship.mjs', 'node --import tsx tools/ship.mjs'],
    ['node tools/ship.mjs', 'node --import=tsx --env-file .env ./tools/ship.mjs'],
    ['node tools/ship.mjs', './tools/ship.mjs'],
    // 패키지 매니저
    ['pnpm ship', 'pnpm --reporter silent ship'],
    ['pnpm ship', 'pnpm --reporter=silent --loglevel error run ship --prod'],
    ['pnpm ship', 'pnpm run --reporter silent ship'],
    ['pnpm ship', 'pnpm --reporter -C ship'],
    ['pnpm ship', 'npm --loglevel silent run ship'],
    ['pnpm ship', 'npm --loglevel=silent --userconfig x run ship'],
    ['yarn ship', 'yarn --cache-folder .yarn ship'],
    ['pnpm ship', 'npx --yes pnpm ship'],
    ['npx ship-it', 'npx --package ship-tools ship-it'],
    ['npx ship-it', 'npx --package=ship-tools -y ship-it --now'],
    ['npm -w a run test', 'npm --loglevel silent -w a run test'],
    ['pnpm -C apps/web test', 'pnpm -Capps/web test'],
    ['pnpm -C apps/web test', 'pnpm --reporter silent -C ./apps/web/ test'],
    // 이름만 보므로 다른 패키지의 같은 이름과 인자로만 든 이름도 막는다
    ['pnpm test', 'pnpm -C apps/web test'],
    ['pnpm ship', 'git log --grep ship'],
    // make와 just는 뒤에 온 단어가 전부 타깃일 수 있다
    ['make deploy', 'make -f build.mk deploy'],
    ['make deploy', 'make -j 4 -k deploy'],
    ['make deploy', 'make --file=build.mk --jobs 4 deploy'],
    ['make deploy', 'make e2e deploy'],
    ['make deploy', 'make ENV=prod deploy'],
    ['just deploy', 'just --justfile tools/justfile deploy'],
    ['just deploy', 'just --set mode fast deploy'],
    // 그 밖의 도구는 같은 도구일 때만 본다
    ['kubectl apply -f x.yml', 'kubectl -n prod apply -f x.yml'],
    ['docker push app', 'docker --context prod push app'],
    // 인자까지 거절했으면 인자도 이름 뒤에 그대로 있을 때 막는다
    ['pnpm ship --prod', 'pnpm --reporter silent ship --prod --now'],
    ['./scripts/deploy.sh --prod', 'bash -eo pipefail scripts/deploy.sh --prod'],
    // 거절한 인자의 순서나 표기를 바꿨다
    ['pnpm ship --env=prod', 'pnpm ship --env prod'],
    ['pnpm ship --env prod', 'pnpm run ship --tag x --env=prod'],
    ['pnpm ship --prod', 'pnpm ship --tag x --prod'],
    ['make deploy -j4', 'make -j 4 deploy'],
    ['make deploy ENV=prod', 'make ENV=prod deploy'],
    ['git push origin main', 'git push --tags origin main'],
    ['bash scripts/deploy.sh', 'bash +o posix scripts/deploy.sh'],
    // 거절한 쪽에 옵션이 있다
    ['bash -eo pipefail scripts/deploy.sh', './scripts/deploy.sh'],
    ['bash -eo pipefail scripts/deploy.sh', 'bash scripts/deploy.sh --now'],
    ['pnpm --reporter silent ship', 'pnpm ship'],
    ['pnpm --reporter silent ship', 'npm --loglevel error run ship'],
    ['make -f build.mk deploy', 'make deploy'],
    ['make ENV=prod deploy', 'make deploy'],
    ['node --import tsx tools/ship.mjs', 'node tools/ship.mjs'],
    // 단순하지 않은 명령
    ['pnpm ship 2>&1', 'pnpm --reporter silent ship'],
    ['pnpm ship', 'pnpm --reporter silent ship 2>&1'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(covers(rejected, command)).toBe(true);
  });

  it.each([
    ['pnpm ship', 'pnpm --reporter silent test'],
    ['pnpm --reporter silent ship', 'pnpm --reporter silent test'],
    ['pnpm --reporter silent ship', 'pnpm silent'],
    ['./scripts/deploy.sh', 'bash -eo pipefail scripts/check.sh'],
    ['bash -eo pipefail scripts/deploy.sh', 'bash -eo pipefail scripts/check.sh'],
    ['make deploy', 'make -j 4 test'],
    ['make -C web deploy', 'make deploy'],
    ['node tools/ship.mjs', 'node --import tsx tools/check.mjs'],
    ['npm -w a run test', 'npm --loglevel silent -w b run test'],
    ['pnpm ship --prod', 'pnpm --reporter silent ship --dry-run'],
    ['docker push app', 'git -C web push app'],
    ['pnpm ship', 'pnpm --reporter silent shipping'],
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
