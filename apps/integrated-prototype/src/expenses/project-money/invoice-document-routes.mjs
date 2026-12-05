import {isAiIdentity} from '../../auth/ai-allowlist-model.mjs';
import {ledgerWriteScope} from './line-ledger-access-model.mjs';
import {INVOICE_EXTRACTOR_VERSION,invoicePages,invoiceReadFailure,invoiceScanKey,structureInvoice,validHash} from './invoice-document.mjs';
import {invoiceUploadInputErrors,unknownFieldMessage} from './line-ledger-fields.mjs';
import {F12_ROOT,INVOICE_MEDIA_TYPES,invoiceFileName,invoiceFolder,jstDate,suffixedName} from './invoice-original-place-model.mjs';
import {businessDataKeyAllowed} from '../../source-documents/business-data-keys-model.mjs';
import {findSourceDocumentAtLocation,findSourceDocumentBySha256,getSourceDocument,registerSourceDocument,sourceLocationsUnder} from '../../source-documents/source-documents-store.mjs';

const limit=5*1024*1024;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
// 非公開バケットの、案件と原本ごとの置き場。デモの組織は原本（original）と読み取り結果を、本番の組織は原本の表の行を指す印（source.json）と読み取り結果を置く
export const documentKey=(org,project,hash)=>`current/invoice-documents/${org}/${project}/${hash}/`;
const SOURCE_REF='source.json';
// 本番の組織か。印はサーバーが所属から決めた identity.org_kind だけを見る（business-data-bucket.mjs の businessDataPortsFor と同じ）
const isRealOrg=identity=>identity?.org_kind==='real';
const readJson=async object=>JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
function fileFormat(bytes) {
  if ([37,80,68,70,45].every((v,i)=>bytes[i]===v)) return 'pdf';
  if ([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return 'png';
  if ([255,216,255].every((v,i)=>bytes[i]===v)) return 'jpg';
}

// 本番の組織の原本を、業務データの置き場の F12 の案件フォルダの 請求書/ へ足すだけで置き、原本の表に登録する（brain の D-072 決定3・D-043 の 2026-12-04 の改め）。
// 同じ中身の原本が組織にあれば置かずにその行を使う。同じ名前で中身が違えば _<SHA6> を付けて足す。→ {id} か {error, status}
async function placeRealOriginal({db,identity,project,bytes,hash,name,format,addBusinessObject}) {
  const orgId=identity.org_id;
  const same=await findSourceDocumentBySha256(db,orgId,hash);
  if (same) return {id:same.id};
  const date=jstDate();
  const folder=invoiceFolder({locations:await sourceLocationsUnder(db,orgId,F12_ROOT),date,code:project.code,title:project.title});
  const base=invoiceFileName(name,format);
  for (const fileName of [base,suffixedName(base,hash)]) {
    const key=`${folder}/${fileName}`;
    if (!businessDataKeyAllowed(key)||key.length>500) return {error:'請求書の名前が長すぎます。名前を短くして選び直してください',status:400};
    if (await findSourceDocumentAtLocation(db,orgId,key)) continue;
    // 足すだけ。同じキーが置き場に既にあれば（原本の表に載っていないドライブのファイルなど）null が返り、次の名前を試す
    if (!await addBusinessObject(key,new Blob([bytes]),{sha256:hash})) continue;
    const result=await registerSourceDocument(db,{orgId,userId:identity.user_id,kind:'invoice',fileName,mediaType:INVOICE_MEDIA_TYPES[format],receivedOn:date,
      external:{location:key,byteLength:bytes.length,sha256:hash}});
    return {id:result.id};
  }
  return {error:'同じ名前の請求書が置き場に既にあります。名前を変えて選び直してください',status:409};
}

// この案件に保管した原本を読む。→ 置き場の get と同じ形（body・arrayBuffer）か null。
// 本番の組織は印から原本の表の行を引き、行のいまの場所を業務データの置き場から読む（inline の行は DB の中身）。
// 印の無い本番の組織の原本は、デモの組織と同じ非公開バケットの original を読む（組織の印を real に直す前に置いた原本。D-072 決定3 の手順6 で代表が確かめる）
async function readOriginal({db,store,businessData,identity,prefix,hash,range}) {
  const ref=isRealOrg(identity)?await store.readBusinessObject(prefix+SOURCE_REF):null;
  if (!ref) return store.readBusinessObject(prefix+'original',...(range?[{range}]:[]));
  const {sourceDocumentId}=await readJson(ref);
  const doc=await getSourceDocument(db,identity.org_id,Number(sourceDocumentId),{withContent:true});
  if (!doc||doc.sha256!==hash) return null;
  if (doc.storage!=='external') return doc.bytes?{body:doc.bytes}:null;
  if (!businessData?.readBusinessObject) throw new Error('業務データの置き場につながっていません');
  return businessData.readBusinessObject(doc.external_location,...(range?[{range}]:[]));
}

// 保存前の原本の確かめ（FR-EXP-LEDGER-008）。この案件に保管した原本があるか
export async function invoiceOriginalStored({db,store,businessData,identity,projectId,hash}) {
  if (!store?.readBusinessObject) return false;
  return Boolean(await readOriginal({db,store,businessData,identity,prefix:documentKey(identity.org_id,projectId,hash),hash,range:{offset:0,length:1}}));
}

export function registerInvoiceDocuments(app,{db,access,bad,body,invoiceStorage:store,businessData,extractDocument}) {
  const path='/api/expenses/projects/:projectId/invoice-documents';
  app.post(path,async c=>{
    const gate=await access(c), identity=c.get('identity');
    if (gate.error) return bad(c,gate.error,gate.status);
    if (!ledgerWriteScope({role:identity.role,ai:isAiIdentity(identity)})) return bad(c,'財務を更新できる管理者か、案件の財務の権限を持つ編集担当が登録してください',403);
    if (!store?.addBusinessObject) return bad(c,'請求書の保管先に接続できません',503);
    const sent=await body(c) ?? {};
    const unknown=invoiceUploadInputErrors(sent);
    if (unknown.length) return bad(c,unknownFieldMessage(unknown),400,{errors:unknown});
    const {name,base64}=sent;
    if (typeof name!=='string'||name.length>255||typeof base64!=='string'||!base64.length) return bad(c,'請求書ファイルを選んでください',400);
    if (base64.length>4*Math.ceil(limit/3)) return bad(c,'請求書は5MB以内です',413);
    let bytes;
    try { bytes=Uint8Array.from(atob(base64),s=>s.charCodeAt(0)); }
    catch { return bad(c,'ファイルを読み直してください',400); }
    if (bytes.length>limit) return bad(c,'請求書は5MB以内です',413);
    const format=fileFormat(bytes);
    if (!format || format!==name.split('.').pop().toLowerCase().replace(/^jpeg$/,'jpg')) return bad(c,'PDF・PNG・JPEGの原本を選んでください',400);
    const hash=await digest(bytes), prefix=documentKey(identity.org_id,gate.projectId,hash);
    if (isRealOrg(identity)) {
      if (!businessData?.addBusinessObject) return bad(c,'請求書の保管先に接続できません',503);
      const placed=await placeRealOriginal({db,identity,project:gate.project,bytes,hash,name,format,addBusinessObject:businessData.addBusinessObject});
      if (placed.error) return bad(c,placed.error,placed.status);
      const ref=new TextEncoder().encode(JSON.stringify({sourceDocumentId:placed.id}));
      await store.addBusinessObject(prefix+SOURCE_REF,new Blob([ref]),{sha256:await digest(ref)});
    } else await store.addBusinessObject(prefix+'original',new Blob([bytes]),{sha256:hash});
    // 保管するのは版とページごとの文だけ。項目は読むたびに導くので、項目の拾い方を直せば保管済みの読み取りにも効く。
    // 抽出器の版が上がると別のキーになり、古い結果は使われずに読み直される
    const scanKey=prefix+invoiceScanKey(INVOICE_EXTRACTOR_VERSION);
    const cached=await store.readBusinessObject(scanKey);
    if (cached) return c.json({hash,name,scan:structureInvoice(await readJson(cached))});
    let read;
    try { read=invoicePages(await extractDocument({name,base64,purpose:'invoice'})); }
    catch (error) {
      // ファイルのせいの失敗は、原本を保管したまま理由を返す。環境の故障は握りつぶさず app.onError に渡す（ログに残る）。
      // 抽出器の生の文（コマンド名・標準エラー）は利用者に出さない
      const failure=invoiceReadFailure(error);
      if (failure) return c.json({hash,name,scan:null,failure});
      throw new Error('請求書の読み取りに失敗しました。原本は保管してあります。しばらくしてから、同じ原本を選び直してください。',{cause:error});
    }
    const json=new TextEncoder().encode(JSON.stringify(read));
    const stored=await store.addBusinessObject(scanKey,new Blob([json]),{sha256:await digest(json)});
    return c.json({hash,name,scan:structureInvoice(stored?read:await readJson(await store.readBusinessObject(scanKey)))});
  });
  // 原本と読み取り結果は受け口を分ける。どちらも原本の中身なので AI のトークンには閉じる（src/auth/ai-allowlist-model.mjs の AI_ORIGINAL_CONTENT_DENYLIST。FR-CORE-DATA-079）。
  // パスの型に :part を使うと、閉じる一覧の載せ忘れを拾う検査（末尾が /original の受け口）に見えなくなる
  for (const part of ['scan','original']) app.get(path+'/:hash/'+part,async c=>{
    const gate=await access(c);
    if (gate.error) return bad(c,gate.error,gate.status);
    const {hash}=c.req.param();
    if (!validHash(hash)) return bad(c,'原本が見つかりません',404);
    if (!store?.readBusinessObject) return bad(c,'請求書の保管先に接続できません',503);
    const identity=c.get('identity'), prefix=documentKey(identity.org_id,gate.projectId,hash);
    const obj=part==='scan'?await store.readBusinessObject(prefix+invoiceScanKey(INVOICE_EXTRACTOR_VERSION)):await readOriginal({db,store,businessData,identity,prefix,hash});
    if (part==='scan') return c.json({scan:obj?structureInvoice(await readJson(obj)):null});
    if (!obj) return bad(c,'原本が見つかりません',404);
    return c.body(obj.body,200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','X-Content-Type-Options':'nosniff'});
  });
}
