// 条件版を契約に足すときの、前の版に照らした決まり（純関数）。条件版を足す受け口（POST /api/royalty/agreements/:id/terms）と、
// 条件書の予行（royalty-deal-routes.mjs）が同じ判定を使う。
// 決まり: 前の版があれば、効く月（適用開始）は前の版より後の月にし、条件を変える理由を書く。表のトリガーも前の版より後の月だけを通す（royalty.sql）。
import {monthLabel} from './royalty-model.mjs';

// terms: いまの条件版（版の番号の順）。value: normalizeTermInput の value。valid: 入力の検査が通ったか（通らなければ月の比べ方を見ない）
// 返り値: [{field, message}]（問題が無ければ []）
export function termAppendErrors(terms = [], value = {}, {valid = true} = {}) {
  const latest = terms.at(-1);
  if (!latest) return [];
  const errors = [];
  if (valid && value.effectiveFrom <= latest.effectiveFrom) errors.push({field: 'effectiveFrom', message: `適用開始は、前の版（${monthLabel(latest.effectiveFrom)}から）より後の月にしてください`});
  if (!value.reason) errors.push({field: 'reason', message: '条件を変える理由（覚書・再契約など）を入れてください'});
  return errors;
}
