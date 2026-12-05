export function ledgerReport(book, summary) {
  const budget = [
    ['案件','予算Code','業務','支払先','予算（税抜）','着地見込（税抜）','請求受領（税抜）','予算差額'],
    ...summary.orders.map(o=>[book.code,o.code,o.description,o.payee,o.allocation,o.forecast,o.invoiced,o.allocation-o.forecast]),
  ];
  // 合計は予算書の表の列に混ぜない（列の合計やフィルターに入って二重に数えられるため）。別のシートに置く
  const totals = [
    ['案件','項目','金額（円）'],
    [book.code,'承認済み現場制作費（税抜）',book.budget],
    [book.code,'現場支出の着地見込（税抜）',summary.forecast],
    [book.code,'制作委託費の管理下限額',summary.reserve],
    [book.code,'委託費に充てられる額',summary.available],
    [book.code,'残金見込',summary.remaining],
    [book.code,'支払確認済み（税込）',summary.paid],
    [book.code,'未払残（税込・判明分）',summary.unpaid],
    [book.code,'金額未確認の請求（件）',summary.unconfirmed],
  ];
  const invoices = [
    ['案件','請求ID','予算行','支払先','受領日','支払期日','請求額（税込）','支払確認済額','未払残','支払状況'],
    ...summary.invoices.map(i=>[book.code,i.id,i.orderId,i.payee,i.received,i.due,i.gross,i.gross===null?null:i.gross-i.balance,i.balance,i.status]),
  ];
  const payments = [
    ['案件','請求ID','支払先','予定日','予定・充当額（税込）','源泉徴収額','振込額','支払状況','実出金日','確認済額（充当・税込）','事務連絡の種類','メール記載額（振込額）','メール記載の支払先','照合元'],
    ...summary.disbursements.map(p=>[book.code,p.invoiceId,p.payee,p.planned,p.gross,p.withholding??null,p.transfer??null,p.status,p.confirmed?p.date:null,p.confirmed?p.gross:null,p.kind,p.reported,p.refPayee,p.evidence]),
  ];
  return [{name:'予算書',rows:budget},{name:'案件合計',rows:totals},{name:'請求リスト',rows:invoices},{name:'出金リスト',rows:payments}];
}
