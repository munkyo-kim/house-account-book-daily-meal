/**
 * Config.gs
 * ─────────────────────────────────────────────────────────────
 * 이 파일은 배포할 때 수정해야 합니다.
 * 1) BUDGET_SPREADSHEET_ID / MEALS_SPREADSHEET_ID 확인
 * 2) ALLOWED_EMAILS 배열에 사용할 가족 구글 이메일 추가
 *    (여기에 추가된 이메일만 웹앱에 접근 가능)
 * 3) MEMBERS 배열은 가계부 기록 시 선택할 구성원 이름
 * ─────────────────────────────────────────────────────────────
 */

const CONFIG = {
  // ▶ 실행 환경: 'prod'(운영) 또는 'test'(테스트). 코드에서 직접 바꾸지 말고
  //   각 Apps Script 프로젝트의 Script Properties(ENV)로 지정할 것. (TEST_ENV.md 참고)
  ENV: 'prod',

  // ▶ 가계부 스프레드시트 ID (URL의 /d/ 뒤 긴 문자열)
  BUDGET_SPREADSHEET_ID: '1SNVkcxTR4fu_8V0VvZR6YdlMq1dBz440wiFjtlASfjk',

  // ▶ 식단달력 스프레드시트 ID
  MEALS_SPREADSHEET_ID: '1_2CWGOjB2AwR6waBC9hQS1agmVz3aJVieN1C-8a9Th4',

  // ▶ 웹앱 접근 허용 이메일 목록 (여기에 추가하면 즉시 접근 가능)
  ALLOWED_EMAILS: [
    'star52014@gmail.com',
    // 가족 이메일을 아래 줄처럼 추가:
    // 'spouse@gmail.com',
  ],

  // ▶ 월간 리포트 수신자 (ALLOWED_EMAILS 에 포함된 이메일만 유효)
  REPORT_RECIPIENTS: [
    'star52014@gmail.com',
    // 'spouse@gmail.com',  // 원하면 추가
  ],

  // ▶ 가계부 기록 시 선택할 구성원 이름
  MEMBERS: ['문교', '민희'],

  // ▶ 데이터가 저장되는 시트 이름 (변경 비추천)
  BUDGET_DATA_SHEET: '거래내역',
  MEALS_DATA_SHEET: '식단내역',

  // ▶ 웹앱 제목 (브라우저 탭 / 상단 헤더)
  APP_TITLE: '❤️ 미니뭉교 ❤️ 가계부 & 식단',

  // ▶ 통화 로캘 / 기호
  CURRENCY_LOCALE: 'ko-KR',
  CURRENCY_SYMBOL: '₩',
};

/**
 * Script Properties 기반 환경별 설정 덮어쓰기.
 * - 운영 프로젝트: Script Properties 에 아무것도 없으면 위 CONFIG 값 그대로 동작 (기존과 동일).
 * - 테스트 프로젝트: ENV=test 와 테스트용 시트 ID 를 Script Properties 에 넣어서 사용.
 *   (코드는 두 프로젝트가 동일하므로 dev → main 머지 시 설정이 섞이지 않음)
 *
 * 지원 키: ENV, BUDGET_SPREADSHEET_ID, MEALS_SPREADSHEET_ID,
 *          ALLOWED_EMAILS, REPORT_RECIPIENTS (이메일은 쉼표로 구분)
 */
(function applyEnvOverrides_() {
  var props = {};
  try {
    props = PropertiesService.getScriptProperties().getProperties() || {};
  } catch (e) {
    return;
  }

  var splitList = function (v) {
    return String(v).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  };

  if (props.ENV)                     CONFIG.ENV = String(props.ENV).trim().toLowerCase();
  if (props.BUDGET_SPREADSHEET_ID)   CONFIG.BUDGET_SPREADSHEET_ID = String(props.BUDGET_SPREADSHEET_ID).trim();
  if (props.MEALS_SPREADSHEET_ID)    CONFIG.MEALS_SPREADSHEET_ID = String(props.MEALS_SPREADSHEET_ID).trim();
  if (props.ALLOWED_EMAILS)          CONFIG.ALLOWED_EMAILS = splitList(props.ALLOWED_EMAILS);
  if (props.REPORT_RECIPIENTS)       CONFIG.REPORT_RECIPIENTS = splitList(props.REPORT_RECIPIENTS);

  if (CONFIG.ENV === 'test') {
    // 안전장치: 테스트 환경이 실수로 운영 시트를 쓰지 않도록, 시트 ID 가 없으면 즉시 중단.
    if (!props.BUDGET_SPREADSHEET_ID || !props.MEALS_SPREADSHEET_ID) {
      throw new Error('[TEST 환경] Script Properties 에 BUDGET_SPREADSHEET_ID / MEALS_SPREADSHEET_ID 를 테스트용 시트 ID 로 설정하세요. (운영 시트 보호를 위해 실행을 중단합니다)');
    }
    CONFIG.APP_TITLE = '🧪 [TEST] ' + CONFIG.APP_TITLE;
  }
})();

/**
 * 가계부 카테고리 (대분류 → 세부 카테고리 목록).
 * 이모지를 바꾸거나 항목을 추가/제거하려면 여기서 수정.
 */
const BUDGET_CATEGORIES = {
  '수입':    ['💼 주수입', '💰 부수입', '🎁 기타수입'],
  '저축':    ['🏦 적금', '💵 예금', '🏡 청약', '📈 기타저축'],
  '투자':    ['📊 주식', '🪙 코인', '🏘️ 부동산', '🎯 기타투자'],
  '고정지출': ['🏠 주거', '🍚 식비', '💡 공과금', '📱 통신', '🚇 교통', '🛡️ 보험', '💳 세금', '💸 용돈'],
  '변동지출': ['🍱 민희 점심', '🍽️ 외식', '🛍️ 쇼핑', '🎬 문화생활', '🏥 의료', '✈️ 여행', '🎉 경조사', '📚 교육', '📦 기타'],
};

/**
 * 대분류 → 색상/부호 매핑 (UI 카드 색상용).
 */
const BUDGET_GROUP_META = {
  '수입':    { sign: '+', color: '#2563eb' }, // 파랑
  '저축':    { sign: '-', color: '#059669' }, // 초록
  '투자':    { sign: '-', color: '#d97706' }, // 주황
  '고정지출': { sign: '-', color: '#ca8a04' }, // 노랑
  '변동지출': { sign: '-', color: '#ea580c' }, // 연주황
};

/**
 * 식단 식사구분.
 * UI 드롭다운 표시 순서이기도 함.
 */
const MEAL_TYPES = ['아침', '점심', '저녁'];

/**
 * 식사구분별 메타 정보 (UI 색상).
 * - color : 달력 메뉴 글자색
 * - bg / fg : 모달 안 식사 리스트 뱃지 색상
 */
const MEAL_TYPE_META = {
  '아침': { color: '#ca8a04', bg: '#fef9c3', fg: '#a16207' }, // 노랑
  '점심': { color: '#ea580c', bg: '#ffedd5', fg: '#c2410c' }, // 주황
  '저녁': { color: '#0284c7', bg: '#e0f2fe', fg: '#0369a1' }, // 하늘
};
