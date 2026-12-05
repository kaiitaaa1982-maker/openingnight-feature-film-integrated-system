// 案件の PL・BS の純関数（src/expenses/project-plbs/project-plbs-model.mjs）を、src を読まずに作った正解表（test/fixtures/project-plbs/cases.json）と照らす。
// 期待値は要件 docs/requirements/expenses/project-plbs.md の受け入れシナリオと remainder-share.md の式から手で出した額（数字・名前はすべて架空）
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {CONNECTION_KEYS, PROJECT_PLBS_HEADING, projectPlBs} from '../src/expenses/project-plbs/project-plbs-model.mjs';
import {PL_BS_HEADING} from '../src/reports/pl-bs-model.mjs';
import {closingsFromRows} from '../src/expenses/remainder-close/remainder-close-model.mjs';
import {PLBS_CASES, closingRows, comparablePlBs, plbsInput} from './project-plbs-fixture.mjs';

const run = (entry) => {
  const {money, terms, connections} = plbsInput(entry);
  return projectPlBs({money: buildProjectMoney(money), terms, connections});
};
const bsCell = (result, key) => result.bs.sections.flatMap((s) => s.rows).find((row) => row.key === key).cell;
const caseNamed = (prefix) => {
  const entry = PLBS_CASES.cases.find((c) => c.name.startsWith(prefix));
  assert.ok(entry, `正解表に ${prefix} がありません`);
  return entry;
};

test('FR-EXP-PLBS-003 FR-EXP-PLBS-004 FR-EXP-PLBS-005 FR-EXP-PLBS-006 FR-EXP-PLBS-007 FR-EXP-PLBS-008 FR-EXP-PLBS-009 FR-EXP-PLBS-010 FR-EXP-PLBS-011 FR-EXP-PLBS-012 FR-EXP-PLBS-013 FR-EXP-PLBS-014 正解表のどの場合とも、PL の列と行・BS の行と差額が一致する', () => {
  assert.ok(PLBS_CASES.cases.length >= 20, '正解表の場合が少なすぎる');
  for (const entry of PLBS_CASES.cases) {
    assert.deepEqual(comparablePlBs(run(entry)), entry.expected, entry.name);
  }
});

test('FR-EXP-PLBS-002 見出しはいまの PL・BS と同じ「管理会計の試算（決算書ではありません）」で、受託制作でない案件にも同じ見出しを返す', () => {
  assert.equal(PROJECT_PLBS_HEADING, '管理会計の試算（決算書ではありません）');
  assert.equal(PROJECT_PLBS_HEADING, PL_BS_HEADING);
  assert.equal(run(caseNamed('シナリオ1 ')).heading, '管理会計の試算（決算書ではありません）');
  assert.equal(run(caseNamed('シナリオ18')).heading, '管理会計の試算（決算書ではありません）');
});

test('FR-EXP-PLBS-001 FR-EXP-PLBS-018 受託制作でない案件は PL・BS を出さず（0円の表を出さない）、列も行も返さない', () => {
  const result = run(caseNamed('シナリオ18'));
  assert.deepEqual({applicable: result.applicable, columns: result.columns, pl: result.pl, bs: result.bs, headline: result.headline},
    {applicable: false, columns: [], pl: null, bs: null, headline: null});
});

test('FR-EXP-PLBS-005 FR-EXP-PLBS-009 純額と総額の差は、額の出たどの列でも 0円で、総額の会社に残る額は純額の会社に残る額と同じ', () => {
  let checked = 0;
  for (const entry of PLBS_CASES.cases.filter((c) => c.expected.applicable !== false)) {
    const result = run(entry);
    for (const key of ['now', 'closing']) {
      const cell = (rowKey) => result.pl.rows.find((row) => row.key === rowKey)?.cells[key];
      const diff = cell('diff');
      if (!diff || diff.state !== 'amount') continue;
      assert.equal(diff.yen, 0, `${entry.name} ${key}`);
      assert.equal(cell('keepGross').yen, cell('keep').yen, `${entry.name} ${key}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 20, `差を確かめた列が少ない: ${checked}`);
});

test('FR-EXP-PLBS-007 税抜が不明の実費の行があるとき、実費のセルに行数と税込の計を添え、0円にしない', () => {
  const result = run(caseNamed('シナリオ9'));
  const actual = result.pl.rows.find((row) => row.key === 'actual').cells.now;
  assert.deepEqual({state: actual.state, yen: actual.yen, count: actual.count, incTaxYen: actual.incTaxYen},
    {state: 'undetermined', yen: null, count: 1, incTaxYen: 2750000});
});

test('FR-EXP-PLBS-013 締めの記録があれば、未払の取り分に決めた額と締めの番号を添え、締めといまが違えば current を false にする', () => {
  const same = run(caseNamed('シナリオ4'));
  const changed = run(caseNamed('シナリオ5'));
  assert.deepEqual([same.bs.decided.closingNo, same.bs.decided.current, same.bs.decided.cell.yen], [1, true, 480000]);
  assert.deepEqual([changed.bs.decided.closingNo, changed.bs.decided.current, changed.bs.decided.cell.yen], [1, false, 480000]);
  // 締めの列の日時はそのまま（画面が日本時間に直す）
  assert.equal(same.columns[0].closedAt, '2026-11-30 03:00:00');
});

test('FR-EXP-PLBS-019 つなぐ材料は決まった5つだけを受け（知らない名前は投げる）、整数の円でない額・負の額はその行を理由つきの「出せない」にして、差額を出さない（0円にしない）', () => {
  assert.deepEqual([...CONNECTION_KEYS], ['cash', 'receivable', 'advance', 'unpaidActual', 'handed']);
  const {money, terms} = plbsInput(caseNamed('シナリオ3'));
  const view = buildProjectMoney(money);
  assert.throws(() => projectPlBs({money: view, terms, connections: {deposit: {yen: 1}}}), /知らないつなぐ材料です: deposit/);
  const full = {cash: {yen: 2400000}, receivable: {yen: 260000}, advance: {yen: 100000}, unpaidActual: {yen: 500000}};
  for (const [key, yen, reason] of [['cash', 1.5, 'not_integer'], ['receivable', '100', 'not_integer'], ['advance', -1, 'negative'], ['unpaidActual', -500000, 'negative']]) {
    const result = projectPlBs({money: view, terms, connections: {...full, [key]: {yen}}});
    assert.deepEqual(bsCell(result, key), {state: 'unavailable', yen: null, reasons: [reason]}, `${key} ${yen}`);
    assert.equal(result.bs.difference.state, 'blocked');
    assert.equal(result.bs.difference.blockers.unavailable, 1);
  }
  // null は渡さなかったのと同じ（未接続）
  const withNull = projectPlBs({money: view, terms, connections: {receivable: null}});
  assert.deepEqual(bsCell(withNull, 'receivable'), {state: 'unconnected', yen: null, reasons: ['receipts_not_linked']});
});

test('FR-EXP-PLBS-019 渡した額は、決めた額を超える・決めた額が 0円なのにある・負の額・整数の円でない、なら未払の取り分を理由つきの「出せない」にする。決めた額ちょうどは 0円', () => {
  const closed = plbsInput(caseNamed('シナリオ15 締め1'));
  const view = buildProjectMoney(closed.money);
  const base = {...closed.connections};
  const unpaid = (handed) => bsCell(projectPlBs({money: view, terms: closed.terms, connections: {...base, handed: {yen: handed}}}), 'unpaidShares');
  assert.deepEqual(unpaid(480001), {state: 'unavailable', yen: null, reasons: ['handed_over_decided']});
  assert.deepEqual(unpaid(-1), {state: 'unavailable', yen: null, reasons: ['negative']});
  assert.deepEqual(unpaid(Number.NaN), {state: 'unavailable', yen: null, reasons: ['not_integer']});
  assert.deepEqual([unpaid(480000).state, unpaid(480000).yen], ['amount', 0]);
  assert.deepEqual([unpaid(1).state, unpaid(1).yen], ['amount', 479999]);
  // 決めた額が 0円（超過を会社が全部負った締め）で渡した額がある
  const over = plbsInput(caseNamed('シナリオ6 を締めた'));
  const overView = buildProjectMoney(over.money);
  for (const handed of [0, 1]) {
    assert.deepEqual(bsCell(projectPlBs({money: overView, terms: over.terms, connections: {handed: {yen: handed}}}), 'unpaidShares'),
      {state: 'unavailable', yen: null, reasons: ['handed_without_decided']}, String(handed));
  }
  // 渡した額が無ければ、決めた額 0円の未払の取り分は 0円
  assert.deepEqual(bsCell(projectPlBs({money: overView, terms: over.terms}), 'unpaidShares'), {state: 'amount', yen: 0, reasons: []});
});

test('FR-EXP-PLBS-021 渡した額が出せない印（unresolved）は、わけ（reclose 締め直しの差・mismatch 渡した経費が締めと違う）を handed_ を付けて返し、わけが無ければ reclose、知らないわけは誤りにする', () => {
  const closed = plbsInput(caseNamed('シナリオ15 締め1'));
  const view = buildProjectMoney(closed.money);
  const unpaid = (handed) => bsCell(projectPlBs({money: view, terms: closed.terms, connections: {...closed.connections, handed}}), 'unpaidShares');
  assert.deepEqual(unpaid({yen: null, unresolved: true, reasons: ['mismatch']}), {state: 'unavailable', yen: null, reasons: ['handed_mismatch']});
  assert.deepEqual(unpaid({yen: null, unresolved: true, reasons: ['reclose', 'mismatch']}).reasons, ['handed_reclose', 'handed_mismatch']);
  assert.deepEqual(unpaid({yen: null, unresolved: true}).reasons, ['handed_reclose']);
  assert.throws(() => unpaid({yen: null, unresolved: true, reasons: ['other']}), /知らない渡した額の理由です: other/);
});

test('FR-EXP-PLBS-009 締めの記録の額が欠けている（null・数でない）ときは投げず、締めの列のその行と、その額から出す行を「出せない」（not_integer）にし、いまの列と BS は返す', () => {
  const entry = caseNamed('シナリオ4');
  const {money, terms} = plbsInput(entry);
  const rows = closingRows([PLBS_CASES.closingRecords.x1]);
  rows.closings[0].commission_yen = null;
  rows.lines[1].yen = 'abc';
  const result = projectPlBs({money: buildProjectMoney({...money, closings: closingsFromRows(rows)}), terms});
  const cell = (key, column) => result.pl.rows.find((row) => row.key === key).cells[column];
  assert.deepEqual(result.columns.map((c) => c.key), ['closing', 'now']);
  for (const key of ['commission', 'received', 'commissionOutside', 'paidPerson', 'keepGross', 'diff']) {
    assert.deepEqual(cell(key, 'closing'), {state: 'unavailable', yen: null, reasons: ['not_integer']}, key);
  }
  assert.deepEqual(['selfFee', 'companyPart', 'keep', 'budget', 'actual'].map((key) => cell(key, 'closing').yen), [300000, 720000, 1780000, 9500000, 8000000]);
  assert.equal(cell('keep', 'now').yen, 1780000);
  assert.deepEqual(result.bs.decided.cell, {state: 'unavailable', yen: null, reasons: ['not_integer']});
  assert.deepEqual(bsCell(result, 'unpaidShares'), {state: 'unavailable', yen: null, reasons: ['not_integer']});
  assert.equal(result.bs.difference.state, 'blocked');
});

test('FR-EXP-PLBS-020 欠けた締めの記録（行の数が記録と合わない）があれば、issues に番号を添え、差額を止めた理由に incomplete_closing を足す', () => {
  const entry = caseNamed('シナリオ4');
  const {money, terms} = plbsInput(entry);
  const second = {...PLBS_CASES.closingRecords.x1, closingNo: 2, closedAt: '2026-11-30 05:00:00'};
  const rows = closingRows([PLBS_CASES.closingRecords.x1, second]);
  rows.lines = rows.lines.filter((l) => !(l.closing_no === 2 && l.seq === 2));
  const result = projectPlBs({money: buildProjectMoney({...money, closings: closingsFromRows(rows)}), terms});
  assert.deepEqual(result.issues, [{kind: 'incomplete_closing', closingNos: [2]}]);
  assert.deepEqual(result.columns.map((c) => [c.key, c.closingNo ?? null]), [['closing', 1], ['now', null]]);
  assert.deepEqual([result.bs.difference.state, result.bs.difference.reasons], ['blocked', ['not_reclosed', 'incomplete_closing']]);
  assert.deepEqual(run(entry).issues, []);
});

test('FR-EXP-PLBS-006 FR-EXP-PLBS-008 超過かどうかは列ごとに返し、締めの列といまの列で取り違えない', () => {
  assert.deepEqual(run(caseNamed('超過で締めたあとに')).pl.over, {now: false, closing: true});
  assert.deepEqual(run(caseNamed('残金で締めたあとに')).pl.over, {now: true, closing: false});
  assert.deepEqual(run(caseNamed('シナリオ6 を締めた')).pl.over, {now: true, closing: true});
  assert.deepEqual(run(caseNamed('シナリオ1 ')).pl.over, {now: false, closing: null});
});

test('FR-EXP-PLBS-014 締めのあとに材料が変わったあいだは、つなぐ材料がそろっても差額を出さず、理由に not_reclosed を返す', () => {
  const result = run(caseNamed('シナリオ5 の状態で、'));
  assert.equal(result.bs.sections.flatMap((s) => s.rows).every((row) => row.cell.state === 'amount'), true);
  assert.deepEqual([result.bs.difference.state, result.bs.difference.yen, result.bs.difference.reasons, result.bs.difference.blockers],
    ['blocked', null, ['not_reclosed'], {}]);
});

test('FR-EXP-PLBS-014 差額の足し引きが安全な整数を超えたら、差額を「出せない」にして投げない', () => {
  const entry = caseNamed('シナリオ15 締め1');
  const {money, terms} = plbsInput(entry);
  const result = projectPlBs({money: buildProjectMoney(money), terms, connections: {cash: {yen: Number.MAX_SAFE_INTEGER}, receivable: {yen: Number.MAX_SAFE_INTEGER},
    advance: {yen: 0}, unpaidActual: {yen: 0}, handed: {yen: 0}}});
  assert.deepEqual([result.bs.difference.state, result.bs.difference.reasons], ['unavailable', ['overflow']]);
});

test('FR-EXP-PLBS-003 案件の PL・BS は、お金の1枚の値を書き換えない（同じ値から2回出しても同じ）', () => {
  const {money, terms, connections} = plbsInput(caseNamed('シナリオ5'));
  const view = buildProjectMoney(money);
  const before = JSON.stringify(view);
  const first = projectPlBs({money: view, terms, connections});
  const second = projectPlBs({money: view, terms, connections});
  assert.equal(JSON.stringify(view), before);
  assert.deepEqual(first, second);
});

test('FR-EXP-PLBS-020 締めの記録が欠けた記録だけ（行の揃った記録が1つも無い）なら、未払の取り分を「締め前」と言わずに記録の欠け（incomplete）にする', () => {
  const entry = caseNamed('シナリオ4');
  const {money, terms} = plbsInput(entry);
  const rows = closingRows([PLBS_CASES.closingRecords.x1]);
  rows.lines = rows.lines.filter((l) => l.seq !== 2);
  const result = projectPlBs({money: buildProjectMoney({...money, closings: closingsFromRows(rows)}), terms});
  assert.deepEqual(result.issues, [{kind: 'incomplete_closing', closingNos: [1]}]);
  assert.deepEqual(result.columns.map((c) => c.key), ['now']);
  assert.deepEqual(bsCell(result, 'unpaidShares'), {state: 'incomplete', yen: null, reasons: ['incomplete_closing']});
  assert.equal(result.bs.decided, null);
  assert.deepEqual([result.bs.difference.reasons, result.bs.difference.blockers.incomplete, result.bs.difference.blockers.before_close],
    [['incomplete_closing'], 1, undefined]);
  // 締めの記録がまったく無いときは、いままでどおり締め前
  assert.deepEqual(bsCell(run(caseNamed('シナリオ1 ')), 'unpaidShares'), {state: 'before_close', yen: null, reasons: []});
});
