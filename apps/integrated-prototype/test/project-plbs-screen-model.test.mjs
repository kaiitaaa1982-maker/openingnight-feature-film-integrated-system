// 案件の PL・BS の画面の論理（src/expenses/project-plbs/project-plbs-screen-model.mjs）。正解表（test/fixtures/project-plbs/cases.json）の場合を
// 純関数に通した応答を画面の形にし、要件 docs/requirements/expenses/project-plbs.md の FR-EXP-PLBS-002・006・016 の出し方と照らす。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {projectPlBs} from '../src/expenses/project-plbs/project-plbs-model.mjs';
import {plbsView} from '../src/expenses/project-plbs/project-plbs-screen-model.mjs';
import {closingsFromRows} from '../src/expenses/remainder-close/remainder-close-model.mjs';
import {PLBS_CASES, closingRows, plbsInput} from './project-plbs-fixture.mjs';

// 受け口と同じ形の応答（案件の名前を足す）を画面の形にする
const entryOf = (prefix) => {
  const entry = PLBS_CASES.cases.find((c) => c.name.startsWith(prefix));
  assert.ok(entry, `正解表に ${prefix} がありません`);
  return entry;
};
const PROJECT = {id: 1, code: 'FICT-PB-1', title: '架空の受託制作'};
const viewOf = (prefix, {connections: override, closings} = {}) => {
  const {money, terms, connections} = plbsInput(entryOf(prefix));
  const input = closings ? {...money, closings} : money;
  return plbsView({project: PROJECT, ...projectPlBs({money: buildProjectMoney(input), terms, connections: override ?? connections})});
};
const texts = (rows) => Object.fromEntries(rows.map((row) => [row.key, row.cells.map((c) => c.text)]));
const bsRow = (view, key) => view.bs.sections.flatMap((s) => s.rows).find((row) => row.key === key);

test('FR-EXP-PLBS-002 FR-EXP-PLBS-016 見出しは「管理会計の試算（決算書ではありません）」で、PL は純額の4行と畳んだ総額、BS は資産・負債・純資産の縦1列と説明のつかない差額', () => {
  const view = viewOf('シナリオ1 ');
  assert.equal(view.heading, '管理会計の試算（決算書ではありません）');
  assert.equal(view.title, '架空の受託制作');
  assert.deepEqual(view.net.map((row) => [row.op, row.label, ...row.cells.map((c) => c.text)]),
    [['', '制作委託費', '76万円'], ['＋', '自社のフィー', '30万円'], ['＋', '残金の会社分', '72万円'], ['＝', '会社に残る', '178万円']]);
  // 制作委託費の札は、初めて見ても分かる語（予算書の外・予算書の内）。条件の版が無い（内か外かが未入力）なら札を出さない
  assert.deepEqual(view.net[0].tags, ['予算書の外']);
  assert.deepEqual(viewOf('シナリオ13').net[0].tags, ['予算書の内']);
  assert.deepEqual(viewOf('シナリオ10').net[0].tags, []);
  assert.deepEqual(view.gross.map((row) => [row.op, row.label, row.sub, ...row.cells.map((c) => c.text)]), [
    ['', '受け取る制作費', false, '1,026万円'], ['', '予算書', true, '950万円'], ['', '制作委託費（外）', true, '76万円'], ['−', '実費', false, '800万円'],
    ['', 'うち外へのフィー', true, '20万円'], ['−', '個人の取り分', false, '48万円'], ['＝', '会社に残る', false, '178万円'], ['', '純額との差', false, '0円']]);
  assert.deepEqual(view.bs.sections.map((s) => [s.label, s.rows.map((row) => `${row.label}:${row.text}${row.note ? `(${row.note})` : ''}`)]), [
    ['資産', ['案件の現預金:会社の口座', '未収の制作費:未接続(入金の結びなし)', '仮払:未接続(仮払の結びなし)']],
    ['負債', ['未払の実費:未接続(支払の記録なし)', '未払の取り分:締め前']],
    ['純資産', ['会社に残る:178万円']]]);
  assert.deepEqual([view.bs.difference.label, view.bs.difference.text, view.bs.difference.tags], ['説明のつかない差額', '出せない', ['未接続 3', '締め前 1', '会社の口座 1']]);
  // 額の無い行は札（state）で、0円の字にしない
  assert.deepEqual(['receivable', 'unpaidShares'].map((key) => [bsRow(view, key).text, bsRow(view, key).tone]), [['未接続', 'state'], ['締め前', 'state']]);
});

test('FR-EXP-PLBS-006 列は、締めが無ければ「いま」（見込みの札）、締めといまが同じなら塗りの「締め1」だけ、違えば「締め1」と「いま」で、見出しにいまと締めの額', () => {
  const prospective = viewOf('シナリオ8');
  assert.deepEqual(prospective.heads.map((h) => [h.label, h.fill, h.tags]), [['いま', false, ['見込み']]]);
  assert.deepEqual(prospective.headline.tags, [{text: '見込み', fill: false}]);
  const closed = viewOf('シナリオ4');
  assert.deepEqual(closed.heads.map((h) => [h.label, h.sub, h.fill]), [['締め1', '2026/11/30', true]]);
  assert.deepEqual([closed.headline.valueText, closed.headline.tags, closed.headline.closing], ['178万円', [{text: '締め1', fill: true}], null]);
  const changed = viewOf('シナリオ5');
  assert.deepEqual(changed.heads.map((h) => [h.label, h.fill]), [['締め1', false], ['いま', false]]);
  assert.deepEqual(texts(changed.net), {commission: ['76万円', '76万円'], selfFee: ['30万円', '30万円'], companyPart: ['72万円', '66万円'], keep: ['178万円', '172万円']});
  assert.deepEqual([changed.headline.valueText, changed.headline.closing], ['172万円', '締め1 178万円']);
  // 未払の取り分に決めた額と締めの番号、渡したの記録が無いわけ
  assert.deepEqual([bsRow(changed, 'unpaidShares').text, bsRow(changed, 'unpaidShares').note], ['未接続', '決めた 48万円・締め1・渡したの記録なし']);
});

test('FR-EXP-PLBS-016 超過は会社の行を「会社の負担」として引き、個人は「分けない」。額の無い行は状態の語（未確定・確定版なし・予算書なし・未入力）で出す', () => {
  const over = viewOf('シナリオ6 超過');
  const company = over.net.find((row) => row.key === 'companyPart');
  assert.deepEqual([company.op, company.label, company.cells[0].text, company.cells[0].tone], ['−', '会社の負担', '90万円', '']);
  assert.deepEqual(texts(over.gross).paidPerson, ['分けない']);
  assert.equal(viewOf('シナリオ9').net.find((row) => row.key === 'keep').cells[0].text, '未確定');
  assert.equal(viewOf('シナリオ11').gross.find((row) => row.key === 'received').cells[0].text, '確定版なし');
  assert.equal(viewOf('予算書の版が無い').gross.find((row) => row.key === 'budget').cells[0].text, '予算書なし');
  assert.equal(viewOf('シナリオ12').net.find((row) => row.key === 'commission').cells[0].text, '未入力');
  // 締めの記録の会社に残る額が総額と合わない列は、総額と差を赤の「出せない」
  const bad = viewOf('締めの記録の会社に残る額');
  assert.deepEqual(bad.gross.find((row) => row.key === 'diff').cells.map((c) => [c.text, c.tone]), [['出せない', 'stop'], ['0円', '']]);
});

test('FR-EXP-PLBS-016 口座が未入力なら現預金の行に「条件で入れる」の一手、つながった BS の差額は額（0円でなければ赤）', () => {
  const unentered = viewOf('シナリオ2');
  assert.deepEqual([bsRow(unentered, 'cash').text, bsRow(unentered, 'cash').note, bsRow(unentered, 'cash').action], ['未接続', '口座 未入力', {label: '条件で入れる', view: 'terms'}]);
  assert.equal(bsRow(viewOf('シナリオ3'), 'cash').note, '口座の結びなし');
  assert.equal(bsRow(viewOf('シナリオ3'), 'cash').action, null);
  const zero = viewOf('シナリオ15 締め1');
  assert.deepEqual([zero.bs.difference.text, zero.bs.difference.tone, zero.bs.difference.tags], ['0円', '', []]);
  const off = viewOf('シナリオ15 で現預金が');
  assert.deepEqual([off.bs.difference.text, off.bs.difference.tone], ['−1万円', 'stop']);
  assert.deepEqual(viewOf('シナリオ16').bs.difference.tags, ['会社の口座 1']);
});

test('FR-EXP-PLBS-001 FR-EXP-PLBS-016 受託制作でない案件は表を出さない（見出しと案件の名前だけ）', () => {
  const view = viewOf('シナリオ18');
  assert.deepEqual(view, {heading: '管理会計の試算（決算書ではありません）', title: '架空の受託制作', applicable: false});
});

test('FR-EXP-PLBS-006 FR-EXP-PLBS-016 締めといまで超過かどうかが違えば、会社の行の見出しは両方の名前にし、超過の列の額に「負担」を添える（取り違えない）', () => {
  const back = viewOf('超過で締めたあとに').net.find((row) => row.key === 'companyPart');
  assert.deepEqual([back.op, back.label, back.cells.map((c) => [c.text, c.tone])], ['', '残金の会社分／会社の負担', [['負担 90万円', 'minus'], ['72万円', '']]]);
  const into = viewOf('残金で締めたあとに').net.find((row) => row.key === 'companyPart');
  assert.deepEqual([into.op, into.label, into.cells.map((c) => [c.text, c.tone])], ['', '残金の会社分／会社の負担', [['72万円', ''], ['負担 90万円', 'minus']]]);
  // どの列も超過なら「会社の負担」を引く、どの列も残金なら「残金の会社分」を足す
  const allOver = viewOf('シナリオ6 を締めた').net.find((row) => row.key === 'companyPart');
  assert.deepEqual([allOver.op, allOver.label, allOver.cells.map((c) => c.text)], ['−', '会社の負担', ['90万円']]);
  const none = viewOf('シナリオ5 締め1 のあとに').net.find((row) => row.key === 'companyPart');
  assert.deepEqual([none.op, none.label, none.cells.map((c) => c.text)], ['＋', '残金の会社分', ['72万円', '66万円']]);
});

test('FR-EXP-PLBS-014 FR-EXP-PLBS-016 締めのあとに材料が変わったあいだは、差額の札に「決め直し前」を出す', () => {
  const view = viewOf('シナリオ5 の状態で、');
  assert.deepEqual([view.bs.difference.text, view.bs.difference.tags], ['出せない', ['決め直し前']]);
  assert.deepEqual(viewOf('シナリオ5 締め1 のあとに').bs.difference.tags, ['決め直し前', '未接続 4', '会社の口座 1']);
});

test('FR-EXP-PLBS-019 FR-EXP-PLBS-016 出せない行（負の額・渡した額が決めた額を超える）には、すぐ下に短いわけを出す', () => {
  const {connections} = plbsInput(entryOf('シナリオ15 締め1'));
  const negative = viewOf('シナリオ15 締め1', {connections: {...connections, advance: {yen: -1}}});
  assert.deepEqual([bsRow(negative, 'advance').text, bsRow(negative, 'advance').tone, bsRow(negative, 'advance').note], ['出せない', 'stop', '負の額']);
  const over = viewOf('シナリオ15 締め1', {connections: {...connections, handed: {yen: 480001}}});
  assert.deepEqual([bsRow(over, 'unpaidShares').text, bsRow(over, 'unpaidShares').note], ['出せない', '決めた 48万円・締め1・渡した額が決めた額を超える']);
});

test('FR-EXP-PLBS-021 FR-EXP-PLBS-016 渡した額が出せないわけ（締め直しの差・渡した経費が締めと違う）を、未払の取り分のすぐ下に短く出す', () => {
  const {connections} = plbsInput(entryOf('シナリオ15 締め1'));
  const both = viewOf('シナリオ15 締め1', {connections: {...connections, handed: {yen: null, unresolved: true, reasons: ['reclose', 'mismatch']}}});
  assert.deepEqual([bsRow(both, 'unpaidShares').text, bsRow(both, 'unpaidShares').note], ['出せない', '決めた 48万円・締め1・締め直しの差・渡した経費が締めと違う']);
});

test('FR-EXP-PLBS-020 FR-EXP-PLBS-016 欠けた締めの記録があれば、見出しの下に「締めN の記録が欠けています」を出し、差額の札に「締めの記録の欠け」', () => {
  const second = {...PLBS_CASES.closingRecords.x1, closingNo: 2, closedAt: '2026-11-30 05:00:00'};
  const rows = closingRows([PLBS_CASES.closingRecords.x1, second]);
  rows.lines = rows.lines.filter((l) => !(l.closing_no === 2 && l.seq === 2));
  const view = viewOf('シナリオ4', {closings: closingsFromRows(rows)});
  assert.deepEqual(view.alerts, ['締め2 の記録が欠けています']);
  assert.deepEqual(view.bs.difference.tags.slice(0, 2), ['決め直し前', '締めの記録の欠け']);
  assert.deepEqual(viewOf('シナリオ4').alerts, []);
});

test('FR-EXP-PLBS-020 FR-EXP-PLBS-016 締めの記録が欠けた記録だけなら、未払の取り分は「記録の欠け」と出し、「締め前」と出さない', () => {
  const rows = closingRows([PLBS_CASES.closingRecords.x1]);
  rows.lines = rows.lines.filter((l) => l.seq !== 2);
  const view = viewOf('シナリオ4', {closings: closingsFromRows(rows)});
  assert.deepEqual(view.alerts, ['締め1 の記録が欠けています']);
  assert.deepEqual([bsRow(view, 'unpaidShares').text, bsRow(view, 'unpaidShares').tone], ['記録の欠け', 'state']);
  assert.ok(view.bs.difference.tags.includes('記録の欠け 1'));
  assert.equal(view.bs.difference.tags.some((tag) => tag.startsWith('締め前')), false);
});
