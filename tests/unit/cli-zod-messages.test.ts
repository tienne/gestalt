import { afterEach, expect, it } from 'vitest';
import { z } from 'zod';
import { installLegacyZodMessages } from '#core/utils/zod-messages.js';
import { createCli } from '../../src/cli/index.js';

// 설정은 프로세스 전체에 걸린다. 테스트 준비 파일이 걸어 둔 상태로 되돌린다
afterEach(() => installLegacyZodMessages());

it('createCli가 옛 zod 오류 문구를 건다', () => {
  z.config({ customError: undefined });
  expect(z.string().safeParse(undefined).error?.issues[0]?.message).not.toBe('Required');

  createCli();

  expect(z.string().safeParse(undefined).error?.issues[0]?.message).toBe('Required');
});
