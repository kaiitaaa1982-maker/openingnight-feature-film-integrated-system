// 案件の「お金」の画面（ProjectMoney.jsx）の純関数: 受け口の1枚 → いちばん上の数と札・5段の鎖・止まっている段のカード・畳んだ内訳の表。
// 要件 FR-EXP-PCOST-056〜059・061。形は会社ルートの plans/_mocks/2026-11-28-production-money-line/10-remainder.html（代表が承認）。
// 型「受託制作」の案件は、取り分の額（受け口の amounts。計画の手順8）から、いちばん上の行き先の帯と会社に残る額・行き先のカード・会社に残る額の内訳も組む
// （FR-EXP-REMAIN-040・041。決めるは手順9、渡すのカードは手順12 の remainder-payout-screen-model.mjs）。
// 言葉で説明しない（core の docs/design/ui-guidelines.md §10）: 語は値の名前と札だけ。額は受け口の整数の円を表示の形にするだけで、計算し直さない
import {manYenText, sumShareYen} from './money-remainder.mjs';
import {divideHalfUp} from '../../money-allocation.mjs';
import {ROLE_SHORT} from '../remainder-terms/remainder-terms-screen-model.mjs';
import {handCard} from '../remainder-payout/remainder-payout-screen-model.mjs';

const yenText = (yen) => (yen === null || yen === undefined ? '—' : manYenText(yen));

// いちばん上（目的までの距離）。label は値の名前、valueText は大きく出す字、tone は minus（赤）か plain、tags は四角い札
export function moneyHeadline(view) {
  const r = view.remainder;
  if (r.kind === 'none') return {label: '予算書なし', valueText: '—', tone: 'plain', tags: []};
  const draft = r.kind === 'draft_diff';
  const tags = [];
  // 実費が0行なら、総合計がそのまま残っているのは実費がまだ無いから（全額が残ったのではない）
  if (view.actual.all.count === 0) tags.push({text: '実費 0行'});
  if (r.yen === null) tags.push({text: `税抜 不明 ${r.exTaxUnknownCount}行`, stop: true});
  if (r.prospective) tags.push({text: '見込み'});
  // 超過の負担: 負担の額が出ていれば札を出さない。受託制作でない案件・自社の取り分が未入力で負担を読む前（deficit が無い）・負担が未入力は「負担 未入力」
  const deficit = view.amounts?.deficit ?? null;
  if (r.over && !draft && (!view.amounts || !deficit || deficit.state === 'unentered')) tags.push({text: '負担 未入力', stop: true});
  if (r.over && !draft && deficit?.state === 'unreadable') tags.push({text: '負担 判定できない', stop: true});
  // 自社の取り分: 条件の版から決まらなければ「未入力」（引いていない）、決まったが契約書で確かめていなければ「未確認」（FR-EXP-REMAIN-005・020）
  if (r.ownShare.state === 'unentered') tags.push({text: '取り分 未入力'});
  else if (r.ownShare.unchecked) tags.push({text: '取り分 未確認'});
  // 目的が達成された姿（残金が決めた行き先へ渡り終わっている。計画の手順12）
  if (view.hand?.complete) tags.push({text: '渡し終わった', fill: true});
  const label = draft ? '下書きとの差（参考）' : r.over ? '超過' : '残金';
  const valueText = r.yen === null ? '未確定' : manYenText(r.over && !draft ? -r.yen : r.yen);
  return {label, valueText, tone: r.over ? 'minus' : 'plain', tags};
}

// 5段の鎖。glyph は済み ✓・いま ●・まだ ○。stop は止まっている（赤）、now はいま（黒）。行き先・渡すは押せない（未着手）
export function moneyChain(view) {
  return view.chain.map((step) => ({key: step.key, label: step.label, state: step.state,
    glyph: step.state === 'done' ? '✓' : step.key === view.now ? '●' : '○',
    tone: step.key === view.now ? (step.state === 'stop' ? 'stop' : 'now') : step.state === 'done' ? 'done' : 'todo',
    pressable: step.state !== 'not_built'}));
}

const LINE_LIMIT = 5;
const workName = (works, id) => works.find((w) => w.id === id)?.title ?? '';

// 止まっている段のカード（鎖の順。先頭がいまの段）。actions は移る先（page と params と作品）。書き込みはここに持たない
export function moneyStopCards(view) {
  const works = view.works ?? [];
  // 税抜 不明は、実費の画面を不明の行だけに絞って開く（URL の tax=unknown。FR-EXP-PCOST-064）
  const perWork = (lines, label, params) => {
    const ids = [...new Set(lines.map((line) => line.workId))].filter((id) => id !== null);
    return ids.map((workId) => ({label: ids.length > 1 ? `${label}（${workName(works, workId)}）` : label, page: '実費', workId, ...(params ? {params} : {})}));
  };
  return view.stops.map((stop) => {
    if (stop.kind === 'no_budget') return {kind: stop.kind, step: 'budget', title: '予算書なし', value: '', lines: [], more: 0, actions: [{label: '予算書へ', page: '予算書'}]};
    if (stop.kind === 'draft_budget') return {kind: stop.kind, step: 'budget', title: '確定版なし', value: `下書き 版${stop.versionNo}`, lines: [], more: 0,
      actions: [{label: '予算書へ', page: '予算書'}]};
    const title = stop.kind === 'unconfirmed' ? '未確認' : '税抜 不明';
    const lines = stop.lines.slice(0, LINE_LIMIT).map((line) => ({id: line.id, who: line.payeeName, meta: `${line.spentOn.slice(5).replace('-', '/')}　${line.categoryCode} ${line.categoryName ?? ''}`.trim(),
      amount: manYenText(line.incTaxYen)}));
    return {kind: stop.kind, step: 'confirm', title, value: `${stop.count}行`, sub: `税込 ${manYenText(stop.incTaxYen)}`, lines, more: Math.max(0, stop.lines.length - LINE_LIMIT),
      actions: stop.kind === 'unconfirmed' ? perWork(stop.lines, '実費で確かめる') : perWork(stop.lines, '実費で直す', {tax: 'unknown'})};
  });
}

// 畳んだ内訳。予算書（区分ごとの予算・実費・差）・実費（確認済み・未確認・税抜 不明・作品ごと）・残金の式
export function moneyDetails(view) {
  const b = view.budget;
  const t = b.totals;
  const budgetRows = view.categories.map((c) => ({key: c.code, label: `${c.code} ${c.name}`, budget: yenText(c.budgetYen),
    actual: c.unknownCount ? `${manYenText(c.actualExTaxYen)}＋不明${c.unknownCount}` : manYenText(c.actualExTaxYen),
    // 実費のうち未確認の分（同じ行に小さく。確認済みは実費−未確認）
    unconfirmed: c.unconfirmedExTaxYen > 0 ? `未 ${manYenText(c.unconfirmedExTaxYen)}` : '',
    diff: c.diffYen === null ? (c.budgetYen === null ? '—' : '未確定') : manYenText(c.diffYen), minus: c.diffYen !== null && c.diffYen < 0}));
  if (t) {
    budgetRows.push({key: 'fee', label: '制作管理費', budget: manYenText(t.managementFeeYen), actual: '', unconfirmed: '', diff: '', minus: false});
    budgetRows.push({key: 'contingency', label: '予備費（計画）', budget: manYenText(t.contingencyYen), actual: '', unconfirmed: '', diff: '', minus: false});
  }
  const a = view.actual;
  const actualRows = [
    {key: 'confirmed', label: `確認済み ${a.confirmed.count}行`, value: manYenText(a.confirmed.exTaxYen)},
    ...(a.unconfirmed.count ? [{key: 'unconfirmed', label: `未確認 ${a.unconfirmed.count}行`, value: manYenText(a.unconfirmed.exTaxYen)}] : []),
    ...(a.all.exTaxUnknownCount ? [{key: 'unknown', label: `税抜 不明 ${a.all.exTaxUnknownCount}行`, value: `税込 ${manYenText(a.all.exTaxUnknownIncTaxYen)}`, stop: true}] : []),
  ];
  const workRows = a.byWork.length > 1 ? a.byWork.map((w) => ({key: `w${w.workId ?? 'none'}`, label: w.title ?? '一覧に無い作品',
    value: w.exTaxUnknownCount ? `${manYenText(w.exTaxYen)}＋不明${w.exTaxUnknownCount}` : manYenText(w.exTaxYen)})) : [];
  const r = view.remainder;
  const resultLabel = r.kind === 'draft_diff' ? '下書きとの差（参考）' : r.kind === 'none' ? '残金' : r.over ? '超過' : '残金';
  const formula = [
    {key: 'budget', op: '', label: b.state === 'none' ? '予算書' : `予算書 版${b.versionNo}${b.state === 'fixed' ? '' : '（下書き）'}`, value: yenText(r.budgetExTaxYen)},
    {key: 'own', op: '−', label: '自社の取り分', value: r.ownShare.state === 'entered' ? `${manYenText(r.ownShare.yen)}${r.ownShare.unchecked ? '（未確認）' : ''}` : '未入力'},
    // 制作委託費が内で、予算書の制作管理費と違えば差を出す（FR-EXP-REMAIN-007。差0円なら出さない）
    ...(view.amounts?.commission?.managementFeeDiffYen ? [{key: 'fee_diff', op: '', label: `制作管理費 ${manYenText(view.amounts.commission.managementFeeYen)} との差`,
      value: manYenText(view.amounts.commission.managementFeeDiffYen), stop: true}] : []),
    {key: 'actual', op: '−', label: '実費', value: r.exTaxUnknownCount ? `${manYenText(r.actualExTaxYen)}＋不明${r.exTaxUnknownCount}行` : manYenText(r.actualExTaxYen)},
    {key: 'result', op: '＝', label: resultLabel, value: r.kind === 'none' ? '—' : r.yen === null ? '未確定' : manYenText(r.yen), eq: true},
  ];
  return {
    budget: {tag: b.state === 'none' ? '' : `版${b.versionNo}${b.state === 'fixed' ? ' 確定' : ' 下書き'}`, total: t ? manYenText(t.totalExTaxYen) : '—', rows: budgetRows},
    actual: {total: a.all.exTaxUnknownCount ? `${manYenText(a.all.exTaxYen)}＋不明` : manYenText(a.all.exTaxYen), rows: actualRows, works: workRows},
    formula: {total: formula.at(-1).value, rows: formula},
    keep: keepDetails(view),
  };
}

// ---------- 取り分の額（型「受託制作」の案件。受け口の amounts） ----------

const KIND_TEXT = Object.freeze({company: '会社', person: '個人', pool: 'プール'});
const BEARER_TEXT = Object.freeze({company: '会社', party: '個人', client: '発注元'});
const WITHHOLDING_TAG = '源泉 確定前';
// 行き先の受け取り手の名前（会社は自社、個人は取引先の名前と役、プールは送り先の作品か「未定」）
function destinationWho(d, poolWorks = []) {
  if (d.kind === 'company') return '自社';
  if (d.kind === 'person') return [d.partnerName, d.role ? ROLE_SHORT[d.role] : null].filter(Boolean).join('・');
  if (d.poolTarget === 'undecided') return '未定';
  if (d.poolTarget === 'work') return poolWorks.find((w) => w.id === d.poolWorkId)?.title ?? '作品';
  return '';
}
const bearerWho = (row) => (row.bearer === 'company' ? '自社' : row.bearer === 'client' ? '' : [row.partnerName, row.role ? ROLE_SHORT[row.role] : null].filter(Boolean).join('・'));
const flagTags = (a) => [...(a.prospective ? ['見込み'] : []), ...(a.unchecked ? ['未確認'] : [])];
// 会社に残る額の札。制作委託費から出すので、確かめたあとに契約の版が足されていれば（contractStale。要確認5）外の案件でも未確認
const keepTags = (a) => flagTags({...a, unchecked: a.unchecked || a.contractStale});
// 帯の中に名前と額を書ける幅か（全体の16%以上。整数で比べる）
const wide = (yen, base) => base > 0 && BigInt(yen) * 100n >= BigInt(base) * 16n;
const pctText = (bps) => {
  const whole = BigInt(bps) / 100n;
  const rest = BigInt(bps) % 100n;
  return rest ? `${whole}.${String(rest).padStart(2, '0').replace(/0$/, '')}%` : `${whole}%`;
};
// 額で入れた行の、残金に対する割合（小数1桁。表示だけで計算に戻さない。四捨五入は half_up）。残金が0円以下なら出さない
const amountShareText = (amountYen, baseYen) => {
  if (!Number.isSafeInteger(amountYen) || !Number.isSafeInteger(baseYen) || baseYen <= 0) return '';
  const tenths = BigInt(divideHalfUp(BigInt(amountYen) * 1000n, baseYen));
  const rest = tenths % 10n;
  return `${tenths / 10n}${rest ? `.${rest}` : ''}%`;
};
// 会社の行（会社の負担）の額の和（行の額が揃わなければ null。和は sumShareYen）
const companySum = (rows) => (rows.every((row) => row.yen !== null) ? sumShareYen(rows.map((row) => row.yen)) : null);
// 会社に残る額の字（出せないときは「計算できない」。材料が食い違うときで、値を出さない）
const keepText = (keep) => (keep.state === 'entered' ? manYenText(keep.yen) : keep.state === 'unavailable' ? '計算できない' : '未入力');

// いちばん上の行き先の帯と、会社に残る額（FR-EXP-REMAIN-040。モック 10 の帯と「会社に残る」）。行き先の額を出せないあいだは出さない（null）。
// segments の grow は額そのもの（帯の幅を額に比べて分ける。表示だけ）。draft は行き先を入れただけ（決める前）の白い枠、decided は最新の締めの記録と
// いまの材料が同じ（決めた。手順9。FR-EXP-REMAIN-040）の確定の枠
export function moneyBand(view) {
  const a = view.amounts;
  if (!a || a.state === 'unavailable') return null;
  const frame = view.close?.state === 'closed' ? 'decided' : 'draft';
  const poolWorks = view.poolWorks ?? [];
  const r = view.remainder;
  if (a.state === 'over') {
    const rows = a.deficit.state === 'entered' ? a.deficit.rows : [];
    const base = a.deficit.overYen;
    const segments = rows.filter((row) => row.yen > 0).map((row) => ({key: row.key, kind: row.bearer, label: row.bearer === 'company' ? '会社' : bearerWho(row) || BEARER_TEXT[row.bearer],
      valueText: manYenText(row.yen), grow: row.yen, labelled: wide(row.yen, base), state: frame}));
    const company = companySum(rows.filter((row) => row.bearer === 'company')) ?? 0;
    return {tone: 'minus', segments, left: null, overText: null,
      ariaLabel: segments.length ? `負担 ${segments.map((s) => `${s.label} ${s.valueText}`).join('、')}` : '負担 未入力',
      result: rows.length ? {keep: keepBox(a, r, {companyText: `負担 ${manYenText(-company)}`}),
        others: rows.filter((row) => row.bearer !== 'company').map((row) => ({key: row.key, kindLabel: BEARER_TEXT[row.bearer], who: bearerWho(row),
          valueText: manYenText(row.yen), tags: []}))} : null};
  }
  const base = a.baseYen;
  // 渡した（決めた枠のあいだ、渡すの経費の出金が済んだ個人の行き先。計画の手順12）は渡したの枠
  const paid = new Set(frame === 'decided' ? (view.hand?.lines ?? []).filter((l) => l.state === 'paid').map((l) => l.destinationSeq) : []);
  const segments = a.destinations.filter((d) => d.yen > 0).map((d) => ({key: `d${d.seq}`, kind: d.kind,
    label: d.kind === 'company' ? '会社' : destinationWho(d, poolWorks) || KIND_TEXT[d.kind], valueText: manYenText(d.yen), grow: d.yen, labelled: wide(d.yen, base),
    state: d.kind === 'person' && paid.has(d.seq) ? 'done' : frame}));
  const left = a.leftYen > 0 ? {valueText: manYenText(a.leftYen), grow: a.leftYen, labelled: wide(a.leftYen, base)} : null;
  const company = sumShareYen(a.destinations.filter((d) => d.kind === 'company' && d.yen !== null).map((d) => d.yen));
  return {tone: a.leftYen < 0 ? 'over' : 'plain', segments, left, overText: a.leftYen < 0 ? `多い ${manYenText(-a.leftYen)}` : null,
    ariaLabel: [...segments.map((s) => `${KIND_TEXT[s.kind]} ${s.label === KIND_TEXT[s.kind] ? '' : `${s.label} `}${s.valueText}`), ...(left ? [`残り ${left.valueText}`] : []),
      ...(a.leftYen < 0 ? [`多い ${manYenText(-a.leftYen)}`] : [])].join('、'),
    result: {keep: keepBox(a, r, {companyText: `残金 ${manYenText(company)}`}),
      others: a.destinations.filter((d) => d.kind !== 'company').map((d) => ({key: `d${d.seq}`, kindLabel: KIND_TEXT[d.kind], who: destinationWho(d, poolWorks),
        valueText: d.yen === null ? '—' : manYenText(d.yen), tags: d.withholding ? [WITHHOLDING_TAG] : []}))}};
}

// 会社に残る額の枠（内訳は残金の会社の行か会社の負担・制作委託費・自社のフィー）
function keepBox(a, r, {companyText}) {
  const keep = a.keep;
  const fee = r.ownShare?.selfFeeYen;
  return {label: '会社に残る', valueText: keepText(keep), minus: keep.state === 'entered' && keep.yen < 0, stop: keep.state === 'unavailable',
    tags: keep.state === 'entered' ? keepTags(a) : [],
    parts: [{key: 'company', text: companyText}, {key: 'commission', text: `委託費 ${a.commission.state === 'entered' ? manYenText(a.commission.yen) : '未入力'}`},
      {key: 'fee', text: `フィー ${fee === null || fee === undefined ? '未入力' : manYenText(fee)}`}]};
}

const MISSING_TEXT = Object.freeze({no_budget: '予算書なし', draft_budget: '確定版なし', tax_unknown: '税抜 不明', own_share: '取り分 未入力', destinations: '未入力'});

// 行き先のカード（FR-EXP-REMAIN-040・041。超過のときは「負担」）。止まっている段のカードの後ろ（鎖の順）に置く。行は条件の版の行き先（超過は負担の行）で、
// 一手は条件を入れる画面（同じページの view=terms）へ。締めの記録があれば closed（番号と、いまの材料と同じか）。決めた枠のあいだ、締められる人には
// 「決め直す」（カードで直して決める。計画の手順9。カードの欄と「決める」は src/expenses/remainder-close/AllocEditor.jsx）
export function moneyAllocCard(view) {
  const a = view.amounts;
  if (!a) return null;
  const poolWorks = view.poolWorks ?? [];
  const close = view.close ?? null;
  const closed = close?.latestNo ? {no: close.latestNo, state: close.state} : null;
  const actions = [{label: view.terms ? '条件で直す' : '条件を入れる', view: 'terms'},
    ...(close?.state === 'closed' && view.canClose ? [{label: '決め直す', reopen: true}] : [])];
  if (a.state === 'over') {
    const rows = a.deficit.state === 'entered' ? a.deficit.rows : [];
    const value = a.deficit.state === 'entered' ? `超過 ${manYenText(a.deficit.overYen)}` : a.deficit.state === 'unreadable' ? '判定できない' : '未入力';
    return {kind: 'alloc', step: 'alloc', title: '負担', value, valueStop: a.deficit.state !== 'entered', tags: [], closed, lines: [], more: 0, actions,
      rows: rows.map((row) => ({key: row.key, kindLabel: BEARER_TEXT[row.bearer], company: row.bearer === 'company', who: bearerWho(row), valueText: manYenText(row.yen),
        sub: row.shareBps === undefined || row.shareBps === null ? '' : pctText(row.shareBps), tags: []}))};
  }
  const value = a.state === 'unavailable' ? MISSING_TEXT[a.missing[0]]
    : a.leftYen > 0 ? `残り ${manYenText(a.leftYen)}` : a.leftYen < 0 ? `多い ${manYenText(-a.leftYen)}` : '残り 0円';
  return {kind: 'alloc', step: 'alloc', title: '行き先', value, valueStop: a.state === 'unavailable' || a.leftYen !== 0, tags: a.state === 'ready' ? flagTags(a) : [],
    closed, lines: [], more: 0, actions,
    rows: a.destinations.map((d) => ({key: `d${d.seq}`, kindLabel: KIND_TEXT[d.kind], company: d.kind === 'company', pool: d.kind === 'pool', who: destinationWho(d, poolWorks),
      valueText: d.yen === null ? '—' : manYenText(d.yen), sub: d.shareBps !== null ? pctText(d.shareBps) : amountShareText(d.amountYen, a.baseYen),
      tags: d.withholding ? [WITHHOLDING_TAG] : []}))};
}

// 止まっている段のカードと行き先のカードと渡すのカード（鎖の順。先頭がいまの段とは限らない: いまの段は view.now）
export function moneyCards(view) {
  return [...moneyStopCards(view), moneyAllocCard(view), handCard(view)].filter(Boolean);
}

// 畳んだ内訳の「会社に残る」（FR-EXP-REMAIN-026。純額の式と、総額で確かめた式）。取り分の額が無い案件は null
function keepDetails(view) {
  const a = view.amounts;
  if (!a) return null;
  const keep = a.keep;
  const r = view.remainder;
  const over = a.state === 'over';
  const fee = r.ownShare?.selfFeeYen;
  const companyRows = over ? (a.deficit.state === 'entered' ? a.deficit.rows.filter((row) => row.bearer === 'company') : null)
    : a.state === 'ready' ? a.destinations.filter((d) => d.kind === 'company') : null;
  const company = companyRows ? companySum(companyRows) : null;
  const value = keepText(keep);
  const rows = [
    {key: 'commission', op: '', label: '制作委託費', value: a.commission.state === 'entered' ? manYenText(a.commission.yen) : '未入力'},
    {key: 'fee', op: '＋', label: '自社のフィー', value: fee === null || fee === undefined ? '未入力' : manYenText(fee)},
    over ? {key: 'company', op: '−', label: '会社の負担', value: company === null ? '未入力' : manYenText(company)}
      : {key: 'company', op: '＋', label: '残金の会社分', value: company === null ? '未入力' : manYenText(company)},
    {key: 'keep', op: '＝', label: '会社に残る', value, eq: true, minus: (keep.state === 'entered' && keep.yen < 0) || keep.state === 'unavailable'},
  ];
  if (keep.state === 'entered') {
    rows.push({key: 'gross', op: '', sub: true, value: manYenText(keep.grossYen),
      label: `受け取る制作費 ${manYenText(keep.receivedYen)} − 実費 ${manYenText(keep.actualExTaxYen)}${keep.paidOutYen ? ` − 個人・プール ${manYenText(keep.paidOutYen)}` : ''}`});
  }
  return {total: value, tags: keep.state === 'entered' ? keepTags(a) : [], rows};
}
