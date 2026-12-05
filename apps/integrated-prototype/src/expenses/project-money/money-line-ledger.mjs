// 現場台帳（案件別の制作費・請求・出金）の金額の式（docs/rules/money.md の「同じ式は1か所の関数で」）。
// 管理下限の率は、台帳には割合の数（0.35）で持つが、計算の前に必ず整数の bp（1万分率）へ文のまま読み、Number の掛け算を丸めない。
// 小数4桁（0.01%）を超える値は読まない（丸めない）。端数は切り上げ（管理の下限なので、下回らない側へ倒す）
import {scaledInteger} from '../../sales-sheet/sales-sheet-input.mjs';

export const FLOOR_MIN_BPS = 1000;
export const FLOOR_MAX_BPS = 10000;

// 台帳の割合の数（0.35）→ 整数の bp（3500）。数でない・小数4桁を超える・10〜100% の外は投げる
export function floorRateBps(rate) {
  const bps = typeof rate === 'number' ? scaledInteger(String(rate), 4) : null;
  if (bps === null || bps < FLOOR_MIN_BPS || bps > FLOOR_MAX_BPS) throw new Error('管理下限は10〜100%（0.01%刻み）で入力してください');
  return bps;
}

// 承認予算（整数の円）× 管理下限（整数の bp）を、1円未満の端数だけ切り上げた委託費の管理下限額。BigInt で計算し、安全な整数を超えたら止める
export function reserveYen(budgetYen, floorBps) {
  if (!Number.isSafeInteger(budgetYen) || budgetYen < 0 || !Number.isSafeInteger(floorBps) || floorBps < 0) throw new Error('管理下限額の元の値が整数ではありません');
  const product = BigInt(budgetYen) * BigInt(floorBps);
  const yen = Number(product / 10000n + (product % 10000n === 0n ? 0n : 1n));
  if (!Number.isSafeInteger(yen)) throw new Error('管理下限額が安全な整数を超えました');
  return yen;
}

// 画面の「％」の入力の文字（35.5）→ 台帳の割合の数（0.355）。文のまま整数の bp に読み、1つの割り算で数にする（35.5 ÷ 100 を Number で割ると 10.1 が 0.10099999999999999 になる）。
// 空欄は null、読めない文字・小数3桁以上は NaN（画面はその入力を取り入れず、サーバーも同じ値を断る）
export function percentTextToFloorRate(text) {
  if (text === '' || text == null) return null;
  const bps = scaledInteger(text, 2);
  return bps === null ? Number.NaN : bps / 10000;
}

// 台帳の割合の数（0.355）→ 画面の「％」の欄に出す数（35.5）。数で返すのは、type=number の欄が打ちかけの「35.」を文字の比較で巻き戻さないため。
// 読めない値（ノイズつきの古い値）は割合の100倍のまま出して、入力し直せるようにする。空は ''
export function floorRateToPercent(rate) {
  if (rate == null) return '';
  const bps = typeof rate === 'number' ? scaledInteger(String(rate), 4) : null;
  return bps === null ? Number(rate) * 100 : bps / 100;
}
