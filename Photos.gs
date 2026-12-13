/**
 * Photos.gs
 * ─────────────────────────────────────────────────────────────
 * 식단 달력의 일별 음식 사진 저장/조회/삭제.
 *
 * 구조:
 * - 실제 이미지 파일은 Drive 의 "우리집-식단사진" 폴더에 저장.
 *   (앱이 첫 업로드 시 자동 생성하고 ALLOWED_EMAILS 전원에게 편집자 권한 공유.)
 *   폴더 ID 는 PropertiesService 에 캐시.
 * - 메타데이터(어느 날짜에 어느 fileId)는 식단 스프레드시트의 `사진` 시트에 1행 = 1날짜.
 * - 한 날짜에는 사진 1장만 (중복 업로드 시 기존 파일 trash 후 교체).
 *
 * 클라이언트 ↔ 서버 이미지 전송:
 * - addPhoto: 클라가 base64 dataURL 을 보내고, 서버가 디코드해서 Drive 에 파일 생성.
 * - getPhoto: 서버가 Drive 에서 읽어서 base64 dataURL 로 반환.
 * - 클라이언트는 업로드 전에 Canvas 로 1280px 이하, JPEG q=0.7 로 압축해서 보냄.
 * ─────────────────────────────────────────────────────────────
 */

// PropertiesService 키 (사진 폴더 ID 캐시용)
var PHOTOS_FOLDER_PROP_KEY = 'PHOTOS_FOLDER_ID';
var PHOTOS_FOLDER_NAME = '우리집-식단사진';

/**
 * 사진을 저장할 Drive 폴더 반환. 없으면 생성하고 ALLOWED_EMAILS 전원에게 공유.
 */
function getPhotosFolder_() {
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty(PHOTOS_FOLDER_PROP_KEY);

  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {
      // 폴더가 삭제되었거나 권한 문제 → 새로 만들기로 폴백
      props.deleteProperty(PHOTOS_FOLDER_PROP_KEY);
    }
  }

  var folder = DriveApp.createFolder(PHOTOS_FOLDER_NAME + (CONFIG.ENV === 'test' ? ' (TEST)' : ''));

  // 가족 이메일 전원에게 편집자 권한 공유
  var emails = CONFIG.ALLOWED_EMAILS || [];
  for (var i = 0; i < emails.length; i++) {
    var em = String(emails[i] || '').trim();
    if (!em) continue;
    try {
      folder.addEditor(em);
    } catch (e) {
      // 본인이거나 이미 권한 있는 경우 등은 무시
    }
  }

  props.setProperty(PHOTOS_FOLDER_PROP_KEY, folder.getId());
  return folder;
}

/**
 * 사진 시트 행(배열)을 객체로 변환.
 * 헤더: id, 날짜, fileId, mimeType, 생성일시, 수정일시
 */
function photoRowToObject_(row) {
  return {
    id: String(row[0] || ''),
    date: row[1] instanceof Date
      ? Utilities.formatDate(row[1], Session.getScriptTimeZone(), 'yyyy-MM-dd')
      : String(row[1] || ''),
    fileId: String(row[2] || ''),
    mimeType: String(row[3] || 'image/jpeg'),
    createdAt: row[4] || '',
    updatedAt: row[5] || '',
  };
}

/**
 * 주어진 날짜의 사진 행 인덱스(1-based, 헤더 제외 X) 반환. 없으면 -1.
 */
function findPhotoRowByDate_(sheet, date) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var values = sheet.getRange(2, 1, lastRow - 1, PHOTOS_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    var d = values[i][1];
    var ds = d instanceof Date
      ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd')
      : String(d || '');
    if (ds === date) {
      return { rowIndex: i + 2, row: values[i] };
    }
  }
  return -1;
}

/**
 * data: { date: 'YYYY-MM-DD', dataUrl: 'data:image/jpeg;base64,...' }
 * 반환: { date, dataUrl } — 새로 저장된 이미지의 dataUrl (클라가 즉시 표시 가능하도록)
 */
function addPhoto(data) {
  requireAuth_();

  if (!data || !data.date || !data.dataUrl) {
    throw new Error('사진 정보가 부족합니다.');
  }

  // dataURL 파싱: "data:image/jpeg;base64,xxxxx"
  var m = String(data.dataUrl).match(/^data:([^;]+);base64,(.+)$/);
  if (!m) {
    throw new Error('이미지 형식이 올바르지 않습니다.');
  }
  var mimeType = m[1];
  var base64 = m[2];
  var bytes = Utilities.base64Decode(base64);

  // 너무 큰 파일은 거부 (대략 8MB 이상)
  if (bytes.length > 8 * 1024 * 1024) {
    throw new Error('사진이 너무 큽니다. 더 작은 사진으로 시도해 주세요.');
  }

  var folder = getPhotosFolder_();
  var sheet = getPhotosDataSheet_();
  var existing = findPhotoRowByDate_(sheet, data.date);
  var now = new Date();

  // 기존 사진이 있으면 Drive 파일 삭제
  if (existing && existing.rowIndex) {
    try {
      var oldFile = DriveApp.getFileById(String(existing.row[2] || ''));
      oldFile.setTrashed(true);
    } catch (e) { /* 이미 없으면 무시 */ }
  }

  // 새 파일 저장
  var ext = (mimeType === 'image/png') ? 'png' : 'jpg';
  var fileName = data.date + '.' + ext;
  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var file = folder.createFile(blob);

  if (existing && existing.rowIndex) {
    // 행 업데이트
    sheet.getRange(existing.rowIndex, 1, 1, PHOTOS_HEADERS.length).setValues([[
      String(existing.row[0] || Utilities.getUuid()),
      data.date,
      file.getId(),
      mimeType,
      existing.row[4] || now,
      now,
    ]]);
  } else {
    // 새 행
    sheet.appendRow([
      Utilities.getUuid(),
      data.date,
      file.getId(),
      mimeType,
      now,
      now,
    ]);
  }

  return {
    date: data.date,
    dataUrl: data.dataUrl, // 클라가 보낸 그대로 돌려줌 (이미 압축돼 있음)
  };
}

/**
 * 여러 날짜의 사진을 한 번에 dataURL 로 반환.
 * 반환: { 'YYYY-MM-DD': dataUrl, ... }  (사진 없는 날짜는 키 자체가 빠짐)
 *
 * 한 호출당 5장 정도가 적당 (Apps Script 응답 크기/실행시간 고려).
 * 시트는 한 번만 읽고, 매칭되는 행만 Drive 에서 읽어 base64 인코딩.
 */
function getPhotosBatch(dates) {
  requireAuth_();
  if (!dates || !dates.length) return {};

  var sheet = getPhotosDataSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return {};

  var values = sheet.getRange(2, 1, lastRow - 1, PHOTOS_HEADERS.length).getValues();
  var tz = Session.getScriptTimeZone();

  var wanted = {};
  for (var i = 0; i < dates.length; i++) {
    if (dates[i]) wanted[String(dates[i])] = true;
  }

  var result = {};
  for (var j = 0; j < values.length; j++) {
    var row = values[j];
    var rdate = row[1] instanceof Date
      ? Utilities.formatDate(row[1], tz, 'yyyy-MM-dd')
      : String(row[1] || '');
    if (!wanted[rdate]) continue;

    var fileId = String(row[2] || '');
    if (!fileId) continue;

    try {
      var file = DriveApp.getFileById(fileId);
      var blob = file.getBlob();
      var mime = blob.getContentType() || String(row[3] || 'image/jpeg');
      result[rdate] = 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) {
      // 파일 사라짐/권한 문제 — 조용히 스킵
    }
  }

  return result;
}

/**
 * 특정 날짜의 사진을 dataURL 로 반환. 없으면 null.
 */
function getPhoto(date) {
  requireAuth_();
  if (!date) return null;

  var sheet = getPhotosDataSheet_();
  var existing = findPhotoRowByDate_(sheet, date);
  if (!existing || !existing.rowIndex) return null;

  var fileId = String(existing.row[2] || '');
  if (!fileId) return null;

  try {
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var mime = blob.getContentType() || String(existing.row[3] || 'image/jpeg');
    var b64 = Utilities.base64Encode(blob.getBytes());
    return {
      date: date,
      dataUrl: 'data:' + mime + ';base64,' + b64,
    };
  } catch (e) {
    // 파일이 삭제되었으면 시트 행도 정리
    try {
      sheet.deleteRow(existing.rowIndex);
    } catch (ee) {}
    return null;
  }
}

/**
 * 특정 날짜의 사진 삭제.
 */
function deletePhoto(date) {
  requireAuth_();
  if (!date) throw new Error('날짜가 필요합니다.');

  var sheet = getPhotosDataSheet_();
  var existing = findPhotoRowByDate_(sheet, date);
  if (!existing || !existing.rowIndex) return { date: date, deleted: false };

  var fileId = String(existing.row[2] || '');
  if (fileId) {
    try {
      DriveApp.getFileById(fileId).setTrashed(true);
    } catch (e) { /* 이미 없으면 무시 */ }
  }
  sheet.deleteRow(existing.rowIndex);
  return { date: date, deleted: true };
}

/**
 * 주어진 연/월에 사진이 있는 날짜들의 'YYYY-MM-DD' 배열 반환.
 * 캘린더에 점 표시할 때 사용.
 */
function listPhotoDatesForMonth_(year, month) {
  var sheet = getPhotosDataSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var values = sheet.getRange(2, 1, lastRow - 1, PHOTOS_HEADERS.length).getValues();
  var tz = Session.getScriptTimeZone();
  var prefix = year + '-' + (month < 10 ? '0' + month : String(month));
  var dates = [];

  for (var i = 0; i < values.length; i++) {
    var d = values[i][1];
    var ds = d instanceof Date
      ? Utilities.formatDate(d, tz, 'yyyy-MM-dd')
      : String(d || '');
    if (ds.indexOf(prefix) === 0) dates.push(ds);
  }
  return dates;
}
