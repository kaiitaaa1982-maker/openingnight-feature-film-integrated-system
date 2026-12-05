import {businessDataReadAllowed} from './business-data-keys-model.mjs';

// 業務データの置き場（R2 example-business-data、束縛名 BUSINESS_DATA）へ渡す口を、ここ1か所で作る。
// brain D-043「改め（2026-11-09）」: 読む（get）と、足すだけ書く（同じキーがあれば止める条件付きの put）。
// 上書き・削除・一覧の口は作らない。put は必ず条件（If-None-Match: *）を付け、条件なしの put を書く場所を持たない。
// 置けたら R2 の記録（size を持つ）、同じキーが既にあれば null が返る。sha256 を渡すと R2 が中身と照らし、違えば置かずに投げる。
// 読むときは {range: {offset, length}} を渡すと、その範囲だけを流す（R2 の get の range。大きい原本を流して返す。source-content.mjs）。
// 返る R2 の記録の size は範囲ではなく全体の大きさ（「Size of the object in bytes.」）、checksums.sha256 は put のときに渡した SHA-256（渡していなければ無い。
// 「If a checksum was provided when using the put() binding, it will be available on the returned object under the checksums property.」）。出典は公式の R2 の Workers API
// 読む口に渡せるのは current/ の原本と、決まった形の derived/ の写しのキーだけ（business-data-keys-model.mjs の businessDataReadAllowed）。
// ほかのキー（trash/・_manifest/・形の違う derived/）は置き場に渡さずに投げる（FR-CORE-DATA-075・077）
export function businessDataPorts(bucket) {
  if (!bucket) return {readBusinessObject: null, addBusinessObject: null};
  return {
    readBusinessObject: (key, {range} = {}) => {
      if (!businessDataReadAllowed(key)) throw new Error('置き場のキーを確認してください');
      return bucket.get(key, ...(range ? [{range}] : []));
    },
    addBusinessObject: (key, body, {sha256} = {}) => bucket.put(key, body, {onlyIf: new Headers({'If-None-Match': '*'}), sha256}),
  };
}

export const BUSINESS_DATA_DEMO_REFUSAL = 'デモの組織からは業務データの置き場を使えません。本番の組織に切り替えてください';

// 要求ごとの口（Worker が identity を決めてから呼ぶ。FR-CORE-DATA-068。brain の D-051 の3「デモ用と、会社用で分けておいて」）。
// 手元の試作（server.mjs と business-data-local.mjs の架空のフォルダ）はこれを通さず、組織の種類で断らない。
// 置き場を使えるのは本番の組織（organizations.kind='real'）として呼んだ要求だけ。印はサーバーが所属から決めた identity.org_kind だけを見て、
// 印が無い・real 以外の値・identity が無い、はデモと同じに断る。断るときは束ねに触れる口を作らず、各受け口が 403 で返す文（businessDataRefusal）を渡す。
// 目録の取り込み（置き場に接続しない）も businessDataRefusal で断り、デモの組織に外の置き場のキーを登録させない
export function businessDataPortsFor(identity, bucket) {
  if (identity?.org_kind !== 'real') return {readBusinessObject: null, addBusinessObject: null, businessDataRefusal: BUSINESS_DATA_DEMO_REFUSAL};
  return {...businessDataPorts(bucket), businessDataRefusal: null};
}
