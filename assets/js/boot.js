/* 복만당 — 스크립트 시작점
 * ─────────────────────────────────────────────────────────────────────────
 * 언어를 먼저 정하고, 그 언어의 사전만 받은 뒤 i18n.js → main.js 순서로 실행합니다.
 *
 * 왜 이 파일이 있나
 *   예전에는 영어·중국어·일본어 사전 세 개(합쳐 113KB, 전송 42KB)를 모두 받았습니다.
 *   방문자 대부분은 한국어라 하나도 쓰지 않는데도 받고 해석까지 했습니다.
 *   이제 한국어면 사전을 받지 않고, 외국어면 그 언어 것 하나만 받습니다.
 *
 * 순서가 중요합니다 — i18n.js 가 main.js 보다 먼저 끝나야 합니다(i18n.js 머리말 참고).
 * 끼워 넣는 스크립트는 async=false 로 두면 넣은 순서대로 실행됩니다.
 * 받는 것은 head 의 <link rel="preload"> 가 미리 시작해 두어 늦어지지 않습니다.
 */
(function () {
  'use strict';
  var CODES = ['ko', 'en', 'cn', 'jp'];
  var ok = function (c) { return CODES.indexOf(c) >= 0; };

  /* 어떤 언어로 보여줄지 —
     주소의 ?lang= → 저장된 선택 → 도메인 기본값(.com 은 영어) → 한국어 */
  function pick() {
    var q = new URLSearchParams(location.search).get('lang');
    if (ok(q)) return q;
    try {
      var saved = localStorage.getItem('bm.lang');
      if (ok(saved)) return saved;
    } catch (e) {}
    if (/(^|\.)bokmandang\.com$/i.test(location.hostname)) return 'en';
    return 'ko';
  }

  var lang = pick();
  window.BM_LANG = lang;                       // i18n.js 가 이 값을 씁니다

  // 이 파일 주소의 ?v= 를 그대로 붙여, 캐시 버전이 한 번에 같이 올라가게 합니다
  var me = document.currentScript;
  var v = me && (me.getAttribute('src').match(/\?v=[^&#]+/) || [''])[0] || '';
  var list = (lang === 'ko' ? [] : ['assets/js/i18n-' + lang + '.js'])
    .concat(['assets/js/i18n.js', 'assets/js/main.js']);
  list.forEach(function (src) {
    var s = document.createElement('script');
    s.src = src + v;
    s.async = false;
    document.body.appendChild(s);
  });
})();
