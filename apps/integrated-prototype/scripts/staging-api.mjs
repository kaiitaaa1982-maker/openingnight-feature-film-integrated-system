// staging の統合システムの受け口を、Cloudflare Access のサービストークンで呼ぶ（会社ルートの plans/2026-11-06-r2-ingest.md の B）。
// ふつうは staging-api.ps1 から呼ぶ（DPAPI で保存したトークンを環境変数 ON_STAGING_ACCESS_ID・ON_STAGING_ACCESS_SECRET に渡す）。
// トークンの値は出力しない。呼べるのは /api/ の下だけ。
//   node scripts/staging-api.mjs <GET|POST|PUT|PATCH> <受け口> [--body <JSON のファイル>] [--manifest <目録の TSV>] [--gdrive-index <gdrive-index-*.tsv>] [--apply] [--out <保存先>] [--org <組織の id>] [--if-match <版>]
// --org は操作する組織を選ぶ（画面の組織の切替と同じ Cookie on_org を付ける）。先に /api/session でその組織になったかを確かめ、
// なっていなければ（所属していない・無効で既定の組織へ戻った）本命の要求を送らずに止める。付けなければ既定の組織で動く。
// --manifest は POST /api/source-documents/import-r2-manifest の本文 {manifest, dryRun} を作る（--apply が無ければ dryRun: true）。
// --gdrive-index は POST /api/source-documents/import-gdrive-index の本文 {index, dryRun} を作る（同じく --apply が無ければ dryRun: true）。
// 送る前に UTF-8・中身の有無・受け口の上限を確かめる。一覧の中身は出力せず、応答の件数と断った行の行番号・理由だけを出す
// （代表 2026-11-27 の決定 A。core の runbooks/17 の 12f）。応答の出力はどれもトークンの値を伏せる（redact）。
// --file は原本のファイルを本文の {fileName, base64} に入れる（企画に原本を置く POST /api/planning/kikaku/:projectId/documents など。
// 会社ルートの plans/2026-11-28-ai-input-first.md）。ほかの欄（kind など）は --body の JSON に書く。--apply が無ければ送らず、名前と大きさだけを見せる
// 終了コード: 0 2xx・1 使い方の誤り・2 受け口がエラーを返した（--gdrive-index は 2xx でも JSON でない・ok が true でないとき）・3 --gdrive-index で入れない行があった
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {basename} from 'node:path';
import {selectOrgCookie, ORG_ID, redact, assertGdriveIndexOptions, readGdriveIndex, gdriveIndexBody, gdriveIndexReport} from './staging-access.mjs';

export const STAGING_ORIGIN = 'https://staging.example.invalid';

export function parseArgs(argv) {
  const [method, path, ...rest] = argv;
  if (!['GET', 'POST', 'PUT', 'PATCH'].includes(method)) throw new Error('使い方: <GET|POST|PUT|PATCH> <受け口> …');
  if (typeof path !== 'string' || !path.startsWith('/api/') || /[\s#]|\.\./.test(path)) throw new Error('受け口は /api/ で始まる道にする');
  const options = {method, path, body: null, manifest: null, gdriveIndex: null, file: null, apply: false, out: null, org: null};
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--apply') { options.apply = true; continue; }
    const value = rest[i + 1];
    if (flag === '--gdrive-index' && options.gdriveIndex) throw new Error('--gdrive-index は1つだけ渡す（分けたファイルは1つずつ流す）');
    if (flag === '--file' && options.file) throw new Error('--file は1つだけ渡す（原本は1つずつ置く）');
    if (!['--body', '--manifest', '--gdrive-index', '--file', '--out', '--org', '--if-match'].includes(flag) || !value) throw new Error(`わからない指定: ${flag}`);
    if (flag === '--if-match') { if (!/^\d{1,15}$/.test(value)) throw new Error('--if-match は読んだ版（0以上の整数）にする'); options.ifMatch = value; i += 1; continue; }
    if (flag === '--org' && !ORG_ID.test(value)) throw new Error('--org は組織の id（1以上の整数）にする');
    options[flag === '--gdrive-index' ? 'gdriveIndex' : flag.slice(2)] = flag === '--org' ? Number(value) : value; i += 1;
  }
  if (options.body && options.manifest) throw new Error('--body と --manifest は一緒に使わない');
  if (options.gdriveIndex) assertGdriveIndexOptions(options);
  if (options.file && (method !== 'POST' || options.manifest || options.gdriveIndex)) throw new Error('--file は POST で、--manifest・--gdrive-index と組まない');
  if ((options.body || options.manifest) && method === 'GET') throw new Error('GET に本文は付けない');
  if (options.ifMatch && method === 'GET') throw new Error('GET に --if-match は付けない');
  return options;
}

export function buildRequest(options, {id, secret, readText = (file) => readFileSync(file, 'utf8'), readBytes = (file) => readFileSync(file), orgCookie = null}) {
  if (!id || !secret) throw new Error('トークンが渡されていない（staging-api.ps1 から呼ぶ）');
  let body;
  if (options.manifest) body = JSON.stringify({manifest: readText(options.manifest).replace(/^\uFEFF/, ''), dryRun: !options.apply});
  else if (options.gdriveIndex) body = gdriveIndexBody(readGdriveIndex(readBytes(options.gdriveIndex)), options.apply);
  else if (options.file) {
    let fields = {};
    if (options.body) {
      try { fields = JSON.parse(readText(options.body).replace(/^\uFEFF/, '')); } catch { throw new Error('--body の JSON を読めない'); }
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('--file と組む --body は JSON の object にする');
    }
    const bytes = readBytes(options.file);
    if (!bytes.length) throw new Error('空のファイルは送らない');
    body = JSON.stringify({...fields, fileName: basename(options.file), base64: Buffer.from(bytes).toString('base64')});
    options.fileSummary = `${basename(options.file)}（${bytes.length} バイト）`;
  } else if (options.body) body = readText(options.body).replace(/^\uFEFF/, '');
  const headers = {'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret, accept: 'application/json'};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (orgCookie) headers.cookie = orgCookie;
  // 版で止める受け口（PUT /api/production/:workId など）は、読んだ版を If-Match で渡す
  if (options.ifMatch) headers['If-Match'] = options.ifMatch;
  // 書き込みは Worker の isSafeCloudRequest が Origin を staging の起点と同じかで確かめる（無いと 403）
  if (options.method !== 'GET') headers.origin = STAGING_ORIGIN;
  return {url: STAGING_ORIGIN + options.path, init: {method: options.method, headers, body, redirect: 'manual'}};
}

export async function main(argv, {env = process.env, fetchImpl = fetch, stdout = console.log, stderr = console.error, writeFile = writeFileSync, readText, readBytes} = {}) {
  let options; let request;
  const id = env.ON_STAGING_ACCESS_ID, secret = env.ON_STAGING_ACCESS_SECRET;
  try {
    options = parseArgs(argv);
    request = buildRequest(options, {id, secret, ...(readText ? {readText} : {}), ...(readBytes ? {readBytes} : {})});
  } catch (error) { stderr(`止まった: ${redact(error.message, {id, secret})}`); return 1; }
  if (options.file && !options.apply) { stdout(`送っていない（予行）: ${options.method} ${options.path} に ${options.fileSummary}。送るときは --apply を付ける`); return 0; }
  if (options.org) {
    let orgCookie;
    try { orgCookie = await selectOrgCookie({token: {id, secret}, orgId: options.org, fetchImpl}); } catch (error) { stderr(`止まった: ${error.message}`); return 2; }
    request = buildRequest(options, {id, secret, orgCookie, ...(readText ? {readText} : {}), ...(readBytes ? {readBytes} : {})});
  }
  const response = await fetchImpl(request.url, request.init);
  if (response.status >= 300 && response.status < 400) { stderr(`止まった: ${response.status}（Access のログイン画面へ回された。トークンと Service Auth のポリシーを確かめる）`); return 2; }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (options.out) { writeFile(options.out, bytes); stdout(`${response.status} ${bytes.length} バイトを ${options.out} に保存した`); }
  else if (options.gdriveIndex) {
    const report = gdriveIndexReport(response.status, new TextDecoder().decode(bytes), {apply: options.apply});
    stdout(redact(report.line, {id, secret}));
    return report.code;
  } else stdout(redact(`${response.status} ${new TextDecoder().decode(bytes)}`, {id, secret}));
  return response.ok ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
