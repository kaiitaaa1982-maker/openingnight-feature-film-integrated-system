// 制作の実費の画面の論理（src/expenses/production-actual/actual-sheet-model.mjs）と、その本文が受け口でそのまま通ることを確かめる。
// 期待値は会社ルートの plans/2026-11-20-genba-inbox.md の手順 14b と要件 docs/requirements/expenses/production-cost.md の
// FR-EXP-PCOST-048〜052 から手で書いた（合計は試験の中で手で足す）。ON_TEST_DB=pg で受け口の試験が PostgreSQL で流れる。
// 架空のデータだけを使う（組織1と利用者・案件1は試作の行。作品は試験の中で足す。店名は架空）
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {sheetColumns, sheetCellText} from '../src/ui/edit-sheet-model.mjs';
import {buildActualLinesView} from '../src/expenses/production-actual/actual-lines-model.mjs';
import {hiddenPagesForRole, slugOf} from '../src/shell/nav-model.mjs';
import {folderOf} from '../src/shell/folder-nav.mjs';
import {CATEGORY_OPTIONS, checkTargets, detailColumns, detailRow, detailRows, draftReady, draftRow, failureText, headline, lineFromDraft, lineIdOfKey, selectionFromSheet,
  planDetailChange, summaryColumns, summaryRows, voidTargets, taxOf, exTaxProblem, taxUnknownLines, TAX_UNKNOWN_PARAM, taxFilterView, taxParamValue, savedNote} from '../src/expenses/production-actual/actual-sheet-model.mjs';

// 受け口の GET が返す形の行（架空）
const line = (id, overrides = {}) => ({id, entryKey: `k${id}`, spentOn: '2026-11-19', categoryCode: 'H', categoryName: 'ロケーション費', payeePartnerId: null,
  payeeName: '架空弁当店', description: '昼 18食', incTaxYen: 16200, exTaxYen: 15000, taxYen: 1200, taxUnknown: false, sourceDocumentId: null, shootingDayId: null,
  entryMethod: 'human', aiRead: null, createdBy: 1, createdAt: '2026-11-19 10:00:00', replaces: null, check: null, unconfirmed: true, ...overrides});
const LINES = [
  line(11, {spentOn: '2026-11-18', payeePartnerId: 3, payeeName: '架空駐車場', categoryCode: 'K', categoryName: 'プリント・制作諸費', description: null, incTaxYen: 2100,
    exTaxYen: null, taxYen: null, taxUnknown: true, sourceDocumentId: 7, entryMethod: 'ai', unconfirmed: false, check: {checkedBy: 1, checkedAt: '2026-11-18 20:00:00'}}),
  line(12),
  line(13, {payeeName: '架空交通', categoryCode: 'H', incTaxYen: 4180, exTaxYen: 3800, taxYen: 380}),
];
const cell = (key, field, after, before = '') => ({type: 'cell', key, field, before, after});

test('FR-EXP-PCOST-049 明細の行: 受け口の行を 日付・支払先・費目・内容・金額・税抜・税額・証憑・入れ方・札 の行にし、直せるのは日付・支払先・費目・内容・金額・税抜だけ', () => {
  assert.deepEqual(detailRow(LINES[0]), {id: 'line:11', lineId: 11, d: '2026-11-18', payee: '架空駐車場', category: 'K', memo: '', amount: 2100, exTax: null, receipt: '有',
    method: 'AI', mark: '確認済'});
  assert.deepEqual(detailRow(LINES[1]).mark, '未確認');
  const columns = sheetColumns(detailColumns({year: 2026}));
  assert.deepEqual(columns.map((column) => column.label), ['日付', '支払先', '費目', '内容', '金額', '税抜', '税額', '証憑', '入れ方', '札']);
  assert.deepEqual(columns.filter((column) => column.editable).map((column) => column.key), ['d', 'payee', 'category', 'memo', 'amount', 'exTax']);
  // 費目は A〜K の候補から選ぶ（表示は名前）。税抜が分からない行は「不明」、分かる行は桁区切り。合計の行に税抜は足さない
  assert.deepEqual(CATEGORY_OPTIONS.map((option) => option.value), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']);
  const byKey = Object.fromEntries(columns.map((column) => [column.key, column]));
  const [unknown, known] = detailRows(LINES);
  assert.deepEqual([sheetCellText(byKey.category, unknown), sheetCellText(byKey.exTax, unknown), sheetCellText(byKey.exTax, known)], ['プリント・制作諸費', '不明', '15,000']);
  assert.deepEqual([byKey.amount.total, byKey.exTax.total, byKey.tax.total], ['sum', 'none', 'none']);
  // 税額は税込−税抜の表示だけ（打てない）。税抜が不明なら空
  assert.deepEqual([sheetCellText(byKey.tax, unknown), sheetCellText(byKey.tax, known)], ['', '1,200']);
  // 書けない人は全部の列が読むだけ
  assert.deepEqual(sheetColumns(detailColumns({year: 2026}), {readOnly: true}).filter((column) => column.editable), []);
  // 行の鍵から保存した行の番号を読む（下書き・知らない形は null）。部品の選択（onSelect）を確認・取消の対象の形にする
  assert.deepEqual(['line:12', 'line:7', 'new:3', 'line:0', 'line:x1', '12', null].map(lineIdOfKey), [12, 7, null, null, null, null, null]);
  assert.deepEqual(selectionFromSheet({sheet: 'detail', range: true, rowKeys: ['line:12', 'new:1'], visibleKeys: ['line:11', 'line:12', 'new:1']}),
    {range: true, selected: [12], visible: [11, 12]});
  assert.deepEqual(selectionFromSheet(), {range: false, selected: [], visible: []});
});

test('FR-EXP-PCOST-049 下書きの行: 日付・支払先・費目・金額がそろうまでは送らず「未保存」、そろった行だけを人の行として足す（50行ずつ）', () => {
  const draft = {...draftRow(1), d: '2026-11-20', payee: '架空商店'};
  assert.equal(draftRow(1).mark, '未保存');
  assert.equal(draftReady(draft), false);
  // そろっていない: 送らず下書きのまま
  let plan = planDetailChange({edits: [cell('new:1', 'payee', '架空商店')], rows: [...detailRows(LINES), draft], lines: LINES});
  assert.deepEqual([plan.posts, plan.voids, plan.drafts.map((row) => row.id)], [[], [], ['new:1']]);
  // 費目と金額が入ってそろった: 1回の POST に1行
  const full = {...draft, category: 'H', amount: 3300, memo: ' 果物 '};
  plan = planDetailChange({edits: [cell('new:1', 'amount', 3300)], rows: [...detailRows(LINES), full], lines: LINES});
  assert.deepEqual(plan.posts, [{keys: ['new:1'], lines: [{spentOn: '2026-11-20', payeeName: '架空商店', categoryCode: 'H', description: '果物', incTaxYen: 3300, entryMethod: 'human'}]}]);
  assert.deepEqual(lineFromDraft({...full, memo: ''}).description, null);
  // Excel から 51 行を貼った: そろった行を 50 行と 1 行の2回に分ける。そろわない行は下書きに残る
  const pasted = Array.from({length: 52}, (_, i) => ({...draftRow(100 + i), d: '2026-11-20', payee: `架空店${i}`, category: 'K', amount: i === 51 ? null : 1000 + i}));
  plan = planDetailChange({edits: pasted.map((row, index) => ({type: 'insert', index, key: row.id, row})), action: 'paste', rows: pasted, lines: []});
  assert.deepEqual(plan.posts.map((post) => post.lines.length), [50, 1]);
  assert.equal(plan.posts[1].keys[0], 'new:150');
  assert.deepEqual(plan.drafts.filter((row) => !draftReady(row)).map((row) => row.id), ['new:151']);
  // 断られて残った下書き（full）は、ほかの下書きをさわったときに一緒に送り直す。保存した行だけを直したときは送らない
  plan = planDetailChange({edits: [cell('new:2', 'payee', '架空')], rows: [full, {...draftRow(2), payee: '架空'}], lines: []});
  assert.deepEqual(plan.posts.map((post) => post.keys), [['new:1']]);
  plan = planDetailChange({edits: [cell('line:12', 'memo', '夜', '昼 18食')], rows: [...detailRows(LINES).map((row) => (row.id === 'line:12' ? {...row, memo: '夜'} : row)), full], lines: LINES});
  assert.deepEqual([plan.posts, plan.voids.map((item) => item.lineId)], [[], [12]]);
  // 全部の欄を空にした下書きは捨てる
  plan = planDetailChange({edits: [cell('new:2', 'payee', '', '架空')], rows: [draftRow(2)], lines: []});
  assert.deepEqual(plan.drafts, []);
});

test('FR-EXP-PCOST-049 保存した行を直すと、理由「表で直した: 列名」の取消と置き換えの行（人の行）になる。必須の欄を空にする・戻すでは送らない', () => {
  const rows = detailRows(LINES);
  const edited = (key, field, value) => rows.map((row) => (row.id === key ? {...row, [field]: value} : row));
  // 金額を直した: 元の税抜・税額は合わないので不明に戻す。取引先・証憑・撮影日は元の行のまま
  let plan = planDetailChange({edits: [cell('line:11', 'amount', 2400, 2100)], rows: edited('line:11', 'amount', 2400), lines: LINES});
  assert.deepEqual(plan.voids, [{key: 'line:11', lineId: 11, body: {reason: '表で直した: 金額', replacement: {spentOn: '2026-11-18', payeeName: '架空駐車場', categoryCode: 'K',
    description: null, incTaxYen: 2400, payeePartnerId: 3, exTaxYen: null, taxYen: null, sourceDocumentId: 7, shootingDayId: null, entryMethod: 'human'}}}]);
  // 支払先を直した: 取引先の結び付きを外す。税抜・税額は元のまま
  plan = planDetailChange({edits: [cell('line:13', 'payee', '架空タクシー', '架空交通'), cell('line:13', 'memo', '駅から', '昼 18食')],
    rows: edited('line:13', 'payee', '架空タクシー').map((row) => (row.id === 'line:13' ? {...row, memo: '駅から'} : row)), lines: LINES});
  assert.deepEqual(plan.voids.map((item) => [item.lineId, item.body.reason, item.body.replacement.payeeName, item.body.replacement.payeePartnerId,
    item.body.replacement.exTaxYen, item.body.replacement.taxYen]), [[13, '表で直した: 支払先・内容', '架空タクシー', null, 3800, 380]]);
  // 必須の欄を空にした: 送らずに理由を返す
  plan = planDetailChange({edits: [cell('line:12', 'amount', null, 16200)], action: 'clear', rows: edited('line:12', 'amount', null), lines: LINES});
  assert.deepEqual([plan.voids, plan.errors], [[], [{key: 'line:12', message: '金額は空にできません（行ごと消すときは「行を消す」）'}]]);
  // 戻す（部品の undo）は保存した行に何も送らない（記録は追記だけ）。保存した 2400 を表の履歴の 2100 へ戻しても送らない
  const savedAt2400 = LINES.map((row) => (row.id === 11 ? {...row, incTaxYen: 2400} : row));
  plan = planDetailChange({edits: [cell('line:11', 'amount', 2100, 2400)], action: 'undo', rows, lines: savedAt2400});
  assert.deepEqual([plan.voids, plan.posts, plan.errors], [[], [], []]);
  // 同じ変更でも戻すでなければ取消と置き換えになる（上の確かめが空振りでない）
  assert.equal(planDetailChange({edits: [cell('line:11', 'amount', 2100, 2400)], rows, lines: savedAt2400}).voids.length, 1);
  // 同じ値に直した（打ち直しても変わらない）ときは送らない
  plan = planDetailChange({edits: [cell('line:12', 'memo', '昼 18食', '昼 18食')], rows, lines: LINES});
  assert.deepEqual(plan.voids, []);
});

test('FR-EXP-PCOST-063 税抜を打つと、税額は税込−税抜を出して送り（打たせない）、取消と置き換えの理由は「表で直した: 税抜」。空にすると不明に戻す。外れた税抜は送らない', () => {
  const rows = detailRows(LINES);
  const edited = (key, patch) => rows.map((row) => (row.id === key ? {...row, ...patch} : row));
  // 税抜が不明の行（11。税込 2,100）に税抜 1,910 を打つ → 税額 190。取引先・証憑・金額は元のまま
  let plan = planDetailChange({edits: [cell('line:11', 'exTax', 1910, null)], rows: edited('line:11', {exTax: 1910}), lines: LINES});
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.voids, [{key: 'line:11', lineId: 11, body: {reason: '表で直した: 税抜', replacement: {spentOn: '2026-11-18', payeeName: '架空駐車場',
    categoryCode: 'K', description: null, incTaxYen: 2100, payeePartnerId: 3, exTaxYen: 1910, taxYen: 190, sourceDocumentId: 7, shootingDayId: null, entryMethod: 'human'}}}]);
  assert.equal(1910 + 190, 2100);
  // 税額の表示は税込−税抜（送る値と同じ）。税抜が空なら空
  assert.deepEqual([taxOf({amount: 2100, exTax: 1910}), taxOf({amount: 2100, exTax: null}), taxOf({amount: null, exTax: 100})], [190, null, null]);
  // 税抜＝税込（非課税）は税額0で通す
  plan = planDetailChange({edits: [cell('line:11', 'exTax', 2100, null)], rows: edited('line:11', {exTax: 2100}), lines: LINES});
  assert.deepEqual([plan.voids[0].body.replacement.exTaxYen, plan.voids[0].body.replacement.taxYen], [2100, 0]);
  // 金額と税抜を一緒に直した（貼り付け）: 表の税抜と、新しい金額からの税額
  plan = planDetailChange({edits: [cell('line:13', 'amount', 4400, 4180), cell('line:13', 'exTax', 4000, 3800)], rows: edited('line:13', {amount: 4400, exTax: 4000}), lines: LINES});
  assert.deepEqual([plan.voids[0].body.reason, plan.voids[0].body.replacement.incTaxYen, plan.voids[0].body.replacement.exTaxYen, plan.voids[0].body.replacement.taxYen],
    ['表で直した: 金額・税抜', 4400, 4000, 400]);
  // 金額と同じ税抜を貼り直した（税込 4,180・税抜 3,800 の行に 4,400 と 3,800 を貼った）: 税抜は打った値として送り、不明に戻さない
  plan = planDetailChange({edits: [cell('line:13', 'amount', 4400, 4180), cell('line:13', 'exTax', 3800, 3800)], action: 'paste',
    rows: edited('line:13', {amount: 4400, exTax: 3800}), lines: LINES});
  assert.deepEqual([plan.voids[0].body.reason, plan.voids[0].body.replacement.exTaxYen, plan.voids[0].body.replacement.taxYen], ['表で直した: 金額・税抜', 3800, 600]);
  // 貼り直した税抜が新しい金額を超えるなら、理由を出して送らない
  plan = planDetailChange({edits: [cell('line:13', 'amount', 3000, 4180), cell('line:13', 'exTax', 3800, 3800)], action: 'paste',
    rows: edited('line:13', {amount: 3000, exTax: 3800}), lines: LINES});
  assert.deepEqual([plan.voids, plan.errors], [[], [{key: 'line:13', message: '税抜は金額（税込 3,000円）以下で入れてください'}]]);
  // 金額だけを直した行は、残っている税抜が新しい金額を超えていても断らない（税抜は不明に戻す）
  plan = planDetailChange({edits: [cell('line:13', 'amount', 3000, 4180)], rows: edited('line:13', {amount: 3000}), lines: LINES});
  assert.deepEqual([plan.errors, plan.voids[0].body.replacement.exTaxYen, plan.voids[0].body.replacement.taxYen], [[], null, null]);
  // 分かっていた税抜を空にした → 不明に戻す
  plan = planDetailChange({edits: [cell('line:13', 'exTax', null, 3800)], action: 'clear', rows: edited('line:13', {exTax: null}), lines: LINES});
  assert.deepEqual([plan.voids[0].body.replacement.exTaxYen, plan.voids[0].body.replacement.taxYen], [null, null]);
  // 外れた税抜（税込を超える・0円）は送らず、理由を返す
  plan = planDetailChange({edits: [cell('line:11', 'exTax', 2101, null)], rows: edited('line:11', {exTax: 2101}), lines: LINES});
  assert.deepEqual([plan.voids, plan.errors], [[], [{key: 'line:11', message: '税抜は金額（税込 2,100円）以下で入れてください'}]]);
  assert.equal(exTaxProblem({amount: 2100, exTax: 0}), '税抜は1円以上の円で入れてください');
  // 負の税抜・小数（表の外から入った値）も送らない
  assert.equal(exTaxProblem({amount: 2100, exTax: -1}), '税抜は1円以上の円で入れてください');
  assert.equal(exTaxProblem({amount: 2100, exTax: 1909.5}), '税抜は1円以上の円で入れてください');
  for (const bad of [-1, 1909.5]) {
    plan = planDetailChange({edits: [cell('line:11', 'exTax', bad, null)], rows: edited('line:11', {exTax: bad}), lines: LINES});
    assert.deepEqual([plan.voids, plan.errors.map((e) => e.key)], [[], ['line:11']], String(bad));
  }
  assert.equal(taxOf({amount: 2100, exTax: 1909.5}), null);
  assert.equal(exTaxProblem({amount: 2100, exTax: null}), '');
  // 下書き: 税抜を打てば税抜と税額つきで足す。外れた税抜の下書きは送らず下書きに残す
  const draft = {...draftRow(5), d: '2026-11-20', payee: '架空商店', category: 'H', amount: 3300, exTax: 3000};
  assert.deepEqual(lineFromDraft(draft), {spentOn: '2026-11-20', payeeName: '架空商店', categoryCode: 'H', description: null, incTaxYen: 3300, entryMethod: 'human',
    exTaxYen: 3000, taxYen: 300});
  plan = planDetailChange({edits: [cell('new:5', 'exTax', 3400)], rows: [{...draft, exTax: 3400}], lines: []});
  assert.deepEqual([plan.posts, plan.drafts.map((row) => row.id), plan.errors.map((e) => e.key)], [[], ['new:5'], ['new:5']]);
});

test('FR-EXP-PCOST-064 税抜が不明の行だけに絞る: 絞りは URL の tax=unknown。絞ると不明の行だけで、先頭の不明の行の税抜を選び、支払先・金額・税抜・税額を先に並べる。不明が0なら絞らず古い絞りを外す', () => {
  assert.deepEqual(taxUnknownLines(LINES).map((row) => row.id), [11]);
  assert.deepEqual(taxUnknownLines([]), []);
  assert.deepEqual({...TAX_UNKNOWN_PARAM}, {key: 'tax', value: 'unknown'});
  assert.deepEqual([taxParamValue(true), taxParamValue(false)], ['unknown', null]);
  // 絞った: 不明の行だけ、先頭の不明の行の税抜のセル
  const two = [...LINES, line(14, {exTaxYen: null, taxYen: null, taxUnknown: true})];
  let view = taxFilterView({lines: two, param: 'unknown'});
  assert.deepEqual([view.taxOnly, view.staleParam, view.unknownCount, view.lines.map((row) => row.id), view.focusCell],
    [true, false, 2, [11, 14], {sheet: 'detail', key: 'line:11', column: 'exTax'}]);
  // 絞りが無い・知らない値: すべての行、選ばない
  for (const param of [null, 'all', '']) {
    view = taxFilterView({lines: two, param});
    assert.deepEqual([view.taxOnly, view.staleParam, view.lines.length, view.focusCell], [false, false, 4, null], String(param));
  }
  // 不明が0: 絞りを頼まれても絞らず、古い絞りを外す印
  const none = LINES.filter((row) => row.exTaxYen !== null);
  view = taxFilterView({lines: none, param: 'unknown'});
  assert.deepEqual([view.taxOnly, view.staleParam, view.lines.length, view.focusCell], [false, true, none.length, null]);
  assert.equal(taxFilterView({lines: none, param: null}).staleParam, false);
  // 絞ったときの列: 支払先（左に留まる）・金額・税抜・税額が先で、幅を詰める（ROW_HEAD 44＋100＋96＋96＝336 が 375 幅の枠 341 に収まる）
  const focused = sheetColumns(detailColumns({year: 2026, taxFocus: true}));
  assert.deepEqual(focused.map((column) => column.key), ['payee', 'amount', 'exTax', 'tax', 'd', 'category', 'memo', 'receipt', 'method', 'mark']);
  assert.ok(44 + focused.slice(0, 3).reduce((sum, column) => sum + column.width, 0) <= 341);
  assert.deepEqual(focused.filter((column) => column.editable).map((column) => column.key), ['payee', 'amount', 'exTax', 'd', 'category', 'memo']);
  assert.deepEqual(detailColumns({year: 2026}).map((column) => column.key).slice(0, 2), ['d', 'payee']);
});

test('FR-EXP-PCOST-052 順に送って途中で断られたら、それまでに保存した数を短く添える', () => {
  assert.equal(savedNote('税込は1円〜1兆円の整数の円で入れてください', 2), '税込は1円〜1兆円の整数の円で入れてください（2行は保存済み）');
  assert.equal(savedNote('保存できませんでした', 0), '保存できませんでした');
  assert.equal(savedNote('保存できませんでした'), '保存できませんでした');
});

test('FR-EXP-PCOST-050 確認と取消の対象: 範囲を選べば選んだ行の未確認、選ばなければ見えている未確認の行すべて。件数と税込の合計を添え、200件ずつに分ける', () => {
  // 範囲を選んでいる: 選んだ 11（確認済み）・12 のうち未確認の 12 だけ
  assert.deepEqual(checkTargets({lines: LINES, selection: {range: true, selected: [11, 12], visible: [11, 12, 13]}}),
    {lineIds: [12], count: 1, incTaxYen: 16200, batches: [[12]]});
  // セル1つ（選んでいない）: 見えている行（絞り込んだ後）の未確認すべて
  assert.deepEqual(checkTargets({lines: LINES, selection: {range: false, selected: [11], visible: [12, 13]}}),
    {lineIds: [12, 13], count: 2, incTaxYen: 16200 + 4180, batches: [[12, 13]]});
  assert.deepEqual(checkTargets({lines: LINES, selection: {range: false, selected: [], visible: [11]}}).count, 0);
  const many = Array.from({length: 201}, (_, i) => line(1000 + i, {incTaxYen: 100}));
  const big = checkTargets({lines: many, selection: {range: false, visible: many.map((row) => row.id)}});
  assert.deepEqual([big.count, big.incTaxYen, big.batches.map((batch) => batch.length)], [201, 20100, [200, 1]]);
  // 取消は選んだ行（セル1つならその行）。確認済みも取り消せる。知らない番号は入れない
  assert.deepEqual(voidTargets({lines: LINES, selection: {range: false, selected: [11, 99]}}), {lineIds: [11], count: 1, incTaxYen: 2100});
});

test('FR-EXP-PCOST-051 集計のシートは受け口の合計（日別・支払先別・費目別）をそのまま使い、金額の和が明細の税込の和と一致する。上の1行は未確認の数・累計・今日', () => {
  const raw = (id, spentOn, partner, name, code, inc, ex, checked) => ({id, entry_key: `k${id}`, spent_on: spentOn, category_code: code, payee_partner_id: partner,
    payee_name: name, description: null, inc_tax_yen: inc, ex_tax_yen: ex, tax_yen: ex === null ? null : inc - ex, source_document_id: null, shooting_day_id: null,
    entry_method: 'human', ai_read_json: null, created_by: 1, created_at: '2026-11-19 10:00:00', checked});
  const rows = [raw(1, '2026-11-18', null, '架空弁当店', 'H', 30600, null, true), raw(2, '2026-11-19', null, '架空弁当店', 'H', 16200, 15000, false),
    raw(3, '2026-11-19', 3, '架空駐車場', 'K', 2400, 2200, false), raw(4, '2026-11-19', 3, '架空駐車場（東町）', 'K', 1800, null, false)];
  const view = buildActualLinesView({lines: rows, voids: [], checks: rows.filter((row) => row.checked).map((row) => ({line_id: row.id, checked_by: 1, checked_at: 'x'})),
    today: '2026-11-19'});
  const total = 30600 + 16200 + 2400 + 1800;
  const byDay = summaryRows(view.totals, 'byDay');
  assert.deepEqual(byDay.map((row) => [row.key, row.count, row.amount, row.unconfirmed]), [['2026-11-18', 1, 30600, 0], ['2026-11-19', 3, 20400, 3]]);
  const byPayee = summaryRows(view.totals, 'byPayee');
  assert.deepEqual(byPayee.map((row) => [row.key, row.count, row.amount]), [['架空弁当店', 2, 46800], ['架空駐車場・架空駐車場（東町）', 2, 4200]]);
  const byCategory = summaryRows(view.totals, 'byCategory');
  assert.deepEqual(byCategory.map((row) => [row.key, row.amount]), [['ロケーション費', 46800], ['プリント・制作諸費', 4200]]);
  for (const list of [byDay, byPayee, byCategory]) {
    assert.equal(list.reduce((sum, row) => sum + row.amount, 0), total);
    assert.equal(list.reduce((sum, row) => sum + row.count, 0), 4);
  }
  assert.equal(byCategory[0].share, 46800 / total);
  assert.deepEqual(summaryRows({all: {incTaxYen: 0}, byDay: []}, 'byDay'), []);
  assert.deepEqual(sheetColumns(summaryColumns('byPayee')).map((column) => [column.label, column.type, column.total]),
    [['支払先', 'text', 'none'], ['件数', 'int', 'sum'], ['金額', 'yen', 'sum'], ['構成比', 'rate', 'none'], ['未確認', 'int', 'sum']]);
  assert.deepEqual(summaryColumns('byDay', {year: 2026})[0], {key: 'key', label: '日', type: 'date', year: 2026, width: 120});
  assert.deepEqual(headline(view), {unconfirmed: 3, cumulative: total, confirmed: 30600, pending: 16200 + 2400 + 1800, today: 16200 + 2400 + 1800, count: 4});
  assert.deepEqual(headline(null), {unconfirmed: 0, cumulative: 0, confirmed: 0, pending: 0, today: 0, count: 0});
  // 断られた理由は、受け口の文と行ごとの最初の理由を1行にする
  assert.equal(failureText({message: '実費の行の入力を確かめてください', details: [{line: 0, field: 'incTaxYen', message: '税込は1円〜1兆円の整数の円で入れてください'}]}),
    '実費の行の入力を確かめてください（税込は1円〜1兆円の整数の円で入れてください）');
  assert.equal(failureText({message: 'この行はもう取り消してあります'}), 'この行はもう取り消してあります');
  assert.equal(failureText(null), '保存できませんでした');
});

async function setup(t) {
  const db = await openTestDb({t});
  const workId = Number((await db.get("INSERT INTO works(org_id,project_id,code,title) VALUES(1,1,'W-SHEET','表の作品（架空）') RETURNING id")).id);
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  return {workId, login, call, url: (entry = '') => `/expenses/works/${workId}/actual-lines${entry ? `/${entry}` : ''}`};
}

test('FR-EXP-PCOST-049 FR-EXP-PCOST-050 画面の送り方のとおりに受け口へ送ると、足した行は未確認で入り、直した行は取消と置き換え（未確認）、確認で確認済みに移る', async (t) => {
  const {login, call, url} = await setup(t);
  const admin = await login('admin@openingnight.invalid');
  // 下書き2行を貼ってそろえた → 1回の POST
  const drafts = [{...draftRow(1), d: '2026-11-18', payee: '架空弁当店', category: 'H', amount: 30600, memo: '昼夜 34食'},
    {...draftRow(2), d: '2026-11-19', payee: '架空駐車場', category: 'K', amount: 2100}];
  let plan = planDetailChange({edits: drafts.map((row, index) => ({type: 'insert', index, key: row.id, row})), action: 'paste', rows: drafts, lines: []});
  assert.equal(plan.posts.length, 1);
  assert.equal((await call(admin, url(), {method: 'POST', payload: {lines: plan.posts[0].lines}})).status, 201);
  let view = (await call(admin, url())).body;
  assert.deepEqual(view.lines.map((row) => [row.payeeName, row.incTaxYen, row.entryMethod, row.unconfirmed, row.taxUnknown]),
    [['架空弁当店', 30600, 'human', true, true], ['架空駐車場', 2100, 'human', true, true]]);
  assert.deepEqual([view.canWrite, view.canCheck, view.unconfirmedCount, view.cumulative.all.incTaxYen], [true, true, 2, 32700]);
  // 先に1行を確かめてから、その行の金額を表で直す → 取消と置き換え。置き換えは未確認に戻る
  const parking = view.lines.find((row) => row.payeeName === '架空駐車場');
  assert.equal((await call(admin, url('checks'), {method: 'POST', payload: {lineIds: [parking.id]}})).status, 200);
  view = (await call(admin, url())).body;
  const rows = detailRows(view.lines).map((row) => (row.lineId === parking.id ? {...row, amount: 2400} : row));
  plan = planDetailChange({edits: [cell(`line:${parking.id}`, 'amount', 2400, 2100)], rows, lines: view.lines});
  assert.equal(plan.voids.length, 1);
  const voided = await call(admin, url(`${parking.id}/void`), {method: 'POST', payload: plan.voids[0].body});
  assert.equal(voided.status, 201);
  view = (await call(admin, url())).body;
  assert.deepEqual(view.lines.map((row) => [row.payeeName, row.incTaxYen, row.unconfirmed, row.replaces]),
    [['架空弁当店', 30600, true, null], ['架空駐車場', 2400, true, parking.id]]);
  assert.equal(view.cumulative.all.incTaxYen, 33000);
  // 確認（セル1つ＝見えている未確認すべて）→ 2件が確認済みに
  const target = checkTargets({lines: view.lines, selection: {range: false, selected: [], visible: view.lines.map((row) => row.id)}});
  assert.deepEqual([target.count, target.incTaxYen], [2, 33000]);
  const checked = await call(admin, url('checks'), {method: 'POST', payload: {lineIds: target.batches[0]}});
  assert.deepEqual([checked.status, checked.body.checked], [200, 2]);
  view = (await call(admin, url())).body;
  assert.deepEqual([view.unconfirmedCount, view.cumulative.confirmed.incTaxYen], [0, 33000]);
  // 取り消す（行を消す）→ 表から消え、合計から外れる
  assert.equal((await call(admin, url(`${view.lines[0].id}/void`), {method: 'POST', payload: {reason: '架空の二重入力'}})).status, 201);
  view = (await call(admin, url())).body;
  assert.deepEqual([view.lines.length, view.cumulative.all.incTaxYen], [1, 2400]);
});

test('FR-EXP-PCOST-063 画面の送り方で税抜を入れると、取消と置き換えで前の行は取り消しとして残り、新しい行は税抜・税額つきの未確認になる。恒等式に外れる本文は断り、編集担当は書けない', async (t) => {
  const {login, call, url} = await setup(t);
  const admin = await login('admin@openingnight.invalid');
  assert.equal((await call(admin, url(), {method: 'POST', payload: {lines: [{spentOn: '2026-11-18', payeeName: '架空弁当店', categoryCode: 'H', incTaxYen: 33000,
    entryMethod: 'human'}]}})).status, 201);
  let view = (await call(admin, url())).body;
  const before = view.lines[0];
  assert.deepEqual([before.taxUnknown, view.totals.all.exTaxUnknownCount], [true, 1]);
  // 恒等式に外れる本文（税込 33,000 ≠ 30,000＋2,000）は断り、何も書かない
  const bad = await call(admin, url(`${before.id}/void`), {method: 'POST', payload: {reason: '表で直した: 税抜',
    replacement: {spentOn: '2026-11-18', payeeName: '架空弁当店', categoryCode: 'H', incTaxYen: 33000, exTaxYen: 30000, taxYen: 2000, entryMethod: 'human'}}});
  assert.equal(bad.status, 400);
  assert.deepEqual((await call(admin, url())).body.lines.map((row) => [row.id, row.taxUnknown]), [[before.id, true]]);
  // 編集担当は読めるが書けない（取消と置き換えも 403）
  const editor = await login('editor@openingnight.invalid');
  const rows = detailRows(view.lines).map((row) => ({...row, exTax: 30000}));
  const plan = planDetailChange({edits: [cell(`line:${before.id}`, 'exTax', 30000, null)], rows, lines: view.lines});
  assert.equal(plan.voids.length, 1);
  assert.equal((await call(editor, url(`${before.id}/void`), {method: 'POST', payload: plan.voids[0].body})).status, 403);
  // 管理者が画面の本文で送る → 前の行は取り消し（いまの行から消え、置き換えの行が replaces で指す）、新しい行は税抜 30,000・税額 3,000 の未確認
  const done = await call(admin, url(`${before.id}/void`), {method: 'POST', payload: plan.voids[0].body});
  assert.equal(done.status, 201);
  view = (await call(admin, url())).body;
  assert.deepEqual(view.lines.map((row) => [row.replaces, row.incTaxYen, row.exTaxYen, row.taxYen, row.taxUnknown, row.unconfirmed, row.entryMethod]),
    [[before.id, 33000, 30000, 3000, false, true, 'human']]);
  assert.deepEqual([view.totals.all.exTaxUnknownCount, view.totals.all.exTaxYen], [0, 30000]);
  assert.deepEqual(taxUnknownLines(view.lines), []);
});

test('FR-EXP-PCOST-052 書けない人には読むだけ: 編集担当は canWrite・canCheck が偽、制作担当は 403（画面は制作担当のメニューに出さない）', async (t) => {
  const {login, call, url} = await setup(t);
  // 編集担当（試作の行で案件1に編集の権限）は読めるが、書けず確かめられない（画面は読むだけの表と合計だけ）
  const editor = await call(await login('editor@openingnight.invalid'), url());
  assert.deepEqual([editor.status, editor.body.canWrite, editor.body.canCheck], [200, false, false]);
  const production = await call(await login('production@openingnight.invalid'), url());
  assert.deepEqual([production.status, production.body.error], [403, 'この作品の実費への権限がありません']);
  assert.deepEqual([hiddenPagesForRole('production').has('実費'), hiddenPagesForRole('editor').has('実費'), slugOf('実費'), folderOf('実費')?.id], [true, false, 'actual-lines', 'F04']);
});
