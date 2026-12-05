import React,{useState} from 'react';

const yen = n => n==null?'金額未確認':n.toLocaleString('ja-JP')+'円';
const same = (a,b) => String(a).toUpperCase()===String(b).toUpperCase();
const active = invoice => invoice.status!=='完了';

export default function InvoiceInbox({summary, editable, onPayment, onEdit, renderDocument}) {
  const [filter,setFilter]=useState('対応中'), [search,setSearch]=useState(''), [selected,setSelected]=useState(null);
  const filters={'対応中':summary.invoices.filter(active),'完了':summary.invoices.filter(i=>!active(i)),'すべて':summary.invoices};
  const rows=filters[filter].filter(i=>[i.payee,i.id,i.orderId].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
  const current=rows.find(i=>same(i.id,selected))??rows[0];
  const payments=summary.disbursements.filter(p=>current && same(p.invoiceId,current.id));
  const order=summary.orders.find(o=>current && same(o.id,current.orderId));
  function paymentRow(p,i) {
    return <li className="ledger-transfer" key={p.id??i}><div><b>{yen(p.gross)}</b><span>{p.confirmed?'実出金日':'予定日'}　{(p.confirmed?p.date:p.planned)||'未定'}</span>
      {p.withholding>0 && <span>源泉徴収　{yen(p.withholding)}　／　振込　{yen(p.transfer)}</span>}
      {p.evidence && <span>事務連絡　{p.evidence}</span>}</div><div><strong>{p.status}</strong>
      {editable && !p.confirmed && p.gross!=null && <button onClick={()=>onPayment(p)}>事務メールを照合</button>}</div></li>;
  }
  return <><div className="ledger-columns"><section className="ledger-list" aria-label="請求一覧">
    <div className="ledger-filters">{Object.entries(filters).map(([key,items])=><button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{key} {items.length}</button>)}</div>
    <input type="search" aria-label="支払先・請求番号を検索" placeholder="支払先・請求番号で検索" value={search} onChange={e=>setSearch(e.target.value)}/>
    {rows.map(i=><button className="ledger-invoice" key={i.id} aria-pressed={current?.id===i.id} onClick={()=>setSelected(i.id)}>
      <b>{i.payee||'支払先未登録'}</b><strong>{i.status}</strong><span>期日　{i.due||'未定'}</span><span>{yen(i.balance)}</span></button>)}
    {!rows.length && <p>該当する請求はありません。</p>}
  </section><section className="ledger-detail" aria-label="選択した請求">
    {current ? <><small>{current.id}　／　{order?.description}</small><h3>{current.payee||'支払先未登録'}</h3>
      <dl className="ledger-totals">{[['請求額',current.gross],['支払確認済み',current.gross==null?null:current.gross-current.balance],['未払残',current.balance]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{yen(v)}</dd></div>)}</dl>
      <h4>この請求の出金内訳</h4><ul>{payments.map(paymentRow)}</ul>
      {renderDocument(current.id)}{editable && <button onClick={()=>onEdit(current.id)}>{current.gross==null?'請求金額を入力':'請求書・freee記録を編集'}</button>}</> : <p>請求を登録すると、ここで分割払いと未払残を確認できます。</p>}
  </section></div>
  {summary.disbursements.some(p=>!p.invoiceId) && <details><summary>請求書を伴わない出金</summary><ul>{summary.disbursements.filter(p=>!p.invoiceId).map(paymentRow)}</ul></details>}</>;
}
