// ロイヤリティの条件書（言語 royalty-deal/1）の欄の名前と日本語の名前。zod を読まない（承認の画面〈RoyaltyTermDraftsPage.jsx〉の束に zod を入れないため）。
// 言語の定義（royalty-deal-language.mjs）がここから読んで同じ名前で export する
// unread に書ける欄の名前と、その日本語の名前（根拠の条項・人が見る文にも使う）。並びは条件書の欄の並び
export const ROYALTY_DEAL_FIELDS = Object.freeze({
  effectiveFrom: '効く月',
  'terms.calcMethod': '計算の方法',
  'terms.baseKind': '基礎',
  'terms.rate': '料率',
  'terms.windowFeeRate': '窓口手数料率',
  'terms.fixedAmount': '毎月の定額',
  'terms.advance': '前払金',
  'terms.minPayment': '支払の下限',
  'terms.channels': '対象の流通',
  'terms.expenseCategories': '控除する経費の費目',
});
