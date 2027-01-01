import { DeviceError, type FailCode } from '../types.js';
import { deviceSettingsPath } from './signing-config.js';

export type SigningFailure =
  | 'no_team'
  | 'no_profile'
  | 'device_not_registered'
  | 'app_id_conflict'
  | 'expired';

const MAX_DETAIL_LINES = 20;
const MAX_LINE_LENGTH = 1_000;

interface SigningFailureRule {
  failure: SigningFailure;
  /** Xcode 27.1의 IDEFoundation과 DVTPortal, macOS의 MobileDevice에 든 문구 */
  patterns: readonly RegExp[];
  code: FailCode;
  guide: () => string;
}

/**
 * 앞에 있는 것부터 본다. 기기 미등록이나 앱 ID 충돌이면 xcodebuild가 "No profiles for ..."를
 * 함께 내므로 프로파일 없음은 맨 뒤에 둔다.
 */
const RULES: readonly SigningFailureRule[] = [
  {
    failure: 'expired',
    patterns: [
      /provisioning profile ".*" expired on /i,
      /profile expired on /i,
      /provisioning profile has expired/i,
      /may have been revoked or expired/i,
    ],
    code: 'helper_required',
    guide: () =>
      '러너의 서명이 만료됐어요. Xcode 설정의 계정에서 인증서를 확인해 주세요. ios.provisioningProfile을 지정했으면 새 프로파일로 바꿔 주세요. 그런 다음 device setup을 다시 해 주세요. 무료 애플 계정으로 서명한 러너는 7일 뒤에 만료돼요',
  },
  {
    failure: 'app_id_conflict',
    patterns: [
      /cannot be registered to your development team because it is not available/i,
      /An App ID with Identifier '.*' is not available/i,
      /is already registered to your developer account with type/i,
    ],
    code: 'rejected',
    guide: () =>
      `러너의 앱 ID를 다른 팀이나 앱이 이미 쓰고 있어요. ${deviceSettingsPath()} 파일의 ios.appId를 지우고 device setup을 다시 하면 새로 만들어요`,
  },
  {
    failure: 'device_not_registered',
    patterns: [
      /devices? (?:".*" )?(?:isn['’]t|aren['’]t) registered in your developer account/i,
      /not registered to your team/i,
      /doesn['’]t include the currently selected device/i,
    ],
    code: 'rejected',
    guide: () =>
      '이 기기가 애플 개발 팀에 등록돼 있지 않아요. 팀 관리자에게 등록을 부탁하거나, 프로파일을 직접 지정했으면 이 기기가 든 프로파일로 바꿔 주세요',
  },
  {
    failure: 'no_team',
    patterns: [
      /requires a development team/i,
      /requires selecting either a development team or a provisioning profile/i,
      /No development team is set/i,
      /No Account for Team/i,
    ],
    code: 'invalid_input',
    guide: () =>
      `쓸 수 있는 애플 개발 팀이 없어요. Xcode 설정의 계정에 로그인했는지 보고 ${deviceSettingsPath()} 파일의 ios.teamId에 팀 ID를 적어 주세요`,
  },
  {
    failure: 'no_profile',
    patterns: [
      /No profiles? for '.*' (?:were|was) found/i,
      /No profiles?\b.* matching '.*' found/i,
      /requires a provisioning profile/i,
      /A valid provisioning profile for this executable was not found/i,
    ],
    code: 'invalid_input',
    guide: () =>
      '러너에 맞는 프로비저닝 프로파일이 없어요. Xcode 설정의 계정에 로그인했는지 봐 주세요. 프로파일을 직접 지정했으면 이 컴퓨터에 깔려 있고 러너의 앱 ID를 포함하는지 봐 주세요',
  },
];

function matchRule(output: string): { rule: SigningFailureRule; line: string } | null {
  const lines = output.split(/\r?\n/);
  for (const rule of RULES) {
    const line = lines.find((text) => rule.patterns.some((pattern) => pattern.test(text)));
    if (line !== undefined) return { rule, line: line.trim() };
  }
  return null;
}

export function classifySigningFailure(output: string): SigningFailure | null {
  return matchRule(output)?.rule.failure ?? null;
}

/** 원인은 대개 error 줄에 있다. first는 맨 앞에 두고 보여줄 것이 하나도 없으면 끝부분을 보여준다 */
export function originalError(output: string, first: readonly string[] = []): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const errors = [...new Set([...first, ...lines.filter((line) => /\berror:/i.test(line))])];
  const hasErrors = errors.length > 0;
  const source = hasErrors ? errors : lines;
  const shown = (
    hasErrors ? source.slice(0, MAX_DETAIL_LINES) : source.slice(-MAX_DETAIL_LINES)
  ).map((line) => line.slice(0, MAX_LINE_LENGTH));
  const omitted = source.length - MAX_DETAIL_LINES;
  if (omitted <= 0) return shown.join('\n');
  return (hasErrors ? [...shown, `외 ${omitted}줄 생략`] : [`앞 ${omitted}줄 생략`, ...shown]).join(
    '\n',
  );
}

/** xcodebuild가 실패하며 낸 출력을 사용자가 할 일로 바꾼다. 모르는 실패는 summary와 원래 오류를 보여준다 */
export function xcodebuildError(
  output: string,
  summary = 'iOS 러너 빌드가 실패했어요',
): DeviceError {
  const matched = matchRule(output);
  if (matched) {
    const { rule, line } = matched;
    // 앱 ID 한도처럼 분류에 없는 진짜 원인이 다른 줄에 있을 수 있다
    return new DeviceError(rule.code, `${rule.guide()}\n${originalError(output, [line])}`);
  }
  return new DeviceError('failed', `${summary}\n${originalError(output)}`);
}
