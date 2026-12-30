import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { packagePath } from '#core/core/package-root.js';
import type { Redactor } from '#device/device/redactor.js';
import {
  isVisionAvailable,
  redactImageFile,
  swiftRunner,
  type VisionRunner,
} from '#viewer/research/pii-image.js';
import { redactorFor } from '#viewer/research/pii.js';
import { isValidSlug, ResearchStore } from '#viewer/research/store.js';

export interface DeviceRedactorOptions {
  repoRoot: string;
  /** research 스킬의 pii-vision.swift */
  visionScript: string;
  /** 테스트가 넣는다 */
  run?: VisionRunner;
}

const NOT_REDACTED = '개인정보를 가리지 못해 이미지를 돌려주지 않았어요';

const DUPLICATE_CAPTURE = '같은 captureId의 캡처가 이미 있어요. 다른 captureId로 다시 찍어 주세요';

/** 가리지 않은 원본을 받는 스크립트라 설정이나 작업 폴더로 바꾸지 못하게 이 패키지의 것만 쓴다 */
export const visionScriptPath = (): string =>
  packagePath('plugin', 'skills', 'research', 'scripts', 'pii-vision.swift');

/** research 캡처의 가린 사본을 `ges_research redact_image`와 같은 자리에 둔다. CLI와 MCP가 함께 쓴다 */
export function createDeviceRedactor(options: DeviceRedactorOptions): Redactor {
  return async ({ inputPath, workDir, slug, captureId }) => {
    if (!isValidSlug(slug)) throw new Error('slug는 소문자, 숫자, -만 쓸 수 있어요 (최대 64자)');
    if (!isValidSlug(captureId)) {
      throw new Error('captureId는 소문자, 숫자, -만 쓸 수 있어요 (최대 64자)');
    }
    const capturesDir = new ResearchStore(options.repoRoot).capturesDir(slug);
    if (existsSync(join(capturesDir, `${captureId}.png`))) throw new Error(DUPLICATE_CAPTURE);

    const run = options.run ?? (await findRunner(options.visionScript));
    if (!run) {
      throw new Error(
        `${NOT_REDACTED}. macOS의 Vision으로 글자를 찾는데 이 환경에는 swift가 없어요`,
      );
    }

    const redacted = await redactImageFile({
      inputPath,
      outputBase: join(workDir, 'redacted'),
      pii: redactorFor(slug),
      run,
    });
    // unchecked의 outputPath는 원본을 그대로 복사한 파일이다. 그래서 저장소로 옮기기 전에 거른다.
    // redacted.warnings에는 원본 경로가 든 명령줄이나 화면에서 읽은 글자가 섞일 수 있어 로그에도 싣지 않는다
    if (redacted.pii === 'unchecked') {
      throw new Error(
        `${NOT_REDACTED}. 글자를 인식하거나 가짜 값을 이미지에 그려 넣다가 실패했어요. 터미널에서 swift --version이 되는지 확인하고 다시 찍어 주세요`,
      );
    }

    mkdirSync(capturesDir, { recursive: true });
    const extension = basename(redacted.outputPath).slice('redacted'.length);
    const path = join(capturesDir, `${captureId}${extension}`);
    copyNew(redacted.outputPath, path);
    return {
      path,
      pii: redacted.pii,
      warnings:
        redacted.pii === 'none'
          ? [
              '가릴 개인정보를 찾지 못했어요. 라벨 없는 이름처럼 못 잡는 것이 있어서 개인정보가 없다는 보증은 아니에요',
            ]
          : [],
    };
  };
}

/** 앞서 찍은 화면을 다른 화면으로 덮으면 그 캡처를 근거로 적은 내용이 틀려진다 */
function copyNew(from: string, to: string): void {
  try {
    copyFileSync(from, to, constants.COPYFILE_EXCL);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    throw new Error(DUPLICATE_CAPTURE, { cause: e });
  }
}

async function findRunner(visionScript: string): Promise<VisionRunner | undefined> {
  if (!existsSync(visionScript) || !(await isVisionAvailable())) return undefined;
  return swiftRunner(visionScript);
}
