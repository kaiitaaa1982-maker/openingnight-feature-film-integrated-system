// ロイヤリティの受け口の本文の知らない欄（FR-SETL-ACCR-103）。期待値は要件の文から持ってくる（知らない欄は何も書かずに 400、欄の名前と受け付ける欄を返す）。
// 画面が送る本文（royalty-ui.mjs の termPayload・phasePayload）が受け付ける欄だけでできていることも確かめる（画面と受け口の欄のずれを、画面を開く前に見つける）。
// 架空のデータだけを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {royaltyInputErrors} from '../src/royalty/royalty-input-fields.mjs';
import {emptyTerm, termPayload, emptyPhase, phasePayload} from '../src/royalty/royalty-ui.mjs';
import {CYCLE_PRESETS} from '../src/royalty/royalty-model.mjs';

test('FR-SETL-ACCR-103 画面の条件版とサイクルの本文は、どの計算方法・サイクルでも受け付ける欄だけでできている', () => {
  for (const calcMethod of ['rate', 'fixed_monthly', 'manual']) {
    for (const baseKind of ['gross_sales', 'net_receipts', 'net_after_window_fee', 'net_after_expenses']) {
      const {payload} = termPayload({...emptyTerm('2026-04'), calcMethod, baseKind, ratePercent: '10', windowFeePercent: '25', fixedAmount: '1000', minPayment: '500', clauseReference: '第8条（架空）'});
      assert.deepEqual(royaltyInputErrors('term', payload), [], `${calcMethod}・${baseKind}`);
    }
  }
  const phases = CYCLE_PRESETS.map((preset) => phasePayload({...emptyPhase('2026-04'), preset: preset.id, customCloseMonths: '2026-06', firstCloseImmediate: true, note: '架空'}));
  assert.deepEqual(royaltyInputErrors('schedule', {statementsFrom: '2026-06', reason: '架空', phases}), []);
});

test('FR-SETL-ACCR-103 契約の本文は、外側・条件版・サイクル・フェーズのどこの知らない欄も場所つきで返す', () => {
  const errors = royaltyInputErrors('agreement', {workId: 1, typo: 1, term: {effectiveFrom: '2026-04', ratePercent: '10'}, schedule: {phases: [{startsMonth: '2026-04'}, {startsMonth: '2027-04', closeDay: 31}], extra: true}});
  assert.deepEqual(errors.map((e) => e.field), ['typo', 'term.ratePercent', 'schedule.extra', 'schedule.phases.1.closeDay']);
  assert.match(errors[1].message, /^知らない欄です（受け付ける欄: effectiveFrom・calcMethod・/);
  assert.deepEqual(royaltyInputErrors('schedule', {phases: [{note: 'x', memo: 'y'}]}).map((e) => e.field), ['phases.0.memo']);
});

async function fixture(t) {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  const cookie = (await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})}))
    .headers.get('set-cookie').split(';')[0];
  const post = async (path, payload) => {
    const response = await app.request(`/api${path}`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  };
  await db.run("INSERT INTO partners(id,org_id,code,name,kind) VALUES(10,1,'PT-FICT-DIR','架空監督A','other')");
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id=1`)).n);
  return {post, count};
}

const agreement = (overrides = {}) => ({workId: 1, holderPartnerId: 10, category: 'director', agreementCode: 'RY-FICT-UNK', title: '架空の監督料契約',
  term: {effectiveFrom: '2025-01', calcMethod: 'rate', baseKind: 'gross_sales', rateBps: 1000, clauseReference: '第8条'},
  schedule: {phases: [{startsMonth: '2025-01', cycleKind: 'quarterly', anchorMonth: 3}]}, ...overrides});

test('FR-SETL-ACCR-103 契約・条件版・手入力の計上・取消の本文に知らない欄があれば、何も書かずに 400 を返し、欄の名前を載せる', async (t) => {
  const f = await fixture(t);
  // 画面の欄の名前（ratePercent）を、受け口の欄（rateBps）と取り違えて送った
  const typo = await f.post('/royalty/agreements', agreement({term: {...agreement().term, ratePercent: '10'}}));
  assert.equal(typo.status, 400);
  assert.deepEqual(typo.data.details.errors.map((e) => e.field), ['term.ratePercent']);
  assert.equal(await f.count('royalty_agreements'), 0);
  // 知っている欄だけなら通る（境界の反対側）
  const created = await f.post('/royalty/agreements', agreement());
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.agreementId;
  const term = await f.post(`/royalty/agreements/${id}/terms`, {effectiveFrom: '2025-07', calcMethod: 'manual', clauseReference: '覚書（架空）', reason: '架空の覚書', note: 'x'});
  assert.equal(term.status, 400);
  assert.deepEqual(term.data.details.errors.map((e) => e.field), ['note']);
  assert.equal(await f.count('royalty_term_versions'), 1);
  const accrual = await f.post('/royalty/manual-accruals', {agreementId: id, accrualMonth: '2025-02', amountYen: 1000, sourceReference: '架空の明細', reason: '架空', amount: 1000});
  assert.equal(accrual.status, 400);
  assert.deepEqual(accrual.data.details.errors.map((e) => e.field), ['amount']);
  const generate = await f.post('/royalty/statements/generate', {asOf: '2025-12-31', keys: [], expectedHashes: {}, confirmed: true, force: true});
  assert.equal(generate.status, 400);
  assert.deepEqual(generate.data.details.errors.map((e) => e.field), ['force']);
});

test('FR-SETL-ACCR-103 サイクル・イレギュラー・手入力の計上の取消・イレギュラーの取消の本文の知らない欄も、受け口ごとに 400 で返し、何も書かない', async (t) => {
  const f = await fixture(t);
  const id = (await f.post('/royalty/agreements', agreement())).data.agreementId;
  const manual = (await f.post('/royalty/agreements', agreement({agreementCode: 'RY-FICT-MAN', term: {effectiveFrom: '2025-01', calcMethod: 'manual', clauseReference: '第9条'}}))).data.agreementId;
  const accrual = await f.post('/royalty/manual-accruals', {agreementId: manual, accrualMonth: '2025-02', amountYen: 1000, sourceReference: '架空の明細', reason: '架空'});
  assert.equal(accrual.status, 201, JSON.stringify(accrual.data));
  const irregular = await f.post('/royalty/irregular-entries', {kind: 'note', agreementId: id, holderPartnerId: 10, closeMonth: '2025-03', reason: '架空のメモ'});
  assert.equal(irregular.status, 201, JSON.stringify(irregular.data));
  const cases = [
    [`/royalty/agreements/${id}/schedules`, {reason: '架空', phases: [{startsMonth: '2025-01', cycleKind: 'monthly', payDay: 'eom'}]}, 'phases.0.payDay'],
    [`/royalty/agreements/${id}/schedules`, {reason: '架空', phases: [{startsMonth: '2025-01', cycleKind: 'monthly'}], accrualMonth: '2025-01'}, 'accrualMonth'],
    ['/royalty/irregular-entries', {kind: 'note', agreementId: id, holderPartnerId: 10, closeMonth: '2025-03', reason: '架空', target: 'holder'}, 'target'],
    [`/royalty/manual-accruals/${accrual.data.id}/reverse`, {reason: '架空', sourceReference: 'x'}, 'sourceReference'],
    [`/royalty/irregular-entries/${irregular.data.id}/reverse`, {reason: '架空', kind: 'note'}, 'kind'],
  ];
  const tables = ['royalty_schedule_versions', 'royalty_irregular_entries', 'royalty_manual_accruals'];
  const before = await Promise.all(tables.map((table) => f.count(table)));
  for (const [path, payload, field] of cases) {
    const result = await f.post(path, payload);
    assert.equal(result.status, 400, `${path}: ${JSON.stringify(result.data)}`);
    assert.deepEqual(result.data.details.errors.map((e) => e.field), [field], path);
  }
  assert.deepEqual(await Promise.all(tables.map((table) => f.count(table))), before);
});

test('FR-SETL-ACCR-103 受け口ごとに、本文を読むときの欄の一覧の名前が決まっている（報告書の取消は reverse・出来事は statementEvent）', async () => {
  const {readFileSync} = await import('node:fs');
  const text = readFileSync(new URL('../src/royalty/royalty-routes.mjs', import.meta.url), 'utf8');
  const wiring = [...text.matchAll(/app\.post\('([^']+)'[\s\S]*?readBody\(c, '(\w+)'\)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(wiring, [
    ['/api/royalty/agreements', 'agreement'], ['/api/royalty/agreements/:id/terms', 'term'], ['/api/royalty/agreements/:id/schedules', 'schedule'],
    ['/api/royalty/manual-accruals', 'manualAccrual'], ['/api/royalty/manual-accruals/:id/reverse', 'reverse'], ['/api/royalty/irregular-entries', 'irregularEntry'],
    ['/api/royalty/irregular-entries/:id/reverse', 'reverse'], ['/api/royalty/statements/generate', 'generate'], ['/api/royalty/statements/:id/void', 'reverse'],
    ['/api/royalty/statements/:id/events', 'statementEvent'],
  ]);
  assert.equal((text.match(/readBody\(c\)/g) ?? []).length, 0, '欄の一覧の名前を渡さずに本文を読む受け口が無い');
});
