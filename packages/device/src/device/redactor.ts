export interface RedactRequest {
  /** 가리지 않은 원본. device가 지우므로 구현은 지우거나 옮기지 않는다 */
  inputPath: string;
  /** 가리는 중에 생기는 파일을 둘 폴더. 원본과 함께 device가 지운다 */
  workDir: string;
  slug: string;
  captureId: string;
}

export interface RedactedCopy {
  path: string;
  warnings: string[];
}

/**
 * 캡처에서 개인정보를 가린 사본을 만든다. 구현은 apps가 넣는다.
 * 가리지 못했으면 던진다. 원본을 그대로 옮긴 파일을 성공으로 돌려주면 안 된다.
 */
export type Redactor = (request: RedactRequest) => Promise<RedactedCopy>;
