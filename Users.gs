/**
 * Users.gs
 * ─────────────────────────────────────────────────────────────
 * 사용자(이메일 / 닉네임 / 새 거래 기본 구성원) 관리.
 *
 * ▸ 저장 위치
 *   - 앱의 ⚙ > 사용자 설정에서 저장한 값은 이 Apps Script 프로젝트의
 *     Script Properties(키: USERS_JSON)에 저장된다.
 *   - 저장된 값이 없으면 Config.gs 의 CONFIG.USERS(최초 기본값)를 사용한다.
 *   - 프로젝트마다 따로 저장되므로 운영/테스트 설정이 서로 섞이지 않는다.
 *   - 설정을 Config.gs 값으로 되돌리고 싶으면 Script Properties 에서
 *     USERS_JSON 항목을 삭제하면 된다.
 *
 * ▸ 사용자 객체
 *   { email: 'a@gmail.com', nickname: '문교', defaultMember: '문교' }
 *   - email          : 접근을 허용할 구글 계정 (소문자로 저장)
 *   - nickname       : 화면 우측 상단에 이메일 대신 보여줄 이름
 *   - defaultMember  : 새 거래 입력 시 "구성원"의 기본 선택값 (CONFIG.MEMBERS 중 하나)
 * ─────────────────────────────────────────────────────────────
 */

const USERS_PROP_KEY = 'USERS_JSON';
const USERS_MAX = 20;
const NICKNAME_MAX = 20;
const EMAIL_RE_ = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 한 번의 실행(요청) 동안만 유효한 메모. (Apps Script 는 호출마다 전역이 새로 만들어짐)
var usersMemo_ = null;

function normalizeEmail_(e) {
  return String(e == null ? '' : e).trim().toLowerCase();
}

function memberOrDefault_(m) {
  var members = CONFIG.MEMBERS || [];
  m = String(m == null ? '' : m).trim();
  return members.indexOf(m) !== -1 ? m : (members[0] || '');
}

/**
 * 사용자 배열을 검증·정규화. 문제가 있으면 한국어 메시지로 throw.
 * @param {Array} list        입력 사용자 배열
 * @param {string=} mustHave  이 이메일은 반드시 목록에 있어야 함 (본인 삭제 방지)
 */
function cleanUsers_(list, mustHave) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('사용자는 1명 이상 있어야 해요.');
  }
  if (list.length > USERS_MAX) {
    throw new Error('사용자는 최대 ' + USERS_MAX + '명까지 등록할 수 있어요.');
  }

  var seen = {};
  var out = [];
  list.forEach(function (u) {
    u = u || {};
    var email = normalizeEmail_(u.email);
    if (!EMAIL_RE_.test(email)) {
      throw new Error('이메일 형식이 올바르지 않아요: ' + (email || '(비어 있음)'));
    }
    if (seen[email]) {
      throw new Error('같은 이메일이 두 번 들어 있어요: ' + email);
    }
    seen[email] = true;

    var nickname = String(u.nickname == null ? '' : u.nickname).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (nickname.length > NICKNAME_MAX) {
      throw new Error('닉네임은 ' + NICKNAME_MAX + '자 이하로 입력해 주세요: ' + nickname.slice(0, 8) + '…');
    }
    if (!nickname) nickname = email.split('@')[0];

    out.push({ email: email, nickname: nickname, defaultMember: memberOrDefault_(u.defaultMember) });
  });

  if (mustHave && !seen[normalizeEmail_(mustHave)]) {
    throw new Error('현재 로그인한 본인 계정(' + normalizeEmail_(mustHave) + ')은 목록에서 삭제할 수 없어요.');
  }
  return out;
}

/** Config.gs 의 최초 기본값. 잘못 적혀 있어도 앱이 죽지 않도록 관대하게 처리. */
function getSeedUsers_() {
  var seed = [];
  (CONFIG.USERS || []).forEach(function (u) {
    var email = normalizeEmail_(u && u.email);
    if (!EMAIL_RE_.test(email)) return;
    seed.push({
      email: email,
      nickname: String((u && u.nickname) || '').trim() || email.split('@')[0],
      defaultMember: memberOrDefault_(u && u.defaultMember),
    });
  });
  return seed;
}

/**
 * 현재 유효한 사용자 목록.
 * 저장된 값(USERS_JSON)이 없거나 깨져 있으면 Config 기본값으로 대체 → 잠기는 일이 없도록.
 */
function getUsers_() {
  if (usersMemo_) return usersMemo_;

  var users = null;
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(USERS_PROP_KEY);
    if (raw) users = cleanUsers_(JSON.parse(raw));
  } catch (e) {
    Logger.log('[Users] 저장된 사용자 설정을 읽지 못해 Config 기본값을 사용합니다: ' + e.message);
    users = null;
  }
  if (!users || users.length === 0) users = getSeedUsers_();

  usersMemo_ = users;
  return users;
}

function getAllowedEmails_() {
  return getUsers_().map(function (u) { return u.email; });
}

function findUser_(email) {
  email = normalizeEmail_(email);
  if (!email) return null;
  var users = getUsers_();
  for (var i = 0; i < users.length; i++) {
    if (users[i].email === email) return users[i];
  }
  return null;
}

// ─────────────────────────────────────────────────────────
// 클라이언트에서 호출하는 함수 (google.script.run)
// ─────────────────────────────────────────────────────────

/** 설정 화면용: 사용자 목록 + 선택 가능한 구성원 + 현재 로그인한 이메일 */
function getUserSettings() {
  requireAuth_();
  return {
    me: getCurrentUserEmail_(),
    members: CONFIG.MEMBERS,
    users: getUsers_(),
  };
}

/**
 * 사용자 목록 저장. 저장 후 "현재 사용자" 기준의 닉네임/기본 구성원을 돌려준다.
 * 안전장치: 본인 이메일은 목록에서 빠질 수 없음 (스스로 접근 권한을 잃는 사고 방지).
 */
function saveUserSettings(users) {
  requireAuth_();
  var me = getCurrentUserEmail_();

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var clean = cleanUsers_(users, me);
    PropertiesService.getScriptProperties().setProperty(USERS_PROP_KEY, JSON.stringify(clean));
    usersMemo_ = null;

    var mine = findUser_(me);
    return {
      me: me,
      members: CONFIG.MEMBERS,
      users: getUsers_(),
      nickname: mine.nickname,
      defaultMember: mine.defaultMember,
    };
  } finally {
    lock.releaseLock();
  }
}
