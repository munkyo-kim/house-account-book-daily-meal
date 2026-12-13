/**
 * Auth.gs
 * ─────────────────────────────────────────────────────────────
 * 이메일 화이트리스트 기반 접근 제어.
 * - 사용자 목록(Users.gs: 앱 설정에서 저장한 값, 없으면 CONFIG.USERS)에 등록된
 *   구글 계정만 웹앱 사용 가능.
 * - 모든 서버 함수 진입점에서 requireAuth_() 를 호출해 검증.
 * ─────────────────────────────────────────────────────────────
 */

/**
 * 현재 로그인한 사용자의 이메일을 반환.
 * 웹앱을 "Execute as: User accessing the web app" 으로 배포하면
 * Session.getActiveUser() 가 호출자 이메일을 돌려줍니다.
 */
function getCurrentUserEmail_() {
  try {
    var email = Session.getActiveUser().getEmail();
    return (email || '').toLowerCase().trim();
  } catch (e) {
    return '';
  }
}

/**
 * 현재 사용자가 허용 목록에 있는지 확인.
 */
function isAuthorized_() {
  var email = getCurrentUserEmail_();
  if (!email) return false;
  return findUser_(email) !== null;
}

/**
 * 인증 실패 시 예외를 던지는 가드.
 * 모든 CRUD 함수의 첫 줄에서 호출.
 */
function requireAuth_() {
  if (!isAuthorized_()) {
    throw new Error(
      '접근 권한이 없습니다. 관리자에게 이 이메일로 요청해 주세요: ' +
      (getCurrentUserEmail_() || '(이메일 확인 불가)')
    );
  }
}

/**
 * 클라이언트 초기 로드시 사용자/설정 정보를 반환.
 * - 인증 실패해도 친절한 "접근 권한 없음" 화면을 보여주기 위해 throw 하지 않음.
 * - 대신 비인증 사용자에게는 최소 정보(email, allowedContact)만 반환.
 */
function getAppBootstrap() {
  var email = getCurrentUserEmail_();
  var me = findUser_(email);
  var contact = (getAllowedEmails_()[0]) || '';

  if (!me) {
    return {
      authorized: false,
      email: email,
      allowedContact: contact,
      appTitle: CONFIG.APP_TITLE,
    };
  }

  return {
    authorized: true,
    email: email,
    nickname: me.nickname,            // 우측 상단에 이메일 대신 표시
    defaultMember: me.defaultMember,  // 새 거래 입력 시 구성원 기본값
    allowedContact: contact,
    appTitle: CONFIG.APP_TITLE,
    members: CONFIG.MEMBERS,
    budgetCategories: BUDGET_CATEGORIES,
    budgetGroupMeta: BUDGET_GROUP_META,
    currencySymbol: CONFIG.CURRENCY_SYMBOL,
  };
}
