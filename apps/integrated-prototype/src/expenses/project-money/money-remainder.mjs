// 案件の残金の金額の式（docs/rules/money.md の「同じ式は1か所の関数で」）。整数の円の引き算、取り分の項の和（会社ルートの
// plans/2026-11-28-production-money-line.md の手順7）、残金を行き先の行へ分ける式と会社に残る額の2通りの式（手順8。要件
// docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-023・024・026・029）を持つ。割合を掛ける式と分ける式は、正本の
// signedRateAmount（truncate）と splitByAllocation（最大剰余法）を呼び、ここに同じ式を書き足さない。
// 足し引きは BigInt で行い、安全な整数を超えたら止める（黙って丸めない）
import {signedRateAmount} from '../../royalty/royalty-model.mjs';
import {splitByAllocation} from '../../money-allocation.mjs';

// base − 引く額の和。どれか1つでも安全な整数でなければ、または結果が安全な整数を超えれば投げる
export function differenceYen(base, ...minus) {
  if (!Number.isSafeInteger(base)) throw new Error('残金の元の額が整数の円ではありません');
  let result = BigInt(base);
  for (const value of minus) {
    if (!Number.isSafeInteger(value)) throw new Error('残金から引く額が整数の円ではありません');
    result -= BigInt(value);
  }
  const yen = Number(result);
  if (!Number.isSafeInteger(yen)) throw new Error('残金が安全な整数を超えました');
  return yen === 0 ? 0 : yen;
}

// 残金 ＝ 予算書の総合計（税抜）− 予算の内にある自社の取り分 − 実費の合計（税抜）（FR-EXP-PCOST-054・FR-EXP-REMAIN-019）。
// 自社の取り分が決まらない（ownShareYen が null）ときは引かない（0円として引かない。FR-EXP-REMAIN-020）。お金の1枚と、超過かの判定（FR-EXP-REMAIN-028）が同じ式を使う
export function remainderYen({budgetExTaxYen, ownShareYen = null, actualExTaxYen}) {
  return ownShareYen === null ? differenceYen(budgetExTaxYen, actualExTaxYen) : differenceYen(budgetExTaxYen, ownShareYen, actualExTaxYen);
}

// 税抜が不明の実費の行が確かに0行か（残金を出してよいか。FR-EXP-PCOST-057）。0 と読める値（数の 0・BigInt の 0n・文字の "0"）のときだけ true で、
// 欠けた値・NaN・読めない文字は「不明がある」側に倒す（null や undefined を 0 と読まない）
export function noExTaxUnknown(count) {
  if (typeof count === 'number') return count === 0;
  if (typeof count === 'bigint') return count === 0n;
  return typeof count === 'string' && /^0+$/.test(count.trim());
}

// 取り分の項の和（自社が受け取るプロデューサーフィーの計と、予算の内の制作委託費。FR-EXP-REMAIN-019）。BigInt で足し、安全な整数を超えたら止める
export function sumShareYen(values) {
  let total = 0n;
  for (const value of values) {
    if (!Number.isSafeInteger(value)) throw new Error('取り分の額が整数の円ではありません');
    total += BigInt(value);
  }
  const yen = Number(total);
  if (!Number.isSafeInteger(yen)) throw new Error('取り分の和が安全な整数を超えました');
  return yen === 0 ? 0 : yen;
}

// 残金を行き先の行へ分ける（FR-EXP-REMAIN-023・024）。rows は [{seq, shareBps, amountYen}]（割合は 1〜10000 の整数の bp、額は1円以上の整数の円。
// 行ごとにどちらか一方で、どちらも null の行は額を出さない）。行がすべて割合で和がちょうど 10000 bp なら最大剰余法（splitByAllocation。内訳を truncate し、
// 足りない1円ずつを余りの大きい順に、余りが同じなら連番の小さい順に足す。要件の要確認6。代表が承認 2026-11-30）で、内訳の和を残金とちょうど一致させる。
// それ以外は、割合の行を残金×割合の truncate（signedRateAmount）、額の行をその額にし、残金との差を leftYen（残金−和。負なら多く割り振った額）で返す。
// 差はどの行にも寄せない（寄せるのは人が直し方の一手を押したときだけ。FR-EXP-REMAIN-024）。結果は連番の順で、行を渡す並びによらない。
// 残金は0以上の整数の円だけを受け（超過に割合を当てない。FR-EXP-REMAIN-027）、和と差が安全な整数を超えたら止める
export function allocateRemainderYen(remainderYen, rows) {
  if (!Number.isSafeInteger(remainderYen) || remainderYen < 0) throw new Error('分ける残金は0以上の整数の円で渡してください');
  if (!Array.isArray(rows)) throw new Error('行き先の行を配列で渡してください');
  const seen = new Set();
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.seq) || row.seq < 1 || seen.has(row.seq)) throw new Error('行き先の行の連番を確かめてください');
    seen.add(row.seq);
    const share = row.shareBps ?? null;
    const amount = row.amountYen ?? null;
    if (share !== null && (!Number.isInteger(share) || share < 1 || share > 10000)) throw new Error('行き先の割合は 1〜10000 の整数の bp で渡してください');
    if (amount !== null && (!Number.isSafeInteger(amount) || amount < 1)) throw new Error('行き先の額は1円以上の整数の円で渡してください');
    if (share !== null && amount !== null) throw new Error('行き先の行は割合か額のどちらか一方です');
  }
  const ordered = [...rows].sort((a, b) => a.seq - b.seq);
  const allShares = ordered.length > 0 && ordered.every((row) => (row.shareBps ?? null) !== null)
    && ordered.reduce((total, row) => total + row.shareBps, 0) === 10000;
  let amounts;
  if (allShares) {
    const split = splitByAllocation(remainderYen, ordered.map((row) => ({work_id: row.seq, allocation_bps: row.shareBps})));
    amounts = ordered.map((row) => ({seq: row.seq, yen: split.get(row.seq)}));
  } else {
    amounts = ordered.map((row) => ({seq: row.seq,
      yen: (row.shareBps ?? null) !== null ? signedRateAmount(remainderYen, row.shareBps) : row.amountYen ?? null}));
  }
  let allocated = 0n;
  for (const amount of amounts) if (amount.yen !== null) allocated += BigInt(amount.yen);
  const allocatedYen = Number(allocated);
  const leftYen = Number(BigInt(remainderYen) - allocated);
  if (!Number.isSafeInteger(allocatedYen) || !Number.isSafeInteger(leftYen)) throw new Error('行き先の額の和が安全な整数を超えました');
  return {method: allShares ? 'largest_remainder' : 'truncate', amounts, allocatedYen: allocatedYen === 0 ? 0 : allocatedYen, leftYen: leftYen === 0 ? 0 : leftYen};
}

// 受け取る制作費 ＝ 予算書の確定版の総合計（税抜）＋（制作委託費が予算書の外のとき）制作委託費（FR-EXP-REMAIN-026 の総額の元・FR-EXP-PLBS-005）。
// 内のときは制作委託費が予算書の制作管理費の行に入っているので足さない（commissionYen は読まない）。取り分の額の会社に残る額（総額の式の元）と、
// 案件の PL（いまの列と締めの列）が同じこの関数を呼ぶ。BigInt で足し、安全な整数を超えたら止める
export function receivedProductionYen({budgetExTaxYen, commissionYen = null, commissionInside}) {
  if (typeof commissionInside !== 'boolean') throw new Error('制作委託費が予算書の内か外かを true か false で渡してください');
  return sumShareYen(commissionInside ? [budgetExTaxYen] : [budgetExTaxYen, commissionYen]);
}

// 会社に残る額を2通りで出す（FR-EXP-REMAIN-026）。
//   純額 ＝ 制作委託費 ＋ 自社が受け取るプロデューサーフィー ＋ 会社の分（行き先の会社の行の額。超過のときは会社が負う額を負で）
//   総額 ＝ 受け取る制作費（予算書の総合計に、外のときの制作委託費を足した額）− 実費の合計 − 外へ渡す額（個人の行とプールの行の額）
// どちらが正しいかはここで決めず、2つを返す（差0円を確かめるのは呼ぶ側）。どれか1つでも安全な整数でなければ、または結果が安全な整数を超えれば投げる
export function companyKeepYen({budgetExTaxYen, actualExTaxYen, commissionYen, commissionInside, selfFeeYen, companyYen, paidOutYen}) {
  const values = {budgetExTaxYen, actualExTaxYen, commissionYen, selfFeeYen, companyYen, paidOutYen};
  for (const [name, value] of Object.entries(values)) if (!Number.isSafeInteger(value)) throw new Error(`会社に残る額の ${name} が整数の円ではありません`);
  if (typeof commissionInside !== 'boolean') throw new Error('制作委託費が予算書の内か外かを true か false で渡してください');
  const net = BigInt(commissionYen) + BigInt(selfFeeYen) + BigInt(companyYen);
  const gross = BigInt(budgetExTaxYen) + (commissionInside ? 0n : BigInt(commissionYen)) - BigInt(actualExTaxYen) - BigInt(paidOutYen);
  const netYen = Number(net);
  const grossYen = Number(gross);
  if (!Number.isSafeInteger(netYen) || !Number.isSafeInteger(grossYen)) throw new Error('会社に残る額が安全な整数を超えました');
  return {netYen: netYen === 0 ? 0 : netYen, grossYen: grossYen === 0 ? 0 : grossYen};
}

// 超過の額を、割合（bp。0 を含み、和がちょうど 10000）で負う人へ分ける（FR-EXP-REMAIN-027。赤字の負担の「残金と同じ割合で分ける」と
// 「受け取り手ごとに割合を入れる」）。最大剰余法（splitByAllocation。余りが同じなら連番の小さい順）で、内訳の和を超過の額とちょうど一致させる。
// shares は [{seq, bps}]。返り値は連番の順の [{seq, yen}]
export function splitOverYen(overYen, shares) {
  if (!Number.isSafeInteger(overYen) || overYen < 1) throw new Error('分ける超過の額は1円以上の整数の円で渡してください');
  const ordered = [...shares].sort((a, b) => a.seq - b.seq);
  const split = splitByAllocation(overYen, ordered.map((share) => ({work_id: share.seq, allocation_bps: share.bps})));
  return ordered.map((share) => ({seq: share.seq, yen: split.get(share.seq)}));
}

// 画面に出す「万」の形（150万円・150万3,300円・3,300円・−60万円）。整数の円だけを受け、BigInt で万と残りに分ける（表示だけ。保存・計算に戻さない）
export function manYenText(yen) {
  if (!Number.isSafeInteger(yen)) throw new Error('表示する額が整数の円ではありません');
  const sign = yen < 0 ? '−' : '';
  const abs = BigInt(Math.abs(yen));
  const man = abs / 10000n;
  const rest = Number(abs % 10000n);
  const manText = man > 0n ? `${Number(man).toLocaleString('ja-JP')}万` : '';
  const restText = rest > 0 || man === 0n ? rest.toLocaleString('ja-JP') : '';
  return `${sign}${manText}${restText}円`;
}
