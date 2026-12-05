import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {registerInvoiceDocuments} from '../src/expenses/project-money/invoice-document-routes.mjs';
import {INVOICE_EXTRACTOR_VERSION,validateDocuments} from '../src/expenses/project-money/invoice-document.mjs';
import {DocumentReadError} from '../src/core/document-read-error.mjs';

const sha256=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),v=>v.toString(16).padStart(2,'0')).join('');

// 受け口を、保管先と抽出器を差し替えて組む。onError は本番の app.onError と同じく、失敗を記録して文を返す
function setup(extractDocument) {
  const app=new Hono(), objects=new Map(), failures=[];
  app.use('*',async(c,next)=>{c.set('identity',{org_id:1,role:c.req.header('Role')||'admin',...(c.req.header('Via')?{via:c.req.header('Via')}:{})});await next();});
  app.onError((error,c)=>{failures.push(error);return c.json({error:error.message},500);});
  registerInvoiceDocuments(app,{
    access:c=>({projectId:Number(c.req.param('projectId'))}),bad:(c,error,status)=>c.json({error},status),
    body:c=>c.req.json(),invoiceStorage:{
      readBusinessObject:key=>objects.get(key),
      addBusinessObject:(key,blob)=>{if(objects.has(key)) return null;objects.set(key,{get body(){return blob.stream();},arrayBuffer:()=>blob.arrayBuffer()});return {key};},
    },extractDocument,
  });
  const path='/api/expenses/projects/1/invoice-documents';
  const input={name:'test.pdf',base64:btoa('%PDF-sample')};
  const upload=(role='admin',data=input,via='')=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json',Role:role,...(via?{Via:via}:{})},body:JSON.stringify(data)});
  return {app,objects,failures,path,input,upload};
}
const read=(text='税込合計：１２，３４５円\n支払期限: 2026/2/31',extractorVersion=INVOICE_EXTRACTOR_VERSION)=>({extractorVersion,pages:[{page:1,method:'text',text}]});
const storedKeys=objects=>[...objects.keys()].filter(key=>key.includes('/scan-'));

test('FR-EXP-LEDGER-050 原本の保管・同一原本の再利用・案件境界・知らない欄',async()=>{
  let calls=0;
  const {app,objects,path,input,upload}=setup(()=>{calls++;return read();});
  assert.equal((await upload('production')).status,403);
  const unknown=await upload('admin',{...input,filename:'test.pdf'});
  assert.equal(unknown.status,400);
  assert.match((await unknown.json()).error,/filename: 知らない欄です/);
  assert.equal(objects.size,0,'知らない欄を断ったときは原本を保管しない');
  assert.equal((await upload('admin',{...input,name:'x.png'})).status,400);
  const first=await (await upload()).json();
  assert.equal(first.scan.fields.gross[0].value,12345);
  assert.equal(first.scan.fields.due,undefined);
  const original=await app.request(path+'/'+first.hash+'/original');
  assert.deepEqual([original.headers.get('content-type'),original.headers.get('content-disposition'),original.headers.get('x-content-type-options')],['application/octet-stream','attachment','nosniff'],'原本は文書として開かず、添付で返す');
  assert.equal(await original.text(),'%PDF-sample');
  assert.equal((await app.request(path.replace('/1/','/2/')+'/'+first.hash+'/original')).status,404);
  assert.deepEqual(await (await upload()).json(),first);
  assert.equal(calls,1,'同じ原本は読み直さない');
});

test('FR-EXP-LEDGER-066 請求書の原本を置けるのは台帳を保存できる人と同じで、案件を読める編集担当は置け、制作担当・AI の経路は何も保管せずに 403',async()=>{
  const {objects,upload}=setup(()=>read());
  for (const [role,via] of [['production',''],['viewer',''],['admin','service_token'],['editor','service_token']]) {
    const refused=await upload(role,undefined,via);
    assert.deepEqual([refused.status,(await refused.json()).error],[403,'財務を更新できる管理者か、案件の財務の権限を持つ編集担当が登録してください'],role+via);
  }
  assert.equal(objects.size,0,'断ったときは原本を保管しない');
  // 案件を読める（受け口の access を通った）編集担当は置ける
  const placed=await upload('editor');
  assert.equal(placed.status,200);
  assert.equal([...objects.keys()].filter(key=>key.endsWith('/original')).length,1);
});

// 試験用の原本: 先頭の見出しだけ本物で、残りは詰め物
const MAGIC={pdf:[37,80,68,70,45],png:[137,80,78,71,13,10,26,10],jpg:[255,216,255]};
const fileOf=(kind,size=64)=>{const bytes=new Uint8Array(size);bytes.set(MAGIC[kind]);return bytes;};
const toBase64=bytes=>{let text='';for(let i=0;i<bytes.length;i+=0x8000) text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(text);};

test('FR-EXP-LEDGER-050 原本は 5MB ちょうどまで通り、1バイト超・base64 の長さの超過は 413 で、何も保管しない',async()=>{
  const limit=5*1024*1024, name='large.pdf';
  const seen=[];
  const {objects,upload}=setup(request=>{seen.push(request.name);return read();});
  const refused=async size=>{
    const response=await upload('admin',{name,base64:toBase64(fileOf('pdf',size))});
    assert.deepEqual([size,response.status,(await response.json()).error],[size,413,'請求書は5MB以内です']);
  };
  await refused(limit+1);  // 復号した大きさで断る（base64 の長さは上限と同じ）
  await refused(limit+3);  // base64 の長さが上限を超える（手前の判定で止めても復号後で止めても、利用者に見える結果は同じ 413）
  assert.deepEqual([objects.size,seen.length],[0,0],'断った原本は保管も読み取りもしない');
  const response=await upload('admin',{name,base64:toBase64(fileOf('pdf',limit))});
  assert.equal(response.status,200);
  assert.equal((await response.json()).scan.fields.gross[0].value,12345,'上限ちょうどは読み取りまで進む');
  assert.deepEqual([objects.size,seen.length],[2,1],'上限ちょうどは原本と読み取り結果を保管し、1回だけ読む');
});

test('FR-EXP-LEDGER-050 原本の形は、中身の見出し（PDF・PNG・JPEG）と拡張子が合うものだけを通し、PNG・JPEG は抽出器へ名前のまま渡す',async()=>{
  const seen=[];
  const {objects,upload}=setup(request=>{seen.push([request.name,request.purpose]);return read();});
  // 同じ中身の原本は読み直さないので、1つずつ末尾の1バイトを変えて別の原本にする
  let serial=0;
  const send=(name,kind,size)=>{
    const bytes=typeof kind==='string'?fileOf(kind,size):kind;
    if (typeof kind==='string') bytes[bytes.length-1]=++serial;  // 途中で切れた見出しなどの断る例は、中身をそのまま送る
    return upload('admin',{name,base64:toBase64(bytes)});
  };
  const WRONG='PDF・PNG・JPEGの原本を選んでください';
  // 通る: 拡張子の大文字小文字・jpeg と jpg の別名・名前の途中の点
  for (const [name,kind] of [['a.pdf','pdf'],['A.PDF','pdf'],['a.png','png'],['a.PNG','png'],['a.jpg','jpg'],['a.jpeg','jpg'],['A.JPEG','jpg'],['請求書.2026.1.pdf','pdf']]) {
    const response=await send(name,kind);
    assert.equal(response.status,200,name);
  }
  assert.deepEqual(seen.map(([name])=>name),['a.pdf','A.PDF','a.png','a.PNG','a.jpg','a.jpeg','A.JPEG','請求書.2026.1.pdf'],'抽出器へは選んだ名前のまま渡す');
  assert.ok(seen.every(([,purpose])=>purpose==='invoice'));
  const stored=objects.size, calls=seen.length;
  // 断る: 中身と拡張子が合わない・どれでもない・途中で切れた見出し・拡張子が無い
  const bad=[['a.png','pdf'],['a.pdf','png'],['a.jpg','png'],['a.png','jpg'],['a.pdf','jpg'],['a.jpeg','pdf'],['a.gif','png'],['invoice','pdf'],['a.pdf',new TextEncoder().encode('hello, not a pdf')],['a.png',MAGIC.png.slice(0,7)],['a.jpg',MAGIC.jpg.slice(0,2)],['a.pdf',MAGIC.pdf.slice(0,4)]];
  for (const [name,kind] of bad) {
    const response=await send(name,Array.isArray(kind)?Uint8Array.from(kind):kind,64);
    const label=name+' / '+(typeof kind==='string'?kind:'形のないもの');
    assert.deepEqual([label,response.status,(await response.json()).error],[label,400,WRONG]);
  }
  assert.deepEqual([objects.size,seen.length],[stored,calls],'断った原本は保管も読み取りもしない');
  // 選び方そのものの外れ: 空・base64 でない文字・名前が無い／長すぎる
  for (const [data,message] of [[{name:'a.pdf',base64:''},'請求書ファイルを選んでください'],[{name:'a.pdf',base64:'!!!'},'ファイルを読み直してください'],[{base64:btoa('%PDF-x')},'請求書ファイルを選んでください'],[{name:'a'.repeat(252)+'.pdf',base64:btoa('%PDF-x')},'請求書ファイルを選んでください']]) {
    const response=await upload('admin',data);
    assert.deepEqual([response.status,(await response.json()).error],[400,message],JSON.stringify(data).slice(0,40));
  }
});

test('FR-EXP-LEDGER-053 ファイルのせいで読めない失敗は、原本を保管したまま種類つきで返し、結果は保管しない（同じ原本を選び直せば読み直す）',async()=>{
  let mode='page_count';
  const {app,objects,path,upload}=setup(()=>{
    if (mode==='ok') return read();
    throw new DocumentReadError('請求書は1〜15ページで読み取れます',mode);
  });
  for (const code of ['page_count','image_too_large','unreadable','encrypted','timeout']) {
    mode=code;
    const response=await upload();
    assert.equal(response.status,200,code);
    const body=await response.json();
    assert.equal(body.scan,null);
    assert.equal(body.failure.code,code);
    assert.ok(body.failure.message.length>10 && !/Error|Traceback|tesseract/.test(body.failure.message),'利用者向けの文');
    assert.equal(await (await app.request(path+'/'+body.hash+'/original')).text(),'%PDF-sample','原本は保管される');
    assert.deepEqual(await (await app.request(path+'/'+body.hash+'/scan')).json(),{scan:null});
  }
  assert.deepEqual(storedKeys(objects),[],'失敗は保管しない');
  mode='ok';
  assert.equal((await (await upload()).json()).scan.fields.gross[0].value,12345);
});

test('FR-EXP-LEDGER-054 環境の故障（種類の付かない失敗・知らない種類）は握りつぶさず app.onError へ渡し、抽出器の生の文を利用者に出さない',async()=>{
  const causes=[new Error('tesseract: command not found'),new DocumentReadError('生の文','not_a_known_kind'),new TypeError('x is undefined')];
  let i=0;
  const {objects,failures,upload}=setup(()=>{throw causes[i++];});
  for (const cause of causes) {
    const response=await upload();
    assert.equal(response.status,500);
    const {error}=await response.json();
    assert.match(error,/請求書の読み取りに失敗しました。原本は保管してあります/);
    assert.ok(!error.includes(cause.message),'生の文を出さない');
    assert.equal(failures.at(-1).cause,cause,'ログには元の失敗が残る');
  }
  assert.equal(failures.length,3);
  assert.deepEqual(storedKeys(objects),[]);
  assert.ok([...objects.keys()].some(key=>key.endsWith('/original')),'失敗しても原本は保管されている');
});

test('FR-EXP-LEDGER-055 抽出器の版が想定と違う・形が不正な結果は保管せず失敗にする（配備の途中の Container を取り違えない）',async()=>{
  const bad=[read(undefined,'invoice-pages-1'),{extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[]},
    {extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[{page:2,method:'text',text:'x'}]},
    {extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[{page:1,method:'guess',text:'x'}]},
    {extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[{page:1,method:'text'}]},
    {extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:Array.from({length:16},(_,n)=>({page:n+1,method:'text',text:''}))},null];
  let i=0;
  const {objects,upload}=setup(()=>bad[i++]);
  for (const _ of bad) assert.equal((await upload()).status,500);
  assert.deepEqual(storedKeys(objects),[]);
});

test('FR-EXP-LEDGER-056 保管するのは版とページごとの文だけで、項目は読むたびに導く。抽出器の版が上がれば古い結果は使わない',async()=>{
  let calls=0;
  const {app,objects,path,upload}=setup(()=>{calls++;return read('税込合計：500円');});
  const hash='a'.repeat(64);
  // 項目の拾い方を直す前に保管された結果（古い fields を含む）が、いまの拾い方で読み直される
  const prefix=`current/invoice-documents/1/1/${hash}/`;
  const stale=new TextEncoder().encode(JSON.stringify({extractorVersion:INVOICE_EXTRACTOR_VERSION,pages:[{page:1,method:'text',text:'税込合計：999円'}],fields:{gross:[{value:1,page:1,source:'古い'}]}}));
  objects.set(prefix+`scan-${INVOICE_EXTRACTOR_VERSION}.json`,{arrayBuffer:async()=>stale.buffer,body:null});
  const got=await (await app.request(path+'/'+hash+'/scan')).json();
  assert.equal(got.scan.fields.gross[0].value,999,'保管された fields ではなく pages から導く');
  // 前の版で保管された結果は使われず、原本を選び直すと新しい版で読み直して別のキーに保管する
  const oldHash=await sha256('%PDF-sample');
  objects.set(`current/invoice-documents/1/1/${oldHash}/scan-invoice-pages-1.json`,{arrayBuffer:async()=>new TextEncoder().encode('{"extractorVersion":"invoice-pages-1","pages":[],"fields":{}}').buffer,body:null});
  assert.deepEqual(await (await app.request(path+'/'+oldHash+'/scan')).json(),{scan:null});
  const redone=await (await upload()).json();
  assert.equal(redone.scan.extractorVersion,INVOICE_EXTRACTOR_VERSION);
  assert.equal(calls,1);
  const written=JSON.parse(new TextDecoder().decode(await objects.get(`current/invoice-documents/1/1/${oldHash}/scan-${INVOICE_EXTRACTOR_VERSION}.json`).arrayBuffer()));
  assert.deepEqual(Object.keys(written).sort(),['extractorVersion','pages']);
});

test('FR-EXP-LEDGER-051 原本がなくてもfreeeを記録できる。存在しない請求には紐付けられない',()=>{
  const book={invoices:[['R1']],invoiceDocuments:[{invoiceId:'R1',freee:'登録済み',ref:'取引123'}]};
  validateDocuments(book);
  assert.throws(()=>validateDocuments({...book,invoices:[]}));
});
test('FR-EXP-LEDGER-051 同じ原本を複数の請求に結べない（請求書を二重に数えない）。別の原本・原本なしの記録は並べられる',()=>{
  const hash=h=>h.repeat(64);
  const book={invoices:[['R1'],['R2'],['R3']]};
  const docs=[{invoiceId:'R1',hash:hash('a'),name:'a.pdf'},{invoiceId:'R2',hash:hash('b'),name:'b.pdf'},{invoiceId:'R3',freee:'登録済み'}];
  validateDocuments({...book,invoiceDocuments:docs});
  assert.throws(()=>validateDocuments({...book,invoiceDocuments:[docs[0],{invoiceId:'R2',hash:hash('a'),name:'a.pdf'}]}),/同じ原本を複数の請求に結べません/);
});
test('FR-EXP-LEDGER-051 請求が配列でない台帳は、内部の例外ではなく請求の形式の誤りで断る',()=>{
  assert.throws(()=>validateDocuments({invoices:null,invoiceDocuments:[{invoiceId:'R1'}]}),/請求の形式を確認してください/);
  assert.throws(()=>validateDocuments({invoices:{},invoiceDocuments:[]}),/請求の形式を確認してください/);
});
