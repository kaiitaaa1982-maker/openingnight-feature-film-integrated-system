// 見るための写しのキーの決まり（src/source-documents/derived-copy-model.mjs）。同期の道具（core scripts/ops/business-data-derived.mjs）と
// 写しを読む画面（計画の手順8）が同じ形のキーを使うことを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DERIVED_FILES, GDRIVE_EXPORTS, derivedKey, derivedKeyAllowed, derivedKindsFor,
  gdriveExportForPointer, gdriveKey, gdriveKeyAllowed, gdriveStamp,
} from '../src/source-documents/derived-copy-model.mjs';

const SHA = 'ab'.repeat(32);

test('キーは原本の SHA-256 と写しの種類だけで決まる', () => {
  assert.equal(derivedKey(SHA, 'thumb'), `derived/v1/${SHA}/thumb.webp`);
  assert.equal(derivedKey(SHA, 'pdf'), `derived/v1/${SHA}/view.pdf`);
  assert.equal(DERIVED_FILES.thumb.mediaType, 'image/webp');
  assert.equal(DERIVED_FILES.pdf.mediaType, 'application/pdf');
});

test('SHA-256 の形が違う・種類が無いときはキーを作らない', () => {
  for (const sha of ['AB'.repeat(32), 'ab'.repeat(31), '', null, `${'ab'.repeat(32)}/..`]) assert.throws(() => derivedKey(sha, 'thumb'), /SHA-256/);
  assert.throws(() => derivedKey(SHA, 'html'), /種類/);
});

test('写しとして通すのは derived/v1/<SHA-256>/ の決まった名前だけ', () => {
  assert.equal(derivedKeyAllowed(derivedKey(SHA, 'thumb')), true);
  assert.equal(derivedKeyAllowed(derivedKey(SHA, 'pdf')), true);
  for (const key of [
    `current/ORG/${SHA}/thumb.webp`, `trash/derived/v1/${SHA}/thumb.webp`, `derived/v2/${SHA}/thumb.webp`,
    `derived/v1/${SHA}/thumb.png`, `derived/v1/${SHA}/../thumb.webp`, `derived/v1/${SHA}/thumbXwebp`,
    `derived/v1/${SHA.toUpperCase()}/thumb.webp`, `derived/v1/${SHA}/thumb.webp/x`, null, 1,
  ]) assert.equal(derivedKeyAllowed(key), false, String(key));
});

test('作る写しは拡張子で決まる（大文字の拡張子も同じ）。Excel・動画・HEIC・名前の無い拡張子は作らない', () => {
  assert.deepEqual(derivedKindsFor('写真.JPG'), ['thumb']);
  assert.deepEqual(derivedKindsFor('台本.pdf'), ['thumb']);
  assert.deepEqual(derivedKindsFor('企画書.pptx'), ['pdf', 'thumb']);
  assert.deepEqual(derivedKindsFor('メモ.docx'), ['thumb']);
  for (const name of ['予算.xlsx', '撮影.mp4', 'IMG_0001.HEIC', 'README', '.pdf', '古い.ppt', 'マクロ.pptm']) assert.deepEqual(derivedKindsFor(name), [], name);
});

const FILE_ID = '1FakeFileId_for-test-0123456789abcdefgh';

test('Google の文書の写しのキーは、ドライブのファイル ID と最終更新の時刻（UTC・ミリ秒）と種類で決まる', () => {
  assert.equal(gdriveKey(FILE_ID, '2026-11-27T01:02:03.456Z', 'docx'), `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/view.docx`);
  assert.equal(gdriveKey(FILE_ID, '2026-11-27T01:02:03.456Z', 'xlsx'), `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/view.xlsx`);
  assert.equal(gdriveKey(FILE_ID, '2026-11-27T01:02:03.456Z', 'pptx'), `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/view.pptx`);
  // 同じ時刻は書き方が違っても同じキー（時差つき・ミリ秒なし）。時刻が変われば別のキー
  assert.equal(gdriveStamp('2026-11-27T10:02:03.456+09:00'), '20261127T010203.456Z');
  assert.equal(gdriveStamp('2026-11-27T01:02:03Z'), '20261127T010203.000Z');
  assert.notEqual(gdriveKey(FILE_ID, '2026-11-27T01:02:03.456Z', 'docx'), gdriveKey(FILE_ID, '2026-11-27T01:02:03.457Z', 'docx'));
  assert.equal(GDRIVE_EXPORTS['application/vnd.google-apps.spreadsheet'].kind, 'xlsx');
});

test('ファイル ID・時刻・種類の形が違えば、Google の文書の写しのキーを作らない', () => {
  for (const id of ['', 'short', `${FILE_ID}/..`, 'a b c d e f g h i j', null, 'あいうえおかきくけこ']) assert.throws(() => gdriveKey(id, '2026-11-27T01:02:03Z', 'docx'), /ファイル ID/, String(id));
  for (const time of ['2026-11-27', '2026-11-27 01:02:03Z', '2026-13-40T99:00:00Z', null, '']) assert.throws(() => gdriveKey(FILE_ID, time, 'docx'), /時刻/, String(time));
  assert.throws(() => gdriveKey(FILE_ID, '2026-11-27T01:02:03Z', 'pdf'), /種類/);
});

test('Google の文書の写しとして通すのは derived/v1/gdrive/<ID>/<最終更新>/ の決まった名前だけ。原本の SHA-256 の写しの口は広げない', () => {
  const key = gdriveKey(FILE_ID, '2026-11-27T01:02:03.456Z', 'docx');
  assert.equal(gdriveKeyAllowed(key), true);
  assert.equal(derivedKeyAllowed(key), false);
  assert.equal(gdriveKeyAllowed(derivedKey(SHA, 'thumb')), false);
  for (const bad of [
    `current/ORG/${FILE_ID}/20261127T010203.456Z/view.docx`, `derived/v2/gdrive/${FILE_ID}/20261127T010203.456Z/view.docx`,
    `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/view.pdf`, `derived/v1/gdrive/${FILE_ID}/20261127T010203Z/view.docx`,
    `derived/v1/gdrive/${FILE_ID}/../view.docx`, `derived/v1/gdrive/../20261127T010203.456Z/view.docx`,
    `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/view.docx/x`, `derived/v1/gdrive/${FILE_ID}/20261127T010203.456Z/viewXdocx`, null, 1,
  ]) assert.equal(gdriveKeyAllowed(bad), false, String(bad));
});

test('ドライブの目印（.gdoc・.gsheet・.gslides）から写しの種類が分かる。目印は原本の SHA-256 の写しを作らない', () => {
  assert.equal(gdriveExportForPointer('企画.gdoc').name, 'view.docx');
  assert.equal(gdriveExportForPointer('予算.GSHEET').name, 'view.xlsx');
  assert.equal(gdriveExportForPointer('説明.gslides').name, 'view.pptx');
  for (const name of ['企画.docx', 'フォーム.gform', 'README']) assert.equal(gdriveExportForPointer(name), null, name);
  for (const name of ['企画.gdoc', '予算.gsheet', '説明.gslides']) assert.deepEqual(derivedKindsFor(name), [], name);
});
