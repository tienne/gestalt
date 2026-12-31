/** iOS 러너(native/ios-runner의 RunnerProtocol.swift)와 같은 값이다. 바꾸면 양쪽을 함께 고친다 */
export const RUNNER_METHODS = {
  hello: 'hello',
  readTree: 'read_tree',
  tap: 'tap',
  inputText: 'input_text',
  swipe: 'swipe',
  back: 'back',
  launchApp: 'launch_app',
  capture: 'capture',
  close: 'close',
} as const;

/** 러너가 요청을 받을 수 있게 되면 출력에 `<이 값>=<포트>`를 찍는다 */
export const RUNNER_READY_KEY = 'gestalt_ready';

/** xcodebuild는 이 접두어가 붙은 환경변수만 접두어를 떼고 러너에 넘긴다 */
export const RUNNER_ENV_PREFIX = 'TEST_RUNNER_';
export const RUNNER_TOKEN_VARIABLE = 'GESTALT_TOKEN';
export const RUNNER_PORT_VARIABLE = 'GESTALT_PORT';
