// ロイヤリティの条件版の下書きの画面（一覧と承認の画面。段 B2）の論理を確かめる。
// 期待値は docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-024・025・028 と、会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B2 の作り」から。
// 下書きは受け口と同じ突き合わせ（reconcileReads）で作る。架空のデータだけを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROYALTY_DEAL_MINI_SAMPLE} from '../src/royalty/royalty-deal-guide.mjs';
import {reconcileReads, pendingFields, normalizeApproveInput, planApproval} from '../src/royalty/royalty-term-draft-model.mjs';
import {
  conditionRows, unsupportedRows, approveBody, cellValue, emptyCell, remaining, valuesComplete, placeErrors, needCounts, previewRows, signedText, listRows,
  sourceItem, decisionView, filledText, inputSpec, APPROVE_BODY_FIELDS,
} from '../src/royalty/royalty-term-draft-view-model.mjs';

const deal = (change) => {
  const d = structuredClone(ROYALTY_DEAL_MINI_SAMPLE);
  d.effectiveFrom.value = '2025-04';
  d.terms.channels.value = ['digital'];
  change?.(d);
  return d;
};
const UNSUPPORTED = {clause: '第7条', page: 5, summary: '累計1億円を超えた月の翌月から料率 4.0%（架空）'};
// 1回目 5%・2回目 5.5% で料率が割れ、前払金は2回とも読めず、書けない条件が1つ（架空）
const first = deal((d) => { d.unread.push({field: 'terms.advance', reason: '「金三十万円」（架空）'}); d.unsupported.push(UNSUPPORTED); });
const second = deal((d) => { d.terms.rate.value = '5.5%'; d.unread.push({field: 'terms.advance', reason: '漢数字（架空）'}); d.unsupported.push(UNSUPPORTED); });
const reconciled = reconcileReads(first, second);
const draft = {
  id: 3, state: 'pending', agreed: reconciled.agreed, split: reconciled.split, needsPerson: reconciled.needsPerson,
  pending: pendingFields(reconciled.split, reconciled.needsPerson), reads: {first: {model: 'モデルA', deal: first}, second: {model: 'モデルB', deal: second}},
  counts: {split: reconciled.split.length, unread: reconciled.needsPerson.unread.length, unsupported: 1}, agreement: {code: 'RD-DIR-1', title: '架空の監督料契約', holderName: '架空 太郎'},
  createdAt: '2026-11-27 01:02:03', decision: null,
};

test('FR-SETL-DEAL-025 FR-SETL-DEAL-028 条件の表は、割れた欄と読めない欄だけが入力のセルで、一致した欄は値を読むだけにし、1回目・2回目は契約書の表記、条項は条と頁で並べる', () => {
  const rows = conditionRows(draft);
  // 書いていない毎月の定額・支払の下限以外の決まった欄・費目は出さない（毎回見る欄の前払金・下限・流通・根拠の条項は出す）
  assert.deepEqual(rows.map((r) => [r.field, r.state]), [
    ['effectiveFrom', 'agreed'], ['terms.calcMethod', 'agreed'], ['terms.baseKind', 'agreed'], ['terms.rate', 'split'], ['terms.windowFeeRate', 'agreed'],
    ['terms.advance', 'unread'], ['terms.minPayment', 'agreed'], ['terms.channels', 'agreed'], ['clauseReference', 'agreed'],
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.field, r]));
  assert.deepEqual([by['terms.rate'].first.text, by['terms.rate'].second.text, by['terms.rate'].note, by['terms.rate'].value, by['terms.rate'].input.type], ['5%', '5.5%', '割れた', null, 'text']);
  assert.deepEqual([by['terms.advance'].first.text, by['terms.advance'].second.text, by['terms.advance'].note], ['読めず', '読めず', '「金三十万円」（架空）／漢数字（架空）']);
  assert.deepEqual([by.effectiveFrom.value, by.effectiveFrom.input, by['terms.baseKind'].value, by['terms.windowFeeRate'].value, by['terms.channels'].value, by['terms.minPayment'].value],
    ['2025-04', null, '売上−窓口手数料', '20%', '配信', 'なし']);
  assert.deepEqual([by['terms.baseKind'].first.text, by['terms.channels'].first.text], ['売上−窓口手数料', '配信']);
  assert.deepEqual(by['terms.rate'].clauses, [{clause: '第5条1項', page: 3}]);
  assert.deepEqual(by.effectiveFrom.clauses, [{clause: '第8条1項', page: 4}]);
  assert.deepEqual(by['terms.advance'].clauses, []);
  assert.deepEqual(unsupportedRows(draft), [{n: 1, summary: UNSUPPORTED.summary, clause: '第7条', page: 5, reads: '1回目・2回目'}]);
});

test('FR-SETL-DEAL-025 入力のセルは、効く月は月、計算の方法と基礎は候補、流通は一覧から選び、率・額・費目・条項は契約書の表記の文字で、必ず入れる欄には「なし」を出さない', () => {
  assert.deepEqual([inputSpec('effectiveFrom').type, inputSpec('effectiveFrom').nullable], ['month', false]);
  assert.deepEqual([inputSpec('terms.calcMethod').type, inputSpec('terms.calcMethod').nullable, inputSpec('terms.calcMethod').options.map((o) => o.label)], ['select', false, ['料率', '毎月定額', '実額入力']]);
  assert.deepEqual([inputSpec('terms.baseKind').type, inputSpec('terms.baseKind').nullable], ['select', true]);
  assert.deepEqual([inputSpec('terms.channels').type, inputSpec('terms.channels').noneLabel], ['channels', 'すべて']);
  assert.deepEqual([inputSpec('terms.rate').type, inputSpec('terms.advance').type, inputSpec('clauseReference').nullable, inputSpec('clauseReference').multiline], ['text', 'text', false, true]);
});

test('FR-SETL-DEAL-028 送る本文は、人が埋めた欄だけを契約書の表記のまま values に入れ、「なし」は null、理由は書いたときだけ、書けない条件の扱いは選んだときだけで、承認の受け口の欄だけでできている', () => {
  assert.equal(cellValue('terms.rate', {text: '  5.5％ ', none: false, list: []}), '5.5％');
  assert.equal(cellValue('terms.rate', emptyCell()), undefined);
  assert.equal(cellValue('terms.advance', {text: '300,000円', none: true, list: []}), null);
  assert.equal(cellValue('effectiveFrom', {text: '', none: true, list: []}), undefined, '必ず入れる欄は「なし」にできない');
  assert.deepEqual(cellValue('terms.channels', {text: '', none: false, list: ['digital', 'theatrical']}), ['theatrical', 'digital']);
  assert.equal(cellValue('terms.channels', {text: '', none: true, list: ['digital']}), null);
  assert.deepEqual(cellValue('terms.expenseCategories', {text: 'パッケージ製作費、宣伝・広告費\n配信マスター制作費', none: false, list: []}), ['パッケージ製作費', '宣伝・広告費', '配信マスター制作費']);
  const cells = {'terms.rate': {text: '5.5%', none: false, list: []}, 'terms.advance': emptyCell(), 'terms.windowFeeRate': {text: '25%', none: false, list: []}};
  const partial = approveBody({pending: draft.pending, cells, reason: '  ', unsupportedHandled: false});
  assert.deepEqual(partial, {values: {'terms.rate': '5.5%'}}, '一致した欄（窓口手数料率）は送らない・入れていない欄も送らない');
  const full = approveBody({pending: draft.pending, cells: {...cells, 'terms.advance': {text: '300,000円', none: false, list: []}}, reason: ' 覚書（架空） ', unsupportedHandled: true});
  assert.deepEqual(full, {values: {'terms.rate': '5.5%', 'terms.advance': '300,000円'}, reason: '覚書（架空）', unsupportedHandled: true});
  for (const body of [partial, full]) {
    assert.ok(Object.keys(body).every((key) => APPROVE_BODY_FIELDS.includes(key)), Object.keys(body).join(','));
    assert.deepEqual(normalizeApproveInput(body).unknown, []);
  }
  // 受け口と同じ読み取りで通る（料率 5.5% → 550bp、前払金 300,000円）
  const plan = planApproval({draft, input: normalizeApproveInput(full).value, terms: []});
  assert.deepEqual([plan.errors, plan.value.rateBps, plan.value.advanceYen], [[], 550, 300000]);
});

test('FR-SETL-DEAL-025 承認できるまで残っている物は、埋めていない値の数・書けない条件の扱い・版の理由（2版目から）・予行の値の誤りで、そろうと空になる', () => {
  const base = {pending: draft.pending, unsupportedCount: 1, reasonRequired: true};
  assert.deepEqual(remaining({...base, cells: {}}), ['値 2', '書けない条件の扱い', '版の理由']);
  const cells = {'terms.rate': {text: '5.5%', none: false, list: []}, 'terms.advance': {text: '', none: true, list: []}};
  assert.equal(valuesComplete({pending: draft.pending, cells}), true);
  assert.deepEqual(remaining({...base, cells, unsupportedHandled: true, reason: '覚書（架空）', errorCount: 1}), ['値の誤り 1']);
  assert.deepEqual(remaining({...base, cells, unsupportedHandled: true, reason: '覚書（架空）'}), []);
  assert.deepEqual(remaining({pending: [], cells: {}, unsupportedCount: 0, reasonRequired: false}), [], '1版目は理由が無くても承認できる');
});

test('FR-SETL-DEAL-025 値がそろっても、いまの値の予行がまだ返っていない間と、欄に結べない誤りで予行が失敗したときは承認できない', () => {
  const base = {pending: [], cells: {}, unsupportedCount: 0, reasonRequired: false};
  assert.deepEqual(remaining({...base, preview: 'loading'}), ['予行の結果']);
  assert.deepEqual(remaining({...base, preview: 'failed'}), ['予行の誤り']);
  // 欄に結べた誤りがあるときは、その数だけを出す（同じ失敗を2つに数えない）
  assert.deepEqual(remaining({...base, preview: 'failed', errorCount: 2}), ['値の誤り 2']);
  assert.deepEqual(remaining({...base, preview: 'ready'}), []);
});

test('FR-SETL-DEAL-028 受け口の誤りは、人が埋めた欄・一致した欄はその行、理由は版の理由、書けない条件の明示はチェックのそばに置き、同じ文は1つにする', () => {
  const placed = placeErrors([
    {field: 'values.terms.rate', message: '率が読めない'}, {field: 'values.terms.rate', message: '率が読めない'}, {field: 'terms.windowFeeRate', message: '一致した欄の誤り', agreed: true},
    {field: 'reason', message: '理由を入れてください'}, {field: 'unsupportedHandled', message: '版の外で扱うと決めて'}, {field: 'values.unknown', message: '知らない欄です'}, {field: null, message: '形'},
  ]);
  assert.deepEqual(placed, {fields: {'terms.rate': ['率が読めない'], 'terms.windowFeeRate': ['一致した欄の誤り']}, reason: ['理由を入れてください'],
    unsupported: ['版の外で扱うと決めて'], general: ['知らない欄です', '形']});
});

test('FR-SETL-DEAL-024 FR-SETL-DEAL-025 要確認の数は、割れた欄（片方だけ読めない欄を含む）・2回とも読めない欄・書けない条件の和で、一覧の行は契約・権利者・効く月（割れていれば「—」）・要確認・足した日', () => {
  assert.deepEqual(needCounts(draft), {split: 1, unread: 1, unsupported: 1, total: 3});
  const r = reconcileReads(deal(), deal((d) => { d.effectiveFrom.value = '2025-05'; }));
  const splitMonth = {...draft, id: 4, agreed: r.agreed, split: r.split, needsPerson: r.needsPerson};
  assert.deepEqual(listRows([draft, splitMonth]).map((row) => [row.id, row.agreement, row.holder, row.effectiveFrom, row.needs, row.state, row.createdAt]), [
    [3, 'RD-DIR-1 架空の監督料契約', '架空 太郎', '2025-04', 3, '判定待ち', '2026-11-27 01:02:03'],
    [4, 'RD-DIR-1 架空の監督料契約', '架空 太郎', '—', 1, '判定待ち', '2026-11-27 01:02:03'],
  ]);
});

test('FR-SETL-DEAL-025 予行の表は受け口の額をそのまま並べ（額が出ない月は空）、差には符号を付け、判定済みの下書きは判定・理由・人・日時・足した版を出す', () => {
  const months = [
    {month: '2025-04', before: {royaltyYen: 100000, salesYen: 1000000}, after: {royaltyYen: 44000, salesYen: 1000000}, diffYen: -56000},
    {month: '2025-05', before: {royaltyYen: 100000, salesYen: 1000000}, after: {royaltyYen: null, salesYen: 1000000}, diffYen: null},
  ];
  const table = previewRows({sample: {months, totals: {beforeYen: 100000, afterYen: 44000, diffYen: -56000}}});
  assert.deepEqual(table.months, [
    {n: 1, month: '2025-04', salesYen: 1000000, beforeYen: 100000, afterYen: 44000, diffYen: -56000},
    {n: 2, month: '2025-05', salesYen: 1000000, beforeYen: 100000, afterYen: null, diffYen: null},
  ]);
  assert.deepEqual([table.totals.diffYen, table.monthsCount], [-56000, 2]);
  assert.equal(previewRows(null), null);
  assert.deepEqual([signedText(60000), signedText(-56000), signedText(0), signedText(null)], ['+60,000', '-56,000', '0', '—']);
  assert.deepEqual(decisionView({decision: 'approved', reason: '覚書（架空）', decidedByName: '架空 管理者', decidedAt: '2026-11-27 03:00:00', versionNo: 2, unsupportedHandled: 1, filled: {'terms.rate': '5.5%'}}),
    {label: '承認', reason: '覚書（架空）', who: '架空 管理者', at: '2026-11-27 03:00:00', versionNo: 2, unsupportedHandled: true, filled: {'terms.rate': '5.5%'}});
  assert.equal(decisionView(null), null);
  // 人が埋めた値は、候補から選んだ値を名前で、率・額は送った表記のまま出す（内部の値を出さない）
  assert.deepEqual([filledText('terms.channels', ['digital', 'broadcast']), filledText('terms.channels', null), filledText('terms.calcMethod', 'fixed_monthly'),
    filledText('terms.rate', '5.5％'), filledText('terms.advance', null), filledText('terms.expenseCategories', ['宣伝費']), filledText('terms.rate', undefined)],
  ['配信・放送', 'すべて', '毎月定額', '5.5％', 'なし', '宣伝費', '—']);
});

test('FR-SETL-DEAL-025 原本は下書きに結ばれているときだけ見る画面に渡し、条項の頁を開く頁にする', () => {
  const source = {id: 9, fileName: '架空の覚書.pdf', byteLength: 1200, mediaType: 'application/pdf', contentPath: '/preprod/works/1/documents/9/content'};
  assert.deepEqual(sourceItem(source, 3), {id: 9, fileName: '架空の覚書.pdf', byteLength: 1200, mediaType: 'application/pdf', contentPath: '/preprod/works/1/documents/9/content',
    downloadHref: '/api/preprod/works/1/documents/9/content?download=1', startPage: 3});
  assert.equal(sourceItem(source, null).startPage, null);
  assert.equal(sourceItem(null, 3), null);
});
