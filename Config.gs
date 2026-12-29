/**
 * Config.gs
 * ─────────────────────────────────────────────────────────────
 * 이 파일은 배포할 때 수정해야 합니다.
 * 1) BUDGET_SPREADSHEET_ID 확인
 * 2) USERS 배열에 사용할 가족 구글 이메일 / 닉네임 / 기본 구성원 등록 (최초 기본값)
 *    (여기에 등록된 이메일만 웹앱에 접근 가능)
 *    ※ 이후에는 앱의 ⚙ > 사용자 설정에서 바꿀 수 있고, 거기서 저장한 값이 우선한다.
 * 3) MEMBERS 배열은 가계부 기록 시 선택할 구성원 이름
 * ─────────────────────────────────────────────────────────────
 */

const CONFIG = {
  // ▶ 실행 환경: 'prod'(운영) 또는 'test'(테스트). 코드에서 직접 바꾸지 말고
  //   각 Apps Script 프로젝트의 Script Properties(ENV)로 지정할 것. (TEST_ENV.md 참고)
  ENV: 'prod',

  // ▶ 가계부 스프레드시트 ID (URL의 /d/ 뒤 긴 문자열)
  BUDGET_SPREADSHEET_ID: '1SNVkcxTR4fu_8V0VvZR6YdlMq1dBz440wiFjtlASfjk',

  // ▶ 웹앱 사용자 (최초 기본값) — 접근 허용 이메일 + 화면에 보여줄 닉네임 + 새 거래 기본 구성원
  //   - email         : 접근을 허용할 구글 계정
  //   - nickname      : 우측 상단에 이메일 대신 표시할 이름
  //   - defaultMember : 새 거래 추가 시 "구성원" 기본값 (아래 MEMBERS 중 하나)
  //   ※ 앱의 ⚙ > 사용자 설정에서 한 번이라도 저장하면 그 값이 이 목록보다 우선한다.
  //     (이 목록으로 되돌리려면 Script Properties 의 USERS_JSON 항목 삭제)
  USERS: [
    { email: 'star52014@gmail.com', nickname: '문교', defaultMember: '문교' },
    { email: 'minhuij71@gmail.com', nickname: '민희', defaultMember: '민희' },
  ],

  // ▶ 월간 리포트 수신자 (웹앱 사용자 이메일에 포함된 이메일만 유효)
  REPORT_RECIPIENTS: [
    'star52014@gmail.com',
    'minhuij71@gmail.com',
  ],

  // ▶ 가계부 기록 시 선택할 구성원 이름
  MEMBERS: ['문교', '민희'],

  // ▶ 데이터가 저장되는 시트 이름 (변경 비추천)
  BUDGET_DATA_SHEET: '거래내역',

  // ▶ 웹앱 제목 (브라우저 탭 / 상단 헤더)
  APP_TITLE: '❤️ 미니뭉교 ❤️ 가계부',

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
 * 지원 키: ENV, BUDGET_SPREADSHEET_ID, REPORT_RECIPIENTS (이메일은 쉼표로 구분)
 *
 * ※ 웹앱 사용자(이메일/닉네임/기본 구성원)는 여기가 아니라 앱의 ⚙ > 사용자 설정에서
 *   관리하며, 같은 Script Properties 의 USERS_JSON 항목에 저장된다. (Users.gs 참고)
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
  if (props.REPORT_RECIPIENTS)       CONFIG.REPORT_RECIPIENTS = splitList(props.REPORT_RECIPIENTS);

  if (CONFIG.ENV === 'test') {
    // 안전장치: 테스트 환경이 실수로 운영 시트를 쓰지 않도록, 시트 ID 가 없으면 즉시 중단.
    if (!props.BUDGET_SPREADSHEET_ID) {
      throw new Error('[TEST 환경] Script Properties 에 BUDGET_SPREADSHEET_ID 를 테스트용 시트 ID 로 설정하세요. (운영 시트 보호를 위해 실행을 중단합니다)');
    }
    CONFIG.APP_TITLE = '🧪 [TEST] ' + CONFIG.APP_TITLE;
  }
})();

/**
 * 가계부 카테고리 (대분류 → 세부 카테고리 목록).
 * 이모지를 바꾸거나 항목을 추가/제거하려면 여기서 수정.
 *
 * ▸ 2026-12 개편: 기존 '고정지출' + '변동지출' 두 대분류를 '지출' 하나로 합쳤고,
 *   소분류 '💸 용돈' 과 '📚 교육' 은 목록에서 제거했다.
 *   시트에 남아 있는 과거 행은 지우지 않고 읽을 때만 '지출' 로 정규화한다.
 *   (Budget.gs 의 normalizeBudgetGroup_ 참고)
 * ▸ 2026-12-29: 지출 소분류에 '🎁 선물' 을 다시 추가했다 (🎉 경조사 바로 뒤).
 */
const BUDGET_CATEGORIES = {
  '수입': ['💼 주수입', '💰 부수입', '🎁 기타수입'],
  '저축': ['🏦 적금', '💵 예금', '🏡 청약', '📈 기타저축'],
  '투자': ['📊 주식', '🪙 코인', '🏘️ 부동산', '🎯 기타투자'],
  '지출': [
    '🍱 민희 점심', '🍚 식비', '🏠 주거', '💡 공과금', '📱 통신', '🚇 교통', '🛡️ 보험', '💳 세금',
    '🍽️ 외식', '🛍️ 쇼핑', '🎬 문화생활', '🏥 의료', '✈️ 여행', '🎉 경조사', '🎁 선물', '📦 기타',
  ],
};

/**
 * 대분류 → 색상/부호 매핑 (UI 카드 색상용).
 */
const BUDGET_GROUP_META = {
  '수입': { sign: '+', color: '#2563eb' }, // 파랑
  '저축': { sign: '-', color: '#059669' }, // 초록
  '투자': { sign: '-', color: '#d97706' }, // 주황
  '지출': { sign: '-', color: '#ea580c' }, // 연주황
};
