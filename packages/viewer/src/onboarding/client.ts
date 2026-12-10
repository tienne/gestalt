import { TOUR_SECTION_SPY_JS, TOUR_SIDE_PICK_JS } from '../architecture/tour-shell.js';
import { READERS } from './schema.js';
import { VISUAL_SCRIPTS } from './visuals.js';

/**
 * 투어 틀의 단추와 목차 따라가기에 주소의 `?reader=`를 더했다.
 * 한 장을 개발자와 비개발자에게 같이 돌릴 때 링크만 다르게 주면 첫 화면이 그쪽 말로 열린다
 */
export const ONBOARDING_CLIENT_SCRIPT = `(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
${TOUR_SIDE_PICK_JS}  doc.addEventListener('click', function (e) {
    var t = e.target instanceof Element ? e.target : null;
    var pick = t && t.closest('[data-side-pick]');
    if (pick) pickSide(pick);
  });
  var asked = /[?&]reader=([a-z]+)/.exec(location.search);
  if (asked) {
    doc.querySelectorAll('[data-side-pick]').forEach(function (b) {
      if (b.getAttribute('data-side-pick') === asked[1]) pickSide(b);
    });
  }
${TOUR_SECTION_SPY_JS}})();
`;

/**
 * head에서 본문을 그리기 전에 `?reader=`를 읽어 숨길 쪽을 정한다. 본문 끝 스크립트에서만 정하면
 * 다른 쪽 말이 잠깐 보였다가 바뀐다. 단추 상태는 본문 스크립트가 맞춘다
 */
export const ONBOARDING_HEAD_SCRIPT = `(function () {
  var m = /[?&]reader=([a-z]+)/.exec(location.search);
  if (!m || ${JSON.stringify(READERS)}.indexOf(m[1]) < 0) return;
  var root = document.documentElement;
  root.setAttribute('data-tour-side', m[1]);
  root.setAttribute('data-reader', m[1]);
})();`;

/** 본문 끝에 싣는 스크립트 */
export const ONBOARDING_BODY_SCRIPTS: readonly string[] = [
  ...VISUAL_SCRIPTS,
  ONBOARDING_CLIENT_SCRIPT,
];

/** 페이지에 싣는 스크립트 전부. CSP 해시를 이 목록으로 만든다 */
export const ONBOARDING_SCRIPTS: readonly string[] = [
  ONBOARDING_HEAD_SCRIPT,
  ...ONBOARDING_BODY_SCRIPTS,
];
