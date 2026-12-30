import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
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

export const visionScriptIn = (skillsDir: string): string =>
  join(skillsDir, 'research', 'scripts', 'pii-vision.swift');

/** research 캡처의 가린 사본을 `ges_research redact_image`와 같은 자리에 둔다. CLI와 MCP가 함께 쓴다 */
export function createDeviceRedactor(options: DeviceRedactorOptions): Redactor {
  return async ({ inputPath, workDir, slug, captureId }) => {
    if (!isValidSlug(slug)) throw new Error('slug는 소문자, 숫자, -만 쓸 수 있어요 (최대 64자)');
    if (!isValidSlug(captureId)) {
      throw new Error('captureId는 소문자, 숫자, -만 쓸 수 있어요 (최대 64자)');
    }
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
    // redacted.warnings에는 원본 경로가 든 명령줄이 섞일 수 있어 싣지 않는다
    if (redacted.pii === 'unchecked') throw new Error(`${NOT_REDACTED}. 글자 인식이 실패했어요`);

    const capturesDir = new ResearchStore(options.repoRoot).capturesDir(slug);
    mkdirSync(capturesDir, { recursive: true });
    const extension = basename(redacted.outputPath).slice('redacted'.length);
    const path = join(capturesDir, `${captureId}${extension}`);
    copyFileSync(redacted.outputPath, path);
    return {
      path,
      warnings:
        redacted.pii === 'none'
          ? [
              '가릴 개인정보를 찾지 못했어요. 라벨 없는 이름처럼 못 잡는 것이 있어서 개인정보가 없다는 보증은 아니에요',
            ]
          : [],
    };
  };
}

async function findRunner(visionScript: string): Promise<VisionRunner | undefined> {
  if (!existsSync(visionScript) || !(await isVisionAvailable())) return undefined;
  return swiftRunner(visionScript);
}
