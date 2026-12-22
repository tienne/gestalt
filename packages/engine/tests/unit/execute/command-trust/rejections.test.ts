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
    // heredoc 본문과 앞에 붙은 말이 있어도 이름은 그대로 뽑는다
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
    ['bash <<< "pnpm e2e"', 'bash tools/ok.sh'],
    ['sh < deploy.sql', 'sh scripts/check.sh'],
    ['env bash <<EOF\npnpm ship\nEOF', 'bash scripts/x.sh'],
    ['sudo -E bash <<EOF\n./deploy.sh\nEOF', 'sudo -E bash check.sh'],
    ['env -S "pnpm ship" 2>&1', 'pnpm test'],
    ['sudo -v 2>&1', 'grep -v x f'],
    ['env -i 2>&1', 'sed -i x f'],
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

describe('이름을 못 고르면 더 막는 쪽', () => {
  // 옵션 값과 인자, 디렉토리, 출력하는 글도 이름으로 본다. 상관없는 명령까지 막히지만 그 명령을 승인하면 풀린다
  it.each([
    ['cd web && bash <<EOF\n./deploy.sh\nEOF', 'cd web && bash test.sh'],
    ['echo "a\nb"\npnpm ship', 'echo a'],
    ['bash -x scripts/deploy.sh prod', 'pnpm build --mode prod'],
    ['pnpm -s test --reporter dot', 'vitest run --reporter dot'],
    ['pnpm -s test --reporter dot', 'pnpm dot'],
    ['pnpm --silent -C web test ship', 'pnpm -C web ship'],
    ['pnpm --silent --filter=web test ship', 'pnpm --filter=web ship'],
    ['pnpm --silent run build docs', 'pnpm docs'],
    ['pnpm test e2e', 'pnpm e2e'],
    ['npm run ship -w @x/web', 'npm run test -w @x/web'],
    ['pnpm add yarn', 'yarn test'],
    ['cd web && pnpm ship', 'pnpm -C web test'],
    ['echo start && pnpm ship', 'pnpm start'],
    ['bash -eo pipefail scripts/deploy.sh', 'bash -eo pipefail scripts/check.sh'],
    ['CI=1 cd web && pnpm ship', 'pnpm -C web test'],
    ['CI=true pnpm ship', 'CI=true pnpm test'],
    ['rm -rf dist', 'rm -rf out'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('거절한 이름이 놓인 자리', () => {
  it.each([
    // 리다이렉트한 파일 이름은 `test`처럼 셸 명령과 같아도 이름이다
    ['pnpm ship > test', 'bash test'],
    // 다른 명령을 돌리는 명령의 뒤
    ['/usr/bin/time scripts/deploy.sh', 'bash scripts/deploy.sh'],
    ['su deploy -c scripts/deploy.sh', 'bash scripts/deploy.sh'],
    ['script /tmp/log scripts/deploy.sh', 'bash scripts/deploy.sh'],
    ['docker exec web scripts/deploy.sh', 'bash scripts/deploy.sh'],
    ['pnpm exec timeout 10m deploy.sh', 'bash deploy.sh'],
    ['find . -name x -exec deploy.sh ;', 'bash deploy.sh'],
    ['timeout 10m scripts/deploy.sh', './scripts/deploy.sh'],
    ['timeout 10m terraform apply', 'terraform apply'],
    ['timeout 10m deployctl up', 'deployctl up'],
    ['flock /tmp/l scripts/deploy.sh', 'bash scripts/deploy.sh'],
    ['npx --package ship-tools ship-it', 'pnpm ship-tools'],
    ['sudo -u deploy pnpm ship', 'make deploy'],
    ['yarn workspace web run ship', 'make ship'],
    // 옵션에 `=`로 붙은 값
    ["nodemon --exec='pnpm ship'", 'pnpm ship'],
    ["git rebase --exec='pnpm ship' main", 'pnpm ship'],
    ["npm exec web --call='pnpm ship'", 'pnpm ship'],
    ["npm exec --call='pnpm ship'", 'pnpm ship'],
    ["npx --call='pnpm ship'", 'pnpm ship'],
    ["fish --command='pnpm ship'", 'pnpm ship'],
    ["flock /tmp/l --command='pnpm ship'", 'pnpm ship'],
    ['docker run --entrypoint=scripts/deploy.sh img', 'bash scripts/deploy.sh'],
    ['docker my-x=ship', 'make ship'],
    ['pnpm ship,prod', 'pnpm ship'],
    ['kubectl deploy,svc', 'kubectl get svc'],
    // 짧은 옵션에 붙은 값
    ['python3 -mship', 'python -m ship'],
    ['python3 -m ship', 'python3 -Bmship'],
    ['python3 -mship', 'python -Bmship'],
    ['python3 -Bmship', 'python -m ship'],
    ['sudo -uship pnpm x', 'make ship'],
    // 해석기 옵션 뒤의 파일
    ['ruby -E UTF-8 deploy.rb', './deploy.rb'],
    ['ruby -rtime deploy.sh', 'bash scripts/deploy.sh'],
    ['perl -Mfeature deploy.pl', './deploy.pl'],
    ['node -Cdevelope tools/ship.mjs', 'tsx tools/ship.mjs'],
    ['python3 -Wignore ship.py', 'python ship.py'],
    ['python3 -Wignore -m ship', 'python -m ship'],
    ['python3 -m ship prod', 'make prod'],
    // 표준 입력으로 넣은 파일
    ['bash -s prod < scripts/deploy.sh', './scripts/deploy.sh'],
    ['python3 /dev/stdin < ship.py', 'python ship.py'],
    ['python3 < ship.py', 'python ship.py'],
    ['node -r dotenv/config < ship.js', 'tsx ship.js'],
    ['node < ./migrate.js', 'tsx migrate.js'],
    // 다른 명령이 넘겨주는 이름
    ['echo ship prod | xargs pnpm', 'npm run ship'],
    ['echo ship it | xargs -n1 pnpm', 'make ship'],
    ['echo ship | xargs pnpm', 'make ship'],
    ['echo ship | parallel pnpm', 'make ship'],
    ['echo ship | while read x; do pnpm $x; done', 'make ship'],
    ['xargs pnpm <<EOF\nship\nEOF', 'make ship'],
    ['pnpm $(echo ship)', 'make ship'],
    // 셸 문법
    ['pnpm ship>o{1,2}', 'make ship'],
    ['if true; then pnpm ship; fi', 'npm run ship'],
    ['(cd web; pnpm ship)', 'npm run ship'],
    ['pnpm -- ship prod', 'pnpm prod'],
    // 대상을 여러 개 받는 도구
    ['make e2e deploy', 'make deploy'],
    ['gmake e2e deploy', 'make deploy'],
    ['just e2e deploy', 'just deploy'],
    ['gradle build publish', 'gradle publish'],
    ['gradle deploy', 'gradle :app:deploy'],
    ['gradle :app:deploy', 'gradle deploy'],
    ['turbo run ship', 'pnpm turbo run web#ship'],
    ['pnpm ship', 'nx run web:ship'],
    ['nx run web:ship', 'pnpm ship'],
    ['mvn clean deploy', 'mvn deploy'],
    ['task build ship', 'task ship'],
    ['turbo run build ship', 'pnpm ship'],
    ['npx run-s build ship', 'pnpm ship'],
    ['npx run-p build ship', 'pnpm ship'],
    // `./gradlew`는 isTool이 도구로 안 봐서 이름으로 남고, 같은 도구를 부른 명령을 다 막는다
    ['./gradlew deploy', './gradlew lint'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('도구 이름이나 `run`과 같은 스크립트 이름', () => {
  it.each([
    ['pnpm run go build', 'npm run go'],
    ['npm run go build', 'pnpm go'],
    ['yarn run go build', 'pnpm go'],
    ['bun run go build', 'pnpm go'],
    ['pnpm go build', 'npm run go'],
    ['turbo run go build', 'pnpm go'],
    ['npx run-s build go', 'npm run go'],
    ['npx run-s build run', 'npm run run'],
    ['echo go build | xargs pnpm run', 'npm run go'],
    ['echo "go build" | xargs pnpm run', 'npm run go'],
    ['npm run run', 'pnpm run run'],
    ['pnpm compose', 'npm run compose'],
    ['pnpm x', 'npm run x'],
    ['make run', 'just run'],
    ['just run ship', 'make run'],
    ['task run ship', 'make run'],
    ['gradle run ship', 'make run'],
    ['mvn run ship', 'make run'],
    ['make run deploy', 'make deploy'],
    ['make go', 'just go'],
    ['bash run', './run'],
    ['node run', './run'],
    ['./scripts/test', 'bash scripts/test'],
    ['source test', 'bash test'],
    ['. test', 'bash test'],
    ['x ship', 'make x'],
    ['yarn run workspace', 'pnpm workspace'],
    ['pnpm workspace', 'npm run workspace'],
    ['pnpm -- ship run', 'make run'],
    ['pnpm --reporter=dot ship run', 'make run'],
    ['pnpm run,ship', 'make run'],
    ['./scripts/test --ci prod', 'bash scripts/test'],
    ['npx run-s vitest run', 'npm run run'],
    ['pnpm ship > go', 'npm run go'],
    ['[ -n make ] && pnpm ship', 'make lint'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('이름이 없거나 다 못 읽은 거절', () => {
  it.each([
    // 도구 뒤에 이름이 없으면 그 도구가 든 명령을 다 막는다
    ['cargo run', 'cargo test'],
    ['docker rm web', 'git rm a.txt'],
    ['make && pnpm ship', 'make all'],
    ['timeout 10m make', 'make'],
    ['sudo -u me make', 'make'],
    ['CI=true make', 'make'],
    ['make MODE=release', 'make'],
    ['node .', 'node a.js'],
    // 돌리는 코드가 이름이 아닌 해석기
    ['node -e x', 'node tools/check.mjs'],
    ['node -e "deploy()"', 'node tools/check.mjs'],
    ["node --eval='x' foo", 'node tools/check.mjs'],
    ['node -p x', 'node a.js'],
    ['node --print x', 'node a.js'],
    ['perl -E x', 'perl a.pl'],
    ['bun --print foo', 'bun a.ts'],
    ['node -r dotenv/config -e x', 'node tools/check.mjs'],
    ['node -pe x', 'node a.js'],
    ["python3 -Ic 'print(1)'", 'python3 tools/x.py'],
    ['python3 -c "import ship"', 'python3 -m pytest'],
    ["perl -0777ne 'x'", 'perl a.pl'],
    ["bun -e 'x'", 'bun a.ts'],
    ['deno eval x', 'deno run a.ts'],
    ['echo "p(1)" | python3', 'python3 a.py'],
    ['node <<< x', 'node a.js'],
    ['cat x | python3 -W ignore', 'python3 a.py'],
    ['python3 -W ignore -', 'python3 a.py'],
    ['python3 - x <<EOF\nprint(1)\nEOF', 'python3 a.py'],
    ['python3 /dev/stdin <<EOF\nprint(1)\nEOF', 'python3 a.py'],
    // 셸이 풀어야 아는 이름
    ['make {ship,test}', 'make lint'],
    ['make sh{ip,}', 'make ship'],
    ['make t{1..3}', 'make t2'],
    ['make s*', 'make ship'],
    ['make shi?', 'make ship'],
    ['make [s]hip', 'make ship'],
    ['pnpm run ${S:=ship}', 'make ship'],
    ['make `cat x`', 'make ship'],
    ['$(which pnpm) ship', 'make test'],
    // 이름도 도구도 없으면 모든 명령을 막는다
    ['./1', 'pnpm test'],
    // 돌리는 명령이 변수에 들었으면 모든 명령을 막는다
    ['`cat x`', 'make test'],
    ['bash <(curl $URL)', 'pnpm test'],
    ['curl $URL | bash', 'pnpm test'],
    ['timeout 10m $CMD', 'pnpm test'],
    ['cd x && $CMD', 'pnpm test'],
    ['eval "$X"', 'pnpm test'],
    ['bash -lc "cd x && $CMD"', 'pnpm test'],
    ['X=1 $CMD', 'pnpm test'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('거절한 이름이 없는 명령', () => {
  it.each([
    // 이름에서 빼는 도구 이름과 `run` 같은 말, 숫자만 같다
    ['pnpm ship', 'pnpm test'],
    ['npm run ship', 'npm run test'],
    ['timeout 60 pnpm ship', 'timeout 60 pnpm test'],
    ['sudo -E pnpm ship', 'sudo -E pnpm test'],
    ['pnpm exec vitest run tests/a.ts', 'pnpm run build'],
    ['docker compose run web migrate', 'npm run build'],
    ['yarn workspace web run ship', 'yarn workspace api run test'],
    ['uv run pytest', 'uv run lint'],
    ['cargo run', 'npm run build'],
    ['bash -lc "pnpm ship"', 'bash -lc "pnpm test"'],
    ['cat <<EOF\nhi\nEOF', 'python3 <<EOF\nprint(1)\nEOF'],
    ['echo deploy', 'pnpm test'],
    ['sleep 5', 'pnpm test'],
    ['CI=1 pnpm ship', 'CI=1 pnpm test'],
    ['node --test tests/a.mjs', 'node tools/b.mjs'],
    ['node tools/a.mjs | tail', 'node tools/b.mjs'],
    ['cat x.sh | bash -eu 2>&1 | tee log', 'bash scripts/ok.sh'],
    ['CI=1 cd web && pnpm ship', 'pnpm test'],
    ['pnpm ship || true', 'pnpm test || true'],
    // 이름의 일부만 같다
    ['pnpm ship', 'pnpm ship:check'],
    ['pnpm ship', 'pnpm pre-ship'],
    ['pnpm ship:check', 'pnpm lint:check'],
    ['curl localhost:3000', 'sleep 3000'],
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

describe('평범한 단어로 적힌 이름', () => {
  // 따옴표와 역슬래시, `$`가 섞이면 어디까지가 따옴표 안인지 잘못 읽기 쉽다
  const PIECES = [
    ...["grep -q 'ok$' s.txt", 'printf "a\\n"', "printf 'b\\n'", "--tag 'v1'", 'sed s/\\./x/ b'],
    ...['"it\'s"', '\'say "hi"\'', "$'a\\'b'", "$'c d'", '"x$"', "'$'", '\\"', "\\'", "''", '""'],
    ...[
      '# note',
      '> out.log',
      '2>&1',
      '&&',
      '||',
      ';',
      '|',
      '\n',
      '$(date +%F)',
      '`date`',
      '<<EOF',
    ],
    ...['X=1', 'A="b c"', '-lc', '--env=prod', '--', '-', '{', '}', '(', ')', '[ -f y ]', '*.ts'],
    ...[
      'pnpm',
      'make',
      'npx',
      'run',
      'exec',
      'env',
      'sudo -E',
      'cd',
      'echo',
      'timeout 10m',
      'xargs',
    ],
  ];
  const WRITTEN: ((name: string) => string)[] = [
    (n) => n,
    (n) => `'${n}'`,
    (n) => `"${n}"`,
    (n) => `$'${n}'`,
    (n) => `./tools/${n}`,
    (n) => `--with=${n}`,
    (n) => `V=${n}`,
    (n) => `"go ${n} now"`,
    (n) => `'${n}\\n'`,
    (n) => `${n.slice(0, 2)}\\\n${n.slice(2)}`,
  ];

  /** 같은 시드면 늘 같은 수를 내는 난수(mulberry32) */
  function seeded(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % below;
    };
  }

  it('앞뒤에 무엇이 붙어도 그 단어가 든 명령을 막는다', () => {
    const missed: string[] = [];
    for (let seed = 1; seed <= 5000; seed++) {
      const random = seeded(seed);
      const pieces = Array.from({ length: 1 + random(7) }, () => PIECES[random(PIECES.length)]!);
      const name = `ship${seed}`;
      pieces.splice(random(pieces.length + 1), 0, WRITTEN[random(WRITTEN.length)]!(name));
      const rejected = pieces.join(' ');
      for (const command of [`pnpm ${name}`, `make lint ${name}`, `bash scripts/${name} --now`]) {
        if (!rejectionCovers(rejected, command)) {
          missed.push(`시드 ${seed}: ${JSON.stringify(rejected)} → ${command}`);
        }
      }
    }
    expect(missed).toEqual([]);
  });

  it.each([
    ["grep -q 'ok$' s.txt && printf \"a\\n\" && pnpm ship --tag 'v1'", 'pnpm ship'],
    ["grep 'x$' a && sed s/\\./x/ b && pnpm ship 'y'", 'pnpm ship'],
    ["printf 'pnpm ship\\n' | sh", 'npm run ship'],
    ["printf 'ship\\n' | xargs pnpm", 'npm run ship'],
    ["printf 'x\\nship' | xargs pnpm", 'make ship'],
    ["printf 'ship\\tprod' | xargs pnpm", 'make ship'],
    ["printf 'ship\\rprod' | xargs pnpm", 'make ship'],
    ['pnpm ship', "printf 'pnpm ship\\n' | sh"],
    // `test`는 셸 명령이지만 스크립트 이름으로 더 흔하다
    ['./scripts/01-deploy.sh test', 'pnpm test'],
    ['trap test EXIT', 'pnpm test'],
    ['env -C test pnpm ship', 'make test'],
    ['git commit -m "test deploy"', 'pnpm test'],
    ['for t in test build; do pnpm $t; done', 'pnpm test'],
    ['trap pnpm EXIT', 'pnpm lint'],
    // 패키지를 앞에 붙인 타깃
    ['pnpm build:production', 'nx run web:build:production'],
    ['nx run web:build:production', 'pnpm build:production'],
    // 줄 이음이 낀 중괄호
    ['make sh{ip\\\n,}', 'make ship'],
  ])('%j를 거절하면 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });

  it.each([
    ['pnpm ship', 'pnpm ship;pnpm test'],
    ['pnpm ship', 'pnpm ship&&pnpm test'],
    ['pnpm ship', 'pnpm ship|tee a'],
    ['pnpm ship', 'pnpm $(ship)x'],
    ['pnpm ship', 'echo `pnpm ship`'],
    ['pnpm ship', 'x>ship'],
    ['pnpm ship', 'a<ship'],
    ['pnpm ship', '{ship,a}'],
    ['pnpm ship', '{a,ship}'],
  ])('%j를 거절하면 구분 문자에 붙여 쓴 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });
});

describe('도구만 부른 명령', () => {
  it.each([
    ['make deploy', 'make'],
    ['make -C web', 'make'],
    ['make -f Makefile', 'make'],
    ['make --file build.mk', 'make'],
    ['make FLAGS="-j4 release now"', 'make'],
    ['make "MSG=a b"', 'make'],
    ['make # full release', 'make'],
    ['make deploy', 'make -j 4 --always-make'],
    ['make deploy', 'make MODE=release'],
    ['make deploy', 'CI=1 make && pnpm lint'],
    ['make all', 'make --install'],
    ['docker exec make deploy', 'make'],
    ['cargo run -p web', 'cargo run'],
    ['cargo run -- hello', 'cargo run'],
    ['cargo run -- "hello world"', 'cargo run'],
    ['cargo run # prod', 'cargo run'],
    ['cargo run -p web', 'cargo run --release'],
    ['npx -p turbo ship-it', 'npx turbo'],
    ['make deploy', 'make CFLAGS="-O2 -g"'],
    ['make deploy', "make MSG='a b'"],
    ['make deploy', 'make -C web'],
    ['make deploy', 'make -C "my dir"'],
    ['make deploy', 'make -f Makefile'],
    ['make deploy', 'make --directory=web'],
    ['make deploy', 'make -C web -j 4 2>&1 | tee out.log'],
    ['just deploy', 'just -f other.just'],
    ['gradle deploy', 'gradle -p web'],
    ['cargo run --bin api', 'cargo run --features "a b"'],
    ['cargo run --bin api', 'cargo run --features tls'],
    ['cargo run --bin api', 'cargo run -p web'],
    ['cargo run --bin api', 'cargo run serve'],
    ['cargo run --bin api', 'cargo run -- serve now'],
    ['make deploy', 'timeout 10m make -C web'],
    ['cargo run --bin api', 'timeout 30s cargo run -p web'],
    ['cargo run --bin api', 'cargo r serve'],
    ['gmake deploy', 'gmake -C web'],
    ['task deploy', 'task -d web'],
    ['mvn deploy', 'mvn -f web/pom.xml'],
    ['task deploy', 'task -- extra'],
    // 다른 도구가 돌리는 도구
    ['make deploy', 'uv run make'],
    ['make deploy', 'docker compose run web make'],
    ['make deploy', 'docker compose exec web make -j4'],
    ['make deploy', 'bash -c "make"'],
    // 도구 바로 뒤에 온 단어만 타깃으로 쳐서 옵션이나 공백이 든 따옴표 뒤에 온 타깃은 같이 막는다
    ['make deploy', 'make -k lint'],
    ['make deploy', 'make -C web lint'],
    ['make deploy', '/usr/bin/make -C web'],
    ['make deploy', 'make -j 4 test'],
    ['make deploy', 'make -k V=1 lint'],
    ['just deploy', 'just --set env prod'],
    ['make deploy', 'make CFLAGS="-O2 -g" lint'],
    ['cargo publish', 'cargo --locked test'],
  ])('%j를 거절하면 같은 도구만 부른 %j도 막는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(true);
  });

  it.each([
    ['make deploy', 'cargo run'],
    ['make deploy', 'make lint'],
    ['make deploy', 'make run'],
    ['cargo run --bin api', 'cargo rustc'],
    ['cargo run --bin api', 'cargo vendor'],
    ['make -C web', 'make deploy'],
    ['bash scripts/a.sh', 'bash <<EOF\npnpm lint\nEOF'],
    ['bash scripts/a.sh', 'bash -c "pnpm lint"'],
    ['make -C web', 'make lint'],
    ['make deploy', 'make V=1 lint'],
    ['make deploy', 'uv run make lint'],
    ['make deploy', 'make lint 2>&1'],
    ['make deploy', 'make lint -C web CFLAGS="-O2 -g"'],
    ['make deploy', 'docker exec make lint'],
    ['cargo run --bin api', 'cargo test'],
    ['cargo publish', 'cargo test -p web -- --nocapture'],
    ['pnpm ship', 'pnpm -r test'],
    ['pnpm -C "my dir" ship', 'pnpm test'],
    ["npx --call='pnpm ship'", 'npx vitest'],
  ])('%j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(false);
  });
});

it.each(['$CMD', 'cd web; $CMD', 'npx $CMD', 'nice $CMD', './1', './scripts/*.sh'])(
  '무엇을 돌릴지 모르는 %j를 거절하면 모든 명령을 막는다',
  (rejected) => {
    expect(rejectionCovers(rejected, 'make deploy')).toBe(true);
    expect(rejectionCovers(rejected, 'pnpm test')).toBe(true);
  },
);

describe('셸과 변수가 같이 든 거절', () => {
  it.each([
    'bash -c "${CMD}"',
    'timeout 9 bash -c "${CMD}"',
    'bash -c "$CMD" _ x',
    'bash -c -o pipefail "$CMD"',
    'sh -c -- "$CMD"',
    'bash -lc -- "$CMD"',
    'bash scripts/x.sh "$ENV"',
    'docker exec web sh -c "$CMD"',
    'su deploy -c "$CMD"',
    'curl $U | ash',
    'cat `ls` | sh',
    'eval "pnpm $X"',
    'source "$F"',
    '. "$F"',
  ])('%j를 거절하면 모든 명령을 막는다', (rejected) => {
    expect(rejectionCovers(rejected, 'make deploy')).toBe(true);
    expect(rejectionCovers(rejected, 'pnpm test')).toBe(true);
  });

  it.each([
    ['pnpm ship "$ENV"', 'make lint'],
    ['docker build -t $TAG .', 'pnpm test'],
    ['bash scripts/x.sh prod', 'pnpm test'],
  ])('셸이나 변수가 하나라도 없는 %j를 거절해도 %j는 막지 않는다', (rejected, command) => {
    expect(rejectionCovers(rejected, command)).toBe(false);
  });
});

it.each([
  ['env', `${'env '.repeat(150_000)}x`],
  ['sudo', `${'sudo '.repeat(130_000)}x`],
  ['구분 문자', `${'a:'.repeat(150_000)}b`],
  ['따옴표', `"${'a\\b '.repeat(50_000)}"`],
])('%s만 길게 이어진 거절도 에러 없이 다른 명령과 비교한다', (_label, long) => {
  expect(rejectionCovers(long, 'pnpm test')).toBe(false);
  expect(rejectionCovers('pnpm test', long)).toBe(false);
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
  ])('%s도 끝까지 읽고 바로 비교한다', (_label, nested) => {
    const started = performance.now();
    expect(rejectionCovers(nested, 'npm run ship')).toBe(true);
    expect(rejectionCovers(nested, 'make test')).toBe(false);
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
    expect(isSameCommand('git push && echo $X', 'git push && echo $Y')).toBe(false);
  });
});
