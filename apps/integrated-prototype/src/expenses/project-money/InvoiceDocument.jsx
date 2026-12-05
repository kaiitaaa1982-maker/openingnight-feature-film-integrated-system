import React,{useState,useEffect,useRef} from 'react';

const labels={issuer:'発行元',number:'請求書番号',issued:'発行日',due:'支払期日',net:'税抜額',tax:'消費税額',gross:'請求総額'};
const columns={due:3,net:4,tax:6};
function encodeFile(file) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('ファイルを開けません'));
    reader.readAsDataURL(file);
  });
}

export default function InvoiceDocument({path,request,doc={},onChange,onApply,setBusy}) {
  const [scan,setScan]=useState(null),[notice,setNotice]=useState(''),editable=!!onChange,failed=useRef({});
  useEffect(()=>{
    let active=true;
    setScan(null);setNotice('');
    if (doc.hash) request(path+'/'+doc.hash+'/scan').then(data=>{
      if (active) {setScan(data.scan);if (!data.scan) setNotice(failed.current.hash===doc.hash?failed.current.message:editable?'読み取り結果がありません。同じ原本を選び直すと読み取れます。':'読み取り結果はまだありません。');}
    }).catch(e=>{if(active)setNotice(e.message);});
    return ()=>{active=false;};
  },[path,request,doc.hash,editable]);
  async function upload(file) {
    if (!file) return;
    if (file.size>5*1024*1024) {setNotice('5MB以内のファイルを選んでください。');return;}
    setBusy(true);setNotice('原本を保管し、内容を読み取っています…');
    try {
      const data=await request(path,{method:'POST',body:{name:file.name,base64:await encodeFile(file)}});
      // 結んだあとの読み直し（scan の GET）が、読み取れなかった理由の知らせを上書きしないよう、理由を覚えておく
      const message=data.scan?'':`原本は保管しました。${data.failure.message}`;
      failed.current={hash:data.hash,message};
      onChange({name:data.name,hash:data.hash});setScan(data.scan);setNotice(message);
    } catch(e) {setNotice(`${file.name}：${e.message}`);} finally {setBusy(false);}
  }
  async function download() {
    try {
      const response=await request(path+'/'+doc.hash+'/original',{raw:true});
      const url=URL.createObjectURL(await response.blob()), link=document.createElement('a');
      link.href=url;link.download=doc.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch(e) {setNotice(e.message);}
  }
  return <section><h4>請求書原本</h4>
    {doc.hash?<button type="button" onClick={download}>{doc.name} をダウンロード</button>:<p>基幹での原本受領なし</p>}
    {onChange && <label>原本を選択（任意・PDF／JPEG／PNG、5MBまで）<input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>{const file=e.target.files[0];e.target.value='';upload(file);}}/></label>}
    {notice && <p role="status">{notice}</p>}
    {scan && <details open={!!onChange}><summary>読み取り結果（{scan.pages.length}ページ）</summary>
      {!Object.keys(scan.fields).length && <p>項目を特定できませんでした。原本を確認して入力してください。</p>}
      {Object.entries(scan.fields).map(([key,items])=><div key={key}><b>{labels[key]}</b>
        {items.map((item,i)=>{
          const ocr=scan.pages.find(p=>p.page===item.page)?.method==='ocr';
          return <p key={i}>{item.source}（{item.page}ページ{ocr?'・画像認識':''}）
            {ocr && <small>　画像認識の読み取りです。原本の数字と見比べてください。</small>}
            {onApply && columns[key] && <button type="button" onClick={()=>onApply(columns[key],item.value)}>「{item.value}」を入力欄に反映{ocr?'（画像認識）':''}</button>}</p>;})}</div>)}
      <details><summary>読み取った全文</summary>{scan.pages.map(p=><pre style={{whiteSpace:'pre-wrap'}} key={p.page}>{p.page}ページ　{p.method==='ocr'?'画像認識':'PDFテキスト'}{'\n'}{p.text||'文字を認識できませんでした'}</pre>)}</details>
    </details>}
    <h4>ORG事務のfreee登録</h4>
    {onChange?<div className="ledger-fields"><label>登録状況<select value={doc.freee||'未確認'} onChange={e=>onChange({freee:e.target.value})}><option>未確認</option><option>登録済み</option></select></label>
      <label>freeeの取引番号・照合メモ（任意）<input maxLength={200} value={doc.ref||''} onChange={e=>onChange({ref:e.target.value})}/></label></div>:<p>{doc.freee||'未確認'}　{doc.ref}</p>}
  </section>;
}
