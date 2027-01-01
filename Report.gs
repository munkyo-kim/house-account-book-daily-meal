/**
 * Report.gs
 * ─────────────────────────────────────────────────────────────
 * 매월 1일 자동 발송되는 전월 가계부 리포트.
 *
 * 트리거 설정 (Apps Script 편집기 좌측 ⏰ 트리거 → + 트리거 추가):
 *   - 실행할 함수: sendMonthlyReport
 *   - 이벤트 소스: 시간 기반
 *   - 시간 기반 트리거 유형: 월의 타이머
 *   - 요일 또는 날짜:  1 (매월 1일)
 *   - 시간대: 서울
 *   - 시간: 오전 8시 ~ 오전 9시
 *
 * 수신자 설정: Config.gs 의 REPORT_RECIPIENTS 배열 수정.
 *   웹앱 사용자(Users.gs)로 등록된 이메일만 발송됨.
 * ─────────────────────────────────────────────────────────────
 */

// ─────────────────────────────────────────────────────────
// 수신자 검증
// ─────────────────────────────────────────────────────────
function getReportRecipients_() {
  var allowed = getAllowedEmails_();
  return (CONFIG.REPORT_RECIPIENTS || []).filter(function (e) {
    return allowed.indexOf(String(e).toLowerCase().trim()) !== -1;
  });
}

// ─────────────────────────────────────────────────────────
// 메인 발송 함수
// ─────────────────────────────────────────────────────────
function sendMonthlyReport() {
  var recipients = getReportRecipients_();
  if (recipients.length === 0) {
    Logger.log('[Report] REPORT_RECIPIENTS 가 비어 있거나 웹앱 사용자에 없습니다.');
    return;
  }

  // 오늘 기준 전달 = 리포트 대상 월 (6월 1일 실행 → 5월 리포트)
  var today  = new Date();
  var rYear  = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
  var rMonth = today.getMonth() === 0 ? 12 : today.getMonth();

  // 3개월치 데이터 수집
  var m0     = report_getMonthData_(rYear, rMonth);
  var p1     = report_shiftMonth_(rYear, rMonth, -1);
  var m1     = report_getMonthData_(p1.year, p1.month);
  var p2     = report_shiftMonth_(rYear, rMonth, -2);
  var m2     = report_getMonthData_(p2.year, p2.month);

  var html = buildReportHtml_(
    rYear, rMonth, m0, m1, m2,
    { year: p1.year, month: p1.month },
    { year: p2.year, month: p2.month },
    today
  );

  MailApp.sendEmail({
    to:       recipients.join(','),
    subject:  rYear + '년 ' + rMonth + '월 가계부 리포트 · 미니뭉교',
    htmlBody: html,
  });

  Logger.log('[Report] ' + rYear + '년 ' + rMonth + '월 리포트 발송 완료 → ' + recipients.join(', '));
}

// ─────────────────────────────────────────────────────────
// 월 이동 헬퍼
// ─────────────────────────────────────────────────────────
function report_shiftMonth_(year, month, delta) {
  var d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

// ─────────────────────────────────────────────────────────
// 월별 데이터 수집
// 트리거 실행 시 requireAuth_() 를 우회해 직접 시트 접근
// ─────────────────────────────────────────────────────────
function report_getMonthData_(year, month) {
  try {
    var ss    = SpreadsheetApp.openById(CONFIG.BUDGET_SPREADSHEET_ID);
    var sheet = ss.getSheetByName(CONFIG.BUDGET_DATA_SHEET);
    if (!sheet || sheet.getLastRow() < 2) return report_emptyData_();

    var tz     = Session.getScriptTimeZone();
    var prefix = year + '-' + (month < 10 ? '0' + month : String(month)) + '-';
    var rows   = sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).getValues();

    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r[0]) continue;
      var dateStr = r[1] instanceof Date
        ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd')
        : String(r[1] || '');
      if (dateStr.indexOf(prefix) !== 0) continue;
      items.push({
        group:    String(r[3] || ''),
        category: String(r[4] || ''),
        actual:   Number(r[6]) || 0,
      });
    }
    return report_calcMetrics_(items);
  } catch (e) {
    Logger.log('[Report] 시트 읽기 오류 (' + year + '-' + month + '): ' + e.message);
    return report_emptyData_();
  }
}

function report_emptyData_() {
  return { income: 0, expense: 0, saving: 0, invest: 0, surplus: 0, byGroup: {}, byCategory: {} };
}

function report_calcMetrics_(items) {
  // 과거 '고정지출'/'변동지출' 행은 '지출' 로 합산한다. (Budget.gs normalizeBudgetGroup_)
  var byGroup    = { '수입': 0, '저축': 0, '투자': 0, '지출': 0 };
  var byCategory = {};

  items.forEach(function (it) {
    var g = normalizeBudgetGroup_(it.group);
    if (g in byGroup) byGroup[g] += it.actual;
    if (it.category) {
      if (!byCategory[it.category]) byCategory[it.category] = { group: g, actual: 0 };
      byCategory[it.category].actual += it.actual;
    }
  });

  var income  = byGroup['수입'];
  var expense = byGroup['지출'];
  var saving  = byGroup['저축'];
  var invest  = byGroup['투자'];
  return {
    income:     income,
    expense:    expense,
    saving:     saving,
    invest:     invest,
    surplus:    income - expense - saving - invest,
    byGroup:    byGroup,
    byCategory: byCategory,
  };
}

// ─────────────────────────────────────────────────────────
// 포맷 헬퍼
// ─────────────────────────────────────────────────────────
function report_fmtKRW_(n) {
  n = Math.round(Number(n) || 0);
  var abs = String(Math.abs(n));
  var parts = [];
  while (abs.length > 3) { parts.unshift(abs.slice(-3)); abs = abs.slice(0, -3); }
  if (abs) parts.unshift(abs);
  return (n < 0 ? '-' : '') + '₩' + parts.join(',');
}

function report_fmtManwon_(n) {
  n = Math.round(Number(n) || 0);
  return Math.round(n / 10000) + '만';
}

function report_fmtDiff_(cur, prev) {
  var diff = cur - prev;
  var pct  = prev > 0 ? (Math.abs(diff) / prev * 100).toFixed(1) : null;
  var sign = diff >= 0 ? '▲ ' : '▼ ';
  var text = sign + report_fmtKRW_(Math.abs(diff));
  if (pct !== null) text += ' (' + (diff >= 0 ? '+' : '-') + pct + '%)';
  return { text: text, up: diff >= 0 };
}

// ─────────────────────────────────────────────────────────
// HTML 이메일 빌드
// ─────────────────────────────────────────────────────────
function buildReportHtml_(rYear, rMonth, cur, prev, m2, prevInfo, m2Info, sentDate) {

  // 헤더 우측 발송일 — 리포트 대상 월이 아니라 실제 발송한 날짜를 찍는다.
  // (1월 1일 실행 → 전년 12월 리포트이므로 대상 월로 찍으면 "2026년 12월 1일 발송" 이 된다)
  var sent   = sentDate || new Date();
  var sentLabel = sent.getFullYear() + '년 ' + (sent.getMonth() + 1) + '월 ' + sent.getDate() + '일 발송';

  // 색상 팔레트
  var C = {
    ink:       '#18181b', ink2: '#3f3f46', muted: '#71717a',
    bg:        '#f5f5f4', surface: '#ffffff', surface2: '#fafaf9',
    border:    '#e4e4e7',
    income:    '#0e7c5c', incomeBg: '#ecf7f1',
    expense:   '#b84547', expenseBg: '#fbeef0',
    saving:    '#2563eb', invest: '#7c3aed',
    variable:  '#f97316',
    food:      '#c2410c', foodBg: '#fff1ea',
    minhee:    '#10b981',
  };

  // ── 공통 컴포넌트 ──────────────────────────────────────

  var secLabel = function (icon, text) {
    return '<p style="margin:24px 0 10px;font-size:11px;font-weight:500;color:' + C.muted +
           ';letter-spacing:0.06em;text-transform:uppercase;">' + icon + '&nbsp;&nbsp;' + text + '</p>';
  };

  var divider = function () {
    return '<div style="border-top:1px solid ' + C.border + ';margin:20px 0 0;"></div>';
  };

  var badge = function (text, color, bg) {
    return '<span style="font-size:11px;font-weight:500;padding:2px 8px;border-radius:99px;' +
           'background:' + bg + ';color:' + color + ';white-space:nowrap;font-variant-numeric:tabular-nums;">' +
           text + '</span>';
  };

  var diffBadge = function (curVal, prevVal, higherIsBetter) {
    if (prevVal === 0 && curVal === 0) return badge('변동 없음', C.muted, C.surface2);
    var d    = report_fmtDiff_(curVal, prevVal);
    var good = higherIsBetter ? d.up : !d.up;
    return badge(d.text, good ? C.income : C.expense, good ? C.incomeBg : C.expenseBg);
  };

  var compareRow = function (label, prevVal, curVal, higherIsBetter) {
    return '<tr style="border-bottom:1px solid ' + C.border + ';">' +
      '<td style="padding:9px 0;font-size:13px;color:' + C.muted + ';">' + label + '</td>' +
      '<td style="padding:9px 0;font-size:12px;color:' + C.muted + ';text-align:right;padding-right:10px;' +
          'font-variant-numeric:tabular-nums;">전달 ' + report_fmtKRW_(prevVal) + '</td>' +
      '<td style="padding:9px 0;text-align:right;">' + diffBadge(curVal, prevVal, higherIsBetter) + '</td>' +
    '</tr>';
  };

  var progressBar = function (pct, color) {
    return '<div style="height:5px;background:' + C.bg + ';border-radius:99px;overflow:hidden;margin-bottom:8px;">' +
      '<div style="width:' + Math.min(100, Math.round(pct)) + '%;height:100%;background:' + color + ';border-radius:99px;"></div>' +
    '</div>';
  };

  // 대분류 분석 블록 (바 + 들여쓰기 세부 항목)
  var analysisGroup = function (name, value, total, color) {
    var pct = total > 0 ? Math.round(value / total * 100) : 0;

    var subs = [];
    Object.keys(cur.byCategory).forEach(function (cat) {
      var d = cur.byCategory[cat];
      if (d.group === name && d.actual > 0) subs.push({ cat: cat, val: d.actual });
    });
    subs.sort(function (a, b) { return b.val - a.val; });

    var subsHtml = subs.map(function (s) {
      var subPct = value > 0 ? (s.val / value * 100).toFixed(1) : '0.0';
      return '<tr>' +
        '<td style="padding:5px 0 5px 16px;font-size:12px;color:' + C.muted + ';border-bottom:1px solid ' + C.border + ';">' + s.cat + '</td>' +
        '<td style="padding:5px 0;font-size:12px;color:' + C.muted + ';text-align:right;border-bottom:1px solid ' + C.border + ';">' + subPct + '%</td>' +
        '<td style="padding:5px 0;font-size:12px;font-weight:500;color:' + C.ink + ';text-align:right;border-bottom:1px solid ' + C.border + ';font-variant-numeric:tabular-nums;">' + report_fmtKRW_(s.val) + '</td>' +
      '</tr>';
    }).join('');

    return '<div style="margin-bottom:14px;">' +
      '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
        '<td style="font-size:13px;font-weight:500;color:' + C.ink + ';">' +
          '<span style="display:inline-block;width:8px;height:8px;background:' + color + ';border-radius:2px;margin-right:6px;vertical-align:middle;"></span>' +
          name +
        '</td>' +
        '<td style="text-align:right;font-size:12px;color:' + C.muted + ';font-variant-numeric:tabular-nums;">' +
          report_fmtKRW_(value) + ' · ' + pct + '%' +
        '</td>' +
      '</tr></table>' +
      progressBar(pct, color) +
      (subsHtml ? '<table cellpadding="0" cellspacing="0" border="0" width="100%">' + subsHtml + '</table>' : '') +
    '</div>';
  };

  // 막대 추이 차트
  var trendBars = function (data, color) {
    var maxVal = 0;
    data.forEach(function (d) { if (d.val > maxVal) maxVal = d.val; });
    if (maxVal === 0) {
      return '<p style="text-align:center;font-size:12px;color:' + C.muted + ';padding:20px 0;">기록 없음</p>';
    }
    var bars = data.map(function (d) {
      var h = Math.max(4, Math.round(d.val / maxVal * 52));
      return '<td style="text-align:center;vertical-align:bottom;width:33%;">' +
        '<div style="font-size:9px;color:' + C.muted + ';margin-bottom:3px;">' +
          (d.val > 0 ? report_fmtManwon_(d.val) : '-') +
        '</div>' +
        '<div style="height:' + h + 'px;background:' + color + ';border-radius:3px 3px 0 0;margin:0 auto;width:60%;"></div>' +
        '<div style="font-size:10px;color:' + C.muted + ';margin-top:4px;">' + d.label + '</div>' +
      '</td>';
    }).join('');
    return '<table cellpadding="0" cellspacing="0" border="0" width="100%">' +
      '<tr style="vertical-align:bottom;">' + bars + '</tr>' +
    '</table>';
  };

  // ── 계산값 ────────────────────────────────────────────

  var rName    = rMonth + '월';
  var prevName = prevInfo.month + '월';
  var m2Name   = m2Info.month + '월';

  var FOOD_CATS  = ['🍚 식비', '🍽️ 외식'];
  var MINHEE_CAT = '🍱 민희 점심';

  var sumCats = function (data, cats) {
    var t = 0;
    cats.forEach(function (c) { t += (data.byCategory[c] && data.byCategory[c].actual) || 0; });
    return t;
  };

  var foodCur     = sumCats(cur,  FOOD_CATS);
  var foodPrev    = sumCats(prev, FOOD_CATS);
  var foodPct     = cur.expense  > 0 ? (foodCur  / cur.expense  * 100).toFixed(1) : '0.0';
  var foodPctPrev = prev.expense > 0 ? (foodPrev / prev.expense * 100).toFixed(1) : '0.0';

  var minheeCur  = (cur.byCategory[MINHEE_CAT]  && cur.byCategory[MINHEE_CAT].actual)  || 0;
  var minheePrev = (prev.byCategory[MINHEE_CAT] && prev.byCategory[MINHEE_CAT].actual) || 0;
  var minheeM2   = (m2.byCategory[MINHEE_CAT]  && m2.byCategory[MINHEE_CAT].actual)   || 0;

  var totalOutflow = cur.expense + cur.saving + cur.invest;

  // ── HTML 조립 ─────────────────────────────────────────

  return '<!DOCTYPE html><html><head><meta charset="UTF-8"></head>' +
  '<body style="margin:0;padding:0;background:#f5f5f4;font-family:-apple-system,\'Apple SD Gothic Neo\',\'Segoe UI\',sans-serif;">' +
  '<div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">' +

  // ── 헤더 ──
  '<div style="background:#1a1a1a;padding:24px 28px 20px;">' +
    '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
      '<td style="font-size:14px;color:#ffffff;">미니뭉교 가계부</td>' +
      '<td style="text-align:right;font-size:12px;color:rgba(255,255,255,0.45);">' +
        sentLabel +
      '</td>' +
    '</tr></table>' +
    '<div style="font-size:22px;font-weight:500;color:#ffffff;margin-top:10px;">' + rName + ' 가계부 리포트</div>' +
    '<div style="font-size:12px;color:rgba(255,255,255,0.45);margin-top:4px;">' +
      rYear + '년 ' + rName + ' · 전체 기간' +
    '</div>' +
  '</div>' +

  // ── 본문 ──
  '<div style="padding:24px 28px;">' +

  // 1. 이번 달 요약
  secLabel('📊', '이번 달 요약') +
  '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
    '<td style="width:25%;padding:4px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;text-align:center;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:5px;">수입</div>' +
        '<div style="font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;color:' + C.ink + ';">' + report_fmtKRW_(cur.income) + '</div>' +
      '</div></td>' +
    '<td style="width:25%;padding:4px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;text-align:center;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:5px;">지출</div>' +
        '<div style="font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;color:' + C.expense + ';">' + report_fmtKRW_(cur.expense) + '</div>' +
      '</div></td>' +
    '<td style="width:25%;padding:4px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;text-align:center;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:5px;">저축·투자</div>' +
        '<div style="font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;color:' + C.saving + ';">' + report_fmtKRW_(cur.saving + cur.invest) + '</div>' +
      '</div></td>' +
    '<td style="width:25%;padding:4px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;text-align:center;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:5px;">잉여 현금</div>' +
        '<div style="font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;color:' + (cur.surplus >= 0 ? C.income : C.expense) + ';">' +
          (cur.surplus >= 0 ? '+' : '') + report_fmtKRW_(cur.surplus) +
        '</div>' +
      '</div></td>' +
  '</tr></table>' +

  divider() +

  // 2. 전달 대비
  secLabel('↕️', '전달(' + prevName + ') 대비') +
  '<table cellpadding="0" cellspacing="0" border="0" width="100%">' +
    compareRow('수입',     prev.income,              cur.income,              true) +
    compareRow('지출',     prev.expense,             cur.expense,             false) +
    compareRow('저축·투자', prev.saving + prev.invest, cur.saving + cur.invest, true) +
    compareRow('잉여 현금', prev.surplus,             cur.surplus,             true) +
  '</table>' +

  divider() +

  // 3. 지출 분석 (고정지출 + 변동지출 → '지출' 하나)
  secLabel('📋', '지출 분석') +
  (cur.byGroup['지출'] > 0 ? analysisGroup('지출', cur.byGroup['지출'], totalOutflow, C.variable) : '') +
  (cur.saving > 0       ? analysisGroup('저축', cur.saving,          totalOutflow, C.saving)   : '') +
  (cur.invest > 0       ? analysisGroup('투자', cur.invest,          totalOutflow, C.invest)   : '') +

  divider() +

  // 4. 최근 3개월 추이
  secLabel('📈', '최근 3개월 추이') +
  '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
    '<td style="width:50%;padding-right:6px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:10px;">지출 (만원)</div>' +
        trendBars([
          { label: m2Name,   val: m2.expense },
          { label: prevName, val: prev.expense },
          { label: rName,    val: cur.expense },
        ], C.variable) +
      '</div>' +
    '</td>' +
    '<td style="width:50%;padding-left:6px;">' +
      '<div style="background:#fafaf9;border-radius:10px;padding:12px;">' +
        '<div style="font-size:11px;color:' + C.muted + ';margin-bottom:10px;">저축·투자 (만원)</div>' +
        trendBars([
          { label: m2Name,   val: m2.saving   + m2.invest },
          { label: prevName, val: prev.saving  + prev.invest },
          { label: rName,    val: cur.saving   + cur.invest },
        ], C.saving) +
      '</div>' +
    '</td>' +
  '</tr></table>' +

  divider() +

  // 5. 식비 비중
  secLabel('🍳', '식비 비중') +
  '<div style="background:#fafaf9;border-radius:10px;padding:14px;">' +
    '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
      '<td style="font-size:18px;font-weight:500;font-variant-numeric:tabular-nums;">' + report_fmtKRW_(foodCur) + '</td>' +
      '<td style="text-align:right;">' +
        '<span style="font-size:12px;font-weight:500;padding:2px 8px;border-radius:99px;background:' + C.foodBg + ';color:' + C.food + ';">지출의 ' + foodPct + '%</span>' +
      '</td>' +
    '</tr></table>' +
    '<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:10px;">' +
      FOOD_CATS.map(function (cat) {
        var val = (cur.byCategory[cat] && cur.byCategory[cat].actual) || 0;
        if (val === 0) return '';
        return '<tr style="border-top:1px solid ' + C.border + ';">' +
          '<td style="padding:6px 0;font-size:12px;color:' + C.muted + ';">' + cat + '</td>' +
          '<td style="padding:6px 0;font-size:12px;font-weight:500;text-align:right;font-variant-numeric:tabular-nums;">' + report_fmtKRW_(val) + '</td>' +
        '</tr>';
      }).join('') +
    '</table>' +
    '<div style="font-size:11px;color:' + C.muted + ';border-top:1px solid ' + C.border + ';padding-top:8px;margin-top:8px;">' +
      '전달 대비 ' +
      (function () {
        var diff  = parseFloat(foodPct) - parseFloat(foodPctPrev);
        var sign  = diff >= 0 ? '▲' : '▼';
        var color = diff >= 0 ? C.expense : C.income;
        return '<span style="color:' + color + ';font-weight:500;">' + sign + ' ' + Math.abs(diff).toFixed(1) + '%p</span>';
      })() +
      ' (' + prevName + ' ' + report_fmtKRW_(foodPrev) + ' · ' + foodPctPrev + '%)' +
    '</div>' +
  '</div>' +

  divider() +

  // 6. 민희 점심 월간 추이
  secLabel('🍱', '민희 점심 월간 추이') +
  '<div style="background:#fafaf9;border-radius:10px;padding:14px;">' +
    '<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>' +
      '<td style="font-size:13px;font-weight:500;">🍱 민희 점심</td>' +
      '<td style="text-align:right;font-size:12px;color:' + C.muted + ';font-variant-numeric:tabular-nums;">이번 달 ' + report_fmtKRW_(minheeCur) + '</td>' +
    '</tr></table>' +
    '<div style="margin-top:12px;">' +
      trendBars([
        { label: m2Name,   val: minheeM2 },
        { label: prevName, val: minheePrev },
        { label: rName,    val: minheeCur },
      ], C.minhee) +
    '</div>' +
  '</div>' +

  '</div>' + // 본문 끝

  // 푸터
  '<div style="padding:14px 28px 18px;border-top:1px solid ' + C.border + ';text-align:center;">' +
    '<p style="font-size:11px;color:' + C.muted + ';line-height:1.6;margin:0;">' +
      '미니뭉교 가계부 자동 리포트 · Google Apps Script<br>' +
      '문의: ' + (getAllowedEmails_()[0] || '') +
    '</p>' +
  '</div>' +

  '</div></body></html>';
}
