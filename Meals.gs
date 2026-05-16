/**
 * Meals.gs
 * ─────────────────────────────────────────────────────────────
 * 식단내역 CRUD.
 * ─────────────────────────────────────────────────────────────
 */

function mealRowToObject_(row) {
  return {
    id:        row[0],
    date:      row[1] instanceof Date ? Utilities.formatDate(row[1], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(row[1] || ''),
    // 식사구분이 비어있으면 (구버전 데이터) 저녁으로 폴백
    mealType:  String(row[2] || '저녁'),
    menu:      String(row[3] || ''),
    price:     Number(row[4]) || 0,
    note:      String(row[5] || ''),
    createdAt: row[6] ? String(row[6]) : '',
    updatedAt: row[7] ? String(row[7]) : '',
  };
}

function mealObjectToRow_(obj) {
  return [
    obj.id,
    obj.date,
    obj.mealType || MEAL_TYPES[0],
    obj.menu || '',
    Number(obj.price) || 0,
    obj.note || '',
    obj.createdAt || '',
    obj.updatedAt || '',
  ];
}

function validateMeal_(data) {
  if (!data) throw new Error('입력 데이터가 없습니다.');
  if (!data.date || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    throw new Error('날짜 형식이 올바르지 않습니다 (YYYY-MM-DD).');
  }
  if (!data.menu || !String(data.menu).trim()) {
    throw new Error('메뉴를 입력해 주세요.');
  }
  var mealType = data.mealType || MEAL_TYPES[0];
  if (MEAL_TYPES.indexOf(mealType) === -1) {
    throw new Error('식사구분이 올바르지 않습니다: ' + mealType);
  }
  var price = Number(data.price);
  if (isNaN(price) || price < 0) throw new Error('금액은 0 이상의 숫자여야 합니다.');

  return {
    date:     data.date,
    mealType: mealType,
    menu:     String(data.menu).trim().slice(0, 120),
    price:    price,
    note:     String(data.note || '').slice(0, 500),
  };
}

function findMealRowById_(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) return i + 2;
  }
  return -1;
}

/**
 * 같은 날짜 + 같은 식사구분 조합이 이미 있는지 확인.
 * (excludeId 가 주어지면 해당 id 의 행은 무시 — 수정 시 자기 자신 제외용)
 */
function isMealTypeTakenOnDate_(sheet, date, mealType, excludeId) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var values = sheet.getRange(2, 1, last - 1, MEALS_HEADERS.length).getValues();
  var tz = Session.getScriptTimeZone();
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var rid = String(row[0] || '');
    if (excludeId && rid === excludeId) continue;
    var rdate = row[1] instanceof Date
      ? Utilities.formatDate(row[1], tz, 'yyyy-MM-dd')
      : String(row[1] || '');
    var rtype = String(row[2] || '저녁');
    if (rdate === date && rtype === mealType) return true;
  }
  return false;
}

function addMeal(data) {
  requireAuth_();
  var clean = validateMeal_(data);
  var sheet = getMealsDataSheet_();

  if (isMealTypeTakenOnDate_(sheet, clean.date, clean.mealType, null)) {
    throw new Error(clean.date + ' 의 ' + clean.mealType + ' 메뉴는 이미 등록되어 있어요.');
  }

  var now = new Date().toISOString();
  var id = Utilities.getUuid();

  var row = mealObjectToRow_({
    id: id,
    date: clean.date,
    mealType: clean.mealType,
    menu: clean.menu,
    price: clean.price,
    note: clean.note,
    createdAt: now,
    updatedAt: now,
  });

  sheet.appendRow(row);
  return mealRowToObject_(row);
}

function updateMeal(id, data) {
  requireAuth_();
  if (!id) throw new Error('id 가 필요합니다.');
  var clean = validateMeal_(data);

  var sheet = getMealsDataSheet_();
  var rowIndex = findMealRowById_(sheet, id);
  if (rowIndex === -1) throw new Error('해당 식단을 찾을 수 없습니다.');

  if (isMealTypeTakenOnDate_(sheet, clean.date, clean.mealType, id)) {
    throw new Error(clean.date + ' 의 ' + clean.mealType + ' 메뉴는 이미 등록되어 있어요.');
  }

  var existing = sheet.getRange(rowIndex, 1, 1, MEALS_HEADERS.length).getValues()[0];
  var obj = mealRowToObject_(existing);

  obj.date     = clean.date;
  obj.mealType = clean.mealType;
  obj.menu     = clean.menu;
  obj.price    = clean.price;
  obj.note     = clean.note;
  obj.updatedAt = new Date().toISOString();

  var row = mealObjectToRow_(obj);
  sheet.getRange(rowIndex, 1, 1, row.length).setValues([row]);
  return mealRowToObject_(row);
}

function deleteMeal(id) {
  requireAuth_();
  if (!id) throw new Error('id 가 필요합니다.');
  var sheet = getMealsDataSheet_();
  var rowIndex = findMealRowById_(sheet, id);
  if (rowIndex === -1) throw new Error('해당 식단을 찾을 수 없습니다.');
  sheet.deleteRow(rowIndex);
  return { ok: true, id: id };
}

/**
 * 월별 식단 + 월 총지출 반환.
 */
function listMeals(year, month) {
  requireAuth_();
  year = Number(year);
  month = Number(month);
  if (!year || !month || month < 1 || month > 12) {
    throw new Error('year / month 가 올바르지 않습니다.');
  }

  var sheet = getMealsDataSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return { meals: [], totalPrice: 0 };

  var values = sheet.getRange(2, 1, last - 1, MEALS_HEADERS.length).getValues();
  var prefix = year + '-' + padTwo_(month) + '-';

  var items = [];
  var total = 0;
  for (var i = 0; i < values.length; i++) {
    var obj = mealRowToObject_(values[i]);
    if (obj.date && obj.date.indexOf(prefix) === 0) {
      items.push(obj);
      total += obj.price;
    }
  }

  items.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || '') < (b.createdAt || '') ? -1 : 1;
  });

  // 사진이 있는 날짜 목록도 같이 반환 (캘린더 점 표시용)
  var photoDates = [];
  try {
    photoDates = listPhotoDatesForMonth_(year, month);
  } catch (e) {
    // 사진 시트가 아직 없거나 권한 문제면 빈 배열로 폴백
  }

  return { meals: items, totalPrice: total, photoDates: photoDates };
}
