// 本番の組織（organizations.kind='real'）の請求書の原本を、業務データの置き場（R2 の current/）へ足すだけで置き、原本の表に登録する。
// 置く所は F12 経費管理の案件フォルダの下の 請求書/（brain の D-072 決定3。会社ルートの plans/2026-12-04-invoice-originals-on-business-data.md）。
// - 要るフォルダはシステムが作る（brain の D-043 の 2026-12-04 の改め）。同じ年の月のフォルダ・同じ案件のフォルダが原本の表に既にあれば、その名前を使う
// - 同じ中身の原本が組織に既にあれば、置かずにその行を使う。同じ名前で中身が違えば、名前の末尾に _<SHA-256 の先頭6桁> を付けて足す（上書きしない）
// - 読み取りの結果はここに置かない（システムの非公開バケット。invoice-document-routes.mjs）
// このファイルは置く先と名前を決める純関数だけ。置く手順（原本の表を引く・置き場へ足す・登録する）は invoice-document-routes.mjs

export const F12_ROOT='current/ORG/F12_経費管理';
export const INVOICE_FOLDER='請求書';
export const INVOICE_MEDIA_TYPES={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg'};
// ドライブ（Windows）へ写せない字・目録で符号に変える字・制御文字は _ に替える（source-upload.mjs の NAME_FORBIDDEN と同じ字）
const FORBIDDEN=/[/\\<>:"|*?#%\u0000-\u001f]/g;
const MAX_TITLE=60;

// 1段の名前にする。禁止の字を _ に替え、先頭の点・前後の空白と末尾の点を落とす
export const safeSegment=text=>String(text??'').normalize('NFC').replace(FORBIDDEN,'_').replace(/^[.\s]+/,'').replace(/[.\s]+$/,'');

// 日本時間の登録日（YYYY-MM-DD）
export const jstDate=(now=new Date())=>new Date(now.getTime()+9*60*60*1000).toISOString().slice(0,10);

// 原本の表にある F12 の場所から、置くフォルダを決める。→ 'current/ORG/F12_経費管理/<年>/<月>/<案件>/請求書'
// 月: その年の下に同じ月のフォルダ（'1' と '01' のどちらの書き方でも）があればその名前、無ければ2桁。
// 案件: どの年・月でも `<案件コード>_` で始まる案件フォルダがあれば、いちばん新しい年・月のものの名前、無ければ `<案件コード>_<案件名>`
export function invoiceFolder({locations=[],date,code,title}) {
  const [year,monthText]=date.split('-'), month=Number(monthText);
  const rows=locations.map(location=>location.split('/')).filter(parts=>parts.length>6&&parts.slice(0,3).join('/')===F12_ROOT&&/^\d{4}$/.test(parts[3])&&/^\d{1,2}$/.test(parts[4]));
  const monthName=rows.find(parts=>parts[3]===year&&Number(parts[4])===month)?.[4] ?? String(month).padStart(2,'0');
  const codeName=safeSegment(code);
  const known=rows.filter(parts=>parts[5].startsWith(codeName+'_')).sort((a,b)=>(Number(b[3])*100+Number(b[4]))-(Number(a[3])*100+Number(a[4])))[0]?.[5];
  const titleName=safeSegment([...safeSegment(title)].slice(0,MAX_TITLE).join(''));
  const caseName=known ?? (titleName?`${codeName}_${titleName}`:codeName);
  return `${F12_ROOT}/${year}/${monthName}/${caseName}/${INVOICE_FOLDER}`;
}

// 元の名前を置き場の名前にする。拡張子は受け口が中身の見出しと照らしたものなので、そのまま残す
export function invoiceFileName(name,format) {
  const safe=safeSegment(name);
  return safe.includes('.')&&safe.lastIndexOf('.')>0?safe:`請求書.${format}`;
}

// 同じ名前で中身が違うときの名前（拡張子の前に _<SHA-256 の先頭6桁>）
export function suffixedName(fileName,hash) {
  const dot=fileName.lastIndexOf('.');
  return `${fileName.slice(0,dot)}_${hash.slice(0,6)}${fileName.slice(dot)}`;
}
