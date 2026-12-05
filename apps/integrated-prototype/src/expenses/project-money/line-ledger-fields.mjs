// 現場台帳と請求書原本の受け口が受け付ける本文の欄（docs/rules/architecture.md「受け口の本文の知らない欄」）。
// 知らない欄は黙って捨てず、400 で欄の名前と受け付ける欄を返す。台帳は本文をそのまま版として保存するので、
// 打ち間違いの欄が入ったまま残らないようにする。画面が送る本文（LineLedger.jsx・InvoiceDocument.jsx）はこの欄だけでできている
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const LEDGER_SAVE_FIELDS = ['previousVersion', 'ledger'];
export const LEDGER_FIELDS = ['code', 'budget', 'floor', 'contractFee', 'producerFee', 'orders', 'invoices', 'payments', 'invoiceDocuments'];
export const INVOICE_DOCUMENT_FIELDS = ['invoiceId', 'name', 'hash', 'freee', 'ref'];
export const INVOICE_UPLOAD_FIELDS = ['name', 'base64'];

// 台帳の保存の本文の、知らない欄の誤り。台帳（ledger）の欄と、請求書原本・freee 記録の1件ごとの欄も見る
export function ledgerSaveInputErrors(sent) {
  const ledger = sent?.ledger;
  const documents = Array.isArray(ledger?.invoiceDocuments) ? ledger.invoiceDocuments : [];
  return [
    ...unknownFieldErrors(sent, LEDGER_SAVE_FIELDS),
    ...unknownFieldErrors(ledger, LEDGER_FIELDS, {field: 'ledger'}),
    ...documents.flatMap((doc, index) => unknownFieldErrors(doc, INVOICE_DOCUMENT_FIELDS, {field: `ledger.invoiceDocuments.${index}`})),
  ];
}

// 請求書原本の登録の本文の、知らない欄の誤り
export const invoiceUploadInputErrors = (sent) => unknownFieldErrors(sent, INVOICE_UPLOAD_FIELDS);

// 誤りの一覧 → 利用者に見せる1文（先頭の欄の名前を付ける）
export const unknownFieldMessage = (errors) => `${errors[0].field}: ${errors[0].message}`;
