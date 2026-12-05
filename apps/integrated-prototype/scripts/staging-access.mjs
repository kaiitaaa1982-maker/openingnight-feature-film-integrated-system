// staging の統合システムの受け口を、Cloudflare Access のサービストークンで呼ぶときの共通の決まり（会社ルートの plans/2026-11-06-r2-ingest.md の B・C）。
// トークンは環境変数 ON_STAGING_ACCESS_ID・ON_STAGING_ACCESS_SECRET で受け取り（ps1 が DPAPI の登録から子のプロセスにだけ渡す）、
// CF-Access-Client-Id・CF-Access-Client-Secret の見出しにだけ載せる。値は出力しない・URL や本文に入れない。
// 呼べるのは /api/ の下だけ。Access のログイン画面への転送は追わない（redirect: 'manual'）。
// 書き込み（POST・PUT・PATCH・DELETE）は Worker が Origin を確かめる（cloud-security.mjs の isSafeCloudRequest）ので、Origin に staging の起点を載せる。

import {GDRIVE_INDEX_MAX_CHARS, GDRIVE_INDEX_HEADER} from '../src/source-documents/gdrive-index-model.mjs';
import {MAX_GDRIVE_INDEX_ROWS} from '../src/source-documents/gdrive-documents-store.mjs';

export const STAGING_ORIGIN = 'https://staging.example.invalid';
export const ACCESS_ENV = Object.freeze({id: 'ON_STAGING_ACCESS_ID', secret: 'ON_STAGING_ACCESS_SECRET'});

export function accessToken(env = process.env) {
  const id = env[ACCESS_ENV.id], secret = env[ACCESS_ENV.secret];
  if (!id || !secret) throw new Error(`トークンが渡されていない（${ACCESS_ENV.id}・${ACCESS_ENV.secret}。ps1 から呼ぶ）`);
  return {id, secret};
}

export function assertApiPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/api/') || /[\s#]|\.\./.test(path)) throw new Error('受け口は /api/ で始まる道にする');
  return path;
}

// origin は書き込みの Origin と組織の確かめの宛先。既定は staging（本番は production-api.mjs が渡す）
export function accessHeaders({id, secret}, method = 'GET', origin = STAGING_ORIGIN) {
  if (!id || !secret) throw new Error('トークンが渡されていない');
  const headers = {'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret, accept: 'application/json'};
  if (method !== 'GET' && method !== 'HEAD') headers.origin = origin;
  return headers;
}

// 操作する組織を選ぶ（画面の組織の切替と同じ Cookie on_org＝利用者ID:組織ID）。利用者 ID は /api/session で読み、
// Cookie を付けた /api/session の orgId が選んだ組織になったかを確かめる。なれなければ（所属していない・無効で既定の組織へ戻った）投げる。
// 返すのは Cookie の見出しの値。呼ぶ側は本命の要求にだけ付ける（確かめる前に書き込みを送らない）
// 使い捨て DB へは origin と headers（ログインの Cookie を含む GET の見出し）を渡す。headers の cookie には on_org を足して送る
export const ORG_ID = /^[1-9]\d{0,14}$/;
export async function selectOrgCookie({token, orgId, fetchImpl = fetch, origin = STAGING_ORIGIN, headers = null}) {
  if (!ORG_ID.test(String(orgId))) throw new Error('組織は id（1以上の整数）で指定する');
  const base = headers ?? accessHeaders(token, 'GET', origin);
  const session = async (cookie) => {
    const sent = [base.cookie, cookie].filter(Boolean).join('; ');
    const response = await fetchImpl(origin + '/api/session', {method: 'GET', redirect: 'manual', headers: {...base, ...(sent ? {cookie: sent} : {})}});
    return response.ok ? (await response.json())?.user ?? null : null;
  };
  const me = await session(null);
  if (!me) throw new Error('/api/session が読めない（組織を選ぶ前の確かめ）');
  const cookie = `on_org=${Number(me.id)}:${Number(orgId)}`;
  if (Number((await session(cookie))?.orgId) !== Number(orgId)) throw new Error(`組織 ${orgId} を選べなかった（所属していないか無効）。本命の要求は送っていない`);
  return cookie;
}

// 返った応答の中身に、万一トークンが写っていても出力しない
export function redact(text, {id, secret}) {
  let out = String(text);
  for (const value of [secret, id]) if (value) out = out.split(value).join('***');
  return out;
}

// Google の文書の目印の一覧（代表の PC の gdrive-index-*.tsv）を取り込む口（代表 2026-11-27 の決定 A。core の runbooks/17 の 12f）。
// staging-api.mjs・production-api.mjs の --gdrive-index が使う。本文は {index, dryRun} で、--apply が無ければ dryRun: true（staging の予行）。
// 本番の production-api.mjs は、ほかの書き込みと同じく --apply が無ければ送らず、gdriveIndexPreview の概要だけを出す。
// 一覧の中身（場所・ファイル ID）は出力しない。出すのは応答の件数と、断った行の行番号・理由だけ（gdriveIndexReport）
export const GDRIVE_INDEX_PATH = '/api/source-documents/import-gdrive-index';
// 上限は受け口と同じ定数（字数は gdrive-index-model.mjs、行数は gdrive-documents-store.mjs）。超えれば送らずに止める
export {GDRIVE_INDEX_MAX_CHARS, MAX_GDRIVE_INDEX_ROWS};
// 応答の error の文を出す長さの上限
export const GDRIVE_ERROR_MAX_CHARS = 200;
// 予行（または本取り込み）で断った行があったときの終了コード（そのまま --apply へ進まない）
export const GDRIVE_REJECTED_EXIT = 3;
const GDRIVE_INDEX_FILE = /^gdrive-index-[^/\\]*\.tsv$/i;
const fileName = (file) => String(file).split(/[/\\]/).at(-1);

// 指定の組み合わせを確かめる（POST で、この受け口だけ。本文・保存先と一緒に使わない。名前は gdrive-index-*.tsv）
export function assertGdriveIndexOptions(options) {
  if (options.method !== 'POST' || options.path !== GDRIVE_INDEX_PATH) throw new Error(`--gdrive-index は POST ${GDRIVE_INDEX_PATH} にだけ付ける`);
  if (options.body || options.manifest || options.out) throw new Error('--gdrive-index は --body・--manifest・--out と一緒に使わない');
  if (!GDRIVE_INDEX_FILE.test(fileName(options.gdriveIndex))) throw new Error('--gdrive-index には同期の道具が書いた gdrive-index-<日時>.tsv を渡す');
}

// ファイルのバイト列を UTF-8 の一覧として読み、送る前に受け口の上限と中身の有無を確かめる。→ {text, rows, chars}
// 誤りの文には中身を入れない（行数・字数・文字コードの見当だけ）
export function readGdriveIndex(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (data.length === 0) throw new Error('一覧のファイルが空。同期の道具（business-data-r2.ps1 -Mode GoogleExport）を流し直す');
  const utf16 = (data[0] === 0xFF && data[1] === 0xFE) || (data[0] === 0xFE && data[1] === 0xFF) || (data.length > 1 && data[1] === 0 && data[0] !== 0);
  if (utf16) throw new Error('一覧が UTF-16 で保存されている（表の計算ソフトやメモ帳で保存し直した？）。同期の道具が書いた UTF-8 のファイルをそのまま渡す');
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(data); } catch {
    throw new Error('一覧が UTF-8 として読めない（Shift_JIS などで保存し直した？）。同期の道具が書いた UTF-8 のファイルをそのまま渡す');
  }
  text = text.replace(/^﻿/, '');
  const lines = text.split(/\r\n|\n|\r/).filter((line) => line !== '');
  const rows = lines.length - (lines[0] === GDRIVE_INDEX_HEADER ? 1 : 0);
  if (rows === 0) throw new Error('一覧に文書の行が無い（見出しだけ）。送らない');
  if (text.length > GDRIVE_INDEX_MAX_CHARS || rows > MAX_GDRIVE_INDEX_ROWS) {
    throw new Error(`一覧が受け口の上限（${GDRIVE_INDEX_MAX_CHARS.toLocaleString('en-US')}字・${MAX_GDRIVE_INDEX_ROWS}行）を超える（${text.length.toLocaleString('en-US')}字・${rows}行）。送らない。`
      + `見出しを残して${MAX_GDRIVE_INDEX_ROWS}行ずつのファイル（名前は gdrive-index-<日時>-1.tsv など）に分けて順に流すか、同期の道具の出力を分ける`);
  }
  return {text, rows, chars: text.length};
}

export const gdriveIndexBody = (index, apply) => JSON.stringify({index: index.text, dryRun: !apply});

// 本番で --apply が無いときに見せる概要（中身は出さない）
export const gdriveIndexPreview = (file, index) => `一覧 ${fileName(file)}（文書の行 ${index.rows}行・${index.chars.toLocaleString('en-US')}字。中身は出さない）`;

// 応答 → {line: 出す1行, code: 終了コード}。件数・written・error（長さに上限）と、断った行の行番号・理由だけを出す。
// 2xx でも JSON でない・ok が true でなければ 2。断った行があれば警告を足して 3（そのまま --apply へ進まない）
export function gdriveIndexReport(status, text, {apply = false} = {}) {
  const success = status >= 200 && status < 300;
  let body;
  try { body = JSON.parse(text); } catch { return {line: `止まった: ${status}（応答が JSON として読めない。${String(text).length}字。中身は出さない）`, code: 2}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {line: `止まった: ${status}（応答の形が違う）`, code: 2};
  const picked = {};
  for (const field of ['ok', 'dryRun', 'counts', 'written', 'maxChars', 'maxRows', 'validRows']) if (body[field] !== undefined) picked[field] = body[field];
  if (body.error !== undefined) {
    const error = String(body.error);
    picked.error = error.length > GDRIVE_ERROR_MAX_CHARS ? `${error.slice(0, GDRIVE_ERROR_MAX_CHARS)}…` : error;
  }
  if (Array.isArray(body.rejected)) picked.rejected = body.rejected.map((row) => ({line: row?.line, reason: String(row?.reason ?? '').slice(0, GDRIVE_ERROR_MAX_CHARS)}));
  const json = JSON.stringify(picked);
  if (!success || body.ok !== true) return {line: `止まった: ${status} ${json}`, code: 2};
  const head = apply && body.dryRun === false ? '本取り込み' : '予行（dryRun: true。書いていない）';
  const rejected = Number(body.counts?.rejected ?? 0);
  if (rejected > 0) {
    return {line: `${head}: ${status} ${json}\n注意: 入れない行が ${rejected} 件ある（行番号と理由は上）。一覧を確かめるまで${apply ? ' 次の取り込みに' : ' -Apply に'}進まない`, code: GDRIVE_REJECTED_EXIT};
  }
  return {line: `${head}: ${status} ${json}`, code: 0};
}
