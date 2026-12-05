// 原本を返すときの形式の決まり（src/source-documents/source-media-model.mjs）。
// 上げた人が決めた形式を、同じサイトの文書・スクリプトとして解釈される形で返さないこと。
import test from 'node:test';
import assert from 'node:assert/strict';
import {contentDisposition, essenceMediaType, isInlineSafeMediaType, servedMediaType, sourceContentHeaders} from '../src/source-documents/source-media-model.mjs';

const ACTIVE = [
  'text/html', 'TEXT/HTML', 'text/html; charset=utf-8', ' text/html ', 'application/xhtml+xml', 'image/svg+xml',
  'text/xml', 'application/xml', 'text/xsl', 'application/rss+xml',
  'text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript', 'application/x-javascript', 'text/jscript', 'module',
  'text/css', 'application/json', 'application/wasm', 'application/x-shockwave-flash', 'multipart/x-mixed-replace', 'message/rfc822',
];
const SAFE = [
  'application/pdf', 'text/plain', 'text/plain; charset=shift_jis', 'text/csv', 'image/png', 'image/jpeg', 'IMAGE/JPEG', 'image/webp', 'image/heic',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-excel', 'video/mp4', 'audio/mpeg',
];

test('FR-CORE-DATA-069 文書・スクリプトとして動く形式は application/octet-stream の attachment で返す', () => {
  for (const mediaType of ACTIVE) {
    const headers = sourceContentHeaders({mediaType, fileName: 'a.bin'});
    assert.equal(headers['content-type'], 'application/octet-stream', mediaType);
    assert.match(headers['content-disposition'], /^attachment; /, mediaType);
    assert.equal(headers['x-content-type-options'], 'nosniff', mediaType);
    assert.equal(isInlineSafeMediaType(mediaType), false, mediaType);
  }
});

test('形式として読めない値・無い値も保存に倒す', () => {
  for (const mediaType of [null, undefined, '', 42, 'html', 'text/', '/html', 'text/html\r\nx-injected: 1', 'text/plain, text/html', 'a b/c']) {
    const headers = sourceContentHeaders({mediaType, fileName: 'a'});
    assert.equal(headers['content-type'], 'application/octet-stream', String(mediaType));
    assert.match(headers['content-disposition'], /^attachment; /, String(mediaType));
  }
});

test('PDF・画像・文字・Office・動画と音声は元の形式で inline。付いていた引数は落とす', () => {
  for (const mediaType of SAFE) {
    const headers = sourceContentHeaders({mediaType, fileName: 'a'});
    assert.equal(headers['content-type'], essenceMediaType(mediaType), mediaType);
    assert.equal(headers['content-type'], servedMediaType(mediaType), mediaType);
    assert.match(headers['content-disposition'], /^inline; /, mediaType);
    assert.doesNotMatch(headers['content-type'], /[;\s]/, mediaType);
  }
  assert.equal(servedMediaType('text/plain; charset=shift_jis'), 'text/plain');
});

test('download: true は、元の形式で返してよい原本も attachment にする', () => {
  const headers = sourceContentHeaders({mediaType: 'application/pdf', fileName: '架空の日々スケ.pdf', download: true});
  assert.equal(headers['content-type'], 'application/pdf');
  assert.equal(headers['content-disposition'], `attachment; filename="_______.pdf"; filename*=UTF-8''${encodeURIComponent('架空の日々スケ.pdf')}`);
  assert.equal(headers['cache-control'], 'private, no-store');
});

test('FR-CORE-DATA-069 動画・音声は並べた形式だけを inline にし、前方一致なら通る形式は保存に倒す', () => {
  const listed = [
    'video/mp4', 'video/quicktime', 'video/webm', 'video/mpeg', 'video/x-m4v', 'video/3gpp', 'video/x-msvideo', 'video/x-matroska',
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/aiff', 'audio/x-aiff',
    'image/x-icon', 'image/vnd.microsoft.icon', 'image/apng', 'image/jxl', 'text/markdown', 'text/tab-separated-values',
  ];
  for (const mediaType of listed) {
    const headers = sourceContentHeaders({mediaType, fileName: 'a'});
    assert.equal(headers['content-type'], mediaType, mediaType);
    assert.match(headers['content-disposition'], /^inline; /, mediaType);
  }
  for (const mediaType of ['video/x-javascript', 'audio/html', 'video/svg+xml', 'video/', 'audio/x-unknown', 'video/vnd.example+xml']) {
    const headers = sourceContentHeaders({mediaType, fileName: 'a'});
    assert.equal(headers['content-type'], 'application/octet-stream', mediaType);
    assert.match(headers['content-disposition'], /^attachment; /, mediaType);
    assert.equal(isInlineSafeMediaType(mediaType), false, mediaType);
  }
});

test('ファイル名に孤立したサロゲートがあっても例外にせず、名前が無いときは空の名前にする', () => {
  assert.equal(contentDisposition('\ud800.pdf'), `inline; filename="_.pdf"; filename*=UTF-8''%EF%BF%BD.pdf`);
  assert.equal(sourceContentHeaders({mediaType: 'application/pdf', fileName: 'a\udfff'})['content-disposition'], `inline; filename="a_"; filename*=UTF-8''a%EF%BF%BD`);
  for (const fileName of [null, undefined]) {
    assert.equal(contentDisposition(fileName, {attachment: true}), `attachment; filename=""; filename*=UTF-8''`, String(fileName));
  }
});
