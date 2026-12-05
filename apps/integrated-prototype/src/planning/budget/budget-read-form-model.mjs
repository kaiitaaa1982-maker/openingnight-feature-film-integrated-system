// 読み取りの定義の版を足す画面の決まり（純関数。要件 FR-PLAN-BUDGET-045。会社ルートの plans/2026-11-12-ingest-definitions.md の手順5）。
// 「語を当てる」の段で人が選んだ語（区分の行き先つき）を、元の版の定義の区分の語（categories）に足した新しい定義を作る。
// 足すだけで、元の定義は変えない。正規表現は作らない（決定1）。区分の語を持つ読み方（Code・Detail・Description の形）だけで使える。
import {CATEGORY_TARGETS} from './budget-read-model.mjs';

export const canAddCategoryWords = (definition) => Array.isArray(definition?.categories);

// 行の名前から、足す語の案を作る（最初の空白までの語。人が直す）
export function suggestWord(name) {
  return String(name ?? '').normalize('NFKC').trim().split(/\s+/)[0] ?? '';
}

// additions は [{to, word}]。同じ行き先の最初の規則に語を足す（並び＝当てる順は変えない）。行き先の規則が無ければ最後に足す。
// 既にある語・空の語は足さない。誤りは errors に返す
export function addCategoryWords(definition, additions = []) {
  if (!canAddCategoryWords(definition)) return {ok: false, errors: ['この読み方の定義には区分の語がありません（定義の JSON を直してください）']};
  const errors = [];
  const categories = definition.categories.map((rule) => ({...rule, ...(Array.isArray(rule.words) ? {words: [...rule.words]} : {})}));
  let added = 0;
  additions.forEach(({to, word}, i) => {
    const text = String(word ?? '').trim();
    if (!text) return;
    if (!CATEGORY_TARGETS.includes(to)) { errors.push(`${i + 1}行目: 区分を選んでください`); return; }
    const rule = categories.find((r) => r.to === to && Array.isArray(r.words));
    if (rule) {
      if (rule.words.includes(text)) return;
      rule.words.push(text);
    } else categories.push({to, words: [text]});
    added += 1;
  });
  if (errors.length) return {ok: false, errors};
  if (!added) return {ok: false, errors: ['足す語がありません']};
  return {ok: true, definition: {...definition, categories}, added};
}
