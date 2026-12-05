// 本番の組織（organizations.kind='real'）の請求書の原本を、業務データの置き場の F12 の案件フォルダの 請求書/ へ足すだけで置き、原本の表に登録する試験。
// 期待値は brain の D-072 決定3 と会社ルートの plans/2026-12-04-invoice-originals-on-business-data.md から持ってくる。置き場は架空の Map で、外の置き場にはつながない
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {INVOICE_EXTRACTOR_VERSION} from '../src/expenses/project-money/invoice-document.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {invoiceFolder,invoiceFileName,suffixedName,jstDate} from '../src/expenses/project-money/invoice-original-place-model.mjs';

// 足すだけの置き場（同じキーがあれば null を返し、書き換えない）
function bucket() {
  const objects=new Map();
  return {objects,ports:{
    readBusinessObject:async key=>objects.has(key)?{body:new Blob([objects.get(key)]).stream(),arrayBuffer:async()=>objects.get(key).buffer.slice(0)}:null,
    addBusinessObject:async (key,blob)=>{if (objects.has(key)) return null;objects.set(key,new Uint8Array(await blob.arrayBuffer()));return {key,size:objects.get(key).length};},
  }};
}

async function setup(t,{kind='real',title='架空の映画（仮）'}={}) {
  const db=await openTestDb({t});
  await db.run('UPDATE organizations SET kind=? WHERE id=1',[kind]);
  const projectId=Number((await db.get("INSERT INTO projects(org_id,code,title,status) VALUES(1,'KK-2026-99',?,'active') RETURNING id",[title])).id);
  const otherProject=Number((await db.get("INSERT INTO projects(org_id,code,title,status) VALUES(1,'KK-2026-98','別の架空作品','active') RETURNING id")).id);
  const business=bucket(), privateBucket=bucket(), extracted=[];
  const app=createApp({db,mode:'local',invoiceStorage:privateBucket.ports,...business.ports,
    extractDocument:async request=>{extracted.push(request.name);return {extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[{page:1,method:'text',text:'税込合計：１１，０００円'}]};}});
  const login=async email=>(await app.request('/api/local/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email})})).headers.get('set-cookie').split(';')[0];
  const cookie=await login('admin@openingnight.invalid');
  const call=(path,{method='GET',payload}={})=>app.request('/api'+path,{method,headers:{cookie,...(payload?{'content-type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});
  const upload=(name,text,project=projectId)=>call(`/expenses/projects/${project}/invoice-documents`,{method:'POST',payload:{name,base64:btoa(text)}});
  return {db,app,business,privateBucket,extracted,projectId,otherProject,call,upload};
}

const today=jstDate();
const [year,month]=today.split('-');
const F12=`current/ORG/F12_経費管理/${year}/${month}/KK-2026-99_架空の映画（仮）/請求書`;

test('FR-EXP-LEDGER-059 本番の組織の請求書の原本は、業務データの置き場の F12 の登録年・登録月・案件フォルダの 請求書/ へ元の名前で足し、原本の表に種類 invoice で載せる。非公開バケットには原本を置かず、行を指す印と読み取り結果だけを置く',async t=>{
  const {db,business,privateBucket,upload,call,projectId}=await setup(t);
  const response=await upload('請求書_架空社.pdf','%PDF-real-1');
  assert.equal(response.status,200);
  const {hash,scan}=await response.json();
  assert.equal(scan.fields.gross[0].value,11000);
  assert.deepEqual([...business.objects.keys()],[`${F12}/請求書_架空社.pdf`]);
  assert.equal(new TextDecoder().decode(business.objects.get(`${F12}/請求書_架空社.pdf`)),'%PDF-real-1');
  const keys=[...privateBucket.objects.keys()].map(key=>key.split('/').pop());
  assert.equal(keys.includes('original'),false,'非公開バケットに原本を置かない');
  assert.deepEqual(keys.filter(key=>key==='source.json'),['source.json']);
  assert.ok(keys.some(key=>key.startsWith('scan-')),'読み取り結果は非公開バケット');
  const rows=(await db.all("SELECT kind,file_name,media_type,storage,external_location,sha256,received_on FROM source_documents WHERE org_id=1")).map(row=>({...row}));
  assert.deepEqual(rows,[{kind:'invoice',file_name:'請求書_架空社.pdf',media_type:'application/pdf',storage:'external',external_location:`${F12}/請求書_架空社.pdf`,sha256:hash,received_on:today}]);
  // 原本の取り出しは原本の表の行の場所から読む
  const original=await call(`/expenses/projects/${projectId}/invoice-documents/${hash}/original`);
  assert.deepEqual([original.status,await original.text()],[200,'%PDF-real-1']);
  // 原本の表の画面（管理者）にも出る
  const list=await (await call('/source-documents?kind=invoice')).json();
  assert.deepEqual(list.items.map(item=>item.fileName),['請求書_架空社.pdf']);
});

test('FR-EXP-LEDGER-060 同じ名前で中身の違う請求書は名前の末尾に _<SHA-256 の先頭6桁> を付けて足し、前の原本を上書きしない。同じ中身は置き直さず読み直さない',async t=>{
  const {db,business,upload,extracted}=await setup(t);
  const first=await (await upload('請求書.pdf','%PDF-a')).json();
  const second=await (await upload('請求書.pdf','%PDF-b')).json();
  assert.deepEqual([...business.objects.keys()].sort(),[`${F12}/請求書.pdf`,`${F12}/請求書_${second.hash.slice(0,6)}.pdf`].sort());
  assert.equal(new TextDecoder().decode(business.objects.get(`${F12}/請求書.pdf`)),'%PDF-a','前の原本は書き換えない');
  assert.equal((await upload('請求書.pdf','%PDF-a')).status,200);
  assert.equal(business.objects.size,2,'同じ中身は置き直さない');
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n),2);
  assert.deepEqual(extracted,['請求書.pdf','請求書.pdf'],'同じ中身は読み直さない');
  assert.notEqual(first.hash,second.hash);
  // 原本の表に載っていないファイルが置き場にだけあっても、上書きせず _SHA6 の名前で足す
  business.objects.set(`${F12}/別.pdf`,new Uint8Array([1]));
  const third=await (await upload('別.pdf','%PDF-c')).json();
  assert.deepEqual([...business.objects.get(`${F12}/別.pdf`)],[1]);
  assert.equal(new TextDecoder().decode(business.objects.get(`${F12}/別_${third.hash.slice(0,6)}.pdf`)),'%PDF-c');
});

test('FR-EXP-LEDGER-060 同じ名前も _SHA6 の名前も埋まっていれば 409 で断り、原本の表に行を作らない',async t=>{
  const {db,business,upload}=await setup(t);
  const hashOf=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),v=>v.toString(16).padStart(2,'0')).join('');
  business.objects.set(`${F12}/x.pdf`,new Uint8Array([1]));
  business.objects.set(`${F12}/${suffixedName('x.pdf',await hashOf('%PDF-z'))}`,new Uint8Array([2]));
  const response=await upload('x.pdf','%PDF-z');
  assert.deepEqual([response.status,(await response.json()).error],[409,'同じ名前の請求書が置き場に既にあります。名前を変えて選び直してください']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n),0);
});

test('FR-EXP-LEDGER-061 案件フォルダが原本の表に既にあれば、その名前（作品名が変わっていても）と、同じ年の同じ月のフォルダの書き方を使う',async t=>{
  // 純関数で、月のフォルダ '1' と '01'、別の月の同じ案件のフォルダ
  const locations=[
    'current/ORG/F12_経費管理/2027/1/KK-2026-99_旧い題/データ領収証/a.pdf',
    'current/ORG/F12_経費管理/2026/12/KK-2026-99_もっと旧い題/b.pdf',
    'current/ORG/F12_経費管理/2026/12/KK-2026-990_別の案件/c.pdf',
    'current/ORG/F12_経費管理/2027/02/d.pdf',
  ];
  assert.equal(invoiceFolder({locations,date:'2027-01-15',code:'KK-2026-99',title:'新しい題'}),'current/ORG/F12_経費管理/2027/1/KK-2026-99_旧い題/請求書');
  assert.equal(invoiceFolder({locations,date:'2027-03-01',code:'KK-2026-99',title:'新しい題'}),'current/ORG/F12_経費管理/2027/03/KK-2026-99_旧い題/請求書','月のフォルダが無ければ2桁で作る');
  assert.equal(invoiceFolder({locations,date:'2027-03-01',code:'KK-2026-9',title:'題'}),'current/ORG/F12_経費管理/2027/03/KK-2026-9_題/請求書','コードの頭が同じ別の案件の名前は使わない');
  assert.equal(invoiceFolder({locations:[],date:'2027-03-01',code:'KK-2026-99',title:'a/b:c?.'}),'current/ORG/F12_経費管理/2027/03/KK-2026-99_a_b_c_/請求書','禁止の字は _ に替え、末尾の点を落とす');
  assert.equal(invoiceFolder({locations:[],date:'2027-03-01',code:'KK-2026-99',title:''}),'current/ORG/F12_経費管理/2027/03/KK-2026-99/請求書');
  assert.equal(invoiceFileName('..秘密/請求書.PDF','pdf'),'秘密_請求書.PDF');
  assert.equal(invoiceFileName('...','pdf'),'請求書.pdf');
  // 受け口でも、原本の表にある案件フォルダの名前を使う
  const {db,business,upload}=await setup(t,{title:'今の題'});
  await registerSourceDocument(db,{orgId:1,userId:Number((await db.get("SELECT id FROM users ORDER BY id LIMIT 1")).id),kind:'other',fileName:'r.pdf',mediaType:'application/pdf',receivedOn:'2020-01-01',
    external:{location:'current/ORG/F12_経費管理/2020/1/KK-2026-99_前の題/データ領収証/r.pdf',byteLength:1,sha256:'f'.repeat(64)}});
  assert.equal((await upload('請求書.pdf','%PDF-k')).status,200);
  assert.deepEqual([...business.objects.keys()],[`current/ORG/F12_経費管理/${year}/${month}/KK-2026-99_前の題/請求書/請求書.pdf`]);
});

test('FR-EXP-LEDGER-062 本番の組織の台帳の保存前の原本の確かめは、この案件の印と原本の表の行で見る。別の案件に足した原本は通さない',async t=>{
  const {upload,call,projectId,otherProject}=await setup(t);
  const {hash}=await (await upload('請求書.pdf','%PDF-ledger',otherProject)).json();
  const book={code:'KK-2026-99',budget:1000,floor:0.1,contractFee:null,producerFee:0,orders:[['S1','10','撮影','撮影社',800,null]],
    invoices:[['R1','S1','2026-01-01',null,400,null,40]],payments:[],invoiceDocuments:[{invoiceId:'R1',name:'請求書.pdf',hash}]};
  const post=previousVersion=>call(`/expenses/projects/${projectId}/line-ledger`,{method:'POST',payload:{previousVersion,ledger:book}});
  const refused=await post(0);
  assert.deepEqual([refused.status,(await refused.json()).error],[400,'この案件に保管した原本を選んでください']);
  assert.equal((await call(`/expenses/projects/${projectId}/invoice-documents/${hash}/original`)).status,404,'別の案件の原本はこの案件から取り出せない');
  assert.equal((await upload('請求書.pdf','%PDF-ledger')).status,200,'同じ原本をこの案件にも足すと');
  assert.equal((await post(0)).status,201,'通る');
  const original=await call(`/expenses/projects/${projectId}/invoice-documents/${hash}/original`);
  assert.deepEqual([original.status,await original.text()],[200,'%PDF-ledger']);
});

test('FR-EXP-LEDGER-063 デモの組織の請求書の原本は、今までどおり非公開バケットに置き、業務データの置き場と原本の表に触れない',async t=>{
  const {db,business,privateBucket,upload,call,projectId}=await setup(t,{kind:'demo'});
  const {hash}=await (await upload('請求書.pdf','%PDF-demo')).json();
  assert.equal(business.objects.size,0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents')).n),0);
  assert.ok(privateBucket.objects.has(`current/invoice-documents/1/${projectId}/${hash}/original`));
  const original=await call(`/expenses/projects/${projectId}/invoice-documents/${hash}/original`);
  assert.deepEqual([original.status,await original.text()],[200,'%PDF-demo']);
});

test('FR-EXP-LEDGER-063 本番の組織で業務データの置き場につながっていなければ 503 で断り、非公開バケットにも原本を置かない',async t=>{
  const db=await openTestDb({t});
  await db.run("UPDATE organizations SET kind='real' WHERE id=1");
  const projectId=Number((await db.get("INSERT INTO projects(org_id,code,title,status) VALUES(1,'KK-2026-97','架空','active') RETURNING id")).id);
  const privateBucket=bucket();
  const app=createApp({db,mode:'local',invoiceStorage:privateBucket.ports,extractDocument:async()=>{throw new Error('呼ばない');}});
  const cookie=(await app.request('/api/local/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'admin@openingnight.invalid'})})).headers.get('set-cookie').split(';')[0];
  const response=await app.request(`/api/expenses/projects/${projectId}/invoice-documents`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({name:'a.pdf',base64:btoa('%PDF-x')})});
  assert.deepEqual([response.status,(await response.json()).error],[503,'請求書の保管先に接続できません']);
  assert.equal(privateBucket.objects.size,0);
});

test('FR-EXP-LEDGER-060 原本の表にだけ載っている場所（置き場には無い）とぶつかっても、その名前を使わず _SHA6 の名前で足す',async t=>{
  const {db,business,upload}=await setup(t);
  const userId=Number((await db.get('SELECT id FROM users ORDER BY id LIMIT 1')).id);
  await registerSourceDocument(db,{orgId:1,userId,kind:'other',fileName:'y.pdf',mediaType:'application/pdf',receivedOn:'2020-01-01',
    external:{location:`${F12}/y.pdf`,byteLength:1,sha256:'e'.repeat(64)}});
  const {hash}=await (await upload('y.pdf','%PDF-y')).json();
  assert.deepEqual([...business.objects.keys()],[`${F12}/y_${hash.slice(0,6)}.pdf`]);
});

test('FR-EXP-LEDGER-062 案件の印が別の中身の原本の行を指していれば、その原本を返さず 404 にする',async t=>{
  const {privateBucket,upload,call,projectId}=await setup(t);
  const a=await (await upload('a.pdf','%PDF-a')).json();
  const b=await (await upload('b.pdf','%PDF-b')).json();
  const key=hash=>`current/invoice-documents/1/${projectId}/${hash}/source.json`;
  privateBucket.objects.set(key(a.hash),privateBucket.objects.get(key(b.hash)));
  assert.equal((await call(`/expenses/projects/${projectId}/invoice-documents/${a.hash}/original`)).status,404);
  assert.equal(await (await call(`/expenses/projects/${projectId}/invoice-documents/${b.hash}/original`)).text(),'%PDF-b');
});
