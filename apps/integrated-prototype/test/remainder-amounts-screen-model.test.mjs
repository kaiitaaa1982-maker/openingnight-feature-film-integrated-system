// 取り分の額を画面に出す純関数（お金の1枚の project-money-screen-model.mjs の moneyBand・moneyAllocCard・moneyCards・moneyDetails・moneyHeadline と、
// 条件の画面の remainder-terms-screen-model.mjs の formAmounts・destinationYenText・amountsUnderTexts・deficitRowsText・remainderHeadText・源泉の札）。
// 期待値は承認されたモック（会社ルートの plans/_mocks/2026-11-28-production-money-line/10-remainder.html・20-terms.html）の語と、
// 正解表 test/fixtures/remainder-amounts/cases.json の額（要件の受け入れシナリオ）。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {moneyAllocCard, moneyBand, moneyCards, moneyChain, moneyDetails, moneyHeadline} from '../src/expenses/project-money/project-money-screen-model.mjs';
import {
  SELF_VALUE, amountsUnderTexts, deficitRowsText, destinationWithholding, destinationYenText, emptyDestination, emptyFee, emptyParty, feeWithholding, formAmounts,
  remainderHeadText,
} from '../src/expenses/remainder-terms/remainder-terms-screen-model.mjs';
import {ownShareOf} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';
import {AMOUNT_CASES, amountsInput} from './remainder-amounts-fixture.mjs';

const viewOf = (name, extra = {}) => ({...buildProjectMoney(amountsInput(AMOUNT_CASES.cases.find((entry) => entry.name.startsWith(name)))), terms: {versionNo: 1}, ...extra});

test('FR-EXP-REMAIN-040 いちばん上に行き先の帯（入れただけの白い枠）と「会社に残る」（内訳 残金・委託費・フィー）と個人の行を出し、行き先の額を出せないあいだは出さない', () => {
  const band = moneyBand(viewOf('シナリオ1'));
  assert.deepEqual(band.segments.map((s) => [s.kind, s.label, s.valueText, s.grow, s.state, s.labelled]),
    [['company', '会社', '72万円', 720000, 'draft', true], ['person', '架空の個人L・ラインP', '48万円', 480000, 'draft', true]]);
  assert.deepEqual([band.tone, band.left, band.overText, band.ariaLabel], ['plain', null, null, '会社 72万円、個人 架空の個人L・ラインP 48万円']);
  assert.deepEqual([band.result.keep.label, band.result.keep.valueText, band.result.keep.tags, band.result.keep.parts.map((p) => p.text)],
    ['会社に残る', '178万円', [], ['残金 72万円', '委託費 76万円', 'フィー 30万円']]);
  assert.deepEqual(band.result.others.map((o) => [o.kindLabel, o.who, o.valueText, o.tags]), [['個人', '架空の個人L・ラインP', '48万円', ['源泉 確定前']]]);
  // 条件の版が無い・確定版が無い・税抜が不明のあいだは帯を出さない（0円で埋めない）
  for (const name of ['シナリオ2', '確定版が無い', '税抜が不明']) assert.equal(moneyBand(viewOf(name)), null, name);
});

test('FR-EXP-REMAIN-040 FR-EXP-REMAIN-024 帯は行き先の無い額を点線の「残り」、多く割り振った額を赤い枠と「多い」で示し、会社に残る額は未入力にする', () => {
  const left = moneyBand(viewOf('割合と額の行が混ざる'));
  assert.deepEqual([left.left.valueText, left.left.grow, left.tone, left.result.keep.valueText], ['22万円', 220000, 'plain', '未入力']);
  const over = moneyBand(viewOf('シナリオ8'));
  assert.deepEqual([over.tone, over.overText, over.left, over.ariaLabel.endsWith('多い 10万円')], ['over', '多い 10万円', null, true]);
  // 細い枠（全体の16%未満）には名前と額を書かない
  const pool = moneyBand(viewOf('シナリオ9'));
  assert.deepEqual(pool.segments.map((s) => [s.kind, s.labelled]), [['company', true], ['person', true], ['pool', true]]);
  assert.deepEqual(pool.result.others.map((o) => [o.kindLabel, o.valueText, o.tags]), [['個人', '36万円', ['源泉 確定前']], ['プール', '24万円', []]]);
});

test('FR-EXP-REMAIN-040 FR-EXP-REMAIN-005 FR-EXP-REMAIN-025 会社に残る額に見込み・未確認の札を付け、条件の画面へ移る一手は版があれば「条件で直す」、無ければ「条件を入れる」', () => {
  assert.deepEqual(moneyBand(viewOf('シナリオ11')).result.keep.tags, ['見込み']);
  assert.deepEqual(moneyBand(viewOf('シナリオ12')).result.keep.tags, ['未確認']);
  assert.deepEqual(moneyAllocCard(viewOf('シナリオ12')).tags, ['未確認']);
  assert.deepEqual(moneyAllocCard(viewOf('シナリオ1')).actions, [{label: '条件で直す', view: 'terms'}]);
  assert.deepEqual(moneyAllocCard(viewOf('シナリオ2', {terms: null})).actions, [{label: '条件を入れる', view: 'terms'}]);
});

test('FR-EXP-REMAIN-040 FR-EXP-REMAIN-041 行き先のカードは行（種類・受け手・額と、割合か額の行の残金に対する割合）と右の「残り」「多い」「未入力」を出し、止まっているときは赤の印を付ける', () => {
  const ready = moneyAllocCard(viewOf('シナリオ9'));
  assert.deepEqual([ready.kind, ready.step, ready.title, ready.value, ready.valueStop], ['alloc', 'alloc', '行き先', '残り 0円', false]);
  assert.deepEqual(ready.rows.map((r) => [r.kindLabel, r.who, r.valueText, r.sub, r.tags]),
    [['会社', '自社', '60万円', '50%', []], ['個人', '架空の個人L・ラインP', '36万円', '30%', ['源泉 確定前']], ['プール', '', '24万円', '20%', []]]);
  // 額の行は残金 110万円に対する割合を小数1桁で（72万円 → 65.5%、48万円 → 43.6%。モック 10 と同じ換算）
  const amounts = moneyAllocCard(viewOf('シナリオ8'));
  assert.deepEqual([amounts.value, amounts.valueStop, amounts.rows.map((r) => r.sub)], ['多い 10万円', true, ['65.5%', '43.6%']]);
  // 割合と額が混ざる案件の額の行（50万円 ÷ 120万円 → 41.7%）
  assert.deepEqual(moneyAllocCard(viewOf('割合と額の行が混ざる')).rows.map((r) => r.sub), ['41.7%', '40%']);
  // 残金が 0円以下なら額の行の割合は出さない
  const zeroInput = amountsInput(AMOUNT_CASES.cases.find((entry) => entry.name.startsWith('残金 0円')));
  zeroInput.terms = {...zeroInput.terms, destinations: [{...zeroInput.terms.destinations[0], shareBps: null, amountYen: 100}, zeroInput.terms.destinations[1]]};
  assert.deepEqual(moneyAllocCard({...buildProjectMoney(zeroInput), terms: {versionNo: 1}}).rows.map((r) => r.sub), ['', '40%']);
  assert.deepEqual([moneyAllocCard(viewOf('割合と額の行が混ざる')).value, moneyAllocCard(viewOf('条件の版に行き先が0行')).value, moneyAllocCard(viewOf('シナリオ2')).value],
    ['残り 22万円', '未入力', '取り分 未入力']);
  assert.deepEqual([moneyAllocCard(viewOf('税抜が不明')).value, moneyAllocCard(viewOf('確定版が無い')).value], ['税抜 不明', '確定版なし']);
  // 額を出せない行は 0円にせず「—」
  assert.deepEqual(moneyAllocCard(viewOf('確定版が無い')).rows.map((r) => r.valueText), ['—', '—']);
});

test('FR-EXP-REMAIN-040 FR-EXP-REMAIN-027 超過のときはカードを「負担」にし、負担が未入力なら赤の「未入力」と札「負担 未入力」、入っていれば負担の行と会社に残る額を出す', () => {
  const unentered = viewOf('シナリオ10');
  assert.deepEqual([moneyAllocCard(unentered).title, moneyAllocCard(unentered).value, moneyAllocCard(unentered).valueStop, moneyAllocCard(unentered).rows], ['負担', '未入力', true, []]);
  assert.ok(moneyHeadline(unentered).tags.some((t) => t.text === '負担 未入力' && t.stop));
  assert.deepEqual([moneyBand(unentered).tone, moneyBand(unentered).segments, moneyBand(unentered).result], ['minus', [], null]);
  const company = viewOf('超過 90万円・制作会社');
  assert.equal(moneyHeadline(company).tags.some((t) => t.text.startsWith('負担')), false);
  assert.deepEqual([moneyAllocCard(company).value, moneyAllocCard(company).rows.map((r) => [r.kindLabel, r.who, r.valueText])], ['超過 90万円', [['会社', '自社', '90万円']]]);
  assert.deepEqual([moneyBand(company).result.keep.valueText, moneyBand(company).result.keep.parts[0].text], ['16万円', '負担 −90万円']);
  const same = viewOf('超過 90万円・残金と同じ割合で分ける（');
  assert.deepEqual(moneyBand(same).result.others.map((o) => [o.kindLabel, o.who, o.valueText]), [['個人', '架空の個人L・ラインP', '36万円']]);
  assert.equal(moneyBand(same).result.keep.valueText, '未入力');
  // 超過で、自社の取り分が未入力（負担を読む前）でも「負担 未入力」の札は残る（FR-EXP-REMAIN-027）
  const noShareInput = amountsInput(AMOUNT_CASES.cases.find((entry) => entry.name.startsWith('シナリオ10')));
  const noShare = {...buildProjectMoney({...noShareInput, ownShare: ownShareOf()}), terms: {versionNo: 1}};
  assert.deepEqual([noShare.remainder.over, noShare.amounts.state, noShare.amounts.deficit], [true, 'unavailable', null]);
  assert.ok(moneyHeadline(noShare).tags.some((t) => t.text === '負担 未入力' && t.stop));
  const unreadable = viewOf('超過 90万円・残金と同じ割合で分ける・行き先にプール');
  assert.deepEqual([moneyAllocCard(unreadable).value, moneyHeadline(unreadable).tags.map((t) => t.text).includes('負担 判定できない')], ['判定できない', true]);
});

test('FR-EXP-REMAIN-040 鎖の「行き先」は押せる段で、額が揃えば黒のいま、揃わなければ赤のいま。行き先のカードはいまの段のときに先頭の止まっている段のあと', () => {
  const ready = viewOf('シナリオ1');
  assert.deepEqual(moneyChain(ready).find((s) => s.key === 'alloc'), {key: 'alloc', label: '行き先', state: 'todo', glyph: '●', tone: 'now', pressable: true});
  assert.deepEqual(moneyChain(viewOf('シナリオ8')).find((s) => s.key === 'alloc').tone, 'stop');
  assert.deepEqual(moneyCards(ready).map((c) => c.kind), ['alloc']);
  // 未確認の実費があるあいだは、未確認のカードが先（鎖の順）で、行き先のカードはその後ろ
  assert.deepEqual(moneyCards(viewOf('シナリオ11')).map((c) => c.kind), ['unconfirmed', 'alloc']);
});

test('FR-EXP-REMAIN-026 FR-EXP-REMAIN-007 内訳の「会社に残る」は純額の式と総額の式を同じ額で並べ、内の案件で制作管理費と違えば残金の式に赤の差を出す', () => {
  const keep = moneyDetails(viewOf('シナリオ9')).keep;
  assert.deepEqual(keep.rows.map((r) => [r.op, r.label, r.value]), [['', '制作委託費', '76万円'], ['＋', '自社のフィー', '30万円'], ['＋', '残金の会社分', '60万円'],
    ['＝', '会社に残る', '166万円'], ['', '受け取る制作費 1,026万円 − 実費 800万円 − 個人・プール 60万円', '166万円']]);
  const over = moneyDetails(viewOf('超過 90万円・制作会社')).keep;
  assert.deepEqual(over.rows.map((r) => [r.op, r.label, r.value]), [['', '制作委託費', '76万円'], ['＋', '自社のフィー', '30万円'], ['−', '会社の負担', '90万円'],
    ['＝', '会社に残る', '16万円'], ['', '受け取る制作費 1,026万円 − 実費 1,010万円', '16万円']]);
  // 制作委託費が未入力なら会社に残る額も未入力（0円で埋めない。シナリオ3）
  const unrated = moneyDetails(viewOf('シナリオ3')).keep;
  assert.deepEqual([unrated.total, unrated.rows[0].value, unrated.rows.at(-1).label], ['未入力', '未入力', '会社に残る']);
  const diff = moneyDetails(viewOf('シナリオ5')).formula.rows.find((r) => r.key === 'fee_diff');
  assert.deepEqual([diff.label, diff.value, diff.stop], ['制作管理費 76万円 との差', '−4万円', true]);
  assert.equal(moneyDetails(viewOf('シナリオ4')).formula.rows.some((r) => r.key === 'fee_diff'), false);
});

// ---------- 条件の画面（欄のままの版） ----------

const PARTNERS = [{id: 11, name: '架空の個人L', legalForm: 'individual'}, {id: 12, name: '架空の個人P', legalForm: 'unverified'}];
const MONEY = {remainder: {kind: 'remainder', budgetExTaxYen: 9500000, actualExTaxYen: 8000000, exTaxUnknownCount: 0, prospective: false, yen: 1500000},
  budget: {totals: {managementFeeYen: 0}}};
const CONTRACT = {versionNo: 1, markupBps: 800, feeYen: 760000, complete: true};
function scenarioForm(overrides = {}) {
  const self = {...emptyParty(), choice: SELF_VALUE, role: 'production_company'};
  const lp = {...emptyParty(), choice: 'p:11', role: 'line_producer'};
  const p = {...emptyParty(), choice: 'p:12', role: 'producer'};
  return {sourceDocumentId: '', contractChecked: false, feePlacement: 'outside', receivingAccount: '', deficitBearing: '', parties: [self, lp, p],
    fees: [{...emptyFee(), party: self.key, yen: '300,000'}, {...emptyFee(), party: p.key, yen: '200,000'}],
    destinations: [{...emptyDestination('company'), value: '60'}, {...emptyDestination('person'), party: lp.key, value: '40'}], ...overrides};
}

test('FR-EXP-REMAIN-041 条件の画面は欄のままの版で、割合の行の円と「残り」「会社に残る」をその場で出し、行の額をどこにも寄せない', () => {
  const form = scenarioForm();
  const amounts = formAmounts(form, {money: MONEY, partners: PARTNERS, contract: CONTRACT});
  assert.deepEqual([destinationYenText(amounts, 0, form), destinationYenText(amounts, 1, form)], ['72万円', '48万円']);
  assert.deepEqual(amountsUnderTexts(amounts), {left: {label: '残り', text: '0円', stop: false}, keep: {text: '178万円', minus: false}});
  // 会社を 50% にすると残り 12万円。個人の行は 48万円のまま
  const less = {...form, destinations: form.destinations.map((d, i) => (i === 0 ? {...d, value: '50'} : d))};
  const lessAmounts = formAmounts(less, {money: MONEY, partners: PARTNERS, contract: CONTRACT});
  assert.deepEqual([destinationYenText(lessAmounts, 0, less), destinationYenText(lessAmounts, 1, less), amountsUnderTexts(lessAmounts)],
    ['60万円', '48万円', {left: {label: '残り', text: '12万円', stop: false}, keep: {text: '未入力', minus: false}}]);
  // 多いときは赤の「多い」
  const more = {...form, destinations: form.destinations.map((d, i) => (i === 0 ? {...d, value: '70'} : d))};
  assert.deepEqual(amountsUnderTexts(formAmounts(more, {money: MONEY, partners: PARTNERS, contract: CONTRACT})).left, {label: '多い', text: '12万円', stop: true});
  // 額の行と、値を入れていない行は円を出さない
  const yenRow = {...form, destinations: [{...emptyDestination('company'), mode: 'yen', value: '720,000'}, {...emptyDestination('person'), party: form.parties[1].key, value: ''}]};
  const yenAmounts = formAmounts(yenRow, {money: MONEY, partners: PARTNERS, contract: CONTRACT});
  assert.deepEqual([destinationYenText(yenAmounts, 0, yenRow), destinationYenText(yenAmounts, 1, yenRow)], ['', '']);
});

test('FR-EXP-REMAIN-041 FR-EXP-REMAIN-020 条件の画面の残金は欄のままの自社の取り分を引いた額（取り分の額の見出しの残金）で、決まらなければ引く前の額に札「取り分 未入力」を添える', () => {
  const form = scenarioForm();
  const amountsOf = (money, f = form) => formAmounts(f, {money, partners: PARTNERS, contract: CONTRACT});
  assert.equal(amountsOf(MONEY).baseYen, 1200000);
  assert.deepEqual(remainderHeadText(amountsOf(MONEY)), {text: '残金 120万円', red: false, tag: null});
  const noFee = {...form, fees: [form.fees[1]]};
  assert.deepEqual(remainderHeadText(amountsOf(MONEY, noFee)), {text: '残金 150万円', red: false, tag: '取り分 未入力'});
  assert.deepEqual(remainderHeadText(amountsOf({...MONEY, remainder: {...MONEY.remainder, actualExTaxYen: 10000000}})), {text: '超過 80万円', red: true, tag: null});
  assert.deepEqual(remainderHeadText(amountsOf({...MONEY, remainder: {...MONEY.remainder, kind: 'draft_diff'}})), {text: '下書きとの差 120万円', red: false, tag: null});
  assert.deepEqual(remainderHeadText(amountsOf({...MONEY, remainder: {...MONEY.remainder, exTaxUnknownCount: 1}})), {text: '残金 未確定', red: false, tag: null});
  // 税抜が不明の行の数が読めない（NaN）なら 0行とみなさず未確定
  assert.deepEqual(remainderHeadText(amountsOf({...MONEY, remainder: {...MONEY.remainder, exTaxUnknownCount: NaN}})), {text: '残金 未確定', red: false, tag: null});
  assert.equal(remainderHeadText(amountsOf({remainder: {kind: 'none', budgetExTaxYen: null, actualExTaxYen: 0, exTaxUnknownCount: 0}})), null);
  // 自社の取り分が未入力なら、行き先の円も会社に残る額も出さない
  const none = amountsOf(MONEY, noFee);
  assert.deepEqual([none.state, destinationYenText(none, 0, noFee), amountsUnderTexts(none)], ['unavailable', '', {left: null, keep: null}]);
});

test('FR-EXP-REMAIN-026 会社に残る額を材料の食い違いで出せないときは、お金の1枚も条件の画面も額を出さず赤の「計算できない」にする', () => {
  const keep = {state: 'unavailable', yen: null, grossYen: null, missing: ['mismatch']};
  const view = viewOf('シナリオ1');
  const broken = {...view, amounts: {...view.amounts, keep}};
  assert.deepEqual([moneyBand(broken).result.keep.valueText, moneyBand(broken).result.keep.stop], ['計算できない', true]);
  const row = moneyDetails(broken).keep.rows.find((r) => r.key === 'keep');
  assert.deepEqual([moneyDetails(broken).keep.total, row.value, row.minus], ['計算できない', '計算できない', true]);
  assert.deepEqual(amountsUnderTexts({...view.amounts, keep}).keep, {text: '計算できない', minus: true});
});

test('FR-EXP-REMAIN-027 FR-EXP-REMAIN-037 条件の画面は超過のとき赤字の節に負担の額を出して行き先の円を出さず、個人の行き先と外の受け手のフィーにだけ源泉の札を付ける', () => {
  const over = {...MONEY, remainder: {...MONEY.remainder, actualExTaxYen: 10000000}};
  const form = scenarioForm({deficitBearing: 'company_all'});
  const amounts = formAmounts(form, {money: over, partners: PARTNERS, contract: CONTRACT});
  assert.deepEqual([amounts.state, destinationYenText(amounts, 0, form), deficitRowsText(amounts, form, PARTNERS)], ['over', '', [{key: 'company', who: '自社', text: '80万円'}]]);
  const perRecipient = scenarioForm({deficitBearing: 'per_recipient'});
  perRecipient.parties = perRecipient.parties.map((p, i) => ({...p, deficitShare: ['70', '30', '0'][i]}));
  assert.deepEqual(deficitRowsText(formAmounts(perRecipient, {money: over, partners: PARTNERS, contract: CONTRACT}), perRecipient, PARTNERS),
    [{key: 'p1', who: '自社・制作会社', text: '56万円'}, {key: 'p2', who: '架空の個人L・ラインP', text: '24万円'}, {key: 'p3', who: '架空の個人P・P', text: '0円'}]);
  // 負担が未入力なら負担の額を出さない
  assert.deepEqual(deficitRowsText(formAmounts(scenarioForm(), {money: over, partners: PARTNERS, contract: CONTRACT}), scenarioForm(), PARTNERS), []);
  assert.deepEqual(form.destinations.map(destinationWithholding), [false, true]);
  assert.deepEqual(form.fees.map((f) => feeWithholding(f, form)), [false, true]);
  assert.equal(feeWithholding(emptyFee(), form), false);
});
