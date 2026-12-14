/**
 * Setup.gs
 * ─────────────────────────────────────────────────────────────
 * 데이터 시트 자동 초기화.
 * - 가계부 파일에 `거래내역` 시트가 없으면 생성 + 헤더 작성
 * - Apps Script IDE 에서 `initialSetup` 함수를 한 번 실행하면 끝.
 *   (자동 호출도 되지만 처음 한 번은 수동 실행을 권장 — 권한 동의 창이 뜹니다.)
 * ─────────────────────────────────────────────────────────────
 */

// 거래내역 시트 헤더 순서 (수정 금지 — 전체 코드가 이 순서를 가정)
const BUDGET_HEADERS = [
  'id', '날짜', '구성원', '대분류', '카테고리',
  '예산', '결산', '비고', '생성일시', '수정일시'
];

/**
 * 설정 파일의 스프레드시트 ID 가 실제로 열리는지 확인.
 * 실패하면 명확한 한국어 에러를 던짐.
 */
function openBudgetSpreadsheet_() {
  try {
    return SpreadsheetApp.openById(CONFIG.BUDGET_SPREADSHEET_ID);
  } catch (e) {
    throw new Error(
      '가계부 스프레드시트를 열 수 없습니다. Config.gs 의 BUDGET_SPREADSHEET_ID 를 확인해 주세요. (원본 오류: ' + e.message + ')'
    );
  }
}

/**
 * 지정된 스프레드시트에 이름의 시트가 없으면 생성하고 헤더를 씀.
 * 이미 있으면 헤더만 확인 (부족한 경우 보정).
 */
function ensureSheetWithHeaders_(spreadsheet, sheetName, headers) {
  var sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setFontWeight('bold')
      .setBackground('#f1f5f9');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, headers.length, 120);
    // id 컬럼은 조금 더 넓게
    sheet.setColumnWidth(1, 280);
    return sheet;
  }

  // 헤더가 비어있으면 씀
  var existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var needsHeader = existing.every(function (v) { return !v; });
  if (needsHeader) {
    sheet.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setFontWeight('bold')
      .setBackground('#f1f5f9');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * 가계부 거래내역 시트 반환 (없으면 생성).
 */
function getBudgetDataSheet_() {
  var ss = openBudgetSpreadsheet_();
  return ensureSheetWithHeaders_(ss, CONFIG.BUDGET_DATA_SHEET, BUDGET_HEADERS);
}

/**
 * ▶ 사용자가 Apps Script IDE 에서 처음에 한 번 실행할 함수.
 *   - 실행 방법: 왼쪽 파일 목록에서 Setup.gs 선택
 *                상단 함수 선택 드롭다운에서 `initialSetup` 선택 후 "실행" 클릭
 *   - 첫 실행 시 구글 권한 동의 창이 뜹니다. 전부 허용해 주세요.
 */
function initialSetup() {
  var budgetSheet = getBudgetDataSheet_();

  // 고정지출 자동 등록(매일 오전 6시 · 서울) 트리거 확보 — 이미 있으면 중복 생성 안 함
  var trigger = ensureRecurringTrigger_();

  var msg = [
    '✅ 초기 설정 완료!',
    '',
    '가계부 데이터 시트: ' + budgetSheet.getParent().getName() + ' > ' + budgetSheet.getName(),
    '',
    '고정지출 자동 등록: ' + trigger.message,
    '',
    '이제 "배포 > 새 배포" 로 웹앱을 배포하면 됩니다.',
  ].join('\n');

  Logger.log(msg);
  return msg;
}
