/**
 * Budget.gs
 * ─────────────────────────────────────────────────────────────
 * 거래내역 CRUD + 월별 요약.
 * 모든 함수는 클라이언트에서 google.script.run 으로 직접 호출됨.
 * 첫 줄에서 requireAuth_() 로 권한 검증.
 * ─────────────────────────────────────────────────────────────
 */

/**
 * 과거 데이터 호환 (필수)
 * ─────────────────────────────────────────────────────────────
 * 운영 시트(`거래내역`)의 과거 행에는 대분류가 '고정지출' / '변동지출' 로 저장되어 있다.
 * 2026-12 개편으로 두 대분류가 '지출' 하나로 합쳐졌으므로,
 * 읽을 때만 '지출' 로 바꿔서 요약·필터·차트·리포트에 누락 없이 합산한다.
 *
 * ※ 시트의 과거 데이터 자체는 절대 덮어쓰지 않는다. (읽기 시 정규화만 수행)
 *   사용자가 그 행을 직접 수정해 저장할 때만 '지출' 로 바뀐다.
 */
const LEGACY_BUDGET_GROUPS_ = { '고정지출': '지출', '변동지출': '지출' };

/**
 * 예전에 쓰던 소분류 중 목록에서 빠진 것들.
 * 과거 행을 수정할 때 '알 수 없는 카테고리' 로 막히지 않도록 '지출' 로 인정한다.
 */
const LEGACY_BUDGET_CATEGORIES_ = { '💸 용돈': '지출', '📚 교육': '지출' };

/**
 * 대분류 값을 현재 기준으로 정규화. (모르는 값은 그대로 둔다 → 요약에서 무시됨)
 */
function normalizeBudgetGroup_(group) {
  var g = String(group == null ? '' : group).trim();
  return LEGACY_BUDGET_GROUPS_[g] || g;
}

/**
 * 대분류 문자열로 카테고리가 유효한지 확인하고,
 * 카테고리 문자열에서 대분류를 역추적.
 */
function resolveBudgetGroup_(category) {
  for (var group in BUDGET_CATEGORIES) {
    if (BUDGET_CATEGORIES[group].indexOf(category) !== -1) return group;
  }
  // 목록에서 빠진 예전 소분류도 '지출' 로 인정 (과거 행 편집용)
  if (LEGACY_BUDGET_CATEGORIES_[category]) return LEGACY_BUDGET_CATEGORIES_[category];
  return null;
}

/**
 * Row 배열 → 객체로 변환.
 * 대분류는 읽는 시점에 정규화한다. (과거 '고정지출'/'변동지출' → '지출')
 */
function budgetRowToObject_(row) {
  return {
    id:        row[0],
    date:      row[1] instanceof Date ? Utilities.formatDate(row[1], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(row[1] || ''),
    member:    String(row[2] || ''),
    group:     normalizeBudgetGroup_(row[3]),
    category:  String(row[4] || ''),
    budget:    Number(row[5]) || 0,
    actual:    Number(row[6]) || 0,
    note:      String(row[7] || ''),
    createdAt: row[8] ? String(row[8]) : '',
    updatedAt: row[9] ? String(row[9]) : '',
  };
}

/**
 * 객체 → 시트 row 배열.
 */
function budgetObjectToRow_(obj) {
  return [
    obj.id,
    obj.date, // yyyy-MM-dd 문자열로 저장 (시간대 이슈 회피)
    obj.member || '',
    obj.group || '',
    obj.category || '',
    Number(obj.budget) || 0,
    Number(obj.actual) || 0,
    obj.note || '',
    obj.createdAt || '',
    obj.updatedAt || '',
  ];
}

/**
 * 입력값 검증.
 */
function validateTransaction_(data) {
  if (!data) throw new Error('입력 데이터가 없습니다.');
  if (!data.date || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    throw new Error('날짜 형식이 올바르지 않습니다 (YYYY-MM-DD).');
  }
  if (!data.category) throw new Error('카테고리를 선택해 주세요.');

  var group = resolveBudgetGroup_(data.category);
  if (!group) throw new Error('알 수 없는 카테고리입니다: ' + data.category);

  if (data.member && CONFIG.MEMBERS.indexOf(data.member) === -1) {
    throw new Error('구성원이 올바르지 않습니다: ' + data.member);
  }

  var budget = Number(data.budget);
  var actual = Number(data.actual);
  if (isNaN(budget) || budget < 0) throw new Error('예산은 0 이상의 숫자여야 합니다.');
  if (isNaN(actual) || actual < 0) throw new Error('결산은 0 이상의 숫자여야 합니다.');

  return {
    date:     data.date,
    member:   data.member || CONFIG.MEMBERS[0],
    group:    group,
    category: data.category,
    budget:   budget,
    actual:   actual,
    note:     String(data.note || '').slice(0, 500),
  };
}

/**
 * ── CREATE ──
 */
function addTransaction(data) {
  requireAuth_();
  var clean = validateTransaction_(data);
  var now = new Date().toISOString();

  return appendBudgetRow_({
    id: Utilities.getUuid(),
    date: clean.date,
    member: clean.member,
    group: clean.group,
    category: clean.category,
    budget: clean.budget,
    actual: clean.actual,
    note: clean.note,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * 시트에 거래 한 줄을 추가하는 내부 헬퍼 (검증 없음).
 * - 일일 자동 등록 트리거(Recurring.gs)처럼 Session.getActiveUser() 가 비어 있는
 *   컨텍스트에서 쓰기 위한 것. 그런 경우 requireAuth_() 를 타지 않는다.
 * - 반대로 웹 요청(로그인 사용자가 있는 경우)에서 이 함수가 불리면
 *   반드시 requireAuth_() 를 통과해야 한다. → 화이트리스트 밖 계정이
 *   google.script.run 으로 직접 불러 시트에 쓸 수 없다.
 */
function appendBudgetRow_(obj) {
  if (getCurrentUserEmail_()) requireAuth_();

  var now = new Date().toISOString();
  var row = budgetObjectToRow_({
    id:        obj.id || Utilities.getUuid(),
    date:      obj.date,
    member:    obj.member || CONFIG.MEMBERS[0],
    group:     normalizeBudgetGroup_(obj.group),
    category:  obj.category,
    budget:    Number(obj.budget) || 0,
    actual:    Number(obj.actual) || 0,
    note:      String(obj.note || '').slice(0, 500),
    createdAt: obj.createdAt || now,
    updatedAt: obj.updatedAt || now,
  });

  getBudgetDataSheet_().appendRow(row);
  return budgetRowToObject_(row);
}

/**
 * ── UPDATE ──
 */
function updateTransaction(id, data) {
  requireAuth_();
  if (!id) throw new Error('id 가 필요합니다.');
  var clean = validateTransaction_(data);

  var sheet = getBudgetDataSheet_();
  var rowIndex = findRowById_(sheet, id);
  if (rowIndex === -1) throw new Error('해당 거래를 찾을 수 없습니다.');

  var existing = sheet.getRange(rowIndex, 1, 1, BUDGET_HEADERS.length).getValues()[0];
  var obj = budgetRowToObject_(existing);

  obj.date     = clean.date;
  obj.member   = clean.member;
  obj.group    = clean.group;
  obj.category = clean.category;
  obj.budget   = clean.budget;
  obj.actual   = clean.actual;
  obj.note     = clean.note;
  obj.updatedAt = new Date().toISOString();

  var row = budgetObjectToRow_(obj);
  sheet.getRange(rowIndex, 1, 1, row.length).setValues([row]);
  return budgetRowToObject_(row);
}

/**
 * ── DELETE ──
 */
function deleteTransaction(id) {
  requireAuth_();
  if (!id) throw new Error('id 가 필요합니다.');
  var sheet = getBudgetDataSheet_();
  var rowIndex = findRowById_(sheet, id);
  if (rowIndex === -1) throw new Error('해당 거래를 찾을 수 없습니다.');
  sheet.deleteRow(rowIndex);
  return { ok: true, id: id };
}

/**
 * ── LIST (월별) ──
 *   year: 2026, month: 4 (1~12)
 */
function listTransactions(year, month) {
  requireAuth_();
  year = Number(year);
  month = Number(month);
  if (!year || !month || month < 1 || month > 12) {
    throw new Error('year / month 가 올바르지 않습니다.');
  }

  var sheet = getBudgetDataSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return { transactions: [], summary: emptyBudgetSummary_() };

  var values = sheet.getRange(2, 1, last - 1, BUDGET_HEADERS.length).getValues();
  var prefix = year + '-' + padTwo_(month) + '-';

  var items = [];
  for (var i = 0; i < values.length; i++) {
    var obj = budgetRowToObject_(values[i]);
    if (obj.date && obj.date.indexOf(prefix) === 0) {
      items.push(obj);
    }
  }

  // 날짜 오름차순 정렬 후 같은 날짜 내에서는 생성일시 오름차순
  items.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || '') < (b.createdAt || '') ? -1 : 1;
  });

  return {
    transactions: items,
    summary: summarize_(items),
  };
}

/**
 * 월별 요약 계산.
 */
function summarize_(items) {
  var s = emptyBudgetSummary_();
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    // 과거 '고정지출'/'변동지출' 행도 '지출' 로 합산된다.
    var g = normalizeBudgetGroup_(it.group);
    if (!s.byGroup[g]) continue;
    s.byGroup[g].budget += it.budget;
    s.byGroup[g].actual += it.actual;

    if (!s.byCategory[it.category]) {
      s.byCategory[it.category] = { group: g, budget: 0, actual: 0 };
    }
    s.byCategory[it.category].budget += it.budget;
    s.byCategory[it.category].actual += it.actual;
  }

  // 잉여 현금 = 수입 - (저축 + 투자 + 지출)
  var income = s.byGroup['수입'].actual;
  var outflow =
    s.byGroup['저축'].actual +
    s.byGroup['투자'].actual +
    s.byGroup['지출'].actual;
  s.surplus = income - outflow;
  s.totalIncome = income;
  s.totalOutflow = outflow;
  return s;
}

function emptyBudgetSummary_() {
  var byGroup = {};
  for (var g in BUDGET_CATEGORIES) {
    byGroup[g] = { budget: 0, actual: 0 };
  }
  return {
    byGroup: byGroup,
    byCategory: {},
    surplus: 0,
    totalIncome: 0,
    totalOutflow: 0,
  };
}

/**
 * id 로 행 번호 찾기 (1-based). 없으면 -1.
 */
function findRowById_(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) return i + 2;
  }
  return -1;
}

function padTwo_(n) {
  n = Number(n);
  return n < 10 ? '0' + n : String(n);
}
