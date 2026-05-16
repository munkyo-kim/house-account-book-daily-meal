/**
 * Code.gs
 * ─────────────────────────────────────────────────────────────
 * 웹앱 진입점 (doGet).
 * index.html 을 렌더링하고 styles/app 을 include.
 * ─────────────────────────────────────────────────────────────
 */

function doGet(e) {
  var tmpl = HtmlService.createTemplateFromFile('index');
  return tmpl.evaluate()
    .setTitle(CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * HTML 파일 내에서 다른 HTML 파일을 include 하기 위한 헬퍼.
 * <?!= include('styles') ?> 형식으로 사용.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
