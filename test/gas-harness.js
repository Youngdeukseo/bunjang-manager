// 실제 apps-script/Code.gs 를 가짜 스프레드시트 위에서 실행하는 테스트용 하네스.
// 수식 문자열은 실제 시트의 7행 수식을 기준으로 검증하고, 값은 열별로 계산한다.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const TOKEN = 'test-token-0123456789abcdef0123';

// 실제 시트 7행에서 읽은 수식 (행 번호만 일반화)
const REAL_ROW7 = {
  4: '=IF(C7="","",CEILING(C7/(1-$B$2),1000))',
  6: '=IF(B7="판매완료",ROUND(IF(E7="",D7,E7)*(1-$B$2),0),"")',
  8: '=IF(AND(B7="판매완료",G7="번개머니"),ROUND(IF(E7="",D7,E7)*$D$1,0),"")',
  9: '=IF(F7="","",IF(H7="",F7,F7+H7))',
  11: '=IF(AND(B7="판매완료",J7<>""),F7-J7,"")',
  12: '=IF(K7="","",IF(H7="",K7,K7+H7))',
};
const tpl = (col, row) => REAL_ROW7[col].replace(/([A-Z])7\b/g, '$1' + row);

class Cell { constructor() { this.v = ''; this.f = null; this.fmt = ''; } }

function createHarness(opts = {}) {
  const maxRowsInit = opts.maxRows || 1000;
  const rows = new Map(); // row -> Cell[27]
  let maxRows = maxRowsInit;
  const top = { get B2() { return cell(2, 2).v; }, get D1() { return cell(1, 4).v; } };
  const cell = (r, c) => {
    if (!rows.has(r)) rows.set(r, Array.from({ length: 27 }, () => new Cell()));
    return rows.get(r)[c];
  };
  const unknownFormulas = [];

  function evalCell(r, c) {
    const x = cell(r, c);
    if (!x.f) return x.v;
    if (!REAL_ROW7[c] || x.f !== tpl(c, r)) { unknownFormulas.push({ r, c, f: x.f }); return ''; }
    const g = (col) => evalCell(r, col);
    const status = g(2), want = g(3), sold = g(5), method = g(7), cost = g(10);
    const fee = top.B2, bonus = top.D1;
    const price = () => (sold === '' ? g(4) : sold);
    switch (c) {
      case 4: return want === '' ? '' : Math.ceil(want / (1 - fee) / 1000 - 1e-9) * 1000;
      case 6: return status === '판매완료' ? Math.round(price() * (1 - fee)) : '';
      case 8: return status === '판매완료' && method === '번개머니' ? Math.round(price() * bonus) : '';
      case 9: { const F = g(6), H = g(8); return F === '' ? '' : (H === '' ? F : F + H); }
      case 11: return status === '판매완료' && cost !== '' ? g(6) - cost : '';
      case 12: { const K = g(11), H = g(8); return K === '' ? '' : (H === '' ? K : K + H); }
    }
    return '';
  }

  function Range(r, c, nr, nc) {
    return {
      getValue() { return evalCell(r, c); },
      getValues() { const o = []; for (let i = 0; i < nr; i++) { const line = []; for (let j = 0; j < nc; j++) line.push(evalCell(r + i, c + j)); o.push(line); } return o; },
      setValue(v) { const x = cell(r, c); x.f = null; x.v = v; return this; },
      setFormula(f) { const x = cell(r, c); x.v = ''; x.f = f; return this; },
      clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const x = cell(r + i, c + j); x.v = ''; x.f = null; } return this; },
      setNumberFormat(fmt) { cell(r, c).fmt = fmt; return this; },
      copyTo(dest) {
        const d = dest.__origin;
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          const s = cell(r + i, c + j), t = cell(d.r + i, d.c + j);
          t.v = s.v; t.f = s.f; t.fmt = s.fmt;
        }
      },
      __origin: { r, c },
    };
  }
  const sheet = {
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const m = /^([A-Z])(\d+)$/.exec(a);
        return Range(Number(m[2]), m[1].charCodeAt(0) - 64, 1, 1);
      }
      return Range(a, b, c || 1, d || 1);
    },
    getMaxRows() { return maxRows; },
    insertRowsAfter(after, n) { maxRows += n; },
  };

  // ── 실제 시트와 같은 초기 데이터 ──
  cell(2, 2).v = 0.06; cell(1, 4).v = 0.025;
  const D = (s) => new Date(s + 'T00:00:00+09:00');
  const seedRow = (r, vals, manualList) => {
    Object.entries(vals).forEach(([c, v]) => { cell(r, Number(c)).v = v; });
    [4, 6, 8, 9, 11, 12].forEach((c) => { cell(r, c).f = tpl(c, r); });
    if (manualList != null) { cell(r, 4).f = null; cell(r, 4).v = manualList; }
  };
  seedRow(7, { 1: '포켓몬카드 메가 드림 EX 박스 (슈링크 미개봉)', 2: '판매완료', 5: 64000, 7: '번개머니', 10: 50000, 13: '메가 드림 EX', 14: '미개봉 박스', 17: D('2026-12-03'), 18: D('2026-12-05'), 19: '수수료 6% 가정. 번개머니 추가분은 계좌 환급 제외. 택배비 확인 필요' });
  seedRow(8, { 1: '포켓몬카드 영문판 카오스 라이징 부스터 번들 (6팩)', 2: '판매중', 3: 100000, 13: 'Chaos Rising', 14: '미개봉 박스', 17: D('2026-12-05'), 19: 'https://m.bunjang.co.kr/products/457507028 / 택배비 별도. 매입가 입력 필요' });
  seedRow(9, { 1: '30주년 퍼스트파트너 일러스트 세트 Vol.2 중국어판 (2박스)', 2: '판매중', 3: 40000, 13: '30th Celebration', 14: '미개봉 박스', 16: 2, 17: D('2026-12-05'), 19: 'https://m.bunjang.co.kr/products/457580995 / 박스당 22,000원 × 2. 택배비 별도. 매입가 입력 필요' }, 44000);
  seedRow(10, { 1: '캡틴 피카츄 말하는 알람시계 + 일본 소학1년생 잡지', 2: '판매중', 3: 50000, 13: 'Captain Pikachu', 14: '굿즈', 16: 1, 17: D('2026-12-05'), 19: 'https://m.bunjang.co.kr/products/457586194 / 택배비 별도. 매입가 입력 필요' }, 54000);

  // ── Apps Script 전역 객체 ──
  const fmtDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const sandbox = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: (n) => (n === '판매관리' ? sheet : null), getName: () => '번개장터 포켓몬 카드 판매 관리표', getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit' }),
      flush: () => {},
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (s) => ({ __s: s, setMimeType() { return this; } }) },
    Utilities: { formatDate: (d) => fmtDate(d), parseDate: (s) => new Date(s + 'T00:00:00+09:00') },
    Session: { getScriptTimeZone: () => 'Asia/Seoul' },
    console,
  };
  vm.createContext(sandbox);
  // Apps Script 는 최상위 const 를 같은 범위에서 쓰므로 TOKEN 을 테스트용으로 치환
  vm.runInContext(CODE.replace(/const TOKEN = '[^']*';/, `const TOKEN = '${TOKEN}';`), sandbox);

  const call = (req) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(req) } }).__s);
  const dump = () => { const o = {}; for (const [r] of rows) o[r] = Array.from({ length: 19 }, (_, i) => evalCell(r, i + 1)); return o; };
  const rawFormula = (r, c) => cell(r, c).f;
  const setRaw = (r, c, v) => { const x = cell(r, c); x.f = null; x.v = v; };
  return { call, dump, rawFormula, setRaw, unknownFormulas, getMaxRows: () => maxRows, top, TOKEN, getFmt: (r, c) => cell(r, c).fmt, sandbox };
}

function serve(port, opts) {
  const h = createHarness(opts);
  const srv = http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url.startsWith('/__admin/rename')) { h.setRaw(8, 1, '다른 이름으로 바뀐 상품'); res.writeHead(200, cors); return res.end('ok'); }
      if (req.url.startsWith('/__admin/dump')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ rows: h.dump(), unknown: h.unknownFormulas })); }
      let out;
      if (req.method === 'POST') out = h.sandbox.doPost({ postData: { contents: body } }).__s;
      else out = h.sandbox.doGet().__s;
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(out);
    });
  });
  srv.listen(port, '127.0.0.1');
  return { srv, h };
}

module.exports = { createHarness, serve, TOKEN };
if (require.main === module) {
  const port = Number(process.env.PORT || 8766);
  serve(port, { maxRows: Number(process.env.MAXROWS || 1000) });
  console.log('fake sheet backend on', port, 'token', TOKEN);
}
