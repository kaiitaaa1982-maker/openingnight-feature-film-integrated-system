// ロイヤリティの条件書（言語 royalty-deal/1）を確かめ、条件版を足す受け口の入力（normalizeTermInput の形）へ写す純関数。
// 順番: 定義（royalty-deal-language.mjs）の形 → 組み合わせ・ページ・unread との食い違い → 率と額の読み取り → normalizeTermInput。
// 誤りはどれも条件書の場所（例 $.terms.rate.value）・何が悪いか・何が許されるかで返す。
// 率は percentToBps、額は parseYen（docs/rules/money.md の「外から読んだ値」）で読み、ここではお金の式を書かない。読めない表記は誤りにして丸めない。
// unread（読めない欄）と unsupported（この言語で書けない条件）は誤りにせず「人が見る」（needsPerson）で返す。形としては通るが、版にはしない。
import {royaltyDealSchema, ROYALTY_DEAL_FIELDS} from './royalty-deal-language.mjs';
import {normalizeTermInput, percentToBps, isMonth, addMonths, WINDOW_FEE_BASES, EXPENSE_BASES, ROYALTY_CATEGORIES} from './royalty-model.mjs';
import {termAppendErrors} from './term-append-model.mjs';
import {parseYen} from '../ui/parse-input.mjs';
import {labelOf} from '../ui/labels.mjs';
import {shapeProblems, pathText, valueText, allowedOf, schemaAt} from '../languages/language-problems-model.mjs';

const FIELDS = Object.keys(ROYALTY_DEAL_FIELDS);
const segmentsOf = (field) => field.split('.');
const problem = (segments, message, allowed = null) => ({path: segments === null ? null : pathText(segments), message, allowed});
const citedAt = (document, field) => {
  const [first, second] = segmentsOf(field);
  const holder = second ? document.terms : document;
  const value = holder?.[second ?? first];
  return value === undefined || value === null ? null : value;
};
const RATE_FIELDS = Object.freeze(['terms.rate', 'terms.windowFeeRate']);
const YEN_FIELDS = Object.freeze(['terms.fixedAmount', 'terms.advance', 'terms.minPayment']);
const RATE_TEXT = /^\d+(?:\.\d+)?\s*%$/;
// 額の表記: 3桁ごとの区切り（「,」か「、」のどちらか1種類）か区切りの無い数字。前に ¥、後ろに .0・.00 と 円（前の空白はよい）を付けてよい。
// parseYen は小数部が0の小数や区切りの位置を問わないので（"3.000円" を3円、"1,0000円" を10000円と読む）、その前にこの形で絞る
const YEN_TEXT = /^¥?(?:\d{1,3}(?:,\d{3})+|\d{1,3}(?:、\d{3})+|\d+)(?:\.0{1,2})?\s*円?$/;
const RATE_ALLOWED = '数字と小数点（小数は2桁まで）と % の率（例 "5%"・"12.5％"）';
const YEN_ALLOWED = '3桁ごとに「,」か「、」で区切った数字か区切りの無い数字に、¥・円を付けた額（例 "3,000,000円"）。0円以上の1円単位';

// 契約書の表記の率 → bp。読めるのは 数字・小数点・%（全角を含む。% の前の空白はよい）だけ。換算は percentToBps
export function readRate(text) {
  const normal = String(text ?? '').normalize('NFKC').trim();
  if (!RATE_TEXT.test(normal)) {
    return {ok: false, message: `率 ${valueText(text)} は読めない。数字と小数点と % だけで書く。契約書が漢数字・割・分で書いていて数字にできないなら、値を書かずに unread に書く`};
  }
  const bps = percentToBps(normal);
  if (bps === null) return {ok: false, message: `率 ${valueText(text)} は小数が3桁以上で、1bp（0.01%）より細かい。丸めないので、値を書かずに unread に書く`};
  return {ok: true, bps};
}

// 契約書の表記の額 → 整数の円。NFKC で揃えたあと YEN_TEXT の形だけを読み、円への換算は parseYen で行う
export function readYen(text) {
  const normal = String(text ?? '').normalize('NFKC').trim();
  if (!YEN_TEXT.test(normal)) {
    return {ok: false, message: `額 ${valueText(text)} は読めない。読めるのは、3桁ごとに「,」か「、」で区切った数字か区切りの無い数字に ¥・円 を付けたものだけ（例 "3,000,000円"）。`
      + '小数点・「万」・漢数字・「金」・（税抜）などの注記は読まない。契約書がその表記なら、値を書かずに unread に書く'};
  }
  const parsed = parseYen(normal, {allowNegative: false});
  if (!parsed.ok) return {ok: false, message: `額 ${valueText(text)} は読めない（${parsed.error}）。「万」・漢数字・「金」・（税抜）などの注記は読まない。契約書がその表記なら、値を書かずに unread に書く`};
  if (parsed.value === null) return {ok: false, message: '額が空。契約書の表記のまま書く'};
  return {ok: true, yen: parsed.value};
}

// 計算の方法と基礎から、書く欄（required）と書いてよい欄（allowed）。基礎が分からない（unread）ときは基礎に依る欄を required にしない。
// 条件版の下書きの承認（royalty-term-draft-model.mjs）も、人が埋めたあとの組み合わせをこれで見る
export function termRules(calcMethod, baseKind) {
  if (calcMethod === 'fixed_monthly') return {required: ['terms.fixedAmount'], allowed: ['terms.fixedAmount', 'terms.advance', 'terms.minPayment']};
  if (calcMethod === 'manual') return {required: [], allowed: ['terms.advance', 'terms.minPayment']};
  const required = ['terms.baseKind', 'terms.rate'];
  const allowed = ['terms.baseKind', 'terms.rate', 'terms.advance', 'terms.minPayment', 'terms.channels'];
  const known = baseKind !== null;
  if (!known || WINDOW_FEE_BASES.includes(baseKind)) allowed.push('terms.windowFeeRate');
  if (!known || EXPENSE_BASES.includes(baseKind)) allowed.push('terms.expenseCategories');
  if (known && WINDOW_FEE_BASES.includes(baseKind)) required.push('terms.windowFeeRate');
  if (known && EXPENSE_BASES.includes(baseKind)) required.push('terms.expenseCategories');
  return {required, allowed};
}

const ruleSubject = (field, calcMethod, baseKind) => {
  if (['terms.windowFeeRate', 'terms.expenseCategories'].includes(field) && calcMethod === 'rate' && baseKind !== null) return `基礎が ${baseKind} のとき`;
  return `計算の方法が ${calcMethod} のとき`;
};

// 根拠の条項（normalizeTermInput の clauseReference）。値ごとの条項とページを、同じ条項・ページでまとめて欄の並びの順に並べる
// 形: 「文書名」第5条1項（3ページ。計算の方法・基礎・料率）／第2条（2ページ。対象の流通）
export function clauseReferenceOf(document) {
  const groups = [];
  for (const field of FIELDS) {
    const cited = citedAt(document, field);
    if (!cited) continue;
    const found = groups.find((group) => group.clause === cited.clause && group.page === cited.page);
    if (found) found.labels.push(ROYALTY_DEAL_FIELDS[field]);
    else groups.push({clause: cited.clause, page: cited.page, labels: [ROYALTY_DEAL_FIELDS[field]]});
  }
  return `「${document.source.document}」${groups.map((group) => `${group.clause}（${group.page}ページ。${group.labels.join('・')}）`).join('／')}`;
}

// normalizeTermInput の欄 → 条件書の欄（unread の名前）と場所
const INPUT_FIELD = Object.freeze({
  effectiveFrom: 'effectiveFrom', calcMethod: 'terms.calcMethod', baseKind: 'terms.baseKind', rateBps: 'terms.rate', windowFeeBps: 'terms.windowFeeRate',
  fixedAmountYen: 'terms.fixedAmount', advanceYen: 'terms.advance', minPaymentYen: 'terms.minPayment', channels: 'terms.channels', expenseCategories: 'terms.expenseCategories',
});
const INPUT_ALLOWED = Object.freeze({rateBps: '0%〜100%（例 "5%"）', windowFeeBps: '0%〜100%（例 "20%"）'});

function inputProblem(error) {
  const field = INPUT_FIELD[error.field];
  if (field) return problem([...segmentsOf(field), 'value'], error.message, INPUT_ALLOWED[error.field] ?? null);
  if (error.field === 'clauseReference') return problem([], `${error.message}（根拠の条項は文書名と、値ごとの clause・page から作る）`, 'clause を短く書く（例 "第5条1項"）');
  return problem(null, error.message);
}

// 返す問題と人が見るものの数の上限。超えた分は数だけを返す（大きな本文で応答が膨らまないように）
export const PROBLEMS_MAX = 50;
const capped = (list, what) => {
  if (list.length <= PROBLEMS_MAX) return {list, rest: 0};
  const rest = list.length - PROBLEMS_MAX;
  return {list: [...list.slice(0, PROBLEMS_MAX), problem(null, `ほかに${what}が ${rest} 件ある（先頭の${PROBLEMS_MAX}件だけを返した）。上を直してから確かめ直す`)], rest};
};

// 条件書を確かめて写す。options.reason は版にするときに人が書く理由（条件書には無い）。
// 返り値: {status: 'invalid'|'needs_person'|'ready', problems: [{path, message, allowed}], needsPerson: [{path, message, allowed}], input: normalizeTermInput の value か null,
//   truncated: {problems, needsPerson}（先頭の PROBLEMS_MAX 件より後の数。切ったときは最後に数を書いた1行を足す）}
// input は problems が無く、unread も無いときだけ返す（unsupported だけなら、書けた分の入力を返す。版にはしない）
export function checkRoyaltyDeal(document, options = {}) {
  const result = checkAll(document, options);
  const problems = capped(result.problems, '問題');
  const needsPerson = capped(result.needsPerson, '人が見るもの');
  return {...result, problems: problems.list, needsPerson: needsPerson.list, truncated: {problems: problems.rest, needsPerson: needsPerson.rest}};
}

function checkAll(document, {reason = null} = {}) {
  const shape = shapeProblems(royaltyDealSchema, document).map((p) => ({...p, path: pathText(p.path)}));
  if (shape.length) return {status: 'invalid', problems: shape, needsPerson: [], input: null};
  const problems = [];
  const unreadFields = new Set();
  document.unread.forEach((entry, index) => {
    const at = ['unread', index, 'field'];
    if (unreadFields.has(entry.field)) problems.push(problem(at, `${entry.field} を unread に2回書いている。1回にする`));
    else if (citedAt(document, entry.field)) problems.push(problem(at, `${ROYALTY_DEAL_FIELDS[entry.field]}（${entry.field}）は値を書いているので unread に書かない。読めたなら unread から消し、読めないなら値を消す`));
    unreadFields.add(entry.field);
  });

  // ページは契約書のページ数まで
  const pages = document.source.pages;
  const pageProblem = (segments, page) => { if (page > pages) problems.push(problem(segments, `ページ ${page} は契約書のページ数（${pages}）を超える`, `1〜${pages}`)); };
  for (const field of FIELDS) { const cited = citedAt(document, field); if (cited) pageProblem([...segmentsOf(field), 'page'], cited.page); }
  document.unsupported.forEach((entry, index) => pageProblem(['unsupported', index, 'page'], entry.page));

  // 必ず書く欄（効く月・計算の方法）と、計算の方法・基礎ごとの組み合わせ（表の CHECK と同じ。経費を引く基礎の費目は FR-SETL-ACCR-064）
  for (const field of ['effectiveFrom', 'terms.calcMethod']) {
    if (!citedAt(document, field) && !unreadFields.has(field)) problems.push(problem(segmentsOf(field), `${ROYALTY_DEAL_FIELDS[field]}（${field}）を必ず書く。契約書にあるのに読めなければ、省いて unread に書く`, allowedOf(schemaAt(royaltyDealSchema, segmentsOf(field), document))));
  }
  const calcMethod = citedAt(document, 'terms.calcMethod')?.value ?? null;
  const baseKind = citedAt(document, 'terms.baseKind')?.value ?? null;
  if (calcMethod) {
    const {required, allowed} = termRules(calcMethod, baseKind);
    for (const field of required) {
      if (citedAt(document, field) || unreadFields.has(field)) continue;
      const why = field === 'terms.expenseCategories' ? '（契約で決めた費目。D-017）' : '';
      problems.push(problem(segmentsOf(field), `${ruleSubject(field, calcMethod, baseKind)}は${ROYALTY_DEAL_FIELDS[field]}（${field}）を必ず書く${why}。契約書が決めていない・読めないなら、省いて unread に書く`,
        allowedOf(schemaAt(royaltyDealSchema, segmentsOf(field), document))));
    }
    const usable = `この組み合わせで書ける欄: ${allowed.map((field) => field.replace('terms.', '')).join('・')}`;
    for (const field of FIELDS.filter((name) => name.startsWith('terms.') && name !== 'terms.calcMethod' && !allowed.includes(name))) {
      if (citedAt(document, field)) problems.push(problem(segmentsOf(field), `${ruleSubject(field, calcMethod, baseKind)}は${ROYALTY_DEAL_FIELDS[field]}（${field}）を書かない`, usable));
      document.unread.forEach((entry, index) => {
        if (entry.field === field) problems.push(problem(['unread', index, 'field'], `${ruleSubject(field, calcMethod, baseKind)}は${ROYALTY_DEAL_FIELDS[field]}を使わないので、unread にも書かない`, usable));
      });
    }
  }

  // 空白だけの費目は、受け口の検査（normalizeTermInput）が黙って落とし、0件＝その月の経費すべてを引く版に化けるので、ここで止める
  (citedAt(document, 'terms.expenseCategories')?.value ?? []).forEach((category, index) => {
    if (!category.trim()) problems.push(problem(['terms', 'expenseCategories', 'value', index], '費目が空白だけ。契約で決めた費目の名前を書く', '空白でない費目の名前（例 "宣伝費"）'));
  });

  // 率と額の読み取り（丸めない）
  const read = {};
  for (const field of RATE_FIELDS) {
    const cited = citedAt(document, field);
    if (!cited) continue;
    const result = readRate(cited.value);
    if (result.ok) read[field] = result.bps; else problems.push(problem([...segmentsOf(field), 'value'], result.message, RATE_ALLOWED));
  }
  for (const field of YEN_FIELDS) {
    const cited = citedAt(document, field);
    if (!cited) continue;
    const result = readYen(cited.value);
    if (result.ok) read[field] = result.yen; else problems.push(problem([...segmentsOf(field), 'value'], result.message, YEN_ALLOWED));
  }

  const needsPerson = [
    ...document.unread.map((entry, index) => problem(['unread', index], `${ROYALTY_DEAL_FIELDS[entry.field]}（${entry.field}）が契約書から読めていない（${entry.reason}）。人が契約書を見て決める`)),
    ...document.unsupported.map((entry, index) => problem(['unsupported', index], `この言語で書けない条件がある（${entry.clause}・${entry.page}ページ: ${entry.summary}）。人が契約書を見て決める`)),
  ];

  // いまの受け口の入力へ写し、受け口と同じ検査（normalizeTermInput）に通す。計算の方法か効く月が読めないときは写さない
  let input = null;
  if (!problems.length && !unreadFields.has('terms.calcMethod') && !unreadFields.has('effectiveFrom')) {
    const value = (field) => citedAt(document, field)?.value ?? null;
    const normalized = normalizeTermInput({
      effectiveFrom: value('effectiveFrom'), calcMethod: calcMethod, baseKind: baseKind,
      rateBps: read['terms.rate'] ?? null, windowFeeBps: read['terms.windowFeeRate'] ?? null, fixedAmountYen: read['terms.fixedAmount'] ?? null,
      advanceYen: read['terms.advance'] ?? null, minPaymentYen: read['terms.minPayment'] ?? null,
      channels: value('terms.channels') ?? [], expenseCategories: value('terms.expenseCategories') ?? [],
      clauseReference: clauseReferenceOf(document), reason,
    });
    // 読めない欄（unread）の誤りは人が見るので重ねない。基礎が読めなければ、基礎に依る欄の誤りも重ねない
    const skipped = new Set(unreadFields);
    if (unreadFields.has('terms.baseKind')) { skipped.add('terms.windowFeeRate'); skipped.add('terms.expenseCategories'); }
    problems.push(...normalized.errors.filter((error) => !skipped.has(INPUT_FIELD[error.field])).map(inputProblem));
    if (!problems.length && !unreadFields.size) input = normalized.value;
  }
  const status = problems.length ? 'invalid' : needsPerson.length ? 'needs_person' : 'ready';
  return {status, problems, needsPerson, input: status === 'invalid' ? null : input};
}

const compactName = (name) => String(name ?? '').normalize('NFKC').replace(/\s+/g, '');

// 選んだ契約に照らした確かめ（予行の受け口が使う）。agreement は loadAgreements の契約（terms は版の番号の順）。
// 前の版より後の月か・2版目なら理由が要るか（条件版を足す受け口と同じ termAppendErrors）、種別が同じか。権利者の名前は比べて返すだけ（誤りにしない）
export function dealAgainstAgreement({agreement, document}) {
  const problems = [];
  const category = document?.holder?.category;
  if (ROYALTY_CATEGORIES.includes(category) && category !== agreement.category) {
    problems.push(problem(['holder', 'category'], `選んだ契約の種別は ${labelOf('royaltyCategory', agreement.category)}（${agreement.category}）で、条件書と違う。別の契約の契約書でないかを確かめる`, JSON.stringify(agreement.category)));
  }
  const latest = agreement.terms.at(-1) ?? null;
  const month = document?.effectiveFrom?.value;
  let afterPrevious = null;
  if (isMonth(month)) {
    const errors = termAppendErrors(agreement.terms, {effectiveFrom: month, reason: null});
    const order = errors.find((error) => error.field === 'effectiveFrom');
    if (order) problems.push(problem(['effectiveFrom', 'value'], order.message, `${addMonths(latest.effectiveFrom, 1)} 以降の月`));
    afterPrevious = !order;
  }
  const partyName = typeof document?.holder?.partyName === 'string' ? document.holder.partyName : null;
  return {
    problems,
    order: {previousVersionNo: latest?.versionNo ?? null, previousEffectiveFrom: latest?.effectiveFrom ?? null, afterPrevious, reasonRequired: Boolean(latest)},
    holder: {documentName: partyName, agreementName: agreement.holderName ?? null, sameName: partyName !== null && compactName(partyName) === compactName(agreement.holderName)},
  };
}
