/**
 * Recurring.gs
 * ─────────────────────────────────────────────────────────────
 * "고정지출" 탭 — 매달 지정한 날에 거래를 자동으로 추가한다.
 * 예) 매달 14일 · 대분류 지출 · 소분류 🛡️ 보험 · 금액 100,000원 · 비고 자동차보험
 *     → 매달 14일에 그 거래가 거래내역에 자동으로 추가된다.
 *
 * ▸ 저장 위치
 *   - 이 Apps Script 프로젝트의 Script Properties(키: RECURRING_TX_JSON) 에 JSON 배열로 저장.
 *   - 프로젝트마다 따로 저장되므로 운영/테스트 설정이 섞이지 않는다.
 *     (Users.gs 의 USERS_JSON 과 같은 방식)
 *
 * ▸ 항목(item) 객체
 *   {
 *     id: 'uuid',               // 고유 ID (값이 없으면 저장할 때 생성)
 *     day: 14,                  // 매달 실행일 (1~31). 그 날이 없는 달은 말일에 실행된다.
 *     member: '문교',            // 구성원 (CONFIG.MEMBERS 중 하나)
 *     group: '지출',             // 대분류 (수입 / 저축 / 투자 / 지출)
 *     category: '🛡️ 보험',        // 소분류 (BUDGET_CATEGORIES[group] 중 하나)
 *     amount: 100000,           // 결산 금액 (1원 이상)
 *     note: '자동차보험',         // 비고 (선택)
 *     enabled: true,            // 사용 여부 (false 면 자동 등록하지 않음)
 *     lastRunMonth: '2026-12'   // 마지막으로 자동 등록한 달 (YYYY-MM) — 중복 방지용
 *   }
 *
 * ▸ 자동 실행
 *   - 매일 오전 6시(Asia/Seoul) 일일 트리거가 runDailyRecurringTransactions() 를 실행한다.
 *   - 트리거는 initialSetup() 또는 saveRecurringTransactions() 에서 없으면 자동 생성한다.
 *   - 같은 달에 두 번 들어가지 않도록 lastRunMonth 로 막고,
 *     시트에 이미 같은 거래(날짜·구성원·대분류·소분류·금액·비고)가 있으면 건너뛴다.
 *
 * ▸ 직접 테스트
 *   - Apps Script 편집기에서 함수 선택 → `runDailyRecurringTransactions` 실행.
 *     "오늘" 을 기준으로 동작하므로, 테스트하려면 고정지출 항목의 실행일을
 *     오늘 날짜로 바꿔 저장한 뒤 실행하면 된다.
 * ─────────────────────────────────────────────────────────────
 */

const RECURRING_PROP_KEY = 'RECURRING_TX_JSON';
const RECURRING_MAX_ITEMS = 50;
const RECURRING_TZ = 'Asia/Seoul';
const RECURRING_FUNC_NAME = 'runDailyRecurringTransactions';

/**
 * 그 달의 마지막 날 (month 는 1~12).
 */
function lastDayOfMonth_(year, month) {
  return new Date(Number(year), Number(month), 0).getDate();
}

/**
 * 항목 하나를 검증·정규화. 문제가 있으면 한국어 메시지로 throw.
 */
function cleanRecurringItem_(item, idx) {
  item = item || {};
  var label = '고정지출 ' + ((idx || 0) + 1);

  var day = Math.round(Number(item.day));
  if (!day || day < 1 || day > 31) {
    throw new Error(label + ': 매달 실행일은 1~31 사이 숫자여야 해요.');
  }

  var category = String(item.category == null ? '' : item.category).trim();
  var group = resolveBudgetGroup_(category);
  if (!group) {
    throw new Error(label + ': 알 수 없는 소분류예요: ' + (category || '(비어 있음)'));
  }
  var groupGiven = normalizeBudgetGroup_(String(item.group == null ? '' : item.group).trim());
  if (groupGiven && groupGiven !== group) {
    throw new Error(label + ': 대분류(' + groupGiven + ')와 소분류(' + category + ')가 맞지 않아요.');
  }

  var amount = Math.round(Number(String(item.amount == null ? '' : item.amount).replace(/[^0-9]/g, '')));
  if (!amount || isNaN(amount) || amount < 1) {
    throw new Error(label + ': 금액은 1원 이상이어야 해요.');
  }

  var note = String(item.note == null ? '' : item.note)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 200);

  var lastRunMonth = String(item.lastRunMonth == null ? '' : item.lastRunMonth).trim();
  if (!/^\d{4}-\d{2}$/.test(lastRunMonth)) lastRunMonth = '';

  return {
    id:         String(item.id == null ? '' : item.id).trim().slice(0, 64),
    day:        day,
    member:     memberOrDefault_(item.member),
    group:      group,
    category:   category,
    amount:     amount,
    note:       note,
    enabled:    item.enabled !== false,
    lastRunMonth: lastRunMonth,
  };
}

/**
 * 목록 전체 검증·정규화. 저장 시 사용.
 */
function cleanRecurringList_(list) {
  if (!Array.isArray(list)) {
    throw new Error('고정지출 목록 형식이 올바르지 않아요.');
  }
  if (list.length > RECURRING_MAX_ITEMS) {
    throw new Error('고정지출은 최대 ' + RECURRING_MAX_ITEMS + '개까지 등록할 수 있어요.');
  }

  var seen = {};
  return list.map(function (item, i) {
    var it = cleanRecurringItem_(item, i);
    if (!it.id || seen[it.id]) it.id = Utilities.getUuid();
    seen[it.id] = true;
    return it;
  });
}

/**
 * 저장된 고정지출 목록을 읽는다. (관대하게: 망가진 항목은 건너뛰고 나머지는 살림)
 */
function getRecurringItems_() {
  var raw = '';
  try {
    raw = PropertiesService.getScriptProperties().getProperty(RECURRING_PROP_KEY) || '';
  } catch (e) {
    Logger.log('[Recurring] 스크립트 속성을 읽지 못했습니다: ' + e.message);
    return [];
  }
  if (!raw) return [];

  var parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    Logger.log('[Recurring] 저장된 고정지출 데이터가 깨져 있어 무시합니다: ' + e.message);
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  var out = [];
  parsed.forEach(function (item, i) {
    try {
      out.push(cleanRecurringItem_(item, i));
    } catch (e) {
      Logger.log('[Recurring] 항목을 읽지 못해 건너뜁니다: ' + e.message);
    }
  });
  return out;
}

/**
 * 매일 자동 등록 트리거가 없으면 만든다.
 * 실패해도 예외를 던지지 않고 결과만 돌려준다. (저장 자체를 막지 않기 위해)
 * @return {{ok: boolean, created: boolean, message: string}}
 */
function ensureRecurringTrigger_() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === RECURRING_FUNC_NAME) {
        return { ok: true, created: false, message: '매일 자동 등록 트리거가 이미 등록되어 있어요.' };
      }
    }
    ScriptApp.newTrigger(RECURRING_FUNC_NAME)
      .timeBased()
      .everyDays(1)
      .atHour(6)
      .inTimezone(RECURRING_TZ)
      .create();
    Logger.log('[Recurring] 일일 자동 등록 트리거를 생성했습니다.');
    return { ok: true, created: true, message: '매일 오전 6시(서울) 자동 등록 트리거를 만들었어요.' };
  } catch (e) {
    Logger.log('[Recurring] 트리거 등록 실패: ' + e.message);
    return {
      ok: false,
      created: false,
      message: '자동 실행 트리거를 만들지 못했어요: ' + e.message,
    };
  }
}

// ─────────────────────────────────────────────────────────
// 클라이언트에서 호출하는 함수 (google.script.run)
// ─────────────────────────────────────────────────────────

/** 설정 > 고정지출 탭: 목록 + 선택지(구성원/카테고리) */
function getRecurringTransactions() {
  requireAuth_();
  return {
    me: getCurrentUserEmail_(),
    items: getRecurringItems_(),
    members: CONFIG.MEMBERS,
    categories: BUDGET_CATEGORIES,
    groupMeta: BUDGET_GROUP_META,
  };
}

/**
 * 고정지출 목록 저장.
 * - 저장 후 트리거가 없으면 만들기를 시도한다. (실패해도 저장은 유지, 경고만 반환)
 * - lastRunMonth 는 클라이언트가 보내지 않아도 기존 값을 유지한다.
 */
function saveRecurringTransactions(list) {
  requireAuth_();

  var clean = cleanRecurringList_(list || []);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var existing = {};
    getRecurringItems_().forEach(function (it) {
      if (it.id) existing[it.id] = it;
    });
    clean.forEach(function (it) {
      var prev = existing[it.id];
      if (prev && !it.lastRunMonth) it.lastRunMonth = prev.lastRunMonth || '';
    });

    PropertiesService.getScriptProperties().setProperty(RECURRING_PROP_KEY, JSON.stringify(clean));
    return { items: clean, trigger: ensureRecurringTrigger_() };
  } finally {
    lock.releaseLock();
  }
}

// ─────────────────────────────────────────────────────────
// 자동 등록 실행 (트리거가 부르는 함수 — requireAuth_ 없음)
// ─────────────────────────────────────────────────────────

/**
 * 시트에 같은 거래가 이미 있는지 확인. (중복 방지 2차 안전장치)
 */
function budgetRowExists_(date, item) {
  try {
    var sheet = getBudgetDataSheet_();
    var last = sheet.getLastRow();
    if (last < 2) return false;

    var values = sheet.getRange(2, 1, last - 1, BUDGET_HEADERS.length).getValues();
    for (var i = 0; i < values.length; i++) {
      var r = values[i];
      var dateStr = r[1] instanceof Date
        ? Utilities.formatDate(r[1], RECURRING_TZ, 'yyyy-MM-dd')
        : String(r[1] || '');
      if (dateStr !== date) continue;
      if (String(r[2] || '') !== String(item.member || '')) continue;
      if (normalizeBudgetGroup_(String(r[3] || '')) !== item.group) continue;
      if (String(r[4] || '') !== item.category) continue;
      if (Math.round(Number(r[6]) || 0) !== Math.round(Number(item.amount) || 0)) continue;
      if (String(r[7] || '') !== String(item.note || '')) continue;
      return true;
    }
  } catch (e) {
    Logger.log('[Recurring] 중복 확인 중 오류: ' + e.message);
  }
  return false;
}

/**
 * ▶ 일일 트리거 실행 함수.
 *   매일 오전 6시(서울)에 실행되어, 오늘이 실행일인 고정지출을 거래내역에 추가한다.
 *   - enabled === false 인 항목은 건너뛴다.
 *   - 실행일이 29~31일인데 이번 달에 그 날이 없으면 말일에 실행한다.
 *   - lastRunMonth 가 이번 달이면 이미 등록된 것이므로 건너뛴다.
 *   - 등록 성공(또는 시트에 이미 있음) 후 lastRunMonth 를 이번 달로 저장한다.
 */
function runDailyRecurringTransactions() {
  var now = new Date();
  var year  = Number(Utilities.formatDate(now, RECURRING_TZ, 'yyyy'));
  var month = Number(Utilities.formatDate(now, RECURRING_TZ, 'MM'));
  var today = Number(Utilities.formatDate(now, RECURRING_TZ, 'dd'));

  var currentYM = year + '-' + padTwo_(month);
  var lastDay   = lastDayOfMonth_(year, month);

  var result = { created: 0, skipped: 0, added: [] };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var items = getRecurringItems_();
    if (!items.length) return result;

    var changed = false;

    items.forEach(function (it) {
      if (it.enabled === false) return;

      var isRunDay = (it.day === today) || (it.day > lastDay && today === lastDay);
      if (!isRunDay) return;

      if (it.lastRunMonth === currentYM) {
        result.skipped++;
        return;
      }

      var runDay = Math.min(it.day, lastDay);
      var date   = year + '-' + padTwo_(month) + '-' + padTwo_(runDay);

      // 시트에 이미 같은 거래가 있으면 추가하지 않고 이번 달은 완료로 표시
      if (budgetRowExists_(date, it)) {
        it.lastRunMonth = currentYM;
        changed = true;
        result.skipped++;
        Logger.log('[Recurring] 이미 같은 거래가 있어 건너뜁니다: ' + date + ' / ' + it.category);
        return;
      }

      var nowIso = new Date().toISOString();
      appendBudgetRow_({
        id:        Utilities.getUuid(),
        date:      date,
        member:    it.member,
        group:     it.group,
        category:  it.category,
        budget:    0,
        actual:    it.amount,
        note:      it.note,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      it.lastRunMonth = currentYM;
      changed = true;
      result.created++;
      result.added.push({ id: it.id, date: date, category: it.category, amount: it.amount });
    });

    if (changed) {
      PropertiesService.getScriptProperties()
        .setProperty(RECURRING_PROP_KEY, JSON.stringify(items));
    }

    Logger.log('[Recurring] ' + currentYM + ' 자동 등록 ' + result.created + '건 / 건너뜀 ' + result.skipped + '건');
    return result;
  } finally {
    lock.releaseLock();
  }
}
