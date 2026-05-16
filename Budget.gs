/**
 * Budget.gs
 * ─────────────────────────────────────────────────────────────
 * 거래내역 CRUD + 월별 요약.
 * 모든 함수는 클라이언트에서 google.script.run 으로 직접 호출됨.
 * 첫 줄에서 requireAuth_() 로 권한 검증.
 * ─────────────────────────────────────────────────────────────
 */

/**
 * 대분류 문자열로 카테고리가 유효한지 확인하고,
 * 카테고리 문자열에서 대분류를 역추적.
 */
function resolveBudgetGroup_(category) {
  for (var group in BUDGET_CATEGORIES) {
    if (BUDGET_CATEGORIES[group].indexOf(category) !== -1) return group;
  }
  return null;
}

/**
 * Row 배열 → 객체로 변환.
 */
function budgetRowToObject_(row) {
  return {
    id:        row[0],
    date:      row[1] instanceof Date ? Utilities.formatDate(row[1], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(row[1] || ''),
    member:    String(row[2] || ''),
    group:     String(row[3] || ''),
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
  var sheet = getBudgetDataSheet_();
  var now = new Date().toISOString();
  var id = Utilities.getUuid();

  var row = budgetObjectToRow_({
    id: id,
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

  sheet.appendRow(row);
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
    if (!s.byGroup[it.group]) continue;
    s.byGroup[it.group].budget += it.budget;
    s.byGroup[it.group].actual += it.actual;

    if (!s.byCategory[it.category]) {
      s.byCategory[it.category] = { group: it.group, budget: 0, actual: 0 };
    }
    s.byCategory[it.category].budget += it.budget;
    s.byCategory[it.category].actual += it.actual;
  }

  // 잉여 현금 = 수입 - (저축 + 투자 + 고정지출 + 변동지출)
  var income = s.byGroup['수입'].actual;
  var outflow =
    s.byGroup['저축'].actual +
    s.byGroup['투자'].actual +
    s.byGroup['고정지출'].actual +
    s.byGroup['변동지출'].actual;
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
