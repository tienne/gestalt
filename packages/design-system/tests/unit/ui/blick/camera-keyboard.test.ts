import { renderDetailTemplates } from '#design-system/ui/blick/render-detail.js';
import { renderListSection } from '#design-system/ui/blick/render-list.js';
import { describeCameraKeyboard, openWithBlickScripts } from './camera-keyboard.js';
import { sampleDetail, sampleList } from './fixtures.js';

// 세션 모델 없이 화면 모양만으로 만든 페이지에서도 카메라 조작이 돈다

function page(): string {
  return (
    `<div id="blick-app"><main>${renderListSection(sampleList())}` +
    `<div id="blick-detail" class="blick-view" hidden></div>` +
    `<div id="blick-templates" hidden>${renderDetailTemplates([sampleDetail()])}</div>` +
    `</main></div>`
  );
}

describeCameraKeyboard('공유 조각만으로 만든 페이지', () => {
  const window = openWithBlickScripts(page());
  return {
    window,
    show() {
      const T = (window as unknown as { gestaltBlick: { route(): void } }).gestaltBlick;
      window.location.hash = '#s/ex-1';
      T.route();
    },
  };
});
