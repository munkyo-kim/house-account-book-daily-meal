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
 * 테스트 프로젝트 전용 "로그인 생략" 스위치. (기본값: 꺼짐 = 로그인 필요)
 * ─────────────────────────────────────────────────────────────
 * - Script Properties 에 아래 두 값이 **모두** 있을 때만 true:
 *     ENV       = test
 *     SKIP_AUTH = true
 * - 운영 프로젝트에는 ENV / SKIP_AUTH 속성이 없으므로 항상 false →
 *   기존과 똑같이 구글 로그인 + 이메일 화이트리스트 검사가 동작한다.
 * - true 이면 "모든 사용자(익명) / 나로 실행" 으로 배포한 테스트 웹앱에서
 *   구글 계정 없이 들어온 방문자를 허용 목록의 첫 번째 사용자(보통 프로젝트 소유자)로 취급한다.
 *   ※ 이 상태에서는 링크를 아는 사람이면 누구나 테스트 시트를 읽고 쓸 수 있으므로
 *     테스트 프로젝트에만 쓴다. (TEST_ENV.md 참고)
 */
function isAuthSkipped_() {
  try {
    if (String(CONFIG.ENV || '').toLowerCase() !== 'test') return false; // 기본값: 로그인 필요
    var props = PropertiesService.getScriptProperties();
    var env = String(props.getProperty('ENV') || '').trim().toLowerCase();
    var skip = String(props.getProperty('SKIP_AUTH') || '').trim().toLowerCase();
    return env === 'test' && skip === 'true';
  } catch (e) {
    return false;
  }
}

/** 로그인 생략 시 방문자를 대신할 기본 사용자 이메일 (허용 목록의 첫 번째). */
function getAuthSkippedEmail_() {
  try {
    var users = getUsers_();
    if (users && users.length) return normalizeEmail_(users[0].email);
  } catch (e) { /* 아래 빈 값 반환 */ }
  return '';
}

/**
 * 현재 로그인한 사용자의 이메일을 반환.
 * 웹앱을 "Execute as: User accessing the web app" 으로 배포하면
 * Session.getActiveUser() 가 호출자 이메일을 돌려줍니다.
 * (테스트 환경에서 SKIP_AUTH=true 이고 이메일이 비어 있으면 기본 사용자로 대체)
 */
function getCurrentUserEmail_() {
  try {
    var email = Session.getActiveUser().getEmail();
    email = (email || '').toLowerCase().trim();
    if (email) return email;
  } catch (e) { /* 이메일을 얻지 못하면 아래에서 처리 */ }
  if (isAuthSkipped_()) return getAuthSkippedEmail_();
  return '';
}

/**
 * 현재 사용자가 허용 목록에 있는지 확인.
 */
function isAuthorized_() {
  if (isAuthSkipped_()) return true;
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
