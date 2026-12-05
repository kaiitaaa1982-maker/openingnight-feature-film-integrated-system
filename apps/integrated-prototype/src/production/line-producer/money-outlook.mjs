// 予算の見通しの金額の式（docs/rules/money.md。BigInt で計算し、端数の処理を名前で1回だけ選ぶ）。
// 比べ方は2つ。ratio は「予算書の額 × 今の稿の量 ÷ 基準稿の量」（四捨五入 half_up）、qty は「予算書の額 ＋ 単価 ×（今の稿の量 − 予算書の想定量）」（四捨五入 half_up。台本が変わらなければ差は0）。
// 量は台本から数えた整数（場面・分・か所・夜・人・日・人日・点）。Number の小数と Math の丸めは通さない。
import {roundRational} from '../../tax.mjs';

const MAX = 1_000_000_000_000;

function safeYen(value, label) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX) throw new Error(`${label}を整数の円として確認できません`);
  return value;
}

function count(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label}を0以上の整数として確認できません`);
  return value;
}

// 予算書の額 × 今の量 ÷ 基準の量（四捨五入）。基準の量が0や未確認なら呼ばない（呼び出し側が理由を返す）
export function ratioAmountYen(amountYen, nowQty, baseQty) {
  safeYen(amountYen, '予算書の額');
  count(nowQty, '今の稿の量');
  if (!Number.isSafeInteger(baseQty) || baseQty <= 0) throw new Error('基準稿の量が0以下のため、比で出せません');
  return roundRational(BigInt(amountYen) * BigInt(nowQty), BigInt(baseQty), 0, 'half_up');
}

// 単価 ×（今の量 − 予算書の想定量）の差額（四捨五入 half_up。想定量は数量の千分の一の整数）。増える向きが正、減る向きが負。
// 予算書の額が「単価 × 数量」と合わない行（丸めた行・人数×日数の行）でも、台本が想定量のままなら差は0になる
export function qtyDeltaYen(unitPriceYen, nowQty, qtyMilli) {
  safeYen(unitPriceYen, '予算書の単価');
  count(nowQty, '今の稿の量');
  if (!Number.isSafeInteger(qtyMilli) || qtyMilli < 0) throw new Error('予算書の数量を0以上の整数として確認できません');
  const diffMilli = BigInt(nowQty) * 1000n - BigInt(qtyMilli);
  // 結果が安全な整数を超えるときは roundRational が止める
  return Number(roundRational(BigInt(unitPriceYen) * diffMilli, 1000n, 0, 'half_up'));
}

// 円の足し算（和が安全な整数を超えたら止める）
export function sumYen(values) {
  let total = 0n;
  for (const value of values) {
    if (!Number.isSafeInteger(value)) throw new Error('金額を整数の円として確認できません');
    total += BigInt(value);
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(-Number.MAX_SAFE_INTEGER)) throw new Error('合計が大きすぎて整数として確認できません');
  return Number(total);
}
