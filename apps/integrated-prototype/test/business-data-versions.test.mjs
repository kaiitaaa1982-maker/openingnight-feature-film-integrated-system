// ドライブで上書きした前の版を R2 の versions/ に残し、システムへ版として取り込み、置き場の状況と同期の記録を出す（FR-CORE-DATA-082〜086）。
// 会社ルートの plans/2026-11-30-business-data-versions.md。目録・キー・中身はすべて架空。ON_TEST_DB=pg でも同じ受け口と保存結果を確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {VERSIONS_HEADER, parseVersionsManifest, sourceKeyOfVersion, versionKeyAllowed, versionKeyFor, versionLinks} from '../src/source-documents/r2-versions-model.mjs';
import {originalKeyAllowed, businessDataReadAllowed} from '../src/source-documents/business-data-keys-model.mjs';
import {normalizeSyncRun, storageFolderOf, storageSummary, syncState, SYNC_STALE_MS} from '../src/source-documents/business-data-sync-model.mjs';
import {buildSourceTree} from '../src/source-documents/source-tree-model.mjs';
import {versionsOf} from '../src/source-documents/source-revision-model.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';

const AI = {via: 'service_token', auth_kind: 'service_token'};
const PERSON = {via: 'access', auth_kind: 'person'};
const SHA = (c) => c.repeat(64);
const K = 'current/ORG/企画/架空の企画A/企画書_架空.pptx';
const STAMP1 = '20261130-110100';
const STAMP2 = '20261130-140200';
const manifestLine = (key, sha, at = '2026-11-30T02:00:00Z', size = 100) => `${key}\t${size}\t${sha}\t${at}`;
// 使い捨ての置き場の代わり（キー → 大きさ）。versionLine で作った前の版のキーは、ここに置いたことにする（Upload が versions/ に置いてから目録に書くのと同じ順）
const BUCKET = new Map();
const fakeRead = async (key) => (BUCKET.has(key) ? {size: BUCKET.get(key)} : null);
const versionLine = (sourceKey, sha, stamp, {at = '2026-11-29T12:00:00Z', replacedAt = '2026-11-30T05:02:00+09:00', size = 100, inBucket = true} = {}) => {
  const key = versionKeyFor(sourceKey, stamp, sha);
  if (inBucket) BUCKET.set(key, size);
  return [key, size, sha, at, sourceKey, replacedAt].join('\t');
};

async function harness(t, options = {}) {
  const db = await openTestDb({t});
  const admin = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const editor = await identityForEmail(db, 'editor@openingnight.invalid', '', Date.now());
  const as = (identity, marks) => {
    const app = createApp({db, mode: 'worker', authenticate: async () => ({...identity, ...marks}), readBusinessObject: fakeRead, ...options});
    return async (path, {method = 'GET', payload} = {}) => {
      const response = await app.request(`/api${path}`, {method, headers: payload ? {'content-type': 'application/json'} : {}, body: payload ? JSON.stringify(payload) : undefined});
      const type = response.headers.get('content-type') || '';
      return {status: response.status, body: type.includes('json') ? await response.json() : new Uint8Array(await response.arrayBuffer())};
    };
  };
  return {db, ai: as(admin, AI), person: as(admin, PERSON), editor: as(editor, PERSON)};
}

const manifest = (call, lines) => call('/source-documents/import-r2-manifest', {method: 'POST', payload: {manifest: ['key\tsize\tsha256\tuploaded_at', ...lines].join('\n'), dryRun: false}});
const versions = (call, lines, dryRun = false) => call('/source-documents/import-r2-versions', {method: 'POST', payload: {manifest: [VERSIONS_HEADER, ...lines].join('\n'), dryRun}});
// 代表の PC の1時間ごとの同期と同じ順: 前の版 → いまの目録 → 前の版（結びだけ）
async function sync(call, versionLines, manifestLines) {
  const first = await versions(call, versionLines);
  const current = await manifest(call, manifestLines);
  const second = await versions(call, versionLines);
  for (const res of [first, current, second]) assert.equal(res.status, 200, JSON.stringify(res.body));
  return {first: first.body.counts, current: current.body.counts, second: second.body.counts};
}
async function treeOf(call) {
  const res = await call('/source-documents/tree');
  assert.equal(res.status, 200);
  return res.body.items;
}
const bySha = (items, sha) => items.find((item) => item.sha256 === sha);

test('FR-CORE-DATA-082 前の版のキーは versions/<元の場所>/<日時>_<ハッシュ12字> で、元のキーはキーから一意に決まり、原本として読める', () => {
  const key = versionKeyFor(K, STAMP2, SHA('a'));
  assert.equal(key, `versions/ORG/企画/架空の企画A/企画書_架空.pptx/${STAMP2}_${'a'.repeat(12)}.pptx`);
  assert.equal(versionKeyAllowed(key), true);
  assert.equal(sourceKeyOfVersion(key), K);
  assert.equal(versionKeyFor('current/ORG/README', STAMP2, SHA('b')), `versions/ORG/README/${STAMP2}_${'b'.repeat(12)}`, '拡張子の無い名前');
  for (const bad of ['versions/a.pptx', `versions/${STAMP2}_${'a'.repeat(12)}.pptx`, `versions/ORG/../x/${STAMP2}_${'a'.repeat(12)}`,
    `versions/ORG//x/${STAMP2}_${'a'.repeat(12)}`, `versions/ORG/x/2026-11-30_${'a'.repeat(12)}`, `versions/ORG/x/${STAMP2}_${'A'.repeat(12)}`,
    `trash/ORG/x/${STAMP2}_${'a'.repeat(12)}`, `current/ORG/x/${STAMP2}_${'a'.repeat(12)}`]) {
    assert.equal(versionKeyAllowed(bad), false, bad);
    assert.equal(sourceKeyOfVersion(bad), null, bad);
  }
  assert.equal(originalKeyAllowed(key), true);
  assert.equal(originalKeyAllowed(K), true);
  assert.equal(businessDataReadAllowed(key), true);
  assert.equal(originalKeyAllowed(`trash/20261130-140200/ORG/a.pptx`), false, 'trash/ は読まない');
  assert.equal(originalKeyAllowed('_manifest/versions.tsv'), false, '目録は読まない');
});

test('FR-CORE-DATA-082 前の版の目録は6列で読み、元のキーの食い違い・キーとハッシュの食い違い・列の数・日時を行番号つきで断る', () => {
  const good = versionLine(K, SHA('a'), STAMP2);
  const rows = parseVersionsManifest(`﻿${VERSIONS_HEADER}\r\n${good}\r\n`);
  assert.deepEqual(rows, [{key: versionKeyFor(K, STAMP2, SHA('a')), byteLength: 100, sha256: SHA('a'), uploadedAt: '2026-11-29T12:00:00Z', sourceKey: K, replacedAt: '2026-11-30T05:02:00+09:00'}]);
  const cols = good.split('\t');
  const invalid = [
    [[...cols.slice(0, 4), 'current/ORG/企画/別の企画書.pptx', cols[5]].join('\t'), /元のキー/],
    [[cols[0], cols[1], SHA('b'), ...cols.slice(3)].join('\t'), /ハッシュ/],
    [cols.slice(0, 5).join('\t'), /6列/],
    [[...cols.slice(0, 5), '2026-11-30T05:02:00'].join('\t'), /置き換えた日時/],
    [[cols[0], '0', ...cols.slice(2)].join('\t'), /正の安全な整数/],
    [['trash/x', ...cols.slice(1)].join('\t'), /versions\//],
  ];
  const parsed = parseVersionsManifest([VERSIONS_HEADER, ...invalid.map(([l]) => l), good].join('\n'));
  assert.equal(parsed.length, 1);
  invalid.forEach(([, reason], i) => {
    assert.equal(parsed.rejected[i].line, i + 2);
    assert.match(parsed.rejected[i].reason, reason);
  });
});

test('FR-CORE-DATA-083 版の結びは古い方の id が小さく、どちらもまだ結ばれていない隣り合う2つだけを足し、同じ結びは数えるだけ', () => {
  assert.deepEqual(versionLinks([[1, 2, 3]]), {links: [{previousId: 1, documentId: 2}, {previousId: 2, documentId: 3}], existing: 0, skipped: 0});
  assert.deepEqual(versionLinks([[1, null, 3, 3]]), {links: [{previousId: 1, documentId: 3}], existing: 0, skipped: 0}, '無い版と同じ版の重なりは飛ばす');
  assert.deepEqual(versionLinks([[1, 2, 3]], [{previous_id: 1, document_id: 2}]), {links: [{previousId: 2, documentId: 3}], existing: 1, skipped: 0});
  assert.deepEqual(versionLinks([[5, 4]]), {links: [], existing: 0, skipped: 1}, '新しい版の id が小さいと DB の CHECK に当たるので結ばない');
  assert.deepEqual(versionLinks([[1, 3]], [{previous_id: 1, document_id: 2}]), {links: [], existing: 0, skipped: 1}, '前の版はすでに別の版の前の版');
  assert.deepEqual(versionLinks([[2, 3]], [{previous_id: 1, document_id: 3}]), {links: [], existing: 0, skipped: 1}, '新しい版はすでに別の版の新しい版');
});

test('FR-CORE-DATA-083 FR-CORE-DATA-084 ドライブで上書きすると、前の版は versions/ へ移り、新しい版と結ばれ、木には最新の版だけが並ぶ。2回流しても増えない（AI の経路）', async (t) => {
  const {db, ai} = await harness(t);
  assert.equal((await manifest(ai, [manifestLine(K, SHA('a'))])).status, 200);
  const once = await sync(ai, [versionLine(K, SHA('a'), STAMP1)], [manifestLine(K, SHA('b'))]);
  assert.deepEqual(once.first, {new: 0, moved: 1, duplicate: 0, elsewhere: 0, notInBucket: 0, linked: 0, alreadyLinked: 0, unlinked: 0, rejected: 0});
  assert.deepEqual(once.current, {new: 1, duplicate: 0, moved: 0, rejected: 0});
  assert.deepEqual(once.second, {new: 0, moved: 0, duplicate: 1, elsewhere: 0, notInBucket: 0, linked: 1, alreadyLinked: 0, unlinked: 0, rejected: 0});
  const items = await treeOf(ai);
  const v1 = bySha(items, SHA('a'));
  const v2 = bySha(items, SHA('b'));
  assert.equal(v1.location, versionKeyFor(K, STAMP1, SHA('a')));
  assert.equal(v1.fileName, '企画書_架空.pptx', '名前は元のキーから');
  assert.equal(v1.kind, 'other');
  assert.deepEqual([v1.nextId, v2.previousId, v2.location], [v2.id, v1.id, K]);
  assert.deepEqual(versionsOf(items, v2.id).chain, [v1.id, v2.id]);
  const files = JSON.stringify(buildSourceTree(items));
  assert.equal(files.includes('"versions"'), false, 'versions/ はフォルダにならない');
  assert.equal(files.includes(`"document:${v1.id}"`), false, '前の版は木に並べない');
  const moves = (await db.all('SELECT from_location, to_location, reason FROM source_document_moves WHERE org_id=1')).map((row) => ({...row}));
  assert.deepEqual(moves, [{from_location: K, to_location: v1.location, reason: 'ドライブで上書きした前の版'}]);
  const again = await sync(ai, [versionLine(K, SHA('a'), STAMP1)], [manifestLine(K, SHA('b'))]);
  assert.deepEqual(again.first, {new: 0, moved: 0, duplicate: 1, elsewhere: 0, notInBucket: 0, linked: 0, alreadyLinked: 1, unlinked: 0, rejected: 0});
  assert.deepEqual(again.current, {new: 0, duplicate: 1, moved: 0, rejected: 0});
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n), 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_document_revisions WHERE org_id=1')).n), 1);
});

test('FR-CORE-DATA-083 同期の間に2回上書きされ、システムが一度も見なかった版も登録し、3つの版が古い順に結ばれる', async (t) => {
  const {ai} = await harness(t);
  await manifest(ai, [manifestLine(K, SHA('a'))]);
  const lines = [versionLine(K, SHA('b'), STAMP2, {replacedAt: '2026-11-30T05:02:00Z'}), versionLine(K, SHA('a'), STAMP1, {replacedAt: '2026-11-30T02:01:00Z'})];
  const result = await sync(ai, lines, [manifestLine(K, SHA('c'))]);
  assert.deepEqual([result.first.moved, result.first.new, result.first.linked], [1, 1, 1], '目録の並びによらず置き換えた日時の順に結ぶ');
  assert.deepEqual([result.second.linked, result.second.alreadyLinked], [1, 1]);
  const items = await treeOf(ai);
  const [a, b, c] = ['a', 'b', 'c'].map((ch) => bySha(items, SHA(ch)));
  assert.deepEqual(versionsOf(items, c.id).chain, [a.id, b.id, c.id]);
  assert.equal(b.location, versionKeyFor(K, STAMP2, SHA('b')));
  assert.equal(b.receivedOn, '2026-11-29', '受けた日は前の版を上げた日時（日本時間）');
});

test('FR-CORE-DATA-083 同じ中身が別の場所にある前の版は動かさず結ばない。予行は何も書かない', async (t) => {
  const {db, ai} = await harness(t);
  const ELSE = 'current/ORG/経理/同じ中身.pptx';
  await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: '同じ中身.pptx', receivedOn: '2026-11-01', external: {location: ELSE, byteLength: 100, sha256: SHA('a')}});
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM source_document_moves')).n);
  const dry = await versions(ai, [versionLine(K, SHA('a'), STAMP1), versionLine(K, SHA('d'), STAMP2)], true);
  assert.deepEqual([dry.status, dry.body.counts.elsewhere, dry.body.counts.new], [200, 1, 1]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n), 1);
  const real = await versions(ai, [versionLine(K, SHA('a'), STAMP1)]);
  assert.deepEqual([real.body.counts.elsewhere, real.body.counts.moved, real.body.counts.linked], [1, 0, 0]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_document_moves')).n), before);
});

test('FR-CORE-DATA-084 前の版の取り込みと同期の記録は、デモの組織では何も読まずに 403、編集者は 403、知らない欄は 400', async (t) => {
  const {ai: demo} = await harness(t, {businessDataRefusal: '架空の断る文（デモの組織）'});
  for (const [path, payload] of [['/source-documents/import-r2-versions', {manifest: '', dryRun: true}], ['/source-documents/sync-runs', {ranAt: '2026-11-30T14:00:00+09:00', status: 'ok'}]]) {
    const res = await demo(path, {method: 'POST', payload});
    assert.deepEqual([res.status, res.body.error], [403, '架空の断る文（デモの組織）'], path);
  }
  const {editor, person} = await harness(t);
  assert.equal((await editor('/source-documents/import-r2-versions', {method: 'POST', payload: {manifest: '', dryRun: true}})).status, 403);
  assert.equal((await editor('/source-documents/sync-runs', {method: 'POST', payload: {ranAt: '2026-11-30T14:00:00+09:00', status: 'ok'}})).status, 403);
  const extra = await person('/source-documents/import-r2-versions', {method: 'POST', payload: {manifest: '', dryRun: true, apply: true}});
  assert.deepEqual([extra.status, extra.body.error], [400, '知らない欄があります: apply']);
});

test('FR-CORE-DATA-082 前の版は見る画面から中身を開ける（記録の SHA-256 と照らして返す）', async (t) => {
  const bytes = new TextEncoder().encode('架空の前の版');
  const sha = createHash('sha256').update(bytes).digest('hex');
  const key = versionKeyFor(K, STAMP1, sha);
  const reads = [];
  const readBusinessObject = async (k) => { reads.push(k); return {size: bytes.length, arrayBuffer: async () => bytes.slice().buffer}; };
  const {db, person} = await harness(t, {readBusinessObject});
  const {id} = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: '企画書_架空.pptx', receivedOn: '2026-11-29', external: {location: key, byteLength: bytes.length, sha256: sha}});
  const res = await person(`/source-documents/${id}/content`);
  assert.equal(res.status, 200);
  assert.deepEqual(reads, [key]);
});

test('FR-CORE-DATA-086 同期の記録の本文は、日時・状態・止まった段・件数を確かめ、知らない欄を断る', () => {
  const ok = normalizeSyncRun({ranAt: '2026-11-30T14:02:00.1234567+09:00', status: 'ok', counts: {uploadedNew: 1, replaced: 2}});
  assert.deepEqual(ok, {errors: [], run: {ranAt: '2026-11-30T14:02:00.1234567+09:00', status: 'ok', stage: null,
    counts: {uploadedNew: 1, replaced: 2, unchanged: 0, importedNew: 0, versionsNew: 0, rejected: 0}}});
  const fields = (input) => normalizeSyncRun(input).errors.map((e) => e.field);
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00', status: 'ok'}), ['ranAt'], '時差の無い日時');
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00Z', status: 'failed'}), ['stage']);
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00Z', status: 'ok', stage: 'upload'}), ['stage']);
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00Z', status: 'ok', counts: {replaced: -1, names: 3}}), ['counts.names', 'counts.replaced']);
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00Z', status: 'ok', message: '架空'}), ['message']);
  assert.deepEqual(fields({ranAt: '2026-11-30T14:02:00Z', status: 'done'}), ['status']);
});

test('FR-CORE-DATA-085 同期の状態は、記録が無ければ none、最後が済みで3時間以内なら ok、3時間を1ミリ秒でも過ぎるか最後が止まったら stopped', () => {
  const now = new Date('2026-11-30T06:00:00Z');
  const run = (ranAt, status = 'ok') => ({ranAt, status});
  assert.deepEqual(syncState([], now), {state: 'none', lastRun: null, lastOkAt: null});
  assert.equal(syncState([run(new Date(now.getTime() - SYNC_STALE_MS).toISOString())], now).state, 'ok', 'ちょうど3時間');
  assert.equal(syncState([run(new Date(now.getTime() - SYNC_STALE_MS - 1).toISOString())], now).state, 'stopped');
  const failed = syncState([run('2026-11-30T05:59:00Z', 'failed'), run('2026-11-30T05:00:00Z')], now);
  assert.deepEqual([failed.state, failed.lastOkAt], ['stopped', '2026-11-30T05:00:00Z']);
});

test('FR-CORE-DATA-085 置き場の状況は、最新の版を原本、置き換えられた版と versions/ を前の版に数え、前の版は元のフォルダへ寄せ、置き場の外は数えない', () => {
  assert.equal(storageFolderOf('current/ORG/企画/架空/a.pptx'), 'ORG/企画');
  assert.equal(storageFolderOf('current/a.pdf'), '');
  assert.equal(storageFolderOf(versionKeyFor('current/ORG/企画/a.pptx', STAMP1, SHA('a'))), 'ORG/企画');
  assert.equal(storageFolderOf('trash/x/a.pdf'), null);
  const summary = storageSummary([
    {location: 'current/ORG/企画/架空/a.pptx', byteLength: 100, kind: 'planning_deck', superseded: false},
    {location: versionKeyFor('current/ORG/企画/架空/a.pptx', STAMP1, SHA('a')), byteLength: 50, kind: 'planning_deck', superseded: false},
    {location: 'current/ORG/企画/架空/a_20261129-100000.pptx', byteLength: 40, kind: 'planning_deck', superseded: true},
    {location: 'current/ORG/経理/b.pdf', byteLength: 300, kind: 'invoice', superseded: false},
    {location: 'trash/x/c.pdf', byteLength: 999, kind: 'other', superseded: false},
  ]);
  assert.deepEqual(summary, {
    totals: {documents: 2, versions: 2, bytes: 490},
    folders: [{folder: 'ORG/経理', documents: 1, versions: 0, bytes: 300}, {folder: 'ORG/企画', documents: 1, versions: 2, bytes: 190}],
    kinds: [{kind: 'invoice', documents: 1, bytes: 300}, {kind: 'planning_deck', documents: 1, bytes: 100}],
  });
});

test('FR-CORE-DATA-085 FR-CORE-DATA-086 同期の記録を AI の経路で足すと、置き場の状況に最後の同期と件数が出る。編集者も状況を読める', async (t) => {
  const {ai, editor} = await harness(t);
  await manifest(ai, [manifestLine('current/ORG/企画/a.pptx', SHA('a'))]);
  const ranAt = new Date().toISOString();
  const added = await ai('/source-documents/sync-runs', {method: 'POST', payload: {ranAt, status: 'ok', counts: {replaced: 1, importedNew: 1}}});
  assert.equal(added.status, 201);
  const failed = await ai('/source-documents/sync-runs', {method: 'POST', payload: {ranAt: '2026-11-30T05:00:00Z', status: 'failed', stage: 'upload'}});
  assert.equal(failed.status, 201);
  const res = await editor('/source-documents/storage');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.totals, {documents: 1, versions: 0, bytes: 100});
  assert.deepEqual(res.body.folders, [{folder: 'ORG/企画', documents: 1, versions: 0, bytes: 100}]);
  assert.deepEqual(res.body.runs.map((r) => [r.status, r.stage]), [['failed', 'upload'], ['ok', null]], '新しい順');
  assert.equal(res.body.sync.state, 'stopped', '最後の同期が止まった');
  assert.equal(res.body.sync.lastOkAt, ranAt);
  assert.equal(res.body.runs[1].counts.replaced, 1);
});

test('FR-CORE-DATA-083 見る画面の版の一覧は、版が2つ以上のときだけ新しい順に、版の番号・日付・大きさと開いている版を返す', async () => {
  const {versionRows} = await import('../src/source-documents/source-revision-model.mjs');
  const items = [{id: 1, receivedOn: '2026-11-14', byteLength: 10, nextId: 4}, {id: 4, receivedOn: '2026-11-21', byteLength: 20, previousId: 1, nextId: 9},
    {id: 9, receivedOn: '2026-11-30', byteLength: 30, previousId: 4}, {id: 7, receivedOn: '2026-11-01', byteLength: 5}];
  assert.deepEqual(versionRows(items, versionsOf(items, 4)), [
    {id: 9, number: 3, receivedOn: '2026-11-30', byteLength: 30, current: false},
    {id: 4, number: 2, receivedOn: '2026-11-21', byteLength: 20, current: true},
    {id: 1, number: 1, receivedOn: '2026-11-14', byteLength: 10, current: false},
  ]);
  assert.deepEqual(versionRows(items, versionsOf(items, 7)), [], '版の無い原本');
  assert.deepEqual(versionRows(items, null), []);
});

test('FR-CORE-DATA-085 置き場の画面の帯は、揃っていれば黒、止まっていれば赤で最後に揃った日時と止まった段、記録が無ければその旨を出す', async () => {
  const {syncBanner, folderRows, runRows, sizeText, agoText} = await import('../src/source-documents/storage-view-model.mjs');
  const now = new Date('2026-11-30T05:02:00Z');
  assert.deepEqual(syncBanner({state: 'ok', lastRun: {ranAt: '2026-11-30T05:02:00Z', status: 'ok'}, lastOkAt: '2026-11-30T05:02:00Z'}, now),
    {tone: 'ok', tag: '揃っています', big: 'ドライブ ＝ R2 ＝ システム', line: '最後の同期 11/30 14:02'});
  assert.deepEqual(syncBanner({state: 'stopped', lastRun: {ranAt: '2026-11-30T05:00:00Z', status: 'failed', stage: 'upload'}, lastOkAt: '2026-11-29T23:02:00Z'}, now),
    {tone: 'stop', tag: '! 止まっています', big: 'ドライブ ≠ システム', line: '最後に揃った 11/30 08:02（6時間前） ・ 止まった段: ドライブ → R2'});
  assert.equal(syncBanner({state: 'stopped', lastRun: {ranAt: '2026-11-29T23:02:00Z', status: 'ok'}, lastOkAt: '2026-11-29T23:02:00Z'}, now).line,
    '最後に揃った 11/30 08:02（6時間前） ・ PC が眠っているか、同期が動いていません');
  assert.equal(syncBanner({state: 'none', lastRun: null, lastOkAt: null}, now).tone, 'none');
  assert.deepEqual([agoText('2026-11-30T04:37:00Z', now), agoText('2026-11-28T05:02:00Z', now)], ['25分前', '2日前']);
  assert.deepEqual([sizeText(0), sizeText(1023), sizeText(1024), sizeText(1536 * 1024), sizeText(41016937677)], ['0 B', '1023 B', '1.0 KB', '1.5 MB', '38.2 GB']);
  assert.deepEqual(folderRows([{folder: 'ORG/制作', documents: 1, versions: 0, bytes: 400}, {folder: '', documents: 1, versions: 0, bytes: 100}]).map((r) => [r.label, r.width]),
    [['ORG/制作', 100], ['（直下）', 25]]);
  assert.deepEqual(runRows([{id: 2, ranAt: '2026-11-30T05:00:00Z', status: 'failed', stage: 'versions', counts: {uploadedNew: 0, replaced: 1, unchanged: 0, importedNew: 0, versionsNew: 0, rejected: 0}}])
    .map((r) => [r.at, r.result, r.failed, r.replaced]), [['11/30 14:00', '止まった（前の版の取り込み）', true, 1]]);
});

test('FR-CORE-DATA-084 前の版のキーが置き場に無い・大きさが違う行は、登録も移動もしない。置き場につながっていなければ AI の経路は断り、人の経路（手元の試作）は通す', async (t) => {
  const {db, ai} = await harness(t);
  await manifest(ai, [manifestLine(K, SHA('a'))]);
  const missing = await versions(ai, [versionLine(K, SHA('a'), '20261201-000001', {inBucket: false}), versionLine('current/ORG/x.pdf', SHA('e'), '20261201-000001', {inBucket: false})]);
  assert.deepEqual([missing.body.counts.notInBucket, missing.body.counts.moved, missing.body.counts.new], [2, 0, 0], '置き場に無い前の版で原本を動かさない');
  const line = versionLine(K, SHA('a'), STAMP2, {size: 99});
  const sized = await versions(ai, [line]);
  assert.deepEqual([sized.body.counts.notInBucket, sized.body.counts.moved], [1, 0], '原本の記録と大きさが違う');
  const items = await treeOf(ai);
  assert.equal(bySha(items, SHA('a')).location, K);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_document_moves')).n), 0);
  const {ai: aiNoBucket, person: personNoBucket} = await harness(t, {readBusinessObject: null});
  const refused = await versions(aiNoBucket, [versionLine(K, SHA('f'), STAMP1)]);
  assert.deepEqual([refused.status, refused.body.counts.notInBucket, refused.body.counts.new], [200, 1, 0]);
  const local = await versions(personNoBucket, [versionLine(K, SHA('f'), STAMP1)]);
  assert.deepEqual([local.status, local.body.counts.new], [200, 1]);
});

test('FR-CORE-DATA-086 同期を始めた日時が受け口の今より10分を超えて先なら断る（揃っていると見せかけない）', async (t) => {
  const now = new Date('2026-11-30T05:00:00Z');
  const ok = (ranAt) => normalizeSyncRun({ranAt, status: 'ok'}, now).errors.map((e) => e.field);
  assert.deepEqual(ok('2026-11-30T05:10:00Z'), [], 'ちょうど10分先');
  assert.deepEqual(ok('2026-11-30T05:10:01Z'), ['ranAt']);
  const {ai} = await harness(t);
  const future = await ai('/source-documents/sync-runs', {method: 'POST', payload: {ranAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), status: 'ok'}});
  assert.equal(future.status, 400);
  assert.match(future.body.error, /今より先/);
});

test('FR-CORE-DATA-083 目録の並びが置き換えた日時の順でなくても、一度も見なかった2つの前の版を古い順に登録して結ぶ', async (t) => {
  const {ai} = await harness(t);
  const KEY = 'current/ORG/企画/並び/企画書.pptx';
  await manifest(ai, [manifestLine(KEY, SHA('1'))]);
  const lines = [versionLine(KEY, SHA('3'), '20261130-120000', {replacedAt: '2026-11-30T03:00:00Z'}),
    versionLine(KEY, SHA('2'), '20261130-110000', {replacedAt: '2026-11-30T02:00:00Z'}),
    versionLine(KEY, SHA('1'), '20261130-100000', {replacedAt: '2026-11-30T01:00:00Z'})];
  const result = await sync(ai, lines, [manifestLine(KEY, SHA('4'))]);
  assert.deepEqual([result.second.unlinked, result.first.unlinked], [0, 0], '結べない版が無い');
  const items = await treeOf(ai);
  assert.deepEqual(versionsOf(items, bySha(items, SHA('4')).id).chain, ['1', '2', '3', '4'].map((c) => bySha(items, SHA(c)).id));
});
