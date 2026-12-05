// 案件の「お金」の画面の純関数（src/expenses/project-money/project-money-screen-model.mjs）。正解表（test/fixtures/project-money/cases.json）の
// 案件を純関数に通した1枚から、いちばん上の名前と字・札、鎖、止まっている段のカード、内訳の式を確かめる。期待値は計画とモック
// （会社ルートの plans/2026-11-28-production-money-line.md の手順3・plans/_mocks/2026-11-28-production-money-line/10-remainder.html）の語。数字は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {manYenText} from '../src/expenses/project-money/money-remainder.mjs';
import {moneyChain, moneyDetails, moneyHeadline, moneyStopCards} from '../src/expenses/project-money/project-money-screen-model.mjs';
import {MONEY_CASES, modelInput} from './project-money-fixture.mjs';

const viewOf = (name) => {
  const input = modelInput(MONEY_CASES.cases.find((entry) => entry.name === name));
  return {...buildProjectMoney(input), works: input.works};
};
const tags = (head) => head.tags.map((tag) => tag.text);

test('FR-EXP-PCOST-056 確定版があれば「残金」、確定版が無ければ「下書きとの差（参考）」、版が無ければ「予算書なし」と出し、確定版なしのカードから予算書へ移れる', () => {
  const fixed = moneyHeadline(viewOf('確定版と確認済みの実費（作品2つ）'));
  assert.deepEqual([fixed.label, fixed.valueText, fixed.tone, tags(fixed)], ['残金', '150万円', 'plain', ['取り分 未入力']]);
  const draftView = viewOf('確定版なし（確定を取り消した版1と、下書きの版2）');
  const draft = moneyHeadline(draftView);
  assert.deepEqual([draft.label, draft.valueText], ['下書きとの差（参考）', '130万円']);
  assert.equal(draft.label.includes('残金'), false);
  assert.deepEqual(moneyStopCards(draftView).map((c) => [c.title, c.value, c.actions.map((a) => a.page)]), [['確定版なし', '下書き 版2', ['予算書']]]);
  assert.equal(moneyDetails(draftView).formula.rows.at(-1).label, '下書きとの差（参考）');
  const noneView = viewOf('予算書なし');
  const none = moneyHeadline(noneView);
  assert.deepEqual([none.label, none.valueText, tags(none)], ['予算書なし', '—', []]);
  assert.deepEqual(moneyStopCards(noneView).map((c) => [c.title, c.actions.map((a) => a.label)]), [['予算書なし', ['予算書へ']]]);
});

test('FR-EXP-PCOST-057 FR-EXP-PCOST-064 税抜が不明の行があれば、いちばん上は「未確定」と赤の札「税抜 不明 1行」で、0円を出さず、その作品の実費の画面へ移る一手を出す', () => {
  const view = viewOf('税抜が不明の行がある（未確認）');
  const head = moneyHeadline(view);
  assert.deepEqual([head.label, head.valueText, head.tags.find((t) => t.stop)?.text], ['残金', '未確定', '税抜 不明 1行']);
  const card = moneyStopCards(view).find((c) => c.kind === 'tax_unknown');
  assert.deepEqual([card.title, card.value, card.sub, card.lines.map((l) => [l.who, l.amount]), card.actions], ['税抜 不明', '1行', '税込 3万3,000円',
    [['架空弁当店', '3万3,000円']], [{label: '実費で直す', page: '実費', workId: 102, params: {tax: 'unknown'}}]]);
  // 絞り（tax=unknown）は「税抜 不明」のカードだけに付け、同じ案件の「未確認」のカードには付けない
  const unconfirmed = moneyStopCards(view).find((c) => c.kind === 'unconfirmed');
  assert.ok(unconfirmed, '同じ案件に未確認のカードもある');
  assert.ok(unconfirmed.actions.length > 0 && unconfirmed.actions.every((action) => action.label.startsWith('実費で確かめる') && !('params' in action)));
  const details = moneyDetails(view);
  assert.equal(details.formula.rows.at(-1).value, '未確定');
  assert.equal(details.budget.rows.find((r) => r.key === 'H').diff, '未確定');
});

test('FR-EXP-PCOST-058 超過のときは「超過」の名前で超えた額を正の字で赤く出し、負担は未入力の札を付ける', () => {
  const view = viewOf('超過（実費が予算書の総合計を超えた）');
  const head = moneyHeadline(view);
  assert.deepEqual([head.label, head.valueText, head.tone], ['超過', '60万円', 'minus']);
  assert.ok(tags(head).includes('負担 未入力'));
  assert.deepEqual(moneyDetails(view).formula.rows.map((r) => [r.op, r.label, r.value]),
    [['', '予算書 版1', '950万円'], ['−', '自社の取り分', '未入力'], ['−', '実費', '1,010万円'], ['＝', '超過', '−60万円']]);
});

test('FR-EXP-PCOST-059 未確認があれば札「見込み」を付け、鎖の「確定」が止まっている段になり、カードは作品ごとに実費の画面へ移る一手を出す', () => {
  const view = viewOf('未確認だけ');
  assert.ok(tags(moneyHeadline(view)).includes('見込み'));
  const chain = moneyChain(view);
  assert.deepEqual(chain.map((s) => [s.label, s.glyph, s.tone, s.pressable]), [['予算書', '✓', 'done', true], ['実費', '✓', 'done', true], ['確定', '●', 'stop', true],
    ['行き先', '○', 'todo', false], ['渡す', '○', 'todo', false]]);
  const card = moneyStopCards(view)[0];
  assert.deepEqual([card.title, card.value, card.lines.length, card.more], ['未確認', '5行', 5, 0]);
  assert.deepEqual(card.actions, [{label: '実費で確かめる（架空の作品1）', page: '実費', workId: 101}, {label: '実費で確かめる（架空の作品2）', page: '実費', workId: 102}]);
  // 済んだ案件は止まっている段が無く、カードも出さない
  assert.deepEqual(moneyStopCards(viewOf('確定版と確認済みの実費（作品2つ）')), []);
});

test('FR-EXP-PCOST-056 額の字は整数の円を万と残りで出し、小数を通さない', () => {
  assert.deepEqual([1500000, 1503300, 3300, 0, -600000].map(manYenText), ['150万円', '150万3,300円', '3,300円', '0円', '−60万円']);
  assert.throws(() => manYenText(1.5), /整数の円/);
});

test('FR-EXP-PCOST-054 内訳の区分の行は、実費のうち未確認の分を同じ行に「未 ○円」で出し、確認済みだけの区分には出さない', () => {
  const view = viewOf('取消と置き換え（置き換えの行は未確認）');
  const rows = moneyDetails(view).budget.rows;
  assert.deepEqual(rows.filter((r) => ['A', 'B'].includes(r.key)).map((r) => [r.key, r.actual, r.unconfirmed]), [['A', '55万円', ''], ['B', '360万円', '未 360万円']]);
});

test('FR-EXP-PCOST-055 FR-EXP-REMAIN-005 条件の版から自社の取り分が決まれば式の行に額を出し、契約書で確かめていない版は札「取り分 未確認」と式の「（未確認）」を付ける', () => {
  const input = modelInput(MONEY_CASES.cases.find((entry) => entry.name === '確定版と確認済みの実費（作品2つ）'));
  const ownShare = {state: 'entered', yen: 300000, unchecked: true, missing: [], termsVersionNo: 1, feePlacement: 'outside', selfFeeYen: 300000, contractFeeYen: null};
  const view = {...buildProjectMoney({...input, ownShare}), works: input.works};
  const head = moneyHeadline(view);
  assert.deepEqual([head.valueText, tags(head)], ['120万円', ['取り分 未確認']]);
  assert.deepEqual(moneyDetails(view).formula.rows.map((r) => [r.op, r.label, r.value]),
    [['', '予算書 版1', '950万円'], ['−', '自社の取り分', '30万円（未確認）'], ['−', '実費', '800万円'], ['＝', '残金', '120万円']]);
  const checked = {...buildProjectMoney({...input, ownShare: {...ownShare, unchecked: false}}), works: input.works};
  assert.deepEqual([tags(moneyHeadline(checked)), moneyDetails(checked).formula.rows[1].value], [[], '30万円']);
});

test('FR-EXP-PCOST-054 実費が0行なら、いちばん上に札「実費 0行」を付ける（総合計がそのまま残っているのは実費がまだ無いから）', () => {
  const head = moneyHeadline(viewOf('実費0行（制作管理費のある確定版）'));
  assert.deepEqual([head.label, head.valueText, tags(head)], ['残金', '970万円', ['実費 0行', '取り分 未入力']]);
  assert.equal(tags(moneyHeadline(viewOf('確定版と確認済みの実費（作品2つ）'))).includes('実費 0行'), false);
});

test('FR-EXP-PCOST-057 内訳の作品の行は、税抜が不明の行がある作品に「＋不明」を付け、一覧に無い作品の行は名前を「一覧に無い作品」にする', () => {
  const view = viewOf('税抜が不明の行がある（未確認）');
  assert.deepEqual(moneyDetails(view).actual.works.map((w) => [w.label, w.value]), [['架空の作品1', '570万円'], ['架空の作品2', '230万円＋不明1']]);
  const input = modelInput(MONEY_CASES.cases.find((entry) => entry.name === '確定版と確認済みの実費（作品2つ）'));
  input.works = input.works.slice(0, 1);
  const lost = {...buildProjectMoney(input), works: input.works};
  assert.deepEqual(moneyDetails(lost).actual.works.map((w) => [w.label, w.value]), [['架空の作品1', '570万円'], ['一覧に無い作品', '230万円']]);
});
