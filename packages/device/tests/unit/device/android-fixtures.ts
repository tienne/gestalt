import { readFileSync } from 'node:fs';
import type { HelperTree } from '#device/device/android/tree-normalize.js';

function read(name: string): string {
  return readFileSync(new URL(`../../fixtures/android/${name}`, import.meta.url), 'utf8');
}

/** 같은 화면을 adb 덤프와 보조 앱 트리로 하나씩 적어 둔 것 */
export const ADDRESS_FORM_DUMP = read('address-form.adb.xml');
export const ADDRESS_FORM_HELPER = JSON.parse(read('address-form.helper.json')) as HelperTree;
