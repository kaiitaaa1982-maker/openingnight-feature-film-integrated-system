import {isCalendarDate} from '../production-cost/production-cost-model.mjs';

import {validateDocuments} from './invoice-document.mjs';
import {floorRateBps,reserveYen} from './money-line-ledger.mjs';

const present = value => value != null && value !== '';
const idKey = value => String(value ?? '').trim().toUpperCase();
const maxYen = 1_000_000_000_000;
function yen(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maxYen) throw Error(label + 'を円単位で確認してください');
  return value;
}

export function ledgerFromSheets(sheets) {
  function sheet(name) {
    const found = sheets.find(s => s.name === name);
    if (!found) throw Error(name + 'シートがありません');
    return found.rows;
  }
  // 空のセル（空文字）は値なしとして読み、ID の欄（ids の列）は数のセルでも文字にそろえる（画面の選択と保存の照合が文字で比べるため）
  const cell = value => value === '' || value === undefined ? null : value;
  function inputs(name, columns, limit, ids) {
    const selected = sheet(name).slice(1).map(row => columns.map((c, i) => {
      const value = cell(row[c]);
      return ids.includes(i) && typeof value === 'number' ? String(value) : value;
    }));
    if (selected.slice(limit).some(row => row.some(present))) throw Error(name + 'の入力行数が上限を超えています');
    return selected.filter(row => row.some(present));
  }
  const summary = sheet('案件サマリー');
  if (summary[0]?.[0] !== '案件コード（基幹と同じ表記）') throw Error('共有用の制作費管理Excelを選んでください');
  return {code: String(cell(summary[0][1]) ?? ''), budget: cell(summary[1]?.[1]), floor: cell(summary[2]?.[1]),
    contractFee: cell(summary[24]?.[1]), producerFee: cell(summary[25]?.[1]),
    orders: inputs('現場予算',[0,1,2,3,4,5],200,[0,1]), invoices: inputs('請求',[0,1,2,3,4,5,9],500,[0,1]),
    // 共有用 Excel の出金は、事務連絡の照合を持たない実績。形の長さで見分けず、種類の欄に「既存実績」と明示する
    payments: inputs('出金',[0,1,2,3,4,5,8],500,[0,1,2]).map(([id,order,invoice,date,amount,evidence,tax]) => [id,order,invoice,date,amount,evidence,tax,null,null,null,LEGACY_KIND,null])};
}

// 共有用の制作費管理 Excel（読んだシート）から、台帳の最初の版にする前の確かめ。保存の前の確かめ（summarizeLedger）と同じ理由で断り、件数と額を返す
export function ledgerImport(sheets, projectCode, today) {
  const book = ledgerFromSheets(sheets);
  if (book.code !== projectCode) throw Error('Excel の案件コード「' + book.code + '」が、この案件「' + projectCode + '」と違います');
  const summary = summarizeLedger(book, projectCode, today);
  return {book, summary, counts: {orders: book.orders.length, invoices: book.invoices.length, payments: book.payments.length}};
}

// 日本時間の今日（YYYY-MM-DD）。受け口と画面が同じ式を使う。時計は引数で受け取る
export const jstToday = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);

// 出金の行: [出金ID,予算行,請求ID,実出金日,税抜額,確認メールの件名・リンク,税額,予定日,事務連絡の金額（振込額）,事務連絡の支払先,事務連絡の種類,源泉徴収額]。
// 源泉徴収額の欄を足す前に保存した版は11列（源泉は0）。画面で編集するときに12列にそろえる
export const PAYMENT_COLUMNS = 12;
export const LEGACY_KIND = '既存実績';
export function editableLedger(book) {
  return {...book, payments: (book.payments ?? []).map(row => Array.isArray(row) && row.length === PAYMENT_COLUMNS - 1 ? [...row, null] : row)};
}

// 行を除いた台帳。請求を除くときは、その請求に結んだ原本・freee の記録も除く（残すと請求が無い記録として保存を断られる）。
// 原本そのものは置き場に残り、前の版からたどれる
export function withoutRow(book, key, index) {
  const removed = book[key]?.[index];
  const next = {...book, [key]: book[key].filter((_, n) => n !== index)};
  if (key === 'invoices' && removed && book.invoiceDocuments) next.invoiceDocuments = book.invoiceDocuments.filter(doc => doc.invoiceId !== removed[0]);
  return next;
}

export function summarizeLedger(book, projectCode, today) {
  if (!book || book.code !== projectCode) throw Error('案件コードが一致しません');
  yen(book.budget,'承認予算',1);
  yen(book.producerFee,'自社Pフィー');
  if (book.contractFee !== null) yen(book.contractFee,'契約委託費');
  const floorBps = floorRateBps(book.floor);
  function records(rows, length, limit, label) {
    if (!Array.isArray(rows) || rows.length > limit) throw Error(label + 'の行数を確認してください');
    const ids = new Set();
    for (const row of rows) {
      if (!Array.isArray(row) || !(Array.isArray(length) ? length : [length]).includes(row.length) || row.some(v => v !== null && typeof v !== 'number' && (typeof v !== 'string' || v.length > 2000))) throw Error(label + 'の形式を確認してください');
      const key = idKey(row[0]);
      if (!key || /[~*?]/.test(key) || ids.has(key)) throw Error(label + 'のIDが空欄・重複または不正です');
      ids.add(key);
    }
    return rows;
  }
  validateDocuments(book);
  const orders = new Map(), invoices = new Map();
  for (const [id,code,description,payee,allocation,estimate] of records(book.orders,6,200,'現場予算')) {
    if (!present(description)) throw Error(id + 'の費目・業務が空欄です');
    yen(allocation,'予算配分');
    orders.set(idKey(id),{id,code,description,payee,allocation,estimate:estimate == null ? allocation : yen(estimate,'最新見込額'), invoiced:0,paid:0,direct:0});
  }
  let unpaid = 0, paid = 0, forecast = 0;
  for (const [id,orderId,received,due,amount,,tax] of records(book.invoices,7,500,'請求')) {
    const order = orders.get(idKey(orderId));
    if (!order || !isCalendarDate(received) || (present(due) && !isCalendarDate(due))) throw Error(id + 'の管理No・受領日・支払期日を確認してください');
    if (present(amount)) order.invoiced += yen(amount,'請求額',1);
    if (present(tax)) yen(tax,'請求税額');
    const gross = present(amount) && present(tax) ? amount + tax : null;
    invoices.set(idKey(id),{id,order,received,due,gross,net:gross===null?null:amount,tax:gross===null?null:tax,balance:gross,allocated:0,allocatedNet:0,allocatedTax:0});
    unpaid += gross ?? 0;
  }
  const disbursements = [];
  for (const row of records(book.payments,[PAYMENT_COLUMNS - 1,PAYMENT_COLUMNS],500,'出金')) {
    const [id,orderId,invoiceId,date,amount,evidence,tax,planned,reported,refPayee,kind,withheld] = row;
    const order = orders.get(idKey(orderId));
    const legacy = kind === LEGACY_KIND;
    const invoice = invoices.get(idKey(invoiceId));
    if (!order || (present(invoiceId) && invoice?.order !== order)) throw Error(id + 'の予算行・請求IDを確認してください');
    if (!legacy && !isCalendarDate(planned)) throw Error(id + 'の出金予定日を入力してください');
    if ((legacy || present(date)) && (!isCalendarDate(date) || date > today)) throw Error(id + 'の実出金日を確認してください');
    const gross = yen(amount,'支払額',1) + yen(tax,'支払税額');
    // 源泉徴収額は人が入力する値（推測で埋めない）。請求への充当は税込のまま数え、振込額は源泉を引いた額
    const withholding = present(withheld) ? yen(withheld,'源泉徴収額') : 0;
    if (withholding >= gross) throw Error(id + 'の源泉徴収額が支払額以上です');
    const transfer = gross - withholding;
    if (present(reported)) yen(reported,'事務連絡の金額',1);
    if (invoice) {
      if (invoice.gross === null) throw Error(id + 'の請求金額を確認してください');
      invoice.allocated += gross;
      invoice.allocatedNet += amount;
      invoice.allocatedTax += tax;
      if (invoice.allocated > invoice.gross) throw Error(id + 'を含む出金予定の合計が請求額を超えています');
      // 着地見込と取り分は税抜で数える。税込の合計だけを見ると、税0のまま税抜欄へ税込の額を入れた出金が通り、見込が税の分だけ増える
      if (invoice.allocatedNet > invoice.net || invoice.allocatedTax > invoice.tax) throw Error(id + 'を含む出金予定の税抜額・税額が、請求の税抜額・税額を超えています');
    }
    let status = '予定';
    if (legacy) status = '完了（既存実績）';
    else if (kind === '支払済の連絡') {
      status = '照合待ち';
      if (present(reported) && reported !== transfer || present(refPayee) && idKey(refPayee) !== idKey(order.payee)) status = '要照合';
      else if (date && reported === transfer && present(refPayee) && String(evidence ?? '').trim()) status = '完了';
    } else if (present(kind) && kind !== '支払予定の連絡') throw Error('事務連絡の種類を確認してください');
    const confirmed = legacy || status === '完了';
    disbursements.push({id,invoiceId,orderId,payee:order.payee,planned:planned ?? null,gross,withholding,transfer,date,evidence,reported,refPayee,kind,status,confirmed});
    // 請求のない直接出金は、予定のうちから着地見込に入れる（確認を待つと、委託費に充てられる額が実際より多く出る）
    if (!invoice) order.direct += amount;
    if (!confirmed) continue;
    paid += gross;
    order.paid += amount;
    if (invoice) {
      invoice.balance -= gross;
      unpaid -= gross;
    }
  }
  for (const invoice of invoices.values()) {
    if (invoice.gross === null || invoice.allocated < invoice.gross) disbursements.push({invoiceId:invoice.id,orderId:invoice.order.id,payee:invoice.order.payee,
      planned:invoice.due,gross:invoice.gross===null?null:invoice.gross-invoice.allocated,status:invoice.gross===null?'金額未確認':'予定',confirmed:false});
  }
  for (const order of orders.values()) {
    order.forecast = Math.max(order.estimate,order.invoiced + order.direct,order.paid);
    forecast += order.forecast;
  }
  const available = book.budget - book.producerFee - forecast;
  const unconfirmed = [...invoices.values()].filter(invoice => invoice.gross === null).length;
  return {disbursements,orders:[...orders.values()], forecast,paid,unpaid,unconfirmed,available,reserve:reserveYen(book.budget,floorBps),
    remaining:book.contractFee === null ? null : available - book.contractFee,
    invoices:[...invoices.values()].map(({id,order,received,due,gross,balance}) => ({id,orderId:order.id,payee:order.payee,received,due,gross,balance,
      status:gross===null?'金額未確認':balance===0?'完了':balance===gross?'未払い':'一部支払'}))};
}
