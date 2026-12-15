'use strict';
/* 번개 판매관리 - 구글 시트(Apps Script) 연동 클라이언트 */
var STATUSES = ['준비중', '판매중', '예약중', '판매완료'];
var METHODS = ['번개머니', '계좌'];
var KINDS = ['시리즈 도감', '남은 카드 묶음', '미개봉 박스', '굿즈'];
var CFG_KEY = 'bm.cfg', CACHE_KEY = 'bm.cache';

var $ = function (s, r) { return (r || document).querySelector(s); };
var state = { tab: 'list', filter: '전체', q: '', rows: [], meta: { fee: 0.06, bonus: 0.025 }, at: null, sheet: null, busy: false, err: '' };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
function has(v) { return typeof v === 'number' && isFinite(v); }
function won(v) { return has(v) ? Math.round(v).toLocaleString('ko-KR') + '원' : '-'; }
function sgn(v) { return has(v) ? (v > 0 ? '+' : '') + Math.round(v).toLocaleString('ko-KR') + '원' : '-'; }
function pct(v) { return isFinite(v) ? (v * 100).toFixed(1) + '%' : '-'; }
function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
function cfg() { return load(CFG_KEY) || {}; }

/* 가격 입력 줄임: 2.3 → 23,000 / 2.3만 → 23,000 / 23000 → 23,000 */
function parsePrice(s) {
  s = String(s == null ? '' : s).replace(/[,\s원]/g, '');
  if (!s) return null;
  var man = /만$/.test(s); s = s.replace(/만$/, '');
  var v = Number(s);
  if (!isFinite(v) || v < 0) return NaN;
  if (man || (s.indexOf('.') >= 0 && v < 1000)) v = v * 10000;
  return Math.round(v);
}
function listPrice(want, fee) { return want > 0 ? Math.ceil(want / (1 - fee) / 1000 - 1e-9) * 1000 : null; }
function settleOf(price, fee) { return Math.round(price * (1 - fee)); }

/* ---------- API ---------- */
function api(action, body) {
  var c = cfg();
  if (!c.url || !c.token) return Promise.reject(new Error('설정에서 연결 정보를 먼저 입력하세요'));
  var payload = Object.assign({ token: c.token, action: action }, body || {});
  return fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow' })
    .then(function (r) { if (!r.ok) throw new Error('서버 응답 오류 (' + r.status + ')'); return r.json(); })
    .then(function (j) {
      if (!j.ok) { var e = new Error(j.error || '요청 실패'); e.code = j.error; throw e; }
      return j;
    });
}
function applyList(j) {
  state.rows = j.rows || []; if (j.meta) state.meta = j.meta; if (j.sheet) state.sheet = j.sheet;
  state.at = Date.now(); state.err = '';
  save(CACHE_KEY, { rows: state.rows, meta: state.meta, at: state.at, sheet: state.sheet });
}
function refresh(quiet) {
  if (state.busy) return Promise.resolve();
  var c = cfg(); if (!c.url) { render(); return Promise.resolve(); }
  state.busy = true; spin(true);
  return api('list').then(function (j) { applyList(j); }).catch(function (e) {
    state.err = (navigator.onLine === false ? '오프라인 - 마지막 저장 데이터를 보여줍니다' : '불러오기 실패: ' + e.message);
  }).then(function () { state.busy = false; spin(false); render(); });
}
function spin(on) { var b = $('#refresh'); if (b) b.classList.toggle('spin', on); }
function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 2400); }

/* ---------- 렌더 ---------- */
function render() {
  var c = cfg();
  document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === state.tab); });
  $('#fab').hidden = !(state.tab === 'list' && c.url);
  var s = $('#sync');
  s.className = 'sub' + (state.err ? ' err' : '');
  s.textContent = state.err || (state.at ? '동기화 ' + new Date(state.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) + ' · 등록 수수료 ' + (state.meta.fee * 100) + '%' : (c.url ? '' : '연결 전'));
  var v = $('#view');
  if (state.tab === 'settings') v.innerHTML = viewSettings();
  else if (!c.url) v.innerHTML = viewWelcome();
  else if (state.tab === 'stats') v.innerHTML = viewStats();
  else v.innerHTML = viewList();
}
function viewWelcome() {
  return '<div class="panel"><b>처음 한 번만 연결하면 됩니다</b><p class="hint">기존 "번개장터 포켓몬 카드 판매 관리표" 시트와 앱을 연결합니다. 연결 주소와 비밀 문자열이 필요해요.</p><button class="btn block" data-tab-go="settings">설정으로 가기</button></div>';
}
function visible() {
  var q = state.q.trim().toLowerCase();
  return state.rows.filter(function (r) {
    if (state.filter !== '전체' && r.status !== state.filter) return false;
    if (q && (r.name + ' ' + (r.series || '') + ' ' + (r.memo || '')).toLowerCase().indexOf(q) < 0) return false;
    return true;
  });
}
function viewList() {
  var counts = { '전체': state.rows.length };
  STATUSES.forEach(function (s) { counts[s] = state.rows.filter(function (r) { return r.status === s; }).length; });
  var chips = ['전체'].concat(STATUSES).map(function (s) {
    return '<button class="chip' + (state.filter === s ? ' on' : '') + '" data-filter="' + s + '">' + s + ' ' + counts[s] + '</button>';
  }).join('');
  var list = visible();
  var warn = state.rows.filter(function (r) { return r.status === '판매완료' && !has(r.cost); }).length;
  var html = '<div class="chips">' + chips + '</div><input class="search" id="q" type="search" placeholder="상품명 검색" value="' + esc(state.q) + '">';
  if (warn) html += '<div class="banner">판매완료인데 매입가가 비어 있는 상품이 ' + warn + '개 있어요. 순이익이 계산되지 않습니다.</div>';
  if (!list.length) return html + '<div class="empty">' + (state.rows.length ? '조건에 맞는 상품이 없습니다' : '아직 상품이 없습니다.<br>오른쪽 아래 + 버튼으로 추가하세요') + '</div>';
  return html + list.map(itemCard).join('');
}
function itemCard(r) {
  var price = r.status === '판매완료' ? (has(r.sold) ? r.sold : r.list) : r.list;
  var l2 = '';
  if (r.status === '판매완료') {
    l2 = '정산 <b>' + won(r.settle) + '</b>' + (has(r.bonus) ? ' (+머니 ' + won(r.bonus) + ')' : '') +
      ' · 순이익 ' + (has(r.profitCash) ? '<b class="' + (r.profitCash >= 0 ? 'good' : 'bad') + '">' + sgn(r.profitCash) + '</b>' : '<span class="tag">매입가 없음</span>');
  } else {
    l2 = '희망 ' + won(r.want) + ' → 등록가 <b>' + won(r.list) + '</b>';
  }
  return '<div class="item" data-edit="' + r.row + '"><div class="row"><span class="st st-' + esc(r.status) + '">' + esc(r.status) + '</span>' +
    (r.kind ? '<span>' + esc(r.kind) + '</span>' : '') + (r.series ? '<span>· ' + esc(r.series) + '</span>' : '') + '</div>' +
    '<div class="nm">' + esc(r.name) + '</div><div class="nums">' + (r.status === '판매완료' ? '판매가 <b>' + won(price) + '</b> · ' : '') + l2 + '</div></div>';
}

/* ---------- 분석 ---------- */
function agg(rows) {
  var a = { n: rows.length, price: 0, fee: 0, settle: 0, bonus: 0, cost: 0, cash: 0, all: 0, costKnown: 0, missing: 0 };
  rows.forEach(function (r) {
    var p = has(r.sold) ? r.sold : num(r.list);
    a.price += p; a.settle += num(r.settle); a.fee += p - num(r.settle); a.bonus += num(r.bonus);
    if (has(r.cost)) { a.cost += r.cost; a.costKnown++; a.cash += num(r.profitCash); a.all += num(r.profitAll); } else a.missing++;
  });
  a.rate = a.cost > 0 ? a.cash / a.cost : NaN;
  return a;
}
function groupRows(rows, keyFn) {
  var m = {}; rows.forEach(function (r) { var k = keyFn(r) || '미지정'; (m[k] = m[k] || []).push(r); });
  return Object.keys(m).sort().map(function (k) { return [k, agg(m[k])]; });
}
function tbl(title, g) {
  if (!g.length) return '';
  return '<h2>' + title + '</h2><div class="panel"><table class="tbl"><tr><th></th><th>건</th><th>판매가</th><th>순이익</th></tr>' +
    g.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td>' + x[1].n + '</td><td>' + won(x[1].price) + '</td><td class="' + (x[1].cash >= 0 ? 'good' : 'bad') + '">' + sgn(x[1].cash) + '</td></tr>'; }).join('') + '</table></div>';
}
function viewStats() {
  var sold = state.rows.filter(function (r) { return r.status === '판매완료'; });
  var open = state.rows.filter(function (r) { return r.status !== '판매완료'; });
  var a = agg(sold);
  var h = '<h2>판매 완료 (' + a.n + '건)</h2><div class="panel">' +
    '<div class="tot"><span>총 판매가</span><b>' + won(a.price) + '</b></div>' +
    '<div class="tot"><span>수수료</span><b>-' + won(a.fee) + '</b></div>' +
    '<div class="tot"><span>정산액</span><b>' + won(a.settle) + '</b></div>' +
    '<div class="tot"><span>매입가</span><b>-' + won(a.cost) + '</b></div>' +
    '<div class="tot big"><span>순이익 (현금 기준)</span><b class="' + (a.cash >= 0 ? 'good' : 'bad') + '">' + sgn(a.cash) + '</b></div>' +
    '<div class="tot"><span>번개머니 추가 적립</span><b>+' + won(a.bonus) + '</b></div>' +
    '<div class="tot"><span>적립 포함 순이익</span><b>' + sgn(a.all) + '</b></div>' +
    '<div class="tot"><span>수익률 (매입가 대비)</span><b>' + pct(a.rate) + '</b></div></div>';
  if (a.missing) h += '<div class="banner">매입가 없는 판매 ' + a.missing + '건은 순이익·수익률에서 빠져 있어요.</div>';
  var ow = open.reduce(function (s, r) { return s + num(r.list); }, 0);
  h += '<h2>판매 대기 (' + open.length + '건)</h2><div class="panel"><div class="tot"><span>등록가 합계</span><b>' + won(ow) + '</b></div>' +
    '<div class="tot"><span>예상 정산액</span><b>' + won(settleOf(ow, state.meta.fee)) + '</b></div></div>';
  h += tbl('정산방식별', groupRows(sold, function (r) { return r.method; }));
  h += tbl('구성별', groupRows(sold, function (r) { return r.kind; }));
  h += tbl('월별 (판매일)', groupRows(sold, function (r) { return r.soldDate ? String(r.soldDate).slice(0, 7) : ''; }));
  return h;
}

/* ---------- 설정 ---------- */
function viewSettings() {
  var c = cfg();
  return '<div class="panel"><div class="field"><label>Apps Script 웹 앱 주소</label><input id="cfgUrl" placeholder="https://script.google.com/macros/s/.../exec" value="' + esc(c.url || '') + '"></div>' +
    '<div class="field"><label>비밀 문자열 (TOKEN)</label><input id="cfgTok" type="password" autocomplete="off" value="' + esc(c.token || '') + '"></div>' +
    '<button class="btn block" data-act="saveCfg">저장하고 연결 테스트</button><div id="cfgMsg" class="hint"></div>' +
    (state.sheet ? '<p class="hint"><a class="link" href="' + esc(state.sheet.url) + '" target="_blank" rel="noopener">구글 시트 열기 (' + esc(state.sheet.name) + ')</a></p>' : '') + '</div>' +
    '<details><summary>연결 방법</summary><ol><li>구글 시트 "번개장터 포켓몬 카드 판매 관리표" 열기</li><li>확장 프로그램 → Apps Script</li><li>저장소의 apps-script/Code.gs 내용을 붙여넣고 TOKEN을 본인 문자열로 변경</li><li>배포 → 새 배포 → 유형 "웹 앱", 실행: 나, 액세스: 모든 사용자</li><li>권한 승인 후 나온 웹 앱 주소를 위에 붙여넣기</li></ol></details>' +
    '<div class="panel"><button class="btn gray block" data-act="clearCache">저장된 임시 데이터 지우기 (시트는 그대로)</button></div>';
}

/* ---------- 모달 ---------- */
function opt(list, sel, blank) {
  return (blank ? '<option value="">' + blank + '</option>' : '') + list.map(function (x) { return '<option' + (x === sel ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
}
function openModal(html) { var m = $('#modal'); m.innerHTML = '<div class="sheet">' + html + '</div>'; m.hidden = false; }
function closeModal() { var m = $('#modal'); m.hidden = true; m.innerHTML = ''; }
function val(id) { var e = $('#' + id); return e ? e.value : ''; }

function calcBox(wantId) {
  return '<div class="calc" id="calc"></div>';
}
function updateCalc() {
  var el = $('#calc'); if (!el) return;
  var want = parsePrice(val('f_want')), fee = state.meta.fee;
  if (!want || isNaN(want)) { el.innerHTML = '<span class="hint">희망 실수령액을 넣으면 등록가가 계산돼요 (예: 2.3 → 23,000원)</span>'; return; }
  var lp = listPrice(want, fee), ov = parsePrice(val('f_list'));
  var p = ov && !isNaN(ov) ? ov : lp;
  el.innerHTML = '<div class="line"><span>희망 실수령액</span><span>' + won(want) + '</span></div>' +
    '<div class="line"><span>수수료 ' + (fee * 100) + '% 반영 등록가 (천원 올림)</span><b>' + won(lp) + '</b></div>' +
    '<div class="line big"><span>그 가격에 팔면 정산</span><span>' + won(settleOf(p, fee)) + '</span></div>';
}
function formItem(r) {
  r = r || {};
  var isNew = !r.row;
  return '<div class="field"><label>상품명</label><input id="f_name" value="' + esc(r.name || '') + '" placeholder="예: M6a 도감 풀세트"></div>' +
    '<div class="grid2"><div class="field"><label>상태</label><select id="f_status">' + opt(STATUSES, r.status || '판매중') + '</select></div>' +
    '<div class="field"><label>구성</label><select id="f_kind">' + opt(KINDS, r.kind, '선택 안 함') + '</select></div></div>' +
    '<div class="grid2"><div class="field"><label>희망 실수령액</label><input id="f_want" inputmode="decimal" value="' + (has(r.want) ? r.want : '') + '" placeholder="2.3 = 23,000"></div>' +
    '<div class="field"><label>등록가 직접 지정 (선택)</label><input id="f_list" inputmode="decimal" value="' + (r.listOverride ? r.list : '') + '" placeholder="자동 계산"></div></div>' + calcBox() +
    '<div class="grid2"><div class="field"><label>매입가</label><input id="f_cost" inputmode="decimal" value="' + (has(r.cost) ? r.cost : '') + '"></div>' +
    '<div class="field"><label>수량</label><input id="f_qty" inputmode="numeric" value="' + (has(r.qty) ? r.qty : '') + '"></div></div>' +
    '<div class="grid2"><div class="field"><label>시리즈</label><input id="f_series" value="' + esc(r.series || '') + '"></div>' +
    '<div class="field"><label>등급</label><input id="f_grade" value="' + esc(r.grade || '') + '"></div></div>' +
    '<div class="field"><label>메모</label><textarea id="f_memo">' + esc(r.memo || '') + '</textarea></div>';
}
function readItem(isNew) {
  var f = {
    name: val('f_name').trim(), status: val('f_status'), kind: val('f_kind'),
    series: val('f_series').trim(), grade: val('f_grade').trim(), memo: val('f_memo').trim()
  };
  var want = parsePrice(val('f_want')), cost = parsePrice(val('f_cost')), ov = parsePrice(val('f_list')), qty = parsePrice(val('f_qty'));
  [want, cost, ov, qty].forEach(function (x) { if (x !== null && isNaN(x)) throw new Error('숫자 입력을 확인하세요'); });
  if (!f.name) throw new Error('상품명을 입력하세요');
  f.want = want === null ? '' : want; f.cost = cost === null ? '' : cost; f.qty = qty === null ? '' : qty;
  if (ov !== null) f.list = ov; else if (!isNew) f.list = '';
  return f;
}
function openAdd() {
  openModal('<h3>상품 추가</h3>' +
    '<div class="panel"><div class="field"><label>번개장터 글 붙여넣기 (선택)</label><textarea id="p_text" placeholder="번개장터에서 상품 제목·가격이 보이는 글을 복사해 붙여넣으세요"></textarea></div>' +
    '<button class="btn ghost block" data-act="doParse">자동 채우기</button><div id="pmsg" class="hint"></div><div class="field"><label>번개장터 상품 링크</label><input id="p_url" type="url" placeholder="https://m.bunjang.co.kr/products/…"></div><button class="btn ghost block" data-act="lookupPrice">링크로 가격 조회</button><div id="lookupdiag" class="hint"></div></div>' + formItem() + '<div class="actions"><button class="btn gray" data-act="close">취소</button><button class="btn" data-act="doAdd">추가</button></div>');
  bindCalc(); updateCalc();
}
function bindCalc() { ['f_want', 'f_list'].forEach(function (id) { var e = $('#' + id); if (e) e.addEventListener('input', updateCalc); }); }
function findRow(n) { return state.rows.filter(function (r) { return r.row === n; })[0]; }
var deleteSnapshot = null;
function openEdit(n) {
  var r = findRow(n); if (!r) return;
  deleteSnapshot = Object.assign({}, r); delete deleteSnapshot.listOverride;
  var auto = has(r.want) ? listPrice(r.want, state.meta.fee) : null;
  r.listOverride = has(r.list) && auto !== r.list;
  var sell = r.status !== '판매완료' ? '<button class="btn blue" data-act="openSell" data-row="' + n + '">판매완료 처리</button>' : '';
  openModal('<h3>상품 수정</h3>' + formItem(r) +
    (r.status === '판매완료' ? '<div class="panel"><div class="tot"><span>판매가</span><b>' + won(has(r.sold) ? r.sold : r.list) + '</b></div><div class="tot"><span>정산 (' + esc(r.method || '-') + ')</span><b>' + won(r.settle) + '</b></div><div class="tot"><span>순이익</span><b>' + sgn(r.profitCash) + '</b></div><button class="btn ghost block" data-act="openSell" data-row="' + n + '">정산 내용 수정</button></div>' : '') +
    '<div class="actions"><button class="btn gray" data-act="close">닫기</button>' + sell + '<button class="btn" data-act="doEdit" data-row="' + n + '">저장</button></div><button class="btn ghost block" style="color:#b91c1c;margin-top:12px" data-act="doDelete" data-row="' + n + '">상품 삭제</button>');
  bindCalc(); updateCalc();
}
function openSell(n) {
  var r = findRow(n); if (!r) return;
  var price = has(r.sold) ? r.sold : r.list;
  openModal('<h3>판매완료 정산</h3><div class="nm" style="margin-bottom:8px;font-weight:700">' + esc(r.name) + '</div>' +
    '<div class="field"><label>실판매가 (등록가 ' + won(r.list) + ')</label><input id="s_sold" inputmode="decimal" value="' + (has(price) ? price : '') + '"></div>' +
    '<div class="grid2"><div class="field"><label>정산방식</label><select id="s_method">' + opt(METHODS, r.method || '번개머니') + '</select></div>' +
    '<div class="field"><label>판매일</label><input id="s_date" type="date" value="' + esc(r.soldDate || today()) + '"></div></div>' +
    '<div class="field"><label>매입가</label><input id="s_cost" inputmode="decimal" value="' + (has(r.cost) ? r.cost : '') + '"></div>' +
    '<div class="calc" id="scalc"></div>' +
    '<div class="actions"><button class="btn gray" data-act="close">취소</button><button class="btn blue" data-act="doSell" data-row="' + n + '">판매완료 저장</button></div>');
  ['s_sold', 's_method', 's_cost'].forEach(function (id) { $('#' + id).addEventListener('input', sellCalc); });
  sellCalc();
}
function sellCalc() {
  var el = $('#scalc'); if (!el) return;
  var p = parsePrice(val('s_sold')), c = parsePrice(val('s_cost')), fee = state.meta.fee;
  if (!p || isNaN(p)) { el.innerHTML = '<span class="hint">판매가를 입력하세요</span>'; return; }
  var st = settleOf(p, fee), bonus = val('s_method') === '번개머니' ? Math.round(p * state.meta.bonus) : 0;
  var html = '<div class="line"><span>정산액</span><b>' + won(st) + '</b></div>' + (bonus ? '<div class="line"><span>번개머니 추가</span><span>+' + won(bonus) + '</span></div>' : '');
  if (c !== null && !isNaN(c)) html += '<div class="line big"><span>순이익</span><span class="' + (st - c >= 0 ? 'good' : 'bad') + '">' + sgn(st - c) + (bonus ? ' (적립 포함 ' + sgn(st - c + bonus) + ')' : '') + '</span></div>';
  else html += '<div class="line big"><span>순이익</span><span class="bad">매입가를 넣으면 계산돼요</span></div>';
  el.innerHTML = html;
}


/* ---------- 번개장터 글 붙여넣기 → 자동 채우기 ---------- */
var SERIES_HINTS = [
  [/chaos\s*rising|카오스\s*라이징/i, 'Chaos Rising'],
  [/메가\s*드림\s*ex/i, '메가 드림 EX'],
  [/30\s*주년/, '30th Celebration'],
  [/캡틴\s*피카츄/, 'Captain Pikachu'],
  [/mega\s*ex|메가\s*ex/i, 'MEGA ex']
];
function norm(s) { return String(s || '').toLowerCase().replace(/[\s\[\]()\-_·,.]/g, ''); }
function parseListing(text) {
  var lines = String(text || '').replace(/https?:\/\/[^\s]+/gi, '').split(/\r?\n/).map(function (l) { return l.replace(/번개장터에서\s*확인하기!?\s*$/,'').trim(); }).filter(Boolean);
  var noise = /^(\d+\s*(초|분|시간|일)\s*전|판매\s*완료|예약중|배송비\s*(포함|별도)?|안전결제|번개톡|찜\s*\d*|조회\s*\d*|채팅\s*\d*|새\s*상품|중고|공유|신고)/;
  var priceRe = /^(?:[₩￦])?\s*(\d{1,3}(?:,\d{3})+|\d{4,})\s*원?$/;
  var price = null, title = '', i, m;
  for (i = 0; i < lines.length && i < 12; i++) {
    m = lines[i].match(priceRe);
    if (m && price === null) { price = Number(m[1].replace(/,/g, '')); continue; }
    if (!title && !m && !/^https?:\/\//i.test(lines[i]) && !noise.test(lines[i]) && lines[i].length >= 2) title = lines[i];
  }
  if (price === null) { m = lines.join('\n').match(/(?:판매\s*가격|판매가|가격)\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d{4,})\s*원?/); if (m) price = Number(m[1].replace(/,/g, '')); }
  title = title.replace(/\s+/g, ' ');
  var all = (title + ' ' + lines.slice(0, 15).join(' '));
  var kind = '';
  if (/도감/.test(title)) kind = '시리즈 도감';
  else if (/묶음|남은\s*카드/.test(title)) kind = '남은 카드 묶음';
  else if (/알람|시계|잡지|굿즈|피규어|인형/.test(title)) kind = '굿즈';
  else if (/박스|box|번들|부스터|세트|미개봉/i.test(title)) kind = '미개봉 박스';
  var series = '';
  for (i = 0; i < SERIES_HINTS.length; i++) { if (SERIES_HINTS[i][0].test(title)) { series = SERIES_HINTS[i][1]; break; } }
  var q = title.match(/(\d+)\s*박스/);
  return { name: title, price: price, kind: kind, series: series, qty: q ? Number(q[1]) : null };
}
function findDup(name) {
  var n = norm(name); if (!n) return null;
  return state.rows.filter(function (r) { var x = norm(r.name); return x && (x === n || x.indexOf(n) >= 0 || n.indexOf(x) >= 0); })[0] || null;
}
function doParse() {
  var res = parseListing(val('p_text')), msg = $('#pmsg');
  if (!res.name && res.price === null) { msg.className = 'hint bad'; msg.textContent = '제목과 가격을 찾지 못했어요. 글 전체를 복사해서 다시 붙여넣어 보세요.'; return; }
  var fee = state.meta.fee;
  if (res.name) $('#f_name').value = res.name;
  if (res.kind) $('#f_kind').value = res.kind;
  if (res.series) $('#f_series').value = res.series;
  if (res.qty) $('#f_qty').value = res.qty;
  $('#f_status').value = '판매중';
  if (res.price !== null) {
    var want = Math.round(res.price * (1 - fee));
    $('#f_want').value = want;
    $('#f_list').value = listPrice(want, fee) === res.price ? '' : res.price;
  }
  updateCalc();
  var got = [res.name ? '상품명' : null, res.price !== null ? '가격 ' + won(res.price) : null, res.kind ? '구성' : null, res.series ? '시리즈' : null, res.qty ? '수량' : null].filter(Boolean);
  var dup = findDup(res.name);
  msg.className = 'hint';
  msg.textContent = '채웠어요: ' + got.join(', ') + '. 내용을 확인하고 추가를 누르세요.' + (dup ? ' ⚠ 시트에 비슷한 상품이 있어요: ' + dup.name : '');
  if (dup) msg.className = 'hint bad';
}

/* ---------- 액션 ---------- */
function busyBtn(btn, on) { if (btn) btn.disabled = on; }
function handleErr(e) {
  if (e.code === 'conflict') { toast('시트에서 이 행이 바뀌었어요. 새로고침합니다'); closeModal(); return refresh(); }
  toast(e.message || '실패했습니다');
}
function doAdd(btn) {
  var f; try { f = readItem(true); } catch (e) { return toast(e.message); }
  if (/(?:https:\/\/(?:go\.bgzt\.link|go\.bgzt\.shop|m\.bunjang\.co\.kr|www\.bunjang\.co\.kr)\/)/i.test(f.memo) && !(Number(f.list) > 0 || Number(f.want) > 0)) {
    $('#pmsg').textContent = '공유 상품의 판매가격을 입력해야 저장할 수 있어요.';
    $('#f_list').focus(); return toast('판매가격을 입력하세요');
  }
  busyBtn(btn, true);
  api('add', { item: f }).then(function () { closeModal(); toast('추가했어요'); state.busy = false; return refresh(); }).catch(handleErr).then(function () { busyBtn(btn, false); });
}
function doDelete(btn, n) {
  var r = deleteSnapshot;
  if (!r || r.row !== n || btn.disabled) return;
  if (!window.confirm('「' + r.name + '」 상품을 판매관리표에서 삭제할까요?\n번개장터 실제 상품은 삭제되지 않습니다.')) return;
  busyBtn(btn, true);
  api('delete', { row: n, expected: r }).then(function () {
    closeModal(); toast('상품을 삭제했어요'); return refresh();
  }).catch(function(e) {
    if (e.message === 'unknown action' || e.code === 'unknown action') return toast('Google Apps Script를 새 버전으로 배포해야 삭제할 수 있어요');
    return handleErr(e);
  }).then(function () { busyBtn(btn, false); });
}
function doEdit(btn, n) {
  var r = findRow(n), f; try { f = readItem(false); } catch (e) { return toast(e.message); }
  busyBtn(btn, true);
  api('update', { row: n, expectName: r.name, fields: f }).then(function () { closeModal(); toast('저장했어요'); return refresh(); }).catch(handleErr).then(function () { busyBtn(btn, false); });
}
function doSell(btn, n) {
  var r = findRow(n);
  var p = parsePrice(val('s_sold')), c = parsePrice(val('s_cost'));
  if (!p || isNaN(p)) return toast('실판매가를 입력하세요');
  if (c !== null && isNaN(c)) return toast('매입가를 확인하세요');
  var f = { status: '판매완료', sold: p, method: val('s_method'), soldDate: val('s_date') || today() };
  if (c !== null) f.cost = c;
  busyBtn(btn, true);
  api('update', { row: n, expectName: r.name, fields: f }).then(function () { closeModal(); toast('판매완료로 저장했어요'); return refresh(); }).catch(handleErr).then(function () { busyBtn(btn, false); });
}
function saveCfg(btn) {
  var url = val('cfgUrl').trim(), token = val('cfgTok').trim(), msg = $('#cfgMsg');
  if (!/^https:\/\/script\.google\.com\/(macros\/s\/|a\/)/.test(url)) { msg.textContent = 'Apps Script 웹 앱 주소(https://script.google.com/macros/s/.../exec)를 입력하세요'; return; }
  if (!token) { msg.textContent = '비밀 문자열을 입력하세요'; return; }
  save(CFG_KEY, { url: url, token: token });
  msg.textContent = '연결 확인 중...'; busyBtn(btn, true);
  api('ping').then(function (j) {
    applyList(j); msg.textContent = '연결 성공 · 상품 ' + state.rows.length + '개를 불러왔어요'; toast('연결했어요');
    state.tab = 'list'; render();
  }).catch(function (e) {
    msg.textContent = '연결 실패: ' + (e.message === 'Failed to fetch' ? '주소를 확인하거나 배포 설정(액세스: 모든 사용자)을 확인하세요' : e.message);
  }).then(function () { busyBtn(btn, false); });
}

/* ---------- 이벤트 ---------- */
document.addEventListener('click', function (ev) {
  var t = ev.target;
  var tab = t.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; render(); return; }
  var go = t.closest('[data-tab-go]'); if (go) { state.tab = go.dataset.tabGo; render(); return; }
  var fl = t.closest('[data-filter]'); if (fl) { state.filter = fl.dataset.filter; render(); return; }
  var act = t.closest('[data-act]');
  if (act) {
    var a = act.dataset.act, n = Number(act.dataset.row);
    if (a === 'refresh') refresh();
    else if (a === 'add') openAdd();
    else if (a === 'close') closeModal();
    else if (a === 'doParse') { doParse(); if (extractProductLink(val('p_url')) || extractProductLink(val('p_text'))) startFormLookup(); }
    else if (a === 'lookupPrice') startFormLookup();
    else if (a === 'doAdd') doAdd(act);
    else if (a === 'doEdit') doEdit(act, n);
    else if (a === 'doDelete') doDelete(act, n);
    else if (a === 'openSell') openSell(n);
    else if (a === 'doSell') doSell(act, n);
    else if (a === 'saveCfg') saveCfg(act);
    else if (a === 'clearCache') { localStorage.removeItem(CACHE_KEY); state.rows = []; state.at = null; toast('임시 데이터를 지웠어요'); refresh(); }
    return;
  }
  var ed = t.closest('[data-edit]'); if (ed) { openEdit(Number(ed.dataset.edit)); return; }
  if (t.id === 'modal') closeModal();
});
document.addEventListener('input', function (ev) {
  if (ev.target.id === 'q') { state.q = ev.target.value; var p = ev.target.selectionStart; render(); var q = $('#q'); if (q) { q.focus(); try { q.setSelectionRange(p, p); } catch (e) { } } }
});
window.addEventListener('online', function () { refresh(); });
document.addEventListener('visibilitychange', function () { if (!document.hidden && cfg().url && (!state.at || Date.now() - state.at > 60000)) refresh(); });

/* ---------- 시작 ---------- */
// Native Android share inbox. Never save an imported listing without confirmation.
var lookupSeq = 0, activeLookup = null;
function lookupNote(text) { var e = $('#lookupdiag'); if (e) e.textContent = text; }
function pollListingLookup() {
  if (!window.BunjangShareInbox || !window.BunjangShareInbox.takeLookup) return;
  if (activeLookup && $('#pmsg') === activeLookup.msg) {
    try { if (window.BunjangShareInbox.lookupStatus) lookupNote('조회 진단: ' + window.BunjangShareInbox.lookupStatus()); } catch (_) {}
    if (Date.now() - activeLookup.started > 30000) { lookupNote('조회 진단: 응답 전달 시간 초과. 가격 직접 입력 가능'); activeLookup = null; }
  }
  var raw;
  try { raw = window.BunjangShareInbox.takeLookup(); } catch (_) { return; }
  if (!raw) return;
  var result; try { result = JSON.parse(raw); } catch (_) { return; }
  var pending = activeLookup;
  if (!pending || String(result.id) !== pending.id) return;
  activeLookup = null;
  if ($('#pmsg') !== pending.msg || $('#modal').hidden) return;
  lookupNote('조회 결과: ' + (result.trace || '응답 수신') + (result.error ? ' / ' + result.error : ''));
  var p = Number(result.price);
  if (!Number.isSafeInteger(p) || p <= 0) {
    pending.msg.className = 'hint bad';
    pending.msg.textContent = (result.error || '상품 페이지에서 가격을 확인하지 못했어요.') + ' 실제 판매가격을 입력하세요.';
    return;
  }
  if ($('#f_list').value || $('#f_want').value) { lookupNote('조회 가격: ' + won(p) + ' (기존 입력값 유지)'); return; }
  if (!$('#f_name').value && result.name) $('#f_name').value = result.name;
  if ($('#sharedPrice')) $('#sharedPrice').value = p;
  $('#f_list').value = p;
  $('#f_want').value = Math.round(p * (1 - state.meta.fee));
  if (result.url && $('#f_memo').value === pending.link) $('#f_memo').value = result.url;
  updateCalc();
  pending.msg.className = 'hint';
  pending.msg.textContent = '상품 페이지에서 가격 ' + won(p) + '을 읽었어요. 확인 후 추가하세요.';
}
function extractProductLink(text) {
  var match = String(text || '').match(/https:\/\/(?:go\.bgzt\.shop|go\.bgzt\.link|bunjang\.airbridge\.io|(?:m\.|www\.)?bunjang\.co\.kr)\/[^\s<>"']+/i);
  if (!match) return '';
  try {
    var u = new URL(match[0]);
    if (/^(?:m\.|www\.)?bunjang\.co\.kr$/.test(u.hostname) && /^\/products\/\d+\/?$/.test(u.pathname)) return 'https://m.bunjang.co.kr' + u.pathname.replace(/\/$/, '');
    return u.href;
  } catch (_) { return ''; }
}
function startFormLookup() {
  var msg = $('#pmsg');
  if (!msg) return;
  var link = extractProductLink(val('p_url')) || extractProductLink(val('p_text')) || extractProductLink(val('f_memo'));
  if (!link) { lookupNote('번개장터 상품 URL을 입력하세요.'); return; }
  $('#p_url').value = link;
  if (!val('f_memo') || extractProductLink(val('f_memo'))) $('#f_memo').value = link;
  if (!window.BunjangShareInbox || !window.BunjangShareInbox.lookup) { lookupNote('Android 앱의 가격 조회 기능이 필요합니다.'); return; }
  if (activeLookup && activeLookup.msg === msg && activeLookup.link === link) return;
  activeLookup = { id: String(Date.now()) + '-' + String(++lookupSeq), msg: msg, link: link, started: Date.now() };
  msg.className = 'hint';
  msg.textContent = '상품 페이지에서 판매가격을 조회하고 있어요.';
  lookupNote('조회 시작: ' + link);
  try { window.BunjangShareInbox.lookup(activeLookup.id, link); }
  catch (_) { activeLookup = null; lookupNote('Android 조회 호출 실패. 직접 입력하세요.'); }
}
function checkSharedListing() {
  pollListingLookup();
  if (!window.BunjangShareInbox || !cfg().url || state.busy || !$('#modal').hidden) return;
  var shared;
  try { shared = window.BunjangShareInbox.take(); } catch (_) { return; }
  if (!shared) return;
  openAdd();
  $('#p_text').value = shared;
  var link = extractProductLink(shared);
  if (link) { $('#p_url').value = link; $('#f_memo').value = link; }
  doParse();
  if (link && !val('f_want') && !val('f_list')) startFormLookup();
}
(function init() {
  var c = load(CACHE_KEY);
  if (c) { state.rows = c.rows || []; state.meta = c.meta || state.meta; state.at = c.at; state.sheet = c.sheet; }
  render();
  if (cfg().url) refresh();
  checkSharedListing();
  if (window.BunjangShareInbox || (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) setInterval(checkSharedListing, 1000);
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(function () { });
})();
