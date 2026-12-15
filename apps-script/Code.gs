/**
 * 번개 판매관리 - 구글 시트 연동 스크립트
 *
 * '번개장터 포켓몬 카드 판매 관리표'의 [판매관리] 시트에 붙여서 쓰는 코드입니다.
 * 앱(웹/안드로이드)이 이 스크립트를 통해 시트의 입력 칸만 읽고 씁니다.
 * 등록가·정산액·번개머니 추가·순이익 같은 계산 칸은 시트 수식이 그대로 계산합니다.
 *
 * 설치 방법은 저장소의 README.md 를 보세요.
 */

// ▼▼▼ 본인만 아는 긴 문자열(영문+숫자 24자 이상)로 바꾸세요. 앱 설정에도 똑같이 입력합니다. ▼▼▼
const TOKEN = '여기에_길고_아무도_모르는_문자열을_넣으세요';
// ▲▲▲

const SHEET_NAME = '판매관리';
const FIRST_ROW = 7;           // 상품이 시작되는 행
const NCOL = 19;               // A ~ S 열
const STATUSES = ['준비중', '판매중', '예약중', '판매완료'];
const METHODS = ['번개머니', '계좌'];
const KINDS = ['시리즈 도감', '남은 카드 묶음', '미개봉 박스', '굿즈'];

// 앱이 쓸 수 있는 입력 칸 (열 번호). 나머지(F,H,I,K,L)는 시트 수식이 계산합니다.
const FIELD_COL = {
  name: 1, status: 2, want: 3, list: 4, sold: 5, method: 7, cost: 10,
  series: 13, kind: 14, grade: 15, qty: 16, listed: 17, soldDate: 18, memo: 19,
};
const NUM_FIELDS = { want: 1, list: 1, sold: 1, cost: 1, qty: 1 };
const DATE_FIELDS = { listed: 1, soldDate: 1 };
const INPUT_COLS_TO_CLEAR = [1, 2, 3, 5, 7, 10, 13, 14, 15, 16, 17, 18, 19];

function listFormula_(r) { return '=IF(C' + r + '="","",CEILING(C' + r + '/(1-$B$2),1000))'; }
function setFormulas_(sh, r) {
  sh.getRange(r, 4).setFormula(listFormula_(r));
  sh.getRange(r, 6).setFormula('=IF(B' + r + '="판매완료",ROUND(IF(E' + r + '="",D' + r + ',E' + r + ')*(1-$B$2),0),"")');
  sh.getRange(r, 8).setFormula('=IF(AND(B' + r + '="판매완료",G' + r + '="번개머니"),ROUND(IF(E' + r + '="",D' + r + ',E' + r + ')*$D$1,0),"")');
  sh.getRange(r, 9).setFormula('=IF(F' + r + '="","",IF(H' + r + '="",F' + r + ',F' + r + '+H' + r + '))');
  sh.getRange(r, 11).setFormula('=IF(AND(B' + r + '="판매완료",J' + r + '<>""),F' + r + '-J' + r + ',"")');
  sh.getRange(r, 12).setFormula('=IF(K' + r + '="","",IF(H' + r + '="",K' + r + ',K' + r + '+H' + r + '))');
}

/* ───────── 진입점 ───────── */

function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handle_(req);
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json_(out);
}

// 브라우저로 웹 앱 주소를 열었을 때 동작 확인용 (데이터는 돌려주지 않습니다)
function doGet() {
  return json_({ ok: true, app: 'bunjang-manager' });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  if (!req || typeof req.token !== 'string' || req.token !== TOKEN || TOKEN.indexOf('여기에_') === 0) {
    throw new Error('unauthorized');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = sheet_();
    switch (req.action) {
      case 'ping': return list_(sh, true);
      case 'list': return list_(sh, false);
      case 'add': return add_(sh, req.item || {});
      case 'update': return update_(sh, req);
      case 'delete': return delete_(sh, req);
      default: throw new Error('unknown action');
    }
  } finally {
    lock.releaseLock();
  }
}

/* ───────── 동작 ───────── */

function list_(sh, withSheetInfo) {
  SpreadsheetApp.flush();
  const last = lastItemRow_(sh);
  const rows = [];
  if (last >= FIRST_ROW) {
    const vals = sh.getRange(FIRST_ROW, 1, last - FIRST_ROW + 1, NCOL).getValues();
    vals.forEach(function (r, i) {
      if (str_(r[0]).trim() !== '') rows.push(rowObj_(FIRST_ROW + i, r));
    });
  }
  const out = {
    ok: true,
    meta: { fee: Number(sh.getRange('B2').getValue()), bonus: Number(sh.getRange('D1').getValue()) },
    rows: rows,
  };
  if (withSheetInfo) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    out.sheet = { name: ss.getName(), url: ss.getUrl() };
  }
  return out;
}

function add_(sh, it) {
  const name = str_(it.name).trim();
  if (!name) throw new Error('상품명을 입력해 주세요');
  const fields = Object.assign({}, it, { name: name, status: it.status || '판매중', listed: it.listed || today_() });
  validate_(fields);

  const last = lastItemRow_(sh);
  const row = last + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
  // 서식, 드롭다운을 바로 위 상품 행에서 복사한 뒤 입력 칸을 비운다
  sh.getRange(Math.max(FIRST_ROW, last), 1, 1, NCOL).copyTo(sh.getRange(row, 1, 1, NCOL));
  INPUT_COLS_TO_CLEAR.forEach(function (c) { sh.getRange(row, c).clearContent(); });
  setFormulas_(sh, row);
  write_(sh, row, fields);
  SpreadsheetApp.flush();
  return { ok: true, item: readRow_(sh, row) };
}

function update_(sh, req) {
  const row = Number(req.row);
  if (!(row >= FIRST_ROW) || row > lastItemRow_(sh)) throw new Error('conflict');
  if (typeof req.expectName === 'string' && str_(sh.getRange(row, 1).getValue()) !== req.expectName) throw new Error('conflict');
  const fields = Object.assign({}, req.fields || {});
  validate_(fields);
  if (fields.status === '판매완료' && fields.soldDate === undefined && !date_(sh.getRange(row, 18).getValue())) {
    fields.soldDate = today_();
  }
  write_(sh, row, fields);
  SpreadsheetApp.flush();
  return { ok: true, item: readRow_(sh, row) };
}

function delete_(sh, req) {
  const row = Number(req.row);
  if (!Number.isInteger(row) || row < FIRST_ROW || row > lastItemRow_(sh)) throw new Error('conflict');
  const current = readRow_(sh, row);
  if (!current.name.trim() || !req.expected || typeof req.expected !== 'object') throw new Error('conflict');
  const keys = Object.keys(current);
  if (keys.some(function(k) { return !Object.prototype.hasOwnProperty.call(req.expected, k) || req.expected[k] !== current[k]; })) throw new Error('conflict');
  sh.getRange(row, 1, 1, NCOL).clearContent();
  setFormulas_(sh, row);
  SpreadsheetApp.flush();
  return { ok: true, deleted: row };
}

/* ───────── 내부 도우미 ───────── */

function sheet_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  if (!sh) throw new Error('"' + SHEET_NAME + '" 시트를 찾을 수 없습니다');
  return sh;
}

function lastItemRow_(sh) {
  const max = sh.getMaxRows();
  if (max < FIRST_ROW) return FIRST_ROW - 1;
  const a = sh.getRange(FIRST_ROW, 1, max - FIRST_ROW + 1, 1).getValues();
  for (let i = a.length - 1; i >= 0; i--) {
    if (str_(a[i][0]).trim() !== '') return FIRST_ROW + i;
  }
  return FIRST_ROW - 1;
}

function readRow_(sh, row) {
  return rowObj_(row, sh.getRange(row, 1, 1, NCOL).getValues()[0]);
}

function rowObj_(row, r) {
  return {
    row: row,
    name: str_(r[0]), status: str_(r[1]), want: num_(r[2]), list: num_(r[3]), sold: num_(r[4]),
    settle: num_(r[5]), method: str_(r[6]), bonus: num_(r[7]), total: num_(r[8]), cost: num_(r[9]),
    profitCash: num_(r[10]), profitAll: num_(r[11]),
    series: str_(r[12]), kind: str_(r[13]), grade: str_(r[14]), qty: num_(r[15]),
    listed: date_(r[16]), soldDate: date_(r[17]), memo: str_(r[18]),
  };
}

function validate_(f) {
  if (f.name !== undefined && str_(f.name).trim() === '') throw new Error('상품명을 입력해 주세요');
  if (f.status !== undefined && STATUSES.indexOf(f.status) < 0) throw new Error('상태 값이 올바르지 않습니다');
  if (f.method !== undefined && f.method !== '' && METHODS.indexOf(f.method) < 0) throw new Error('정산방식 값이 올바르지 않습니다');
  if (f.kind !== undefined && f.kind !== '' && KINDS.indexOf(f.kind) < 0) throw new Error('구성 값이 올바르지 않습니다');
  Object.keys(NUM_FIELDS).forEach(function (k) {
    if (f[k] === undefined || f[k] === null || f[k] === '') return;
    const n = Number(f[k]);
    if (!isFinite(n) || n < 0) throw new Error('숫자 값이 올바르지 않습니다: ' + k);
  });
  Object.keys(DATE_FIELDS).forEach(function (k) {
    if (f[k] === undefined || f[k] === '' || f[k] === null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f[k]))) throw new Error('날짜 형식은 YYYY-MM-DD 입니다');
  });
}

function write_(sh, row, f) {
  Object.keys(FIELD_COL).forEach(function (k) {
    if (f[k] === undefined) return;
    const cell = sh.getRange(row, FIELD_COL[k]);
    const v = f[k];
    if (NUM_FIELDS[k]) {
      if (v === null || v === '') {
        if (k === 'list') cell.setFormula(listFormula_(row)); else cell.clearContent();
      } else {
        cell.setValue(Number(v));
      }
    } else if (DATE_FIELDS[k]) {
      if (v === null || v === '') {
        cell.clearContent();
      } else {
        cell.setValue(Utilities.parseDate(String(v), tz_(), 'yyyy-MM-dd'));
        cell.setNumberFormat('yyyy-mm-dd');
      }
    } else if (v === null || v === '') {
      cell.clearContent();
    } else {
      cell.setValue(String(v));
    }
  });
}

function tz_() { return Session.getScriptTimeZone(); }
function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
function str_(v) { return v === null || v === undefined ? '' : String(v); }
function num_(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  const n = Number(String(v).replace(/,/g, ''));
  return isFinite(n) ? n : null;
}
function date_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  return str_(v);
}
