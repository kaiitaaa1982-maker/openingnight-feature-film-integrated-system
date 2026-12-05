// 現場台帳を誰がどこまで直せるか（FR-EXP-LEDGER-064〜066。brain の D-072 の 2026-12-05 の決定）。
// 読める人（管理者と、案件の財務の権限を持つ編集担当）のうち、管理者の人は台帳の全部を、財務の権限を持つ編集担当の人は
// 請求・出金・事務連絡の照合・請求書の原本だけを直せる。承認予算・管理下限・委託費・P報酬・現場予算（発注）の枠は管理者だけ。
// AI（サービストークン）と制作担当は書けない。台帳は1つの版としてまとめて保存するので、枠は前の版と比べて変わっていないかで守る

import {LEGACY_KIND,PAYMENT_COLUMNS} from './line-ledger-model.mjs';

// 枠の欄（管理者だけが直せる）。請求（invoices）・出金（payments）・原本（invoiceDocuments）はここに入れない
export const LEDGER_FRAME_FIELDS = ['code', 'budget', 'floor', 'contractFee', 'producerFee', 'orders'];
export const FRAME_FIELD_LABELS = {code: '案件コード', budget: '承認予算', floor: '管理下限', contractFee: '委託費', producerFee: '予算内の自社Pフィー', orders: '現場予算'};

// 書ける範囲。'all'（全部）・'claims'（請求・出金・照合・原本）・null（書けない）。
// 読めるかどうか（案件の財務の権限）は呼ぶ側が先に確かめる（readMoneyAccess）
export function ledgerWriteScope({role, ai = false} = {}) {
  if (ai) return null;
  if (role === 'admin') return 'all';
  if (role === 'editor') return 'claims';
  return null;
}

// 前の版から枠の欄が変わったか。変わった欄の名前の一覧（並びは LEDGER_FRAME_FIELDS の順）。
// 前の版が無ければ、台帳を始めること自体が枠を決めることなので、全部の欄を返す
export function frameChanges(previous, next) {
  if (!previous) return [...LEDGER_FRAME_FIELDS];
  return LEDGER_FRAME_FIELDS.filter((key) => JSON.stringify(previous[key] ?? null) !== JSON.stringify(next?.[key] ?? null));
}

// 'claims' の人が保存してよいか。よければ null、だめなら利用者に見せる1文
export function claimsEditProblem(previous, next) {
  if (!previous) return '台帳を始める（予算を登録する）のは管理者です';
  const changed = frameChanges(previous, next);
  if (changed.length) return `${changed.map((key) => FRAME_FIELD_LABELS[key]).join('・')}は管理者が直します。請求・出金・事務連絡の照合だけを直して保存してください`;
  if (newLegacyPayments(previous, next).length) return '既存実績の出金は管理者が入れます。事務連絡と照合する出金として直して保存してください';
  return null;
}

// 既存実績（事務連絡の照合なしで支払確認済みに数える出金。FR-EXP-LEDGER-023）のうち、前の版に同じ中身で無い行。
// 足した行・額などを直した行・種類を既存実績に変えた行がここに入る。除いた行は入らない（確認済みが減る側なので止めない）
export function newLegacyPayments(previous, next) {
  const before = new Set((previous?.payments ?? []).filter(isLegacy).map(rowKey));
  return (next?.payments ?? []).filter((row) => isLegacy(row) && !before.has(rowKey(row)));
}
// 源泉の欄を足す前の11列の版は、画面が12列にそろえて保存する（editableLedger）。そろえた分は直したと数えない
const rowKey = (row) => JSON.stringify(row.length === PAYMENT_COLUMNS - 1 ? [...row, null] : row);
const isLegacy = (row) => Array.isArray(row) && row[10] === LEGACY_KIND;
