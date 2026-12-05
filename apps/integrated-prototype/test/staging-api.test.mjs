// scripts/staging-api.mjs（サービストークンで staging の受け口を呼ぶ道具）。値は架空。外へは送らない（fetch を差し替える）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseArgs, buildRequest, main, STAGING_ORIGIN} from '../scripts/staging-api.mjs';
import {GDRIVE_INDEX_PATH, GDRIVE_INDEX_MAX_CHARS, MAX_GDRIVE_INDEX_ROWS} from '../scripts/staging-access.mjs';

const ID = '0123456789abcdef0123456789abcdef.access';
const SECRET = 'fictional-secret-value';

test('呼べるのは /api/ の下だけで、GET に本文を付けず、--body と --manifest を一緒に使わない', () => {
  assert.deepEqual(parseArgs(['GET', '/api/session']), {method: 'GET', path: '/api/session', body: null, manifest: null, gdriveIndex: null, file: null, apply: false, out: null, org: null});
  for (const argv of [['DELETE', '/api/x'], ['GET', '/'], ['GET', 'https://example.invalid/api/x'], ['GET', '/api/../x'], ['GET', '/api/x y'],
    ['GET', '/api/x', '--body', 'a.json'], ['POST', '/api/x', '--body', 'a', '--manifest', 'b'], ['POST', '/api/x', '--nope', 'v'], ['GET', '/api/x', '--org', '0'], ['GET', '/api/x', '--org', 'ORG'], ['GET', '/api/x', '--org']])
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
});

test('目録は {manifest, dryRun} にし、--apply が無ければ dryRun。トークンは見出しにだけ載せる', () => {
  const tsv = '﻿key\tsize\tsha256\tuploaded_at\ncurrent/a.pdf\t1\t' + 'a'.repeat(64) + '\t2026-11-06T00:00:00+09:00\n';
  const dry = buildRequest(parseArgs(['POST', '/api/source-documents/import-r2-manifest', '--manifest', 'm.tsv']), {id: ID, secret: SECRET, readText: () => tsv});
  assert.equal(dry.url, `${STAGING_ORIGIN}/api/source-documents/import-r2-manifest`);
  assert.deepEqual(JSON.parse(dry.init.body), {manifest: tsv.slice(1), dryRun: true});
  assert.equal(dry.init.headers['CF-Access-Client-Id'], ID);
  assert.equal(dry.init.headers['CF-Access-Client-Secret'], SECRET);
  assert.equal(dry.init.redirect, 'manual', 'ログイン画面への転送を追わない');
  assert.equal(dry.init.headers.origin, STAGING_ORIGIN, '書き込みは Worker の Origin の確かめを通す');
  assert.equal(buildRequest(parseArgs(['GET', '/api/session']), {id: ID, secret: SECRET}).init.headers.origin, undefined, '読むだけなら Origin を付けない');
  assert.ok(!dry.url.includes(SECRET) && !dry.init.body.includes(SECRET));
  const apply = buildRequest(parseArgs(['POST', '/api/source-documents/import-r2-manifest', '--manifest', 'm.tsv', '--apply']), {id: ID, secret: SECRET, readText: () => tsv});
  assert.equal(JSON.parse(apply.init.body).dryRun, false);
  assert.throws(() => buildRequest(parseArgs(['GET', '/api/session']), {id: '', secret: SECRET}));
});

test('main はトークンの値を出力せず、2xx で 0・エラーで 2・転送で 2・使い方の誤りで 1 を返す', async () => {
  const out = []; const err = [];
  const env = {ON_STAGING_ACCESS_ID: ID, ON_STAGING_ACCESS_SECRET: SECRET};
  const respond = (status, text = '{"ok":true}') => async () => new Response(status >= 300 && status < 400 ? null : text, {status});
  assert.equal(await main(['GET', '/api/session'], {env, fetchImpl: respond(200), stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 0);
  assert.equal(await main(['GET', '/api/session'], {env, fetchImpl: respond(403, '{"ok":false}'), stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 2);
  assert.equal(await main(['GET', '/api/session'], {env, fetchImpl: respond(302), stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 2);
  assert.equal(await main(['GET', '/'], {env, fetchImpl: respond(200), stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 1);
  assert.equal(await main(['GET', '/api/session'], {env: {}, fetchImpl: respond(200), stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 1);
  for (const line of [...out, ...err]) assert.ok(!line.includes(SECRET) && !line.includes(ID), line);
});

test('--org は Cookie on_org で組織を選び、その組織になったと確かめてから本命を送る。なれなければ本命を送らずに止める', async () => {
  const env = {ON_STAGING_ACCESS_ID: ID, ON_STAGING_ACCESS_SECRET: SECRET};
  assert.equal(parseArgs(['POST', '/api/works', '--body', 'w.json', '--org', '7']).org, 7);
  // 架空の staging: 利用者 5 は組織 1（既定）と 7 に所属。所属していない組織の Cookie は既定の組織へ戻す
  const fake = (calls) => async (url, init) => {
    calls.push({path: new URL(url).pathname, method: init.method, cookie: init.headers.cookie ?? null});
    if (new URL(url).pathname === '/api/session') {
      const chosen = /^on_org=5:(\d+)$/.exec(init.headers.cookie ?? '')?.[1];
      const orgId = chosen && ['1', '7'].includes(chosen) ? Number(chosen) : 1;
      return new Response(JSON.stringify({ok: true, user: {id: 5, orgId}}), {status: 200});
    }
    return new Response('{"ok":true,"id":1}', {status: 201});
  };
  const ok = [];
  assert.equal(await main(['POST', '/api/works', '--body', 'w.json', '--org', '7'], {env, fetchImpl: fake(ok), stdout: () => {}, stderr: () => {}, readText: () => '{}'}), 0);
  assert.deepEqual(ok.at(-1), {path: '/api/works', method: 'POST', cookie: 'on_org=5:7'});
  const ng = []; const err = [];
  assert.equal(await main(['POST', '/api/works', '--body', 'w.json', '--org', '9'], {env, fetchImpl: fake(ng), stdout: () => {}, stderr: (l) => err.push(l), readText: () => '{}'}), 2);
  assert.ok(ng.every((c) => c.path === '/api/session'), '所属していない組織では本命（POST /api/works）を送らない');
  assert.match(err.join(''), /組織 9 を選べなかった/);
});

// 架空の目印の一覧（gdrive-index-*.tsv の形）。場所とファイル ID が出力に出ないことを見る
const GDRIVE_HEADER = 'location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote';
const GDRIVE_LOCATION = 'current/ORG/F01_企画/架空の秘密の企画書.gdoc';
const GDRIVE_FILE_ID = 'FakeDocId_Staging_0001';
const GDRIVE_ROW = `${GDRIVE_LOCATION}\t${GDRIVE_FILE_ID}\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t`;
const GDRIVE_TSV = `${GDRIVE_HEADER}\n${GDRIVE_ROW}\n`;
const utf8 = (text) => new TextEncoder().encode(text);
const GDRIVE_FILE = 'C:\\Users\\fict\\AppData\\Local\\OpeningNight\\business-data-r2\\gdrive-index-20261127T010203.tsv';
const ENV = {ON_STAGING_ACCESS_ID: ID, ON_STAGING_ACCESS_SECRET: SECRET};
const COUNTS = {new: 1, updated: 0, same: 0, older: 0, superseded: 0, rejected: 0};
const reply = (status, body) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), {status});
const gdriveRun = async (argv, {fetchImpl, bytes = utf8(GDRIVE_TSV)} = {}) => {
  const out = []; const err = []; const sent = [];
  const fetchSpy = async (url, init) => { sent.push(init.body === undefined ? null : JSON.parse(init.body)); return (fetchImpl ?? reply(200, {ok: true, dryRun: true, counts: COUNTS, written: 0, rejected: []}))(url, init); };
  const code = await main(argv, {env: ENV, fetchImpl: fetchSpy, stdout: (l) => out.push(String(l)), stderr: (l) => err.push(String(l)), readBytes: () => bytes});
  for (const line of [...out, ...err]) for (const hidden of [GDRIVE_LOCATION, GDRIVE_FILE_ID, '架空の秘密', SECRET, ID]) assert.ok(!line.includes(hidden), `${hidden} を出さない: ${line}`);
  return {code, out, err, sent};
};
const DRY = ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', GDRIVE_FILE];

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧は POST import-gdrive-index の {index, dryRun} にし、--apply が無ければ dryRun。ほかの受け口・本文・保存先・別の名前のファイル・2つ目の --gdrive-index とは組まない', () => {
  const dry = buildRequest(parseArgs(DRY), {id: ID, secret: SECRET, readBytes: () => utf8(`\uFEFF${GDRIVE_TSV}`)});
  assert.equal(dry.url, `${STAGING_ORIGIN}${GDRIVE_INDEX_PATH}`);
  assert.deepEqual(JSON.parse(dry.init.body), {index: GDRIVE_TSV, dryRun: true}, '頭の BOM は外す');
  assert.equal(dry.init.headers.origin, STAGING_ORIGIN);
  const apply = buildRequest(parseArgs([...DRY, '--apply']), {id: ID, secret: SECRET, readBytes: () => utf8(GDRIVE_TSV)});
  assert.equal(JSON.parse(apply.init.body).dryRun, false, '書くのは --apply だけ');
  for (const argv of [['POST', '/api/source-documents/import-r2-manifest', '--gdrive-index', 'gdrive-index-x.tsv'], ['PUT', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv', '--body', 'b.json'], ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv', '--manifest', 'm.tsv'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv', '--out', 'o.json'], ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'manifest-latest.tsv'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv/other.json'], ['POST', GDRIVE_INDEX_PATH, '--gdrive-index'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-a.tsv', '--gdrive-index', 'gdrive-index-b.tsv']])
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
});

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧の応答は件数と断った行の行番号・理由だけを出し、一覧の場所・ファイル ID・トークンを出力しない。error は長さに上限', async () => {
  // 架空の staging が、万一ほかの欄（場所・ファイル ID・トークン）を返しても出力しない
  const echo = reply(200, {ok: true, dryRun: true, counts: COUNTS, written: 0, rejected: [], rows: [{location: GDRIVE_LOCATION, fileId: GDRIVE_FILE_ID}], token: SECRET});
  const ok = await gdriveRun(DRY, {fetchImpl: echo});
  assert.equal(ok.code, 0);
  assert.equal(ok.sent[0].dryRun, true, '既定は予行');
  assert.deepEqual(ok.out, [`予行（dryRun: true。書いていない）: 200 ${JSON.stringify({ok: true, dryRun: true, counts: COUNTS, written: 0, rejected: []})}`]);
  const applied = await gdriveRun([...DRY, '--apply'], {fetchImpl: reply(200, {ok: true, dryRun: false, counts: COUNTS, written: 1, rejected: []})});
  assert.equal(applied.code, 0);
  assert.match(applied.out[0], /^本取り込み: 200 .*"written":1/);
  const long = await gdriveRun([...DRY, '--apply'], {fetchImpl: reply(403, {ok: false, error: `管理者だけ${'あ'.repeat(500)}${SECRET}`})});
  assert.equal(long.code, 2);
  assert.match(long.out[0], /^止まった: 403 /);
  assert.ok(JSON.parse(long.out[0].replace(/^止まった: 403 /, '')).error.length <= 201, 'error は 200 字まで');
  // 非 gdrive の出力もトークンを伏せる
  const plain = []; 
  assert.equal(await main(['GET', '/api/session'], {env: ENV, fetchImpl: reply(200, `{"echo":"${SECRET}"}`), stdout: (l) => plain.push(l), stderr: () => {}}), 0);
  assert.ok(!plain.join('').includes(SECRET), plain.join(''));
});

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧は 2xx でも JSON でない・ok が true でなければ止まった（2）、断った行があれば警告して 3。「本取り込み」の見出しは付けない', async () => {
  const html = await gdriveRun([...DRY, '--apply'], {fetchImpl: reply(200, `<html>${GDRIVE_FILE_ID}</html>`)});
  assert.deepEqual([html.code, /^止まった: 200（応答が JSON として読めない/.test(html.out[0])], [2, true], html.out[0]);
  const notOk = await gdriveRun([...DRY, '--apply'], {fetchImpl: reply(200, {ok: false, error: '架空の誤り'})});
  assert.equal(notOk.code, 2);
  assert.ok(!notOk.out.join('').includes('本取り込み'), notOk.out.join(''));
  assert.match(notOk.out[0], /^止まった: 200 /);
  const rejected = await gdriveRun(DRY, {fetchImpl: reply(200, {ok: true, dryRun: true, counts: {...COUNTS, rejected: 2}, written: 0, rejected: [{line: 3, reason: '種類は docx・xlsx・pptx のどれかにしてください', location: GDRIVE_LOCATION}, {line: 5, reason: '架空'}]})});
  assert.equal(rejected.code, 3);
  assert.match(rejected.out[0], /"rejected":\[\{"line":3,"reason":"種類は docx・xlsx・pptx のどれかにしてください"\},\{"line":5,"reason":"架空"\}\]/);
  assert.match(rejected.out[0], /注意: 入れない行が 2 件ある.*-Apply に進まない/s);
});

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧は送る前に UTF-8・中身・上限を確かめ、Shift_JIS・UTF-16LE・空・見出しだけ・上限超えは送らずに止める（1）。CRLF は読める', async () => {
  const sjis = Uint8Array.from([...utf8(`${GDRIVE_HEADER}\ncurrent/`), 0x89, 0xCB, 0x8B, 0xF3, ...utf8('.gdoc\tFakeDocId_0001\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t\n')]);
  const utf16 = Uint8Array.from([0xFF, 0xFE, ...[...GDRIVE_TSV].flatMap((ch) => { const c = ch.charCodeAt(0); return [c & 0xFF, c >> 8]; })]);
  const rows = (n) => `${GDRIVE_HEADER}\n${Array.from({length: n}, (_, k) => `current/a${k}.gdoc\tFakeDocId_${String(k).padStart(6, '0')}\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t`).join('\n')}\n`;
  for (const [label, bytes, pattern] of [
    ['Shift_JIS', sjis, /UTF-8 として読めない（Shift_JIS/], ['UTF-16LE', utf16, /UTF-16/], ['空', new Uint8Array(), /空/], ['見出しだけ', utf8(`${GDRIVE_HEADER}\r\n`), /見出しだけ/],
    ['行の上限', utf8(rows(MAX_GDRIVE_INDEX_ROWS + 1)), /上限（256,000字・400行）を超える（.*401行）。送らない/],
    ['字の上限', utf8(`${GDRIVE_HEADER}\n${GDRIVE_ROW.replace('架空の秘密の企画書', 'あ'.repeat(GDRIVE_INDEX_MAX_CHARS))}\n`), /上限（256,000字・400行）を超える/],
  ]) {
    const run = await gdriveRun(DRY, {bytes});
    assert.equal(run.code, 1, label);
    assert.equal(run.sent.length, 0, `${label}: 送らない`);
    assert.match(run.err.join(''), pattern, label);
  }
  const crlf = await gdriveRun(DRY, {bytes: utf8(GDRIVE_TSV.replaceAll('\n', '\r\n'))});
  assert.equal(crlf.code, 0);
  assert.equal(crlf.sent[0].index, GDRIVE_TSV.replaceAll('\n', '\r\n'), 'CRLF のまま送る（受け口が読む）');
  const exact = await gdriveRun(DRY, {bytes: utf8(rows(MAX_GDRIVE_INDEX_ROWS))});
  assert.equal(exact.code, 0, '上限ちょうどは送る');
});

test('--if-match は読んだ版を見出し If-Match に載せる。GET には付けず、整数でない版は送らずに止める', () => {
  const token = {id: 'id.access', secret: 'secret-value'};
  const put = buildRequest(parseArgs(['PUT', '/api/production/24', '--body', 'b.json', '--if-match', '16']), {...token, readText: () => '{}'});
  assert.equal(put.init.headers['If-Match'], '16');
  assert.equal(buildRequest(parseArgs(['PUT', '/api/production/24', '--body', 'b.json']), {...token, readText: () => '{}'}).init.headers['If-Match'], undefined);
  assert.throws(() => parseArgs(['GET', '/api/production', '--if-match', '16']), /GET に --if-match は付けない/);
  assert.throws(() => parseArgs(['PUT', '/api/production/24', '--if-match', 'abc']), /--if-match は読んだ版/);
});

test('FR-PLAN-TRIAL-019 --file は原本を本文の {fileName, base64} に入れ、--body の欄と合わせる。--apply が無ければ送らずに名前と大きさだけを見せ、POST 以外・2つ目の --file・空のファイルは止める', async () => {
  const bytes = Buffer.from('fictional-xlsx-bytes');
  const readBytes = () => bytes;
  const readText = () => '{"kind":"trial","note":"架空"}';
  const request = buildRequest(parseArgs(['POST', '/api/planning/kikaku/45/documents', '--file', 'dir/試算_架空.xlsx', '--body', 'b.json', '--apply']), {id: ID, secret: SECRET, readBytes, readText});
  assert.deepEqual(JSON.parse(request.init.body), {kind: 'trial', note: '架空', fileName: '試算_架空.xlsx', base64: bytes.toString('base64')});
  assert.equal(request.init.headers['content-type'], 'application/json');
  for (const argv of [['GET', '/api/x', '--file', 'a.xlsx'], ['POST', '/api/x', '--file', 'a', '--file', 'b'], ['POST', '/api/x', '--file', 'a', '--manifest', 'm.tsv']])
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
  assert.throws(() => buildRequest(parseArgs(['POST', '/api/x', '--file', 'a']), {id: ID, secret: SECRET, readBytes: () => Buffer.alloc(0)}), /空のファイル/);
  assert.throws(() => buildRequest(parseArgs(['POST', '/api/x', '--file', 'a', '--body', 'b']), {id: ID, secret: SECRET, readBytes, readText: () => '[1]'}), /object/);
  const sent = []; const out = [];
  const env = {ON_STAGING_ACCESS_ID: ID, ON_STAGING_ACCESS_SECRET: SECRET};
  const fetchImpl = async (url) => { sent.push(url); return new Response('{"ok":true}', {status: 201}); };
  assert.equal(await main(['POST', '/api/planning/kikaku/45/documents', '--file', 'a.xlsx'], {env, fetchImpl, readBytes, stdout: (l) => out.push(l), stderr: () => {}}), 0);
  assert.deepEqual(sent, [], '--apply が無ければ送らない');
  assert.match(out.at(-1), /送っていない（予行）.*a\.xlsx（20 バイト）/);
  assert.equal(await main(['POST', '/api/planning/kikaku/45/documents', '--file', 'a.xlsx', '--apply'], {env, fetchImpl, readBytes, stdout: (l) => out.push(l), stderr: () => {}}), 0);
  assert.deepEqual(sent, [`${STAGING_ORIGIN}/api/planning/kikaku/45/documents`]);
});
