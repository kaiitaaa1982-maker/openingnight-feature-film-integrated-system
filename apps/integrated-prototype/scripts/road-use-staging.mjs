// 道路使用の依頼を、Claude Code が staging のサービストークンで読み、申請の下書きを入れる道具（会社ルートの plans/2026-11-23-location-scout.md の手順6・裁定 S1。
// 会社ルートのスキル「道路使用許可申請」の「地点の依頼から作る」が使う。トークンの受け取り方は core の runbooks/18〈クラウドのセッションから呼ぶ〉と同じ）。
//
//   node scripts/road-use-staging.mjs list [--org <組織の id>] [--out <保存先.json>]                       依頼中の依頼（地点・線・使う日・寸法・最終日）
//   node scripts/road-use-staging.mjs line --work <作品> --request <依頼> --out <保存先.svg> [--org <id>]    線の図（略図の元。サーバー用の地図の鍵があれば航空写真に道路名の上、無ければ白い地）
//   node scripts/road-use-staging.mjs draft --work <作品> --request <依頼> --version <読んだ版> --body <下書き.json>
//        [--doc <種類>=<ファイル>]… [--org <id>] [--apply]                                                 下書きを入れる（--apply が無ければ送らず、送る中身を見せる）
//
// 下書き.json は {officeId, place, startsOn, endsOn, note}。提出先は許可申請の画面で人が入れた提出先の id（AI は提出先を足さない）。
// 状態は書かない（受け口がいつも準備〈draft〉にし、AI は提出・許可を入れられない）。
// 種類は application（申請書）・sketch（略図）・map（地図）・other。形式は拡張子で決める（.pdf・.docx・.pptx・.png・.jpg。SVG は受け口が受け取らない）。
// 値の JSON と書類には実データが入るので、リポジトリではなく scratchpad か業務データの置き場に置く。トークンの値は出力しない。
// 終了コード: 0 2xx（予行を含む）・1 使い方の誤り・2 受け口がエラーを返した
import {readFileSync, writeFileSync} from 'node:fs';
import {basename, extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {STAGING_ORIGIN, accessHeaders, accessToken, redact, selectOrgCookie, ORG_ID} from './staging-access.mjs';

export const MIME = Object.freeze({'.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'});
const ROLES = ['application', 'sketch', 'map', 'other'];
const KEY = /^[0-9A-Za-z-]{1,64}$/;
const ID = /^[1-9]\d{0,14}$/;

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['list', 'line', 'draft'].includes(command)) throw new Error('使い方: list | line | draft …（ファイルの頭の説明を見る）');
  const options = {command, org: null, out: null, work: null, request: null, version: null, body: null, docs: [], apply: false};
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--apply') { options.apply = true; continue; }
    const value = rest[i + 1];
    if (!value || !['--org', '--out', '--work', '--request', '--version', '--body', '--doc'].includes(flag)) throw new Error(`わからない指定: ${flag}`);
    i += 1;
    if (flag === '--org') { if (!ORG_ID.test(value)) throw new Error('--org は組織の id（1以上の整数）にする'); options.org = Number(value); }
    else if (flag === '--work') { if (!ID.test(value)) throw new Error('--work は作品の id にする'); options.work = Number(value); }
    else if (flag === '--version') { if (!ID.test(value)) throw new Error('--version は読んだ版（1以上の整数）にする'); options.version = Number(value); }
    else if (flag === '--request') { if (!KEY.test(value)) throw new Error('--request は依頼の識別子にする'); options.request = value; }
    else if (flag === '--doc') {
      const at = value.indexOf('=');
      const role = value.slice(0, at), path = value.slice(at + 1);
      if (at < 1 || !ROLES.includes(role) || !path) throw new Error(`--doc は <${ROLES.join('|')}>=<ファイル> にする`);
      if (!MIME[extname(path).toLowerCase()]) throw new Error(`--doc の形式は ${Object.keys(MIME).join('・')} だけ: ${path}`);
      options.docs.push({role, path});
    } else options[flag.slice(2)] = value;
  }
  if (options.command !== 'draft' && (options.apply || options.docs.length || options.body)) throw new Error('--apply・--doc・--body は draft にだけ付ける');
  if (options.command === 'line' && (!options.work || !options.request || !options.out)) throw new Error('line には --work・--request・--out が要る');
  if (options.command === 'draft' && (!options.work || !options.request || !options.version || !options.body)) throw new Error('draft には --work・--request・--version・--body が要る');
  return options;
}

// 下書きの本文を組み立てる（書類は base64）。状態を書いた下書きは断る
export function draftPayload(options, readBytes = (path) => readFileSync(path)) {
  const text = readBytes(options.body).toString('utf8').replace(/^﻿/, '');
  let draft;
  try { draft = JSON.parse(text); } catch { throw new Error(`下書きが JSON として読めない: ${options.body}`); }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error('下書きはオブジェクトにする');
  if ('state' in draft) throw new Error('下書きに状態を書かない（いつも準備。提出・許可は人が入れる）');
  if ('documents' in draft) throw new Error('書類は --doc で渡す');
  if (!Number.isSafeInteger(draft.officeId) || draft.officeId <= 0) throw new Error('下書きの officeId に、人が入れた提出先の id を書く（名前では足さない）');
  const documents = options.docs.map(({role, path}) => {
    const bytes = readBytes(path);
    return {role, fileName: basename(path), mimeType: MIME[extname(path).toLowerCase()], base64: Buffer.from(bytes).toString('base64'), byteLength: bytes.length};
  });
  return {...draft, documents};
}
// 予行で見せる中身（書類は名前・種類・大きさだけ）
export const draftSummary = (payload) => ({...payload, documents: payload.documents.map(({role, fileName, mimeType, byteLength}) => ({role, fileName, mimeType, byteLength}))});

export async function main(argv, {env = process.env, fetchImpl = fetch, stdout = console.log, stderr = console.error, writeFile = writeFileSync, readBytes, origin = STAGING_ORIGIN} = {}) {
  let options, token, payload;
  try {
    options = parseArgs(argv);
    if (options.command === 'draft') payload = draftPayload(options, readBytes);
  } catch (error) { stderr(`止まった: ${error.message}`); return 1; }
  const path = options.command === 'list' ? '/api/road-use-requests?state=requested'
    : options.command === 'line' ? `/api/production/${options.work}/road-use-requests/${options.request}/line.svg`
      : `/api/production/${options.work}/road-use-requests/${options.request}/draft`;
  if (options.command === 'draft' && !options.apply) {
    stdout(`予行（送っていない）: POST ${path}  If-Match: ${options.version}${options.org ? `  組織 ${options.org}` : ''}`);
    stdout(JSON.stringify(draftSummary(payload), null, 2));
    stdout('送るときは --apply を付ける');
    return 0;
  }
  try { token = accessToken(env); } catch (error) { stderr(`止まった: ${error.message}`); return 1; }
  const method = options.command === 'draft' ? 'POST' : 'GET';
  const headers = accessHeaders(token, method, origin);
  if (options.org) {
    try { headers.cookie = await selectOrgCookie({token, orgId: options.org, fetchImpl, origin}); } catch (error) { stderr(`止まった: ${error.message}`); return 2; }
  }
  if (method === 'POST') { headers['content-type'] = 'application/json'; headers['If-Match'] = String(options.version); }
  const body = method === 'POST' ? JSON.stringify({...payload, documents: payload.documents.map(({byteLength, ...d}) => d)}) : undefined;
  const response = await fetchImpl(origin + path, {method, headers, body, redirect: 'manual'});
  if (response.status >= 300 && response.status < 400) { stderr(`止まった: ${response.status}（Access のログイン画面へ回された。トークンと Service Auth のポリシーを確かめる）`); return 2; }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (options.out && response.ok) {
    writeFile(options.out, bytes);
    // 線の図は、航空写真の絵の上（aerial）か白い地（plain と理由）かを見出しで知らせる
    const map = options.command === 'line' ? response.headers?.get?.('x-line-map') : null;
    const reason = map === 'plain' ? response.headers.get('x-line-map-reason') : null;
    stdout(`${response.status} ${bytes.length} バイトを ${options.out} に保存した${map ? `（${map === 'aerial' ? '航空写真の上' : `白い地${reason ? `。${reason}` : ''}`}）` : ''}`);
  }
  else stdout(`${response.status} ${redact(new TextDecoder().decode(bytes), token)}`);
  return response.ok ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
