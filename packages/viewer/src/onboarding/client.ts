import { TOUR_SECTION_SPY_JS, TOUR_SIDE_PICK_JS } from '../architecture/tour-shell.js';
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

/** 페이지에 싣는 스크립트 전부. CSP 해시를 이 목록으로 만든다 */
export const ONBOARDING_SCRIPTS: readonly string[] = [...VISUAL_SCRIPTS, ONBOARDING_CLIENT_SCRIPT];
