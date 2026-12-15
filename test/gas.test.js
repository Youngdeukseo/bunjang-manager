'use strict';
const assert = require('assert');
const { createHarness } = require('./gas-harness');

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + '\n   ' + e.message); process.exitCode = 1; } };

const h = createHarness({ maxRows: 11 }); // 11행까지만 있어서 추가 시 행 확장 동작도 확인
const T = h.TOKEN;
const call = (req) => h.call(Object.assign({ token: T }, req));

t('토큰 없으면 거부', () => assert.strictEqual(h.call({ action: 'list' }).error, 'unauthorized'));
t('틀린 토큰 거부', () => assert.strictEqual(h.call({ token: 'x', action: 'list' }).error, 'unauthorized'));
t('알 수 없는 동작 거부', () => assert.strictEqual(call({ action: 'invalid-action' }).error, 'unknown action'));

let list;
t('ping: 시트 정보와 4개 상품', () => {
  list = call({ action: 'ping' });
  assert.ok(list.ok); assert.strictEqual(list.rows.length, 4);
  assert.strictEqual(list.sheet.name, '번개장터 포켓몬 카드 판매 관리표');
  assert.deepStrictEqual(list.meta, { fee: 0.06, bonus: 0.025 });
});
t('실제 시트와 같은 계산값 (7행: 정산 60,160 / 추가 1,600 / 순이익 10,160 / 11,760)', () => {
  const r = list.rows[0];
  assert.strictEqual(r.status, '판매완료'); assert.strictEqual(r.settle, 60160); assert.strictEqual(r.bonus, 1600);
  assert.strictEqual(r.total, 61760); assert.strictEqual(r.profitCash, 10160); assert.strictEqual(r.profitAll, 11760);
  assert.strictEqual(r.listed, '2026-12-03'); assert.strictEqual(r.soldDate, '2026-12-05');
});
t('8행 등록가 107,000, 9·10행은 직접 입력한 44,000 / 54,000, 수량 읽기', () => {
  assert.strictEqual(list.rows[1].list, 107000); assert.strictEqual(list.rows[2].list, 44000);
  assert.strictEqual(list.rows[3].list, 54000); assert.strictEqual(list.rows[2].qty, 2);
});

let added;
t('상품 추가: 11행 다음(12행)에 쓰고 시트 행을 확장', () => {
  const r = call({ action: 'add', item: { name: '테스트 박스', want: 100000, kind: '미개봉 박스', series: 'X', qty: 1, memo: '메모' } });
  assert.ok(r.ok, r.error); added = r.item;
  assert.strictEqual(added.row, 11); // 마지막 상품이 10행이므로 11행
  assert.strictEqual(added.list, 107000); assert.strictEqual(added.status, '판매중');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(added.listed)); assert.strictEqual(added.memo, '메모');
});
t('추가한 행의 수식이 실제 시트 수식과 동일', () => {
  assert.deepStrictEqual(h.unknownFormulas, []);
  [4, 6, 8, 9, 11, 12].forEach((c) => assert.ok(h.rawFormula(11, c), 'col ' + c));
});
t('추가 시 직전 행의 직접 입력 등록가/수량이 새 행에 복사되지 않음', () => {
  const r = call({ action: 'add', item: { name: '두번째', want: 50000 } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.item.row, 12); assert.strictEqual(r.item.list, 54000); // 50000/0.94=53191 → 54000
  assert.strictEqual(r.item.qty, null); assert.strictEqual(r.item.cost, null); assert.strictEqual(r.item.memo, '');
  assert.ok(h.getMaxRows() > 11, '행 확장');
});
t('상품명 없이 추가 거부 / 잘못된 상태 거부', () => {
  assert.ok(/상품명/.test(call({ action: 'add', item: { name: ' ' } }).error));
  assert.ok(/상태/.test(call({ action: 'add', item: { name: 'a', status: '이상함' } }).error));
});

t('수정: 희망 실수령액 변경 → 등록가 수식이 다시 계산', () => {
  const r = call({ action: 'update', row: 11, expectName: '테스트 박스', fields: { want: 200000 } });
  assert.ok(r.ok, r.error); assert.strictEqual(r.item.list, 213000); // 200000/0.94=212766
});
t('수정: 직접 등록가 입력 후 비우면 수식 복구', () => {
  let r = call({ action: 'update', row: 11, expectName: '테스트 박스', fields: { list: 99000 } });
  assert.strictEqual(r.item.list, 99000); assert.strictEqual(h.rawFormula(11, 4), null);
  r = call({ action: 'update', row: 11, expectName: '테스트 박스', fields: { list: null } });
  assert.strictEqual(r.item.list, 213000); assert.ok(h.rawFormula(11, 4));
});
t('판매완료 처리: 정산·번개머니 추가·순이익 계산, 판매일 자동', () => {
  const r = call({ action: 'update', row: 11, expectName: '테스트 박스', fields: { status: '판매완료', sold: 107000, method: '번개머니', cost: 80000 } });
  assert.ok(r.ok, r.error);
  const i = r.item;
  assert.strictEqual(i.settle, 100580); assert.strictEqual(i.bonus, 2675);
  assert.strictEqual(i.total, 103255); assert.strictEqual(i.profitCash, 20580); assert.strictEqual(i.profitAll, 23255);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(i.soldDate));
});
t('계좌 정산이면 번개머니 추가 없음', () => {
  const r = call({ action: 'update', row: 12, expectName: '두번째', fields: { status: '판매완료', sold: 60000, method: '계좌', cost: 40000, soldDate: '2026-11-30' } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.item.bonus, null); assert.strictEqual(r.item.settle, 56400);
  assert.strictEqual(r.item.profitCash, 16400); assert.strictEqual(r.item.profitAll, 16400); assert.strictEqual(r.item.soldDate, '2026-11-30');
});
t('판매일은 날짜 서식으로 저장', () => assert.strictEqual(h.getFmt(12, 18), 'yyyy-mm-dd'));
t('매입가 없이 판매완료면 순이익 비어 있음', () => {
  const r = call({ action: 'update', row: 8, expectName: '포켓몬카드 영문판 카오스 라이징 부스터 번들 (6팩)', fields: { status: '판매완료', sold: 107000, method: '번개머니' } });
  assert.strictEqual(r.item.profitCash, null); assert.strictEqual(r.item.settle, 100580);
});
t('이름이 바뀐 행은 conflict', () => assert.strictEqual(call({ action: 'update', row: 9, expectName: '엉뚱한 이름', fields: { memo: 'x' } }).error, 'conflict'));
t('범위 밖 행(헤더/빈 행)은 conflict, 시트 값은 그대로', () => {
  assert.strictEqual(call({ action: 'update', row: 6, fields: { name: 'x' } }).error, 'conflict');
  assert.strictEqual(call({ action: 'update', row: 99, fields: { name: 'x' } }).error, 'conflict');
});
t('잘못된 값 거부 (정산방식·구성·숫자·날짜)', () => {
  assert.ok(call({ action: 'update', row: 9, expectName: h.dump()[9][0], fields: { method: '현금' } }).error);
  assert.ok(call({ action: 'update', row: 9, expectName: h.dump()[9][0], fields: { kind: '카드' } }).error);
  assert.ok(call({ action: 'update', row: 9, expectName: h.dump()[9][0], fields: { sold: 'abc' } }).error);
  assert.ok(call({ action: 'update', row: 9, expectName: h.dump()[9][0], fields: { soldDate: '12/5' } }).error);
});
t('수식 칸(F,H,I,K,L)은 앱이 직접 쓸 수 없음', () => {
  const before = JSON.stringify(h.dump()[9]);
  call({ action: 'update', row: 9, expectName: h.dump()[9][0], fields: { settle: 1, bonus: 1, total: 1, profitCash: 1, profitAll: 1 } });
  assert.strictEqual(JSON.stringify(h.dump()[9]), before);
});
t('이름 수정이 되고 그 뒤로는 새 이름으로 확인', () => {
  const r = call({ action: 'update', row: 12, expectName: '두번째', fields: { name: '두번째(수정)' } });
  assert.ok(r.ok); assert.strictEqual(call({ action: 'update', row: 12, expectName: '두번째', fields: { memo: 'x' } }).error, 'conflict');
});
t('기존 7행 데이터는 한 번도 변하지 않음', () => {
  const r = call({ action: 'list' }).rows[0];
  assert.strictEqual(r.name, '포켓몬카드 메가 드림 EX 박스 (슈링크 미개봉)'); assert.strictEqual(r.profitAll, 11760);
});
t('알 수 없는 수식이 시트에 한 번도 생기지 않음', () => assert.deepStrictEqual(h.unknownFormulas, []));

t('삭제: 인증, 변경된 상품 및 헤더 보호, 대상만 제거하고 수식 유지', () => {
  const before = call({ action: 'list' }).rows;
  const target = before.find(r => r.row === 11);
  assert.strictEqual(h.call({ action: 'delete', row: 11, expected: target }).error, 'unauthorized');
  assert.strictEqual(call({ action: 'delete', row: 6, expected: target }).error, 'conflict');
  assert.strictEqual(call({ action: 'delete', row: 11, expected: Object.assign({}, target, { name: '다른 상품' }) }).error, 'conflict');
  assert.ok(call({ action: 'delete', row: 11, expected: target }).ok);
  assert.deepStrictEqual(call({ action: 'list' }).rows, before.filter(r => r.row !== 11));
  [4,6,8,9,11,12].forEach(c => assert.ok(h.rawFormula(11,c)));
  assert.strictEqual(call({ action: 'delete', row: 11, expected: target }).error, 'conflict');
});
console.log(`\n${pass} passed`);
