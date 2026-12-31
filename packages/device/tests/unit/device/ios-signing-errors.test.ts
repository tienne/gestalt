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
 * 이름을 채우고 앞에 error:를 붙였다. 실제 계정으로 실패를 만들어 받은 출력은 아니다.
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
    'app_id_conflict',
    'error: Failed Registering Bundle Identifier: The app identifier "com.example.runner" cannot be registered to your development team because it is not available. Change your bundle identifier to a unique string to try again.',
  ],
  [
    'app_id_conflict',
    "error: An App ID with Identifier 'com.example.runner' is not available. Please enter a different string.",
  ],
  ['expired', 'error: Provisioning profile "Runner Dev" expired on Dec 1, 2026.'],
  ['expired', 'This provisioning profile has expired.'],
  [
    'expired',
    'error: Signing certificate is invalid. It may have been revoked or expired. Create a new one.',
  ],
];

describe('iOS 서명 실패 분류', () => {
  it('서명 실패를 다섯 가지로 나누고 만료면 setup을 안내한다', () => {
    for (const [failure, output] of OUTPUTS) {
      const full = `Prepare build\nnote: Building targets\n${output}\n** BUILD FAILED **`;
      expect(classifySigningFailure(full), output).toBe(failure);
      expect(xcodebuildError(full).message, output).toContain(output);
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
