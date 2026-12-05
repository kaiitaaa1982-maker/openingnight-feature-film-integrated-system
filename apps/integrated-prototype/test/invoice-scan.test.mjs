// 請求書の読み取り（python/invoice_scan.py）の外側の試験: 版の取り違え・Python 側の単体試験の実行・失敗の種類が
// 手元の抽出器と Container のクライアントを越えて運ばれること。外部の道具（tesseract・pdftoppm）は使わない。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {extractDocument} from '../src/local-extractor.mjs';
import {createCloudExtractors} from '../src/cloud-extractor-client.mjs';
import {DocumentReadError,extractorFailure} from '../src/core/document-read-error.mjs';
import {INVOICE_EXTRACTOR_VERSION,invoiceReadFailure} from '../src/expenses/project-money/invoice-document.mjs';

const python=process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const pythonDir=fileURLToPath(new URL('../python/',import.meta.url));
const run=(args,input='')=>new Promise((resolve,reject)=>{
  const child=spawn(python,args,{cwd:pythonDir,shell:false,windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  let out='',err='';
  child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);child.on('error',reject);
  child.on('close',code=>resolve({code,out,err}));
  child.stdin.end(input);
});
// 試験用の PDF は Python で作る（reportlab・pypdf は requirements-test.txt に入っている）
const makePdf=async(kind,pages)=>{
  const code=kind==='text'
    ? "import sys,io,base64\nfrom reportlab.pdfgen import canvas\nout=io.BytesIO();c=canvas.Canvas(out)\nfor n in range(int(sys.argv[1])):\n c.drawString(72,720,'Total 1000');c.showPage()\nc.save();sys.stdout.write(base64.b64encode(out.getvalue()).decode())"
    : "import sys,io,base64\nfrom pypdf import PdfWriter\nw=PdfWriter()\nfor n in range(int(sys.argv[1])): w.add_blank_page(200,200)\nout=io.BytesIO();w.write(out);sys.stdout.write(base64.b64encode(out.getvalue()).decode())";
  const result=await run(['-c',code,String(pages)]);
  assert.equal(result.code,0,result.err);
  return result.out;
};

test('FR-EXP-LEDGER-056 抽出器の版は Python と受け口の定数で同じ（保管のキーに入るので、食い違うと読み直しが起きない・起き続ける）',async()=>{
  const source=await readFile(new URL('../python/invoice_scan.py',import.meta.url),'utf8');
  assert.equal(/^EXTRACTOR_VERSION = '([^']+)'$/m.exec(source)?.[1],INVOICE_EXTRACTOR_VERSION);
});

test('FR-EXP-LEDGER-057 python/test_invoice_scan.py（ページ数・向き・透過・失敗の種類・時間の上限）が通る',async()=>{
  const result=await run(['-m','unittest','test_invoice_scan']);
  assert.equal(result.code,0,result.err);
});

test('FR-EXP-LEDGER-058 手元の抽出器は、ファイルのせいの失敗を種類つきで投げ、それ以外の失敗は種類を付けない',async()=>{
  const failure=async(name,base64,options={})=>extractDocument({name,base64,pythonPath:python,purpose:'invoice',...options}).then(()=>assert.fail('失敗するはず'),error=>error);
  const tooMany=await failure('x.pdf',await makePdf('blank',16));
  assert.ok(tooMany instanceof DocumentReadError);
  assert.equal(tooMany.code,'page_count');
  assert.equal(invoiceReadFailure(tooMany).code,'page_count');
  const broken=await failure('x.pdf',Buffer.from('%PDF-garbage').toString('base64'));
  assert.equal(broken.code,'unreadable');
  const notImage=await failure('x.png',Buffer.from('not an image').toString('base64'));
  assert.equal(notImage.code,'unreadable');
  // 読めた請求書は版つきで返る
  const ok=await extractDocument({name:'x.pdf',base64:await makePdf('text',2),pythonPath:python,purpose:'invoice'});
  assert.equal(ok.extractorVersion,INVOICE_EXTRACTOR_VERSION);
  assert.deepEqual(ok.pages.map(p=>[p.page,p.method]),[[1,'text'],[2,'text']]);
  // 請求書以外の抽出の失敗は種類を持たない（受け口が利用者向けの文にしてよい失敗と混ざらない）
  const other=await failure('x.xyz',Buffer.from('a').toString('base64'),{purpose:undefined});
  assert.ok(!(other instanceof DocumentReadError) && other.code===undefined);
  // 時間切れ: 請求書は種類つき（timeout）、それ以外は普通の失敗
  const slow=await failure('x.pdf',await makePdf('text',1),{timeoutMs:1});
  assert.equal(slow.code,'timeout');
  const slowOther=await failure('x.csv',Buffer.from('a,b').toString('base64'),{purpose:undefined,timeoutMs:1});
  assert.ok(!(slowOther instanceof DocumentReadError));
});

test('FR-EXP-LEDGER-058 Container のクライアントは、応答の種類と時間切れを請求書だけ種類つきの失敗にして運ぶ',async()=>{
  const pdf=Buffer.from('%PDF-sample').toString('base64');
  const client=getContainer=>createCloudExtractors({namespace:{},getContainer,sharedToken:'secret',timeoutMs:20}).extractDocument;
  const respond=(body,status)=>client(()=>({fetch:async()=>Response.json(body,{status})}));
  const typed=await respond({error:'請求書は1〜15ページで読み取れます',code:'page_count'},422)({name:'x.pdf',base64:pdf,purpose:'invoice'}).then(()=>assert.fail('失敗するはず'),error=>error);
  assert.ok(typed instanceof DocumentReadError);
  assert.deepEqual([typed.code,typed.message],['page_count','請求書は1〜15ページで読み取れます']);
  // 種類の無い失敗（Container の故障）は普通の Error のまま
  const plain=await respond({error:'tesseract: not found'},422)({name:'x.pdf',base64:pdf,purpose:'invoice'}).then(()=>assert.fail('失敗するはず'),error=>error);
  assert.ok(!(plain instanceof DocumentReadError));
  assert.match(plain.message,/tesseract/);
  const ok=await respond({pages:[],extractorVersion:'v'},200)({name:'x.pdf',base64:pdf,purpose:'invoice'});
  assert.equal(ok.extractorVersion,'v');
  // 待ちきれず中断したとき: 請求書は timeout の種類、ほかの抽出は中断の失敗のまま
  const hang=client(()=>({fetch:request=>new Promise((_,reject)=>request.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))))}));
  const timeout=await hang({name:'x.pdf',base64:pdf,purpose:'invoice'}).then(()=>assert.fail('失敗するはず'),error=>error);
  assert.equal(timeout.code,'timeout');
  const other=await hang({name:'x.pdf',base64:pdf}).then(()=>assert.fail('失敗するはず'),error=>error);
  assert.equal(other.name,'AbortError');
});

test('FR-EXP-LEDGER-058 抽出器の失敗の応答は、種類が空でない文字列のときだけ種類つきの失敗になる',()=>{
  const typed=extractorFailure('文','page_count');
  assert.ok(typed instanceof DocumentReadError);
  assert.deepEqual([typed.code,typed.message],['page_count','文']);
  for (const code of [undefined,null,'',5,{},['page_count']]) {
    const plain=extractorFailure('文',code);
    assert.ok(!(plain instanceof DocumentReadError) && plain.code===undefined && plain.message==='文',String(code));
  }
});

test('FR-EXP-LEDGER-053 利用者に返す文は、決めた種類だけ。知らない種類・種類の無い失敗には文を与えない',()=>{
  for (const code of ['page_count','image_too_large','unreadable','encrypted','timeout']) {
    const failure=invoiceReadFailure(new DocumentReadError('生の文',code));
    assert.equal(failure.code,code);
    assert.ok(failure.message.endsWith('。') && !failure.message.includes('生の文'));
  }
  for (const error of [new DocumentReadError('x','unknown'),new DocumentReadError('x',undefined),new Error('x'),Object.assign(new Error('x'),{code:'page_count'}),null,undefined]) assert.equal(invoiceReadFailure(error),null);
});
