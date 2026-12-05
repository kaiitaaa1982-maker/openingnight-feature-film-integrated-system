// 予算書の読み取りの定義の予行と版を足す画面の決まり（src/planning/budget/budget-read-preview-model.mjs・budget-read-form-model.mjs）を、DB なしで確かめる。
// 期待値は要件 docs/requirements/planning/budget-book.md の FR-PLAN-BUDGET-045・046・050 と、架空の3つ目の書式（test/fixtures/folder-budget/）から手で書いた。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readBudgetFile} from '../src/planning/budget/budget-xlsx.mjs';
import {checkBudgetReadDefinition} from '../src/planning/budget/budget-read-model.mjs';
import {comparePreview, outcomeFingerprintText, previewAlert, previewForServiceToken, readOutcome} from '../src/planning/budget/budget-read-preview-model.mjs';
import {addCategoryWords, suggestWord} from '../src/planning/budget/budget-read-form-model.mjs';
import {buildBudgetXlsx, fictionalThirdFormatSheets, thirdFormatDefinition} from './fixtures/folder-budget/build-budget-xlsx.mjs';

const BYTES = buildBudgetXlsx(fictionalThirdFormatSheets());
const readWith = (definition) => readBudgetFile(BYTES, {definitions: [{readVersionId: 1, name: definition.name, versionNo: 1, definition}]});

test('FR-PLAN-BUDGET-045 語を当てると、同じ行き先の最初の規則に語を足した新しい定義になり、元の定義・当てる順は変えず、検査を通る', () => {
  const base = thirdFormatDefinition();
  const result = addCategoryWords(base, [{to: 'F', word: suggestWord('aerial unit')}, {to: 'K', word: 'misc fee'}, {to: 'F', word: 'camera'}, {to: 'B', word: ' '}]);
  assert.equal(result.ok, true);
  assert.equal(result.added, 2);
  assert.deepEqual(result.definition.categories, [
    {to: 'managementFee', words: ['company fee']}, {to: 'B', words: ['talent']}, {to: 'F', words: ['camera', 'aerial']}, {to: 'J', words: ['post', 'grading']},
    {to: 'K', words: ['misc fee']}]);
  assert.deepEqual(base.categories.find((r) => r.to === 'F').words, ['camera'], '元の定義は変えない');
  assert.equal(checkBudgetReadDefinition(result.definition).ok, true);
  assert.deepEqual(addCategoryWords(base, [{to: 'L', word: 'x1'}]).errors, ['1行目: 区分を選んでください']);
  assert.deepEqual(addCategoryWords(base, [{to: 'F', word: 'camera'}]).errors, ['足す語がありません']);
  assert.equal(addCategoryWords({kind: 'budget', read: {layout: 'category_blocks'}}, [{to: 'A', word: 'x'}]).ok, false, '区分の語を持たない読み方');
});

test('FR-PLAN-BUDGET-046 予行は案の版と使用中の版で同じ見本を読み、区分が変わる行・件数・確かめる点1つを出し、同じ読み取りは同じ指紋になる', () => {
  const before = readOutcome(readWith(thirdFormatDefinition()));
  const after = readOutcome(readWith(thirdFormatDefinition({withAerial: true})));
  const compared = comparePreview(after, before);
  assert.equal(compared.categoryChanged, 1);
  assert.deepEqual(compared.changedRows, [{sheet: 'Budget', cell: 'B10', name: 'Drone aerial', before: 'unread', after: 'F', beforeAmountExTaxYen: 120000, amountExTaxYen: 120000}]);
  assert.deepEqual([compared.baseline.unreadCount, compared.candidate.unreadCount, compared.candidate.totalMatches], [2, 0, true]);
  assert.deepEqual(compared.alert, {kind: 'category_changed', count: 1});
  // 比べる版が無ければ、案の版の読めない行だけ
  assert.deepEqual(comparePreview(before, null).changedRows.map((r) => [r.cell, r.before, r.after]), [['B10', null, 'unread']]);
  assert.equal(comparePreview(before, null).categoryChanged, 0);
  // 指紋の元: 同じ定義なら同じ、語を変えれば違う。読めない見本は理由だけ
  assert.equal(outcomeFingerprintText(readWith(thirdFormatDefinition())), outcomeFingerprintText(readWith(thirdFormatDefinition())));
  assert.notEqual(outcomeFingerprintText(readWith(thirdFormatDefinition())), outcomeFingerprintText(readWith(thirdFormatDefinition({withAerial: true}))));
  assert.equal(outcomeFingerprintText({ok: false, reason: 'no_header'}), '{"format":1,"unreadable":"no_header"}');
  // 確かめる点の順: 見本を読めない > 読めない行 > 例外 > 区分が変わる
  assert.deepEqual(previewAlert({readable: false}), {kind: 'unreadable', count: null});
  assert.deepEqual(previewAlert({readable: true, unreadCount: 2, failed: 3}, {categoryChanged: 1}), {kind: 'unread', count: 2});
  assert.deepEqual(previewAlert({readable: true, unreadCount: 0, failed: 1}, {categoryChanged: 1}), {kind: 'exceptions', count: 1});
  assert.deepEqual(previewAlert({readable: true, unreadCount: 0, failed: 0}), null);
});

test('FR-PLAN-BUDGET-050 AI に返す予行の形は件数・総合計の一致不一致・判定・指紋だけで、行の文字と金額を持たない', () => {
  const compared = comparePreview(readOutcome(readWith(thirdFormatDefinition({withAerial: true}))), readOutcome(readWith(thirdFormatDefinition())));
  const view = previewForServiceToken({resultHash: 'a'.repeat(64), ...compared});
  assert.equal(view.changedRows, undefined);
  assert.equal(view.rowsHidden, true);
  assert.deepEqual(view.candidate, {readable: true, reason: null, lineCount: 5, unreadCount: 0, totalMatches: true, verdict: 'draft_ok', failed: 0});
  assert.equal(view.resultHash, 'a'.repeat(64));
  assert.doesNotMatch(JSON.stringify(view), /Drone|Talent|talent|1850000|120000/);
});

test('FR-PLAN-BUDGET-046 金額が変わる行・総合計・明細の数の差も確かめる点にし、行はシートとセルで対応づけ、比べる版が見本を読めないときは比べない', () => {
  const side = (rows, extra = {}) => ({readable: true, reason: null, lineCount: rows.filter((r) => r.category !== 'unread').length, unreadCount: 0,
    totalExTaxYen: rows.reduce((sum, r) => sum + r.amountExTaxYen, 0), totalMatches: true, verdict: 'draft_ok', failed: 0, rows, ...extra});
  const base = side([{sheet: 'Budget', cell: 'B10', name: 'a', category: 'F', amountExTaxYen: 100}]);
  const changed = comparePreview(side([{sheet: 'Budget', cell: 'B10', name: 'a', category: 'F', amountExTaxYen: 999999}]), base);
  assert.deepEqual([changed.categoryChanged, changed.amountChanged, changed.totalChanged, changed.lineCountChanged], [0, 1, true, false]);
  assert.deepEqual(changed.changedRows, [{sheet: 'Budget', cell: 'B10', name: 'a', before: 'F', after: 'F', beforeAmountExTaxYen: 100, amountExTaxYen: 999999}]);
  assert.deepEqual(changed.alert, {kind: 'amount_changed', count: 1});
  // 同じセルでも別のシートの行は別の行（片方にしか無い行として区分が変わる）
  const otherSheet = comparePreview(side([{sheet: 'Budget2', cell: 'B10', name: 'a', category: 'F', amountExTaxYen: 100}]), base);
  assert.equal(otherSheet.categoryChanged, 2);
  assert.equal(otherSheet.amountChanged, 0);
  // 行は同じで明細の数・総合計だけが違う（区分・金額の変わる行が無くても確かめる点になる）
  const more = comparePreview(side([...base.rows], {lineCount: 2, totalExTaxYen: 200}), base);
  assert.deepEqual([more.totalChanged, more.lineCountChanged, more.alert], [true, true, {kind: 'total_changed', count: null}]);
  assert.deepEqual(comparePreview(side([...base.rows], {lineCount: 2}), base).alert, {kind: 'line_count_changed', count: null});
  // 比べる版が見本を読めない: 全部を変わる行にせず、専用の確かめる点
  const unreadable = comparePreview(base, {readable: false, reason: 'no_header', rows: [], lineCount: 0, unreadCount: 0, totalExTaxYen: null, totalMatches: null, verdict: null, failed: 0});
  assert.deepEqual([unreadable.categoryChanged, unreadable.changedRows, unreadable.totalChanged, unreadable.alert], [0, [], false, {kind: 'baseline_unreadable', count: null}]);
});

test('FR-PLAN-BUDGET-046 読んだ結果の指紋の元には、読めない行の中身（名前・額）とシートが入る', () => {
  const parsed = readWith(thirdFormatDefinition());
  const renamed = {...parsed, uncategorized: parsed.uncategorized.map((line) => ({...line, name: 'Other name'}))};
  const reamount = {...parsed, uncategorized: parsed.uncategorized.map((line) => ({...line, amountExTaxYen: 1}))};
  const resheet = {...parsed, sheet: 'Other'};
  for (const changed of [renamed, reamount, resheet]) assert.notEqual(outcomeFingerprintText(changed), outcomeFingerprintText(parsed));
});
