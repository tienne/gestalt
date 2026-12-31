import { describe, expect, it } from 'vitest';
import {
  classifySigningFailure,
  xcodebuildError,
  type SigningFailure,
} from '#device/device/ios/signing-errors.js';

const TARGET = "(in target 'GestaltDeviceRunner' from project 'GestaltDeviceRunner')";
const NO_PROFILES =
  "error: No profiles for 'com.example.runner' were found: Xcode couldn't find any iOS App Development provisioning profiles matching 'com.example.runner'.";

/**
 * 문구는 Xcode 27.1의 IDEFoundation과 DVTPortal, macOS의 MobileDevice에 든 문자열이다.
 * 이름을 채우고 대부분은 앞에 error:를 붙였다. 실제 계정으로 실패를 만들어 받은 출력은 아니다.
 */
const OUTPUTS: ReadonlyArray<[SigningFailure, string]> = [
  ['no_team', `error: Signing for "GestaltDeviceRunner" requires a development team. ${TARGET}`],
  [
    'no_team',
    'error: Signing for "GestaltDeviceRunner" requires selecting either a development team or a provisioning profile.',
  ],
  [
    'no_team',
    'error: No Account for Team "Example". Add a new account in Accounts settings or verify that your accounts have valid credentials.',
  ],
  [
    'no_team',
    'error: No development team is set. Select a team in the Signing & Capabilities editor.',
  ],
  ['no_profile', `${NO_PROFILES} ${TARGET}`],
  ['no_profile', 'error: "GestaltDeviceRunner" requires a provisioning profile.'],
  ['no_profile', "error: No profile for team 'Example' matching 'Runner Dev' found"],
  ['no_profile', 'A valid provisioning profile for this executable was not found.'],
  [
    'device_not_registered',
    'error: Device "Test Phone" isn\'t registered in your developer account.',
  ],
  ['device_not_registered', "error: 2 devices aren't registered in your developer account."],
  [
    'device_not_registered',
    'error: Provisioning profile "Runner Dev" doesn\'t include the currently selected device "Test Phone".',
  ],
  [
    'device_not_registered',
    "error: Test Phone not registered to your team Example. Devices must be registered in order to run your code, but you do not have permission to register them. Please check with your team's admin.",
  ],
  [
    'app_id_conflict',
    "error: Bundle identifier matching com.example.runner is already registered to your developer account with type 'App Clip', which is not valid for this target.",
  ],
  [
    'app_id_conflict',
    'error: Failed Registering Bundle Identifier: The app identifier "com.example.runner" cannot be registered to your development team because it is not available. Change your bundle identifier to a unique string to try again.',
  ],
  [
    'app_id_conflict',
    "error: An App ID with Identifier 'com.example.runner' is not available. Please enter a different string.",
  ],
  ['expired', 'error: Provisioning profile "Runner Dev" expired on Dec 1, 2026.'],
  ['expired', 'error: Profile expired on Dec 1, 2026.'],
  ['expired', 'This provisioning profile has expired.'],
  [
    'expired',
    'error: Signing certificate is invalid. It may have been revoked or expired. Create a new one.',
  ],
];

const GUIDES: Record<SigningFailure, [code: string, guide: RegExp]> = {
  expired: ['helper_required', /만료/],
  app_id_conflict: ['rejected', /ios\.appId/],
  device_not_registered: ['rejected', /등록돼 있지 않아요/],
  no_team: ['invalid_input', /ios\.teamId/],
  no_profile: ['invalid_input', /프로비저닝 프로파일이 없어요/],
};

describe('iOS 서명 실패 분류', () => {
  it('서명 실패를 다섯 가지로 나누고 만료면 setup을 안내한다', () => {
    for (const [failure, output] of OUTPUTS) {
      const full = `Prepare build\nnote: Building targets\n${output}\n** BUILD FAILED **`;
      expect(classifySigningFailure(full), output).toBe(failure);
      const [code, guide] = GUIDES[failure];
      const error = xcodebuildError(full);
      expect(error.code, output).toBe(code);
      expect(error.message, output).toMatch(guide);
      expect(error.message, output).toContain(output);
    }
    expect(new Set(OUTPUTS.map(([failure]) => failure)).size).toBe(5);

    const expired = xcodebuildError('error: Provisioning profile "Runner Dev" expired on Dec 1.');
    expect(expired.message).toMatch(/만료.*device setup을 다시.*7일/);
  });

  it.each(['device_not_registered', 'app_id_conflict', 'expired'] as const)(
    '%s 뒤에 프로파일이 없다는 줄이 같이 나와도 원인으로 나눈다',
    (failure) => {
      const cause = OUTPUTS.find(([name]) => name === failure)![1];
      expect(classifySigningFailure(`${NO_PROFILES}\n${cause}`)).toBe(failure);
    },
  );

  it('나눈 실패도 같이 나온 다른 오류를 숨기지 않는다', () => {
    const limit = 'error: Your maximum App ID limit has been reached.';
    const { message } = xcodebuildError(`${limit}\n${NO_PROFILES}\n${NO_PROFILES}`);
    expect(message.split('\n').slice(1)).toEqual([NO_PROFILES, limit]);
  });

  it('오류가 많으면 줄이고 몇 줄을 뺐는지 알린다', () => {
    const errors = Array.from({ length: 23 }, (_, index) => `error: ${index}번째`);
    const { message } = xcodebuildError(errors.join('\n'));
    expect(message).toContain('19번째\n외 3줄 생략');
    expect(message).not.toContain('20번째');
  });

  it('error 줄이 없으면 끝부분을 보여주고 앞에서 몇 줄을 뺐는지 알린다', () => {
    const lines = Array.from({ length: 23 }, (_, index) => `${index}번째`);
    const { message } = xcodebuildError(lines.join('\n'));
    expect(message.split('\n').slice(1)).toEqual(['앞 3줄 생략', ...lines.slice(3)]);
  });

  it('나누지 못한 실패는 원래 오류를 보여준다', () => {
    const error = "/tmp/Runner.swift:3:5: error: cannot find 'foo' in scope";
    const output = `CompileSwift normal arm64\n${error}\n${error}\n** BUILD FAILED **`;
    expect(classifySigningFailure(output)).toBeNull();
    expect(xcodebuildError(output)).toMatchObject({
      code: 'failed',
      message: `iOS 러너 빌드가 실패했어요\n${error}`,
    });
    expect(xcodebuildError('first\nlast line').message).toContain('last line');
  });
});
