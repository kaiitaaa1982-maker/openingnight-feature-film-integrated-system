// ロイヤリティの条件版の下書きの欄（2回の読みで比べる欄・人が必ず値を入れる欄・承認の本文の欄）。純関数の model（royalty-term-draft-model.mjs）と
// 承認の画面の論理（royalty-term-draft-view-model.mjs）が同じ一覧を読む。zod を読まない（画面の束に入れないため）
// 根拠の条項の欄（条件書の欄ではないが、2回の読みの値ごとの条項とページから作るので比べる）
export const CLAUSE_FIELD = 'clauseReference';
// 下書きの欄: 条件書の欄（unread に書ける欄と同じ並び）と根拠の条項。kind は値の読み方、input は normalizeTermInput の欄、empty は書いていないときの値
export const DRAFT_FIELDS = Object.freeze({
  effectiveFrom: {input: 'effectiveFrom', kind: 'month', empty: null},
  'terms.calcMethod': {input: 'calcMethod', kind: 'calcMethod', empty: null},
  'terms.baseKind': {input: 'baseKind', kind: 'baseKind', empty: null},
  'terms.rate': {input: 'rateBps', kind: 'rate', empty: null},
  'terms.windowFeeRate': {input: 'windowFeeBps', kind: 'rate', empty: null},
  'terms.fixedAmount': {input: 'fixedAmountYen', kind: 'yen', empty: null},
  'terms.advance': {input: 'advanceYen', kind: 'yen', empty: 0},
  'terms.minPayment': {input: 'minPaymentYen', kind: 'yen', empty: null},
  'terms.channels': {input: 'channels', kind: 'channels', empty: []},
  'terms.expenseCategories': {input: 'expenseCategories', kind: 'categories', empty: []},
  [CLAUSE_FIELD]: {input: 'clauseReference', kind: 'clause', empty: null},
});
// 必ず人が値を入れる欄（null で「書かない」にできない）。承認の画面も「なし」を出さない
export const NOT_NULLABLE_FIELDS = Object.freeze(['effectiveFrom', 'terms.calcMethod', CLAUSE_FIELD]);

// 承認の本文の欄（承認の画面の予行も同じ形。画面が送る本文はこの欄だけでできる）
export const APPROVE_FIELDS = Object.freeze(['values', 'reason', 'unsupportedHandled']);
