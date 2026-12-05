import {isCalendarDate} from '../production-cost/production-cost-model.mjs';

const date = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/;
const labels = [
  ['net', /^(?:税抜(?:金額|合計|額)|小計)/], ['tax', /^(?:消費税額|消費税|税額)/],
  ['gross', /^(?:ご?請求金額|税込合計|合計金額)/], ['due', /^(?:お?支払期限|振込期限|支払期日)/],
  ['issued', /^発行日/], ['number', /^(?:請求書番号|請求番号)/], ['issuer', /^(?:発行者|発行元)/],
];
// python/invoice_scan.py の EXTRACTOR_VERSION と同じ値（test/invoice-scan.test.mjs が照らす）。読み取りの結果を変える直しをしたら上げる。
// 保管する読み取りのキーに入るので、上げると古い結果は使われず、原本を選び直すと読み直される
export const INVOICE_EXTRACTOR_VERSION = 'invoice-pages-2';
export const invoiceScanKey = version => `scan-${version}.json`;

// ファイルのせいで読み取れないときの種類（python/invoice_scan.py の InvoiceReadError.code）と、利用者に返す文。
// ここに無い種類・種類の付かない失敗は環境の故障として扱い、利用者向けの文にせず app.onError へ渡す
const READ_FAILURES = {
  page_count: '請求書は1〜15ページまで読み取れます。ページを分けるか、金額などを手で入力してください。',
  image_too_large: '画像が大きすぎて読み取れません。解像度を下げて撮り直すか、金額などを手で入力してください。',
  unreadable: 'ファイルを開けず、読み取れませんでした。壊れていないか確かめるか、金額などを手で入力してください。',
  encrypted: 'パスワード付きのPDFは読み取れません。パスワードを外したPDFを選ぶか、金額などを手で入力してください。',
  timeout: '読み取りが時間内に終わりませんでした。ページの少ない原本なら読み取れることがあります。金額などは手で入力してください。',
};
export const invoiceReadFailure = error => {
  const message = READ_FAILURES[error?.name === 'DocumentReadError' ? error.code : undefined];
  return message ? {code: error.code, message} : null;
};

// 抽出器の応答を、保管する形（版とページごとの文だけ）にする。項目（fields）は保管せず、読むたびに structureInvoice で導く
export function invoicePages(result) {
  const {pages,extractorVersion} = result ?? {};
  if (extractorVersion !== INVOICE_EXTRACTOR_VERSION) throw new Error('請求書の読み取りの版が想定と違います。配備の途中か、Container と Worker の版が揃っていません');
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 15
    || pages.some((p, i) => !p || p.page !== i + 1 || !['text','ocr'].includes(p.method) || typeof p.text !== 'string')) throw new Error('請求書の読み取り結果の形式が不正です');
  return {extractorVersion, pages: pages.map(({page,method,text}) => ({page,method,text}))};
}

export function structureInvoice({pages,extractorVersion}) {
  const fields = {};
  for (const {page,text} of pages) for (const source of text.split(/\r?\n/)) {
    const line = source.normalize('NFKC').trim();
    for (const [key,label] of labels) {
      if (!label.test(line)) continue;
      let value = line.replace(label,'').replace(/^\s*:?\s*/,'').trim();
      if (['net','tax','gross'].includes(key)) {
        if (!/^[¥￥]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*円?$/.test(value)) continue;
        value = Number(value.replace(/[^\d]/g,''));
        if (!Number.isSafeInteger(value)) continue;
      } else if (key==='due' || key==='issued') {
        const parts=date.exec(value);
        if (!parts) continue;
        value=[parts[1],parts[2].padStart(2,'0'),parts[3].padStart(2,'0')].join('-');
        if (!isCalendarDate(value)) continue;
      } else if (!value || value.length>200) continue;
      (fields[key] ??= []).push({value,page,source});
    }
  }
  return {extractorVersion,pages,fields};
}

export const validHash = hash => typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash);
export function validateDocuments(book) {
  const docs=book.invoiceDocuments ?? [];
  if (!Array.isArray(docs) || docs.length>500) throw Error('請求書の件数を確認してください');
  if (!Array.isArray(book.invoices)) throw Error('請求の形式を確認してください');
  const seen=new Set(), hashes=new Set();
  for (const doc of docs) {
    if (!doc || !book.invoices.some(r=>r[0]===doc.invoiceId) || seen.has(doc.invoiceId)) throw Error('原本・freee記録と請求IDの対応を確認してください');
    seen.add(doc.invoiceId);
    if (doc.hash && (!validHash(doc.hash) || !doc.name || typeof doc.name!=='string' || doc.name.length>255)) throw Error('原本の情報を確認してください');
    // 同じ原本を2つの請求に結ぶと、同じ請求書を二重に数える（経費の原本の二重の紐付けも断る）
    if (doc.hash) {
      if (hashes.has(doc.hash)) throw Error('同じ原本を複数の請求に結べません。請求ごとに別の原本を選んでください');
      hashes.add(doc.hash);
    }
    if (doc.freee && !['未確認','登録済み'].includes(doc.freee) || doc.ref && (typeof doc.ref!=='string'||doc.ref.length>200)) throw Error('freeeの記録を確認してください');
  }
}
