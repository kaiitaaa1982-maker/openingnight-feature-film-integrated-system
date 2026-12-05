// 報酬の画面の論理（src/accounting/compensation/compensation-sheet-model.mjs。要件 FR-ACCT-COMP-009 の画面の裏の判定）を確かめる。
// 架空の値だけを使う。額は fictionalYen で実行時に作る
import test from 'node:test';
import assert from 'node:assert/strict';
import {MARKS, detailRows, visibleDetailRows, draftRow, headline, monthlySheet, normalizeMonth, planChange, reverseTargets}
  from '../src/accounting/compensation/compensation-sheet-model.mjs';
import {fictionalYen} from './personal-amount-fixture.mjs';
import {ADD_FIELDS, ENTRY_FIELDS, REVERSE_FIELDS} from '../src/accounting/compensation/compensation-model.mjs';

const yen = (n) => fictionalYen(700 + n);
const saved = [
  {id: 1, month: '2026-10', kind: 'salary', amountYen: yen(1), paidOn: '2026-11-25', basis: '架空', status: 'reviewed', reversesId: null, live: true},
  {id: 2, month: '2026-11', kind: 'commute', amountYen: yen(2), paidOn: null, basis: '架空', status: 'unverified', reversesId: null, live: false},
  {id: 3, month: '2026-11', kind: 'commute', amountYen: -yen(2), paidOn: null, basis: '取消', status: 'unverified', reversesId: 2, live: false},
];

test('月は 2026-11・2026/11・2026.11・2026年11月・全角の数字をそろえ、読めない書き方と13月はそのまま返す', () => {
  for (const raw of ['2026-11', '2026/11', '2026.11', '2026年11月', '２０２６年１１月', ' 2026-11 ']) assert.equal(normalizeMonth(raw), '2026-11', raw);
  assert.equal(normalizeMonth('2026/1'), '2026-01');
  assert.equal(normalizeMonth('2026-13'), '2026-13');
  assert.equal(normalizeMonth('11月'), '11月');
});

test('保存した行は札が状態（取消した行と取消の行は「取消」）になり、下書きは月・種類・額・根拠がそろったら50行ずつ足す本文になる', () => {
  assert.deepEqual(detailRows(saved).map((row) => row.mark), [MARKS.reviewed, MARKS.reversed, MARKS.reversed]);
  const ready = {...draftRow(1, {month: '2026/11'}), kind: 'salary', amount: yen(3), basis: '架空の明細'};
  const half = {...draftRow(2), kind: 'overtime', amount: yen(4)};
  const plan = planChange({edits: [{type: 'cell', key: ready.id, field: 'basis', before: '', after: '架空の明細'}], rows: [...detailRows(saved), ready, half], saved});
  assert.equal(plan.posts.length, 1);
  assert.deepEqual(plan.posts[0].entries, [{month: '2026-11', kind: 'salary', amountYen: yen(3), paidOn: null, basis: '架空の明細', status: 'reviewed'}]);
  assert.deepEqual(plan.drafts.map((row) => row.id), [ready.id, half.id], '欄のそろわない下書きは残す');
  const many = Array.from({length: 51}, (_, i) => ({...draftRow(10 + i, {month: '2026-11'}), kind: 'salary', amount: yen(5), basis: '架空'}));
  assert.deepEqual(planChange({edits: [{type: 'cell', key: many[0].id, field: 'amount'}], rows: many, saved: []}).posts.map((p) => p.entries.length), [50, 1]);
});

test('保存した行を直すと取消と置き換えの本文を1つ作り、必須の欄を空にする変更・取り消した行の変更・戻すでは送らない', () => {
  const rows = detailRows(saved);
  const edited = rows.map((row) => (row.rowId === 1 ? {...row, amount: yen(6)} : row));
  const plan = planChange({edits: [{type: 'cell', key: 'row:1', field: 'amount', before: yen(1), after: yen(6)}], rows: edited, saved});
  assert.deepEqual(plan.replaces, [{key: 'row:1', rowId: 1, body: {reason: '表で直した: 額',
    replacement: {month: '2026-10', kind: 'salary', amountYen: yen(6), paidOn: '2026-11-25', basis: '架空', status: 'reviewed'}}}]);
  assert.deepEqual(planChange({edits: [{type: 'cell', key: 'row:1', field: 'amount'}], action: 'undo', rows: edited, saved}).replaces, []);
  const emptied = rows.map((row) => (row.rowId === 1 ? {...row, basis: ''} : row));
  const refused = planChange({edits: [{type: 'cell', key: 'row:1', field: 'basis'}], rows: emptied, saved});
  assert.deepEqual(refused.replaces, []);
  assert.match(refused.errors[0].message, /根拠は空にできません/);
  const old = rows.map((row) => (row.rowId === 2 ? {...row, amount: yen(7)} : row));
  assert.match(planChange({edits: [{type: 'cell', key: 'row:2', field: 'amount'}], rows: old, saved}).errors[0].message, /取り消した行は直せません/);
  assert.deepEqual(reverseTargets({saved, rowKeys: ['row:1', 'row:2', 'row:3', 'new:1']}), {rowIds: [1], count: 1});
});

test('FR-ACCT-COMP-010 画面が送る本文（足す・取消と置き換え）は、受け口が受け付ける欄だけでできている', () => {
  const ready = {...draftRow(1, {month: '2026-11'}), kind: 'salary', amount: yen(3), basis: '架空の明細'};
  const added = planChange({edits: [{type: 'cell', key: ready.id, field: 'basis'}], rows: [ready], saved: []});
  assert.deepEqual(Object.keys(added.posts[0]).filter((key) => key !== 'keys' && !ADD_FIELDS.includes(key)), []);
  assert.ok(Object.hasOwn(added.posts[0], 'entries'));
  for (const entry of added.posts[0].entries) assert.deepEqual(Object.keys(entry).filter((key) => !ENTRY_FIELDS.includes(key)), []);
  const edited = detailRows(saved).map((row) => (row.rowId === 1 ? {...row, amount: yen(6)} : row));
  const [replace] = planChange({edits: [{type: 'cell', key: 'row:1', field: 'amount'}], rows: edited, saved}).replaces;
  assert.deepEqual(Object.keys(replace.body).filter((key) => !REVERSE_FIELDS.includes(key)), []);
  assert.deepEqual(Object.keys(replace.body.replacement).filter((key) => !ENTRY_FIELDS.includes(key)), []);
});

test('月別のシートは種類・報酬計の行と月・計の列で、利益額があるときだけ利益額と 利益額−報酬 の行を足し、上の1行は負なら赤字', () => {
  const view = {months: ['2026-10', '2026-11'], kinds: [{kind: 'salary', label: '月の給与', amounts: [yen(1), yen(2)], total: yen(1) + yen(2)}],
    total: {amounts: [yen(1), yen(2)], total: yen(1) + yen(2)}, profit: {amounts: [0, yen(3)], total: yen(3)},
    margin: {amounts: [-yen(1), yen(3) - yen(2)], total: yen(3) - yen(1) - yen(2)}};
  const sheet = monthlySheet(view);
  assert.deepEqual(sheet.columns.map((c) => c.label), ['項目', '2026/10', '2026/11', '計']);
  assert.deepEqual(sheet.rows.map((r) => r.label), ['月の給与', '報酬計', '利益額', '利益額−報酬']);
  assert.equal(sheet.rows.at(-1).total, yen(3) - yen(1) - yen(2));
  assert.deepEqual(monthlySheet({...view, profit: null, margin: null}).rows.map((r) => r.label), ['月の給与', '報酬計']);
  assert.equal(headline(view).deficit, yen(3) - yen(1) - yen(2) < 0);
  assert.deepEqual(headline({...view, margin: {amounts: [], total: -1}}).deficit, true);
  assert.deepEqual(headline({...view, profit: null, margin: null}), {months: 2, compensation: yen(1) + yen(2), profit: null, margin: null, deficit: false});
});

test('FR-ACCT-COMP-013 AI が委任で入れた未確認の行は札が「AI・未確認」で、本人が確認済みにすると札は確認済み、取り消すと取消になる', () => {
  const byAi = {id: 9, month: '2026-11', kind: 'salary', amountYen: yen(8), paidOn: null, basis: '架空', status: 'unverified', reversesId: null, enteredByAi: true, live: true};
  assert.equal(detailRows([byAi])[0].mark, MARKS.aiUnverified);
  assert.equal(detailRows([{...byAi, status: 'reviewed'}])[0].mark, MARKS.reviewed);
  assert.equal(detailRows([{...byAi, live: false}])[0].mark, MARKS.reversed);
  assert.equal(detailRows([{...byAi, enteredByAi: false}])[0].mark, MARKS.unverified);
});

test('FR-ACCT-COMP-009 明細は既定でいま効いている行だけを並べ、取消の行と取り消された行は数だけ返して、表示を選んだときだけ並べる', () => {
  const live = {id: 4, month: '2026-11', kind: 'commute', amountYen: yen(2), paidOn: null, basis: '架空', status: 'reviewed', reversesId: null, live: true};
  const list = [...saved, live];
  assert.deepEqual(visibleDetailRows(list), {rows: detailRows([saved[0], live]), hidden: 2});
  assert.deepEqual(visibleDetailRows(list, {showReversed: true}).rows.map((row) => row.rowId), [1, 2, 3, 4]);
  assert.deepEqual(visibleDetailRows([]), {rows: [], hidden: 0});
});
