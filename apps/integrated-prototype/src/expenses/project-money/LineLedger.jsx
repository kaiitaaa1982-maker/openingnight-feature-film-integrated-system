import React,{useEffect,useState} from 'react';
import {downloadXlsx,decodeXlsx} from '../../xlsx.mjs';
import {summarizeLedger,editableLedger,withoutRow,jstToday,ledgerImport,LEGACY_KIND} from './line-ledger-model.mjs';
import InvoiceDocument from './InvoiceDocument.jsx';
import InvoiceInbox from './InvoiceInbox.jsx';
import './line-ledger.css';
import {ledgerReport} from './line-ledger-report.mjs';
import {floorRateToPercent,percentTextToFloorRate} from './money-line-ledger.mjs';

const yen = value => value == null ? '未確認' : value.toLocaleString('ja-JP')+'円';
const groups = [
  ['orders','現場予算',['管理No','予算Code','業務','支払先','予算配分','最新見込額'],[4,5],[]],
  ['invoices','請求',['請求ID','管理No','受領日','支払期日','税抜額','証憑の保存先','税額'],[4,6],[2,3]],
  ['payments','出金・事務連絡',['出金ID','予算行','請求ID','事務確認の実出金日','税抜額','確認メールの件名・リンク','税額','予定日','事務連絡の金額（振込額）','事務連絡の支払先','事務連絡の種類','源泉徴収額'],[4,6,8,11],[3,7]],
];

export default function LineLedger({request,project}) {
  const path = '/expenses/projects/'+project.id+'/line-ledger';
  const [saved,setSaved] = useState(null), [draft,setDraft] = useState(null);
  const [message,setMessage] = useState(''),[busy,setBusy] = useState(false),[imported,setImported] = useState(null);
  useEffect(() => {
    let active = true;
    request(path).then(value => {if (active) setSaved(value);}).catch(e => {if (active) setMessage(e.message);});
    return () => {active=false;};
  },[path,request]);
  const book = draft ?? saved?.ledger;
  // 照合の「今日」はサーバーの日本時間（この PC の時計が遅れていても、保存済みの今日の出金を開けるように）
  const today = saved?.today ?? jstToday();
  let summary,problem;
  if (book) try { summary=summarizeLedger(book,project.code,today); } catch (e) { problem=e.message; }
  function editGroup(key,index,column,value) {
    const rows=draft[key].map((row,i)=>i===index ? row.map((old,j)=>j===column ? value : old) : row);
    setDraft({...draft,[key]:rows});
  }
  function nextId(key,prefix) {
    let i=1;
    while (draft[key].some(r=>String(r[0]).toUpperCase()===prefix+i)) i++;
    return prefix+i;
  }
  function addRow(key,length) {
    const row = Array(length).fill(null);
    row[0]=nextId(key,{orders:'B',invoices:'R',payments:'P'}[key]);
    setDraft({...draft,[key]:[...draft[key],row]});
  }
  function inputCell(key,row,i,j,label,numbers,dates) {
    const value=row[j]??'';
    const name={ 'aria-label':label, value };
    const select=(choices,change)=><select {...name} onChange={e=>change(e.target.value||null)}>
      <option value="">選択</option>{choices.map(([id,title])=><option key={id} value={id}>{title}</option>)}</select>;
    if (j===1 && key!=='orders') return select(draft.orders.map(r=>[r[0],r[0]+' '+(r[2]??'')+' '+(r[3]??'')]),v=>editGroup(key,i,j,v));
    if (key==='payments' && j===2) return select(draft.invoices.map(r=>[r[0],r[0]+' '+(draft.orders.find(o=>o[0]===r[1])?.[3]??'')]),v=>{
      const invoice=draft.invoices.find(r=>r[0]===v);
      const updated=[...row]; updated[2]=v;
      if (invoice) {
        updated[1]=invoice[1];
        if (row.length>=11) {
          updated[7]=invoice[3];
          const allocated=draft.payments.filter((r,n)=>n!==i && r[2]===v);
          updated[4]=invoice[4]-allocated.reduce((a,r)=>a+(r[4]??0),0);
          updated[6]=invoice[6]-allocated.reduce((a,r)=>a+(r[6]??0),0);
        }
      }
      setDraft({...draft,payments:draft.payments.map((r,n)=>n===i?updated:r)});
    });
    if (key==='payments' && j===10) return select([...(row[10]===LEGACY_KIND?[LEGACY_KIND]:[]),'支払予定の連絡','支払済の連絡'].map(v=>[v,v]),v=>editGroup(key,i,j,v));
    return <input {...name} type={numbers.includes(j)?'number':dates.includes(j)?'date':'text'}
      onChange={e=>editGroup(key,i,j,e.target.value===''?null:numbers.includes(j)?Number(e.target.value):e.target.value)}/>;
  }
  const [selectedPayment,setSelectedPayment]=useState(null);
  const [invoiceIndex,setInvoiceIndex]=useState(null);
  function openPayment(payment) {
    const next=editableLedger(structuredClone(book));
    let row=next.payments.find(r=>r[0]===payment.id);
    if (!row) {
      const invoice=next.invoices.find(r=>String(r[0]).toUpperCase()===String(payment.invoiceId).toUpperCase());
      const previous=next.payments.filter(r=>String(r[2]).toUpperCase()===String(invoice[0]).toUpperCase());
      let id=1;
      while (next.payments.some(r=>String(r[0]).toUpperCase()==='P'+id)) id++;
      row=['P'+id,invoice[1],invoice[0],null,invoice[4]-previous.reduce((sum,r)=>sum+r[4],0),
        null,invoice[6]-previous.reduce((sum,r)=>sum+r[6],0),payment.planned,null,null,null,null];
      next.payments.push(row);
    }
    setDraft(next);setSelectedPayment(row[0]);
  }
  const selectedIndex=draft?.payments.findIndex(r=>r[0]===selectedPayment) ?? -1;
  async function save() {
    setBusy(true);
    try {
      const {version}=await request(path,{method:'POST',body:{previousVersion:saved.version,ledger:draft}});
      setSaved({...saved,ledger:draft,version});setDraft(null);setImported(null);setSelectedPayment(null);setInvoiceIndex(null);setMessage('保存しました。');
    } catch(e) {setMessage(e.message);} finally {setBusy(false);}
  }
  function startEdit() {
    setMessage('');
    setDraft(editableLedger(structuredClone(saved.ledger ?? {code:project.code,budget:null,floor:0.1,producerFee:null,contractFee:null,orders:[],invoices:[],payments:[]})));
  }
  // 台帳がまだ無い案件だけ、共有用の制作費管理 Excel を最初の版の下書きにする（既にある台帳を上書きすると事務連絡の照合・源泉の欄が落ちるため）
  async function importExcel(file) {
    setMessage('');setImported(null);
    if (!file) return;
    try {
      const {book:next,counts}=ledgerImport(decodeXlsx(new Uint8Array(await file.arrayBuffer()),{formulas:'cached'}),project.code,today);
      setDraft(editableLedger(next));setImported({name:file.name,...counts});
    } catch(e) {setMessage('Excel を読めませんでした: '+e.message);}
  }
  function editInvoice(id) {
    const next=editableLedger(structuredClone(saved.ledger));
    let index=next.invoices.findIndex(row=>row[0]===id);
    if (index<0) {
      let n=1;
      while(next.invoices.some(row=>String(row[0]).toUpperCase()==='R'+n)) n++;
      index=next.invoices.length;
      next.invoices.push(['R'+n,null,today,null,null,null,null]);
    }
    setDraft(next);setInvoiceIndex(index);setMessage('');
  }
  const documentPath='/expenses/projects/'+project.id+'/invoice-documents';
  function documentPanel(id,editing=false) {
    const doc=book.invoiceDocuments?.find(d=>d.invoiceId===id);
    const options=editing?{setBusy,onApply:(col,value)=>editGroup('invoices',invoiceIndex,col,value),
      onChange:patch=>setDraft(prev=>{
        const docs=prev.invoiceDocuments ?? [], existing=docs.find(d=>d.invoiceId===id);
        return {...prev,invoiceDocuments:[...docs.filter(d=>d.invoiceId!==id),{...existing,invoiceId:id,...patch}]};
      })}:{};
    return <InvoiceDocument key={id} path={documentPath} request={request} doc={doc} {...options}/>;
  }
  const quick=selectedIndex>=0;
  const selectedRow=quick?draft.payments[selectedIndex]:null;
  const checking=quick && selectedRow[10]==='支払済の連絡';
  const result=quick && summary?.disbursements.find(p=>p.id===selectedPayment);
  return <section className="ledger-work"><header className="ledger-head"><div><small>{project.title}　／　{project.code}</small><h2>請求・支払確認</h2></div>
    {!draft && <div>{saved?.editable && book?.orders.length>0 && <button onClick={()=>editInvoice(null)}>請求書を登録</button>}{saved?.editScope==='all' && <button onClick={startEdit}>{book?'予算・請求を編集':'予算を登録'}</button>}
    {saved?.editScope==='all' && !book && <label className="ledger-import">共有用 Excel から始める<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e=>{importExcel(e.target.files?.[0]);e.target.value='';}}/></label>}
    {book && summary && <button onClick={()=>downloadXlsx(project.code+'_制作費帳票_v'+saved.version,ledgerReport(book,summary))}>Excel帳票を出力</button>}</div>}</header>
    {message && <p role="status">{message}</p>}{!saved && !message && <p>読込中…</p>}
    {saved?.editScope==='claims' && !book && <p>台帳はまだありません。予算の登録は管理者が行います。</p>}
    {problem && <p role="alert">{problem}</p>}
    {draft && imported && <p role="status">「{imported.name}」から 現場予算 {imported.orders}件・請求 {imported.invoices}件・出金 {imported.payments}件 を読みました。出金は既存実績として入ります。内容を確かめて保存してください。</p>}
    {!draft && summary && <><dl className="ledger-totals ledger-overview">{[['承認予算（税抜）',book.budget],['支払確認済み（税込）',summary.paid],['未払残（税込・判明分）',summary.unpaid]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{yen(v)}</dd></div>)}</dl>
      {summary.unconfirmed>0 && <p role="status">金額未確認の請求 {summary.unconfirmed}件は、未払残に入っていません。</p>}
      <InvoiceInbox summary={summary} editable={saved.editable} onPayment={openPayment} onEdit={editInvoice} renderDocument={id=>documentPanel(id)}/>
      <details><summary>制作費の着地見込・委託費</summary><p>現場支出 {yen(summary.forecast)}　委託費に充てられる額 {yen(summary.available)}　管理下限 {yen(summary.reserve)}　残金見込 {yen(summary.remaining)}</p></details></>}
    {quick && <fieldset className="ledger-review" disabled={busy}><legend>事務メールを照合</legend>
      <h3>{draft.orders.find(o=>String(o[0]).toUpperCase()===String(selectedRow[1]).toUpperCase())?.[3]}　{yen(selectedRow[4]+selectedRow[6])}</h3>
      <p>請求 {selectedRow[2]||'なし'}　／　出金予定日 {selectedRow[7]||'未定'}　／　{selectedRow[11]>0?'振込予定額（源泉を引いた額） '+yen(result?.transfer):'源泉徴収なし（引かれた場合は源泉徴収額を入れる）'}</p>
      <label>メールの内容{inputCell('payments',selectedRow,selectedIndex,10,'事務連絡の種類',[],[])}</label>
      <label>確認メールの件名・リンク{inputCell('payments',selectedRow,selectedIndex,5,'確認メールの件名・リンク',[],[])}</label>
      {checking && <div className="ledger-fields">{[3,9,8,11].map(j=><label key={j}>{groups[2][2][j]}{inputCell('payments',selectedRow,selectedIndex,j,groups[2][2][j],[8,11],[3])}</label>)}</div>}
      <details><summary>分割額・予定日を変更</summary><div className="ledger-fields">{[4,6,7].map(j=><label key={j}>{groups[2][2][j]}{inputCell('payments',selectedRow,selectedIndex,j,groups[2][2][j],[4,6],[7])}</label>)}</div></details>
      <p role="status">{result?.confirmed?'照合一致。保存すると支払確認済みに反映します。':result?.status==='要照合'?'要照合。支払先または金額が予定と異なります。':'支払確認待ち'}</p>
    </fieldset>}
    {draft && invoiceIndex!==null && <fieldset className="ledger-review" disabled={busy}><legend>請求書の登録・編集</legend>
      {documentPanel(draft.invoices[invoiceIndex][0],true)}
      <div className="ledger-fields">{[1,2,3,4,6,5].map(j=><label key={j}>{j===1?'費目・発注先':groups[1][2][j]}{inputCell('invoices',draft.invoices[invoiceIndex],invoiceIndex,j,groups[1][2][j],[4,6],[2,3])}</label>)}</div>
    </fieldset>}
    {draft && !quick && invoiceIndex===null && <><fieldset disabled={busy}><legend>制作費条件</legend><div className="ledger-fields">{[['budget','承認予算'],['floor','管理下限（%）'],['producerFee','予算内の自社Pフィー'],['contractFee','契約確認済みの委託費']].map(([key,label])=><label key={key}>{label}
          <input type="number" min="0" step={key==='floor'?'0.01':'1'} value={key==='floor'?floorRateToPercent(draft[key]):draft[key]==null?'':draft[key]} onChange={e=>{const next=key==='floor'?percentTextToFloorRate(e.target.value):e.target.value===''?null:Number(e.target.value);if(!Number.isNaN(next))setDraft({...draft,[key]:next});}}/></label>)}</div></fieldset>
        {groups.map(([key,label,headers,numbers,dates])=><details key={key}><summary>{label}（{book[key].length}件）</summary>
          <fieldset disabled={busy}><div style={{overflowX:'auto'}}><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
            {book[key].map((row,i)=><tr key={i}>{headers.map((h,j)=><td key={h}>{draft && j<row.length?inputCell(key,row,i,j,label+(i+1)+' '+h,numbers,dates):row[j]}</td>)}
              {draft && <td><button type="button" onClick={()=>setDraft(withoutRow(draft,key,i))}>行を除く</button></td>}</tr>)}</tbody></table></div>
            {draft && <button type="button" onClick={()=>addRow(key,headers.length)}>行を追加</button>}</fieldset></details>)}</>}
        {draft && <><button disabled={busy||!!problem} onClick={save}>確認して保存</button><button disabled={busy} onClick={()=>{setDraft(null);setSelectedPayment(null);setInvoiceIndex(null);setMessage('');setImported(null);}}>取消</button></>}
        </section>;
}
