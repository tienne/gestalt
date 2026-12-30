export interface RedactRequest {
  /** 가리지 않은 원본. device가 지우므로 구현은 지우거나 옮기지 않는다 */
  inputPath: string;
  /** 가리는 중에 생기는 파일을 둘 폴더. 원본과 함께 device가 지운다 */
  workDir: string;
  slug: string;
  captureId: string;
}

/** replaced면 찾은 개인정보를 바꿨고 none이면 바꿀 것을 못 찾았다. none이어도 개인정보가 없다는 보증은 아니다 */
export type RedactedPii = 'replaced' | 'none';

export interface RedactedCopy {
  path: string;
  pii: RedactedPii;
  warnings: string[];
}

/**
 * 캡처에서 개인정보를 가린 사본을 만든다. 구현은 apps가 넣는다.
 * 가리지 못했으면 던진다. 원본을 그대로 옮긴 파일을 성공으로 돌려주면 안 된다.
 */
export type Redactor = (request: RedactRequest) => Promise<RedactedCopy>;
