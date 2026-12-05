// scripts/production-api.mjs（サービストークンで本番の受け口を呼ぶ道具）。値は架空。外へは送らない（fetch を差し替える）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseArgs, buildRequest, main, productionToken, PRODUCTION_ORIGIN, PROXY_PLACEHOLDER} from '../scripts/production-api.mjs';
import {GDRIVE_INDEX_PATH} from '../scripts/staging-access.mjs';

const ID = '0123456789abcdef0123456789abcdef.access';
const SECRET = 'fictional-production-secret';
const PC = {ON_PRODUCTION_ACCESS_ID: ID, ON_PRODUCTION_ACCESS_SECRET: SECRET};
const CLOUD = {ON_PRODUCTION_ACCESS_ID: ID, ON_PRODUCTION_ACCESS_SECRET_VIA_PROXY: '1'};
const BODY = JSON.stringify({kind: 'facility', place: '架空の集会室'});

const recorder = (status = 200, text = '{"ok":true}') => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({url, init}); return new Response(status >= 300 && status < 400 ? null : text, {status}); };
  return {calls, fetchImpl};
};
const sink = () => { const lines = []; return {lines, fn: (l) => lines.push(String(l))}; };

test('トークンは PC では Secret を環境変数から、クラウドではプロキシが付ける仮の値にする。Client ID の形が違えば止める', () => {
  assert.deepEqual(productionToken(PC), {id: ID, secret: SECRET, viaProxy: false});
  assert.deepEqual(productionToken(CLOUD), {id: ID, secret: PROXY_PLACEHOLDER, viaProxy: true});
  assert.throws(() => productionToken({ON_PRODUCTION_ACCESS_ID: ID}), /ON_PRODUCTION_ACCESS_SECRET/);
  assert.throws(() => productionToken({ON_PRODUCTION_ACCESS_ID: 'not-an-id', ON_PRODUCTION_ACCESS_SECRET: SECRET}), /形が違う/);
  assert.throws(() => productionToken({}), /ON_PRODUCTION_ACCESS_ID/);
});

test('呼べるのは /api/ の下だけで、GET に本文と --apply を付けない', () => {
  assert.deepEqual(parseArgs(['GET', '/api/session']), {method: 'GET', path: '/api/session', body: null, gdriveIndex: null, apply: false, out: null, org: null});
  for (const argv of [['DELETE', '/api/x'], ['GET', '/'], ['GET', 'https://example.invalid/api/x'], ['GET', '/api/../x'],
    ['GET', '/api/x', '--body', 'a.json'], ['GET', '/api/x', '--apply'], ['POST', '/api/x', '--manifest', 'm'], ['POST', '/api/x', '--org', '0']])
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
});

test('要求は本番の起点へ送り、トークンは見出しにだけ載せ、書き込みには本番の Origin を付ける', () => {
  const post = buildRequest(parseArgs(['POST', '/api/permits', '--body', 'b.json']), {id: ID, secret: SECRET, readText: () => `﻿${BODY}`});
  assert.equal(post.url, `${PRODUCTION_ORIGIN}/api/permits`);
  assert.equal(post.init.headers.origin, PRODUCTION_ORIGIN);
  assert.equal(post.init.headers['CF-Access-Client-Id'], ID);
  assert.equal(post.init.headers['CF-Access-Client-Secret'], SECRET);
  assert.equal(post.init.redirect, 'manual');
  assert.equal(post.init.body, BODY);
  assert.ok(!post.url.includes(SECRET) && !post.init.body.includes(SECRET));
  assert.equal(buildRequest(parseArgs(['GET', '/api/session']), {id: ID, secret: SECRET}).init.headers.origin, undefined);
  assert.throws(() => buildRequest(parseArgs(['POST', '/api/x', '--body', 'b.json']), {id: ID, secret: SECRET, readText: () => '{壊れた'}), /JSON/);
});

test('書き込みは --apply が無ければ本番へ1件も送らず、送る内容を見せて 0 を返す', async () => {
  const {calls, fetchImpl} = recorder();
  const out = sink(); const err = sink();
  const code = await main(['POST', '/api/permits', '--body', 'b.json', '--org', '3'], {env: PC, fetchImpl, stdout: out.fn, stderr: err.fn, readText: () => BODY});
  assert.equal(code, 0);
  assert.equal(calls.length, 0, '組織の確かめも含めて何も送らない');
  assert.match(out.lines.join('\n'), /予行/);
  assert.match(out.lines.join('\n'), /架空の集会室/);
});

test('--apply では組織を確かめてから本命を送り、その組織でなければ本命を送らない', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({url, init});
    if (url.endsWith('/api/session')) return Response.json({user: {id: 7, orgId: init.headers.cookie ? 3 : 1}});
    return Response.json({ok: true});
  };
  const out = sink();
  assert.equal(await main(['POST', '/api/permits', '--body', 'b.json', '--org', '3', '--apply'], {env: CLOUD, fetchImpl, stdout: out.fn, stderr: () => {}, readText: () => BODY}), 0);
  const last = calls.at(-1);
  assert.equal(last.url, `${PRODUCTION_ORIGIN}/api/permits`);
  assert.equal(last.init.headers.cookie, 'on_org=7:3');
  assert.equal(last.init.headers['CF-Access-Client-Secret'], PROXY_PLACEHOLDER, 'クラウドでは仮の値を送り、プロキシが置き換える');
  assert.ok(calls.slice(0, -1).every((c) => c.url === `${PRODUCTION_ORIGIN}/api/session`));

  const wrongOrg = [];
  const stays = async (url, init) => { wrongOrg.push(url); return Response.json({user: {id: 7, orgId: 1}}); };
  assert.equal(await main(['POST', '/api/permits', '--body', 'b.json', '--org', '3', '--apply'], {env: CLOUD, fetchImpl: stays, stdout: () => {}, stderr: () => {}, readText: () => BODY}), 2);
  assert.ok(wrongOrg.every((u) => u.endsWith('/api/session')), '組織を選べなければ本命を送らない');
});

test('main はトークンの値を出力せず、2xx で 0・エラーで 2・転送で 2・使い方の誤りで 1 を返す', async () => {
  const out = sink(); const err = sink();
  const io = {stdout: out.fn, stderr: err.fn};
  assert.equal(await main(['GET', '/api/session'], {env: PC, fetchImpl: recorder(200, `{"echo":"${SECRET}"}`).fetchImpl, ...io}), 0);
  assert.equal(await main(['GET', '/api/session'], {env: PC, fetchImpl: recorder(403, '{"ok":false}').fetchImpl, ...io}), 2);
  assert.equal(await main(['GET', '/api/session'], {env: PC, fetchImpl: recorder(302).fetchImpl, ...io}), 2);
  assert.equal(await main(['GET', '/'], {env: PC, fetchImpl: recorder().fetchImpl, ...io}), 1);
  assert.equal(await main(['GET', '/api/session'], {env: {}, fetchImpl: recorder().fetchImpl, ...io}), 1);
  const all = [...out.lines, ...err.lines].join('\n');
  assert.ok(!all.includes(SECRET), '応答に写った Secret も伏せる');
});

const GDRIVE_LOCATION = 'current/ORG/F01_企画/架空の秘密の企画書.gdoc';
const GDRIVE_FILE_ID = 'FakeDocId_Production_0001';
const GDRIVE_TSV = `location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote\n${GDRIVE_LOCATION}\t${GDRIVE_FILE_ID}\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t\n`;
const GDRIVE_BYTES = new TextEncoder().encode(GDRIVE_TSV);
const GDRIVE_ARGV = ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-20261127T010203.tsv'];
const noLeak = (lines) => { for (const line of lines) for (const hidden of [GDRIVE_LOCATION, GDRIVE_FILE_ID, '架空の秘密', SECRET, ID]) assert.ok(!line.includes(hidden), `${hidden} を出さない: ${line}`); };

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧も --apply が無ければ本番へ1件も送らず、ファイル名・行数・字数だけを見せる。中身とトークンは出さない', async () => {
  for (const env of [PC, CLOUD]) {
    const {calls, fetchImpl} = recorder();
    const out = sink(); const err = sink();
    assert.equal(await main([...GDRIVE_ARGV, '--org', '3'], {env, fetchImpl, stdout: out.fn, stderr: err.fn, readBytes: () => GDRIVE_BYTES}), 0);
    assert.equal(calls.length, 0, '組織の確かめも含めて何も送らない');
    const text = out.lines.join('\n');
    assert.match(text, /^予行（本番へは送っていない）: POST .*import-gdrive-index（組織 3）/);
    assert.match(text, new RegExp(`一覧 gdrive-index-20261127T010203\\.tsv（文書の行 1行・${GDRIVE_TSV.length}字。中身は出さない）`));
    assert.match(text, /staging で流す/);
    noLeak([...out.lines, ...err.lines]);
  }
  const big = sink();
  assert.equal(await main(GDRIVE_ARGV, {env: PC, fetchImpl: recorder().fetchImpl, stdout: () => {}, stderr: big.fn, readBytes: () => new Uint8Array([0xFF, 0xFE, 0x6C, 0x00])}), 1, 'UTF-16 は送る前に止める');
  assert.match(big.lines.join(''), /UTF-16/);
});

test('FR-CORE-DATA-067 FR-CORE-DATA-076 目印の一覧の --apply は本文 {index, dryRun: false} を送り、件数だけを出す。2xx でも JSON でない・ok が true でなければ 2、断った行があれば 3', async () => {
  const run = async (status, text) => {
    const {calls, fetchImpl} = recorder(status, text);
    const out = sink(); const err = sink();
    const code = await main([...GDRIVE_ARGV, '--apply'], {env: PC, fetchImpl, stdout: out.fn, stderr: err.fn, readBytes: () => GDRIVE_BYTES});
    noLeak([...out.lines, ...err.lines]);
    return {code, calls, out: out.lines.join('\n')};
  };
  const counts = {new: 1, updated: 0, same: 0, older: 0, superseded: 0, rejected: 0};
  const ok = await run(200, JSON.stringify({ok: true, dryRun: false, counts, written: 1, rejected: [], echo: GDRIVE_LOCATION}));
  assert.equal(ok.code, 0);
  assert.equal(ok.calls[0].url, `${PRODUCTION_ORIGIN}${GDRIVE_INDEX_PATH}`);
  assert.equal(ok.calls[0].init.headers.origin, PRODUCTION_ORIGIN);
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), {index: GDRIVE_TSV, dryRun: false});
  assert.match(ok.out, /^本取り込み: 200 .*"written":1/);
  const html = await run(200, `<html>${GDRIVE_FILE_ID}</html>`);
  assert.equal(html.code, 2);
  assert.match(html.out, /^止まった: 200（応答が JSON として読めない/);
  const notOk = await run(200, JSON.stringify({ok: false, error: '架空の誤り'}));
  assert.equal(notOk.code, 2);
  assert.ok(!notOk.out.includes('本取り込み'), notOk.out);
  const tooBig = await run(413, JSON.stringify({ok: false, error: '一覧は256,000字ずつに分けて送ってください', maxChars: 256000}));
  assert.equal(tooBig.code, 2);
  assert.match(tooBig.out, /^止まった: 413 .*"maxChars":256000/);
  const rejected = await run(200, JSON.stringify({ok: true, dryRun: false, counts: {...counts, rejected: 1}, written: 1, rejected: [{line: 2, reason: '架空の理由'}]}));
  assert.equal(rejected.code, 3);
  assert.match(rejected.out, /注意: 入れない行が 1 件ある/);
  for (const argv of [['POST', '/api/permits', '--gdrive-index', 'gdrive-index-x.tsv'], ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv', '--body', 'b.json'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'notes.tsv'], ['GET', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-x.tsv'],
    ['POST', GDRIVE_INDEX_PATH, '--gdrive-index', 'gdrive-index-a.tsv', '--gdrive-index', 'gdrive-index-b.tsv']])
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
});
