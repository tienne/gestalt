import { describe, expect, it } from 'vitest';
import {
  treeFromAdbDump,
  treeFromHelper,
  type HelperNode,
} from '#device/device/android/tree-normalize.js';
import { DeviceError } from '#device/device/types.js';
import { ADDRESS_FORM_DUMP, ADDRESS_FORM_HELPER } from './android-fixtures.js';

const SCREEN = { width: 1080, height: 2400 };

function helperTree(...children: HelperNode[]) {
  const root: HelperNode = {
    class: 'android.widget.FrameLayout',
    bounds: [0, 0, 1080, 2400],
    children,
  };
  return treeFromHelper({ package: 'com.example.shop', ...SCREEN, root });
}

describe('Android 화면 트리 맞추기', () => {
  it('adb 덤프와 보조 앱 트리를 같은 형식으로 맞춘다', () => {
    const fromAdb = treeFromAdbDump(ADDRESS_FORM_DUMP, SCREEN);
    const fromHelper = treeFromHelper(ADDRESS_FORM_HELPER);

    expect(fromAdb.source).toBe('adb');
    expect(fromHelper.source).toBe('android-helper');
    expect({ ...fromHelper, source: null }).toEqual({ ...fromAdb, source: null });

    expect(fromAdb.foregroundApp).toBe('com.example.shop');
    expect(fromAdb.orientation).toBe('portrait');
    expect(fromAdb.elements.map(({ label, value, role }) => [label, value, role])).toEqual([
      ['뒤로', null, 'button'],
      ['배송지 & 연락처', null, 'text'],
      ['이름을 적어 주세요', '', 'text_field'],
      ['상세 주소', '101호 "앞"', 'text_field'],
      ['비밀번호', '••••••', 'text_field'],
      ['주소 찾기', null, 'button'],
      ['기본 배송지로 저장', 'on', 'checkbox'],
      ['문 앞에 두기', 'off', 'switch'],
      ['요청 사항', null, 'text'],
      ['없음', null, 'text'],
      ['저장', null, 'button'],
    ]);
  });

  it('라벨을 자손에게서 빌린 요소는 누를 수 있는 영역 전체를 좌표로 갖는다', () => {
    const { elements } = treeFromAdbDump(ADDRESS_FORM_DUMP, SCREEN);
    expect(elements.find((e) => e.label === '주소 찾기')?.frame).toEqual({
      x: 40,
      y: 800,
      width: 1000,
      height: 140,
    });
  });

  it('화면 아래로 넘친 버튼은 보이는 부분만 남기고 꺼진 상태를 싣는다', () => {
    const { elements } = treeFromAdbDump(ADDRESS_FORM_DUMP, SCREEN);
    expect(elements.at(-1)).toMatchObject({
      label: '저장',
      enabled: false,
      frame: { x: 40, y: 2200, width: 1000, height: 200 },
    });
  });

  it('비밀번호 글자는 몇 자인지도 알 수 없게 가린다', () => {
    const field = (text: string): HelperNode => ({
      class: 'android.widget.EditText',
      desc: '비밀번호',
      text,
      password: true,
      bounds: [0, 0, 100, 100],
    });
    const [short, long] = helperTree(field('a1'), field('correct horse')).elements;
    expect(short!.value).toBe(long!.value);
    expect(JSON.stringify([short, long])).not.toMatch(/a1|horse/);
  });

  it('입력 칸이 아닌 클래스여도 비밀번호 표시가 있으면 글자를 싣지 않는다', () => {
    const secret: HelperNode = {
      class: 'com.example.PinView',
      text: 'hunter2',
      password: true,
      bounds: [0, 0, 100, 100],
    };
    const { elements } = helperTree(
      { ...secret, clickable: true },
      { ...secret, hint: 'PIN' },
      { class: 'android.view.View', clickable: true, bounds: [0, 0, 100, 100], children: [secret] },
    );
    expect(elements.map((e) => e.label)).toContain('PIN');
    expect(JSON.stringify(elements)).not.toContain('hunter2');
  });

  it('라벨이 없는 아이콘 버튼은 좌표로 누를 수 있게 남긴다', () => {
    const { elements } = helperTree(
      { class: 'android.widget.ImageButton', clickable: true, bounds: [0, 0, 100, 100] },
      { class: 'android.widget.ImageView', bounds: [200, 0, 300, 100] },
    );
    expect(elements).toEqual([
      {
        label: '',
        value: null,
        role: 'button',
        frame: { x: 0, y: 0, width: 100, height: 100 },
        enabled: true,
      },
    ]);
  });

  it('버튼과 같은 글자만 든 자손은 두 번 싣지 않는다', () => {
    const { elements } = helperTree({
      class: 'android.widget.Button',
      desc: '담기',
      clickable: true,
      bounds: [0, 0, 200, 100],
      children: [{ class: 'android.widget.TextView', text: '담기', bounds: [20, 20, 180, 80] }],
    });
    expect(elements.map((e) => e.role)).toEqual(['button']);
  });

  it('돌린 화면은 가로세로를 바꿔 지금 방향 기준으로 맞춘다', () => {
    const tree = treeFromAdbDump(ADDRESS_FORM_DUMP.replace('rotation="0"', 'rotation="1"'), SCREEN);
    expect(tree.screenSize).toEqual({ width: 2400, height: 1080 });
    expect(tree.orientation).toBe('landscape');
  });

  it('중간에 끊긴 덤프는 반쪽 화면으로 돌려주지 않는다', () => {
    const half = ADDRESS_FORM_DUMP.slice(0, ADDRESS_FORM_DUMP.length / 2);
    expect(() => treeFromAdbDump(half, SCREEN)).toThrow(DeviceError);
    expect(() => treeFromAdbDump('', SCREEN)).toThrow(DeviceError);
  });
});
