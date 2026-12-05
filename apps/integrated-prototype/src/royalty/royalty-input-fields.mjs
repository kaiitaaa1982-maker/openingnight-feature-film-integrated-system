// ロイヤリティの受け口の本文で受け付ける欄（FR-SETL-ACCR-103）。ほかの欄は誤りにする（黙って捨てない。src/core/request-fields.mjs）。
// 受け口（royalty-routes.mjs）の readBody が、本文を読んだ直後にこの検査を通す。条件版・サイクルの中の欄もここで見る（royalty-model.mjs の normalizeTermInput・normalizeScheduleInput が読む欄）。
import {unknownFieldErrors} from '../core/request-fields.mjs';

const TERM = ['effectiveFrom', 'calcMethod', 'baseKind', 'rateBps', 'windowFeeBps', 'fixedAmountYen', 'advanceYen', 'minPaymentYen', 'channels', 'expenseCategories', 'clauseReference', 'reason'];
const SCHEDULE = ['statementsFrom', 'reason', 'phases'];
const PHASE = ['startsMonth', 'endsMonth', 'cycleKind', 'anchorMonth', 'customCloseMonths', 'firstCloseImmediate', 'reportOffsetMonths', 'reportDay', 'paymentOffsetMonths', 'paymentDay', 'note'];

// 受け口ごとの欄。キーは readBody に渡す名前
export const ROYALTY_INPUT_FIELDS = Object.freeze({
  agreement: ['workId', 'holderPartnerId', 'category', 'agreementCode', 'title', 'documentReference', 'note', 'term', 'schedule'],
  term: TERM,
  schedule: SCHEDULE,
  manualAccrual: ['agreementId', 'accrualMonth', 'amountYen', 'sourceReference', 'reason'],
  irregularEntry: ['kind', 'agreementId', 'holderPartnerId', 'accrualMonth', 'closeMonth', 'amountYen', 'reason', 'sourceReference'],
  reverse: ['reason'],
  generate: ['asOf', 'keys', 'expectedHashes', 'confirmed'],
  statementEvent: ['kind', 'occurredOn', 'amountYen', 'reference', 'note', 'eventId', 'reason'],
});

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function scheduleErrors(raw, prefix) {
  const errors = unknownFieldErrors(raw, SCHEDULE, {field: prefix});
  if (isPlainObject(raw) && Array.isArray(raw.phases)) {
    raw.phases.forEach((phase, index) => errors.push(...unknownFieldErrors(phase, PHASE, {field: [prefix, 'phases', index].filter((x) => x !== null).join('.')})));
  }
  return errors;
}

// 本文の知らない欄の誤り（{field, message, allowed} の一覧）。kind は ROYALTY_INPUT_FIELDS のキー
export function royaltyInputErrors(kind, raw) {
  if (kind === 'term') return unknownFieldErrors(raw, TERM);
  if (kind === 'schedule') return scheduleErrors(raw, null);
  const errors = unknownFieldErrors(raw, ROYALTY_INPUT_FIELDS[kind]);
  if (kind === 'agreement' && isPlainObject(raw)) {
    errors.push(...unknownFieldErrors(raw.term, TERM, {field: 'term'}), ...(raw.schedule ? scheduleErrors(raw.schedule, 'schedule') : []));
  }
  return errors;
}
