import { describe, expect, it } from 'vitest';
import { isSameCommand, rejectionCovers } from '#engine/execute/command-trust/rejections.js';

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
    expect(rejectionCovers(rejected, command)).toBe(true);
  });

  it.each([
    ['pnpm ship 2>&1', 'pnpm test'],
    ['pnpm ship 2>&1', 'pnpm shipping'],
    ['echo " # step" && pnpm ship 2>&1', 'echo done'],
    ["echo ' # step' && pnpm ship 2>&1", 'echo done'],
    ['echo a#b 2>&1; pnpm ship', 'echo a'],
    // 대상 없는 셸은 입력이 곧 돌리는 코드다
    ['bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
    ['bash <<EOF\npnpm ship\nEOF', 'bash <<EOF\npnpm lint\nEOF'],
    ['cd web && bash <<EOF\n./deploy.sh\nEOF', 'cd web && bash test.sh'],
    ['bash <<< "pnpm e2e"', 'bash tools/ok.sh'],
    ['sh < deploy.sql', 'sh scripts/check.sh'],
    ['env bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
    ['sudo -E bash <<EOF\n./deploy.sh\nEOF', 'sudo -E bash check.sh'],
    ['env -S "pnpm ship" 2>&1', 'pnpm test'],
    ['sudo -v 2>&1', 'grep -v x f'],
    ['env -i 2>&1', 'sed -i x f'],
    // 여러 줄 문자열 뒤의 조각도 거절에 든다
    ['echo "a\nb"\npnpm ship', 'echo a'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(false);
  });
});

describe('거절한 이름이 든 명령', () => {
  it.each([
    // 도구, 인자, 패키지가 달라도 이름이 같으면 막는다
    ['pnpm ship --prod 2>&1', 'pnpm ship'],
    ['pnpm -C apps/web test', 'pnpm test'],
    ['npm -w a run test', 'npm -w b run test'],
    ['yarn workspace a test', 'yarn workspace b test'],
    ['pnpm ship', 'node ship'],
    ['make -C web deploy', 'make deploy'],
    ['npm -w a run test', 'npm --loglevel silent -w b run test'],
    ['pnpm ship --prod', 'pnpm --reporter silent ship --dry-run'],
    ['docker push app', 'git -C web push app'],
    // 이어 붙인 명령은 조각 하나의 이름만 있어도 막는다
    ['pnpm test > a.log && git push', 'pnpm test'],
    ['pnpm test && git push', 'pnpm test'],
    ['git commit -m "fix #12" && git push 2>&1', 'git commit -m "fix typo"'],
    // `cat x.sh | bash`는 무엇을 돌리는지 몰라도 cat 이름이 같다
    ['cat <<EOF | bash\n./deploy.sh\nEOF', 'cat x.sh | bash'],
    // 옵션 값인지 대상인지 모르는 단어는 둘 다 이름으로 본다
    ['pnpm --reporter silent ship', 'pnpm --reporter silent test'],
    ['pnpm --reporter silent ship', 'pnpm silent'],
    // 표준 입력을 돌리는 셸이 섞이면 출력하는 글도 돌리는 명령일 수 있다
    ['echo "a\nb"\nbash <<EOF\npnpm ship\nEOF', 'echo a'],
    ['echo "pnpm ship" | sh', 'pnpm ship'],
    ['bash -s < tools/x.sh', './tools/x.sh'],
    // 옵션에 붙은 값도 본다
    ['pnpm ship', 'npx --call=ship'],
    ['python3 -m ship', 'python3 -mship'],
    ['make all', 'gcc -Wall main.c'],
    ['make deploy', 'make -j4 deploy'],
    // 순서와 도구 이름을 바꿔도 막는다
    ['make deploy', 'gmake e2e deploy'],
    ['gmake deploy', 'make e2e deploy'],
    ['make -C web deploy', 'gmake deploy -C web'],
    ['make -Csub clean', 'make clean'],
    ['make run', 'make -f build.mk run'],
    ['pnpm ship', 'pnpm test ship'],
    ['make deploy', 'echo deploy'],
    ['pnpm test', 'echo pnpm test'],
    ['docker push app', '/usr/bin/docker -l debug compose push app'],
    ['npx ship-it@latest', 'npx ship-it'],
    ['sudo reboot', 'reboot'],
    // npm은 스크립트 이름 뒤에서도 워크스페이스를 받는다
    ['npm -w @x/web run ship', 'npm run ship -w @x/web'],
    ['npm -w @x/web run ship', 'npm run ship --workspace=@x/web'],
    ['npm -w @x/web run ship', 'npm run ship --workspace @x/web'],
    ['npm -w @x/web run ship', 'npm run ship -w apps/web'],
    ['npm -w @x/web run ship', 'npm run ship --prefix apps/web'],
    ['npm -w @x/web run ship', 'npm run ship -sw @x/web'],
    ['npm -w @x/web run ship', 'npm run ship -ws'],
    ['npm run ship -w @x/web', 'npm run ship --workspace=@x/web'],
    ['npm run ship -w @x/web', 'npm run ship --workspace @x/web'],
    ['npm run ship -w @x/web', 'npm run ship -w apps/web'],
    ['npm run ship -w @x/web', 'npm run ship --prefix apps/web'],
    ['npm test', 'npm run test -w web'],
    ['pnpm --filter=a test', 'pnpm --filter=b test'],
    ['pnpm --filter @x/web test --ci', 'pnpm -C apps/web test'],
    ['pnpm -w ship', 'pnpm ship'],
    ['pnpm -C . ship', 'pnpm ship'],
    ['yarn workspace web ship', 'yarn --cwd web ship'],
    // 셸 옵션
    ['bash --directory=x scripts/deploy.sh', './scripts/deploy.sh'],
    ['bash -C scripts/deploy.sh', './scripts/deploy.sh'],
    ['bash --rcfile tools/rc scripts/deploy.sh', './scripts/deploy.sh'],
    // 다른 명령이 돌리는 명령
    ['bash -c "pnpm ship"', 'npm run ship'],
    ['npx cross-env X=1 pnpm ship', 'pnpm ship'],
    ['timeout 60 pnpm ship', 'pnpm ship'],
    ['find . -name x -exec ./tools/ship.sh {} +', 'bash tools/ship.sh'],
    ['trap "pnpm ship" EXIT; pnpm test', 'pnpm ship'],
    ['cd scripts && ./deploy.sh', 'bash scripts/deploy.sh'],
    ['bash scripts/deploy.sh', 'cd scripts && ./deploy.sh'],
    // 이름을 못 뽑으면 도구 이름을 쓴다
    ['node -e "1"', 'node tools/check.mjs'],
    ['pnpm run "$X"', 'pnpm test'],
    ['npx cross-env A=1 pnpm "$X"', 'pnpm test'],
    ['bash -c "$X"', 'bash tools/ok.sh'],
    ["pnpm $'\\x73hip'", 'pnpm ship'],
    ['make', 'make test'],
    ['sudo -v', 'sudo make test'],
    // 도구 이름도 모르면 모든 명령을 막는다
    ['$CMD', 'pnpm test'],
    ['pnpm ship && $CMD', 'pnpm test'],
    ['bash -c "$CMD"', 'pnpm test'],
    ['echo "$CMD" | sh', 'pnpm test'],
    ['env python3 - <<EOF\nprint(1)\nEOF', 'python3 -m pytest'],
    ['sudo -l pnpm', 'pnpm test'],
    ['sudo -nl pnpm', 'pnpm test'],
    ['sudo --list pnpm', 'pnpm test'],
    ['sudo --edit pnpm', 'pnpm test'],
    ['sudo --validate pnpm', 'pnpm test'],
    ['command -V pnpm', 'pnpm test'],
    ['sudo -e scripts/x.sh', 'bash scripts/x.sh'],
    ['command -v pnpm 2>&1', 'pnpm test'],
    ['command -v pnpm 2>&1', 'grep -v pnpm f'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('거절한 이름이 없는 명령', () => {
  it.each([
    // 거절한 명령의 인자와 옵션 값은 이름이 아니다
    ['bash -x scripts/deploy.sh prod', 'pnpm build --mode prod'],
    ['pnpm -s test --reporter dot', 'vitest run --reporter dot'],
    ['pnpm -s test --reporter dot', 'pnpm dot'],
    ['pnpm --silent -C web test ship', 'pnpm -C web ship'],
    ['pnpm --silent --filter=web test ship', 'pnpm --filter=web ship'],
    ['pnpm --silent run build docs', 'pnpm docs'],
    ['pnpm test e2e', 'pnpm e2e'],
    ['npm run ship -w @x/web', 'npm run test -w @x/web'],
    ['pnpm add yarn', 'yarn test'],
    // 이어 붙인 명령에서 자리만 옮기거나 출력만 하는 조각은 이름을 안 뽑는다
    ['cd web && pnpm ship', 'pnpm -C web test'],
    ['echo start && pnpm ship', 'pnpm start'],
    // 이름의 일부만 같다
    ['pnpm ship', 'pnpm ship:check'],
    ['pnpm ship', 'pnpm pre-ship'],
    ['make all', 'make --install'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(false);
  });

  it('도구를 겹겹이 부르는 긴 명령도 바로 비교한다', () => {
    const nested = `${'npx '.repeat(20_000)}ship`;
    const started = performance.now();
    expect(rejectionCovers(nested, 'pnpm ship')).toBe(true);
    expect(rejectionCovers('pnpm ship', nested)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

it('빈 줄을 출력하는 echo가 셸 파이프와 함께 있어도 다른 명령은 안 막는다', () => {
  const rejected = 'echo "" ; cat install.sh | sh';
  expect(rejectionCovers(rejected, 'bash install.sh')).toBe(true);
  expect(rejectionCovers(rejected, 'pnpm test')).toBe(false);
});

describe('아주 깊게 겹친 명령', () => {
  it.each([
    ['단순한 명령', `${'bash -c '.repeat(5000)}pnpm ship`],
    ['단순하지 않은 명령', `${'bash -c '.repeat(5000)}pnpm ship 2>&1`],
    ['따옴표로 겹친 명령', `${'bash -c "'.repeat(5000)}pnpm ship`],
  ])('%s은 끝까지 안 읽고 모든 명령을 막는다', (_label, nested) => {
    const started = performance.now();
    expect(rejectionCovers(nested, 'make test')).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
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
    // 그 밖의 도구
    ['kubectl apply -f x.yml', 'kubectl -n prod apply -f x.yml'],
    ['docker push app', 'docker --context prod push app'],
    // 인자까지 거절했다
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
    expect(rejectionCovers(rejected, command)).toBe(true);
  });

  it.each([
    ['pnpm ship', 'pnpm --reporter silent test'],
    ['./scripts/deploy.sh', 'bash -eo pipefail scripts/check.sh'],
    ['bash -eo pipefail scripts/deploy.sh', 'bash -eo pipefail scripts/check.sh'],
    ['make deploy', 'make -j 4 test'],
    ['node tools/ship.mjs', 'node --import tsx tools/check.mjs'],
    ['pnpm ship', 'pnpm --reporter silent shipping'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(false);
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
