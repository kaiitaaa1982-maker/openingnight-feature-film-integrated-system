// 売上報告の書式の自動判定（format-detect-model.mjs）。期待値は要件 FR-REV-INTAKE-092 の点のつけ方（見出し6・シート名2・シートの組み1・ファイル名の形1、
// 見出しが半分未満は候補にしない、上位2つの差が1点未満で取引先か種類が違えば決めない）から手で書いた。取引先・列名は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {csvHeaderLine, detectFormat, fileFeatures, fileNamePattern} from '../src/import/format-detect-model.mjs';

const U_HEAD = ['作品コード', '作品名', '商品種別', '取引種別', '視聴数', '分配額累計'];
const H_HEAD = ['タイトルID', 'タイトル名', '視聴時間（分）', '分配率', '分配額'];
const sampleU = {partnerId: 1, partnerName: '架空配信U（架空）', kind: 'digital', profileId: 11, profileName: 'U型', mappingVersionId: 101,
  fileName: '架空配信U_済12_2027-02.xlsx', sheetName: '作品一覧', sheetNames: ['ヘッダー', '作品一覧'], headers: U_HEAD};
const sampleH = {partnerId: 2, partnerName: '架空配信H（架空）', kind: 'digital', profileId: 12, profileName: 'H型', mappingVersionId: 102,
  fileName: 'H_report_202702.xlsx', sheetName: 'Sheet1', sheetNames: ['Sheet1'], headers: H_HEAD};
const dataRow = (n) => Array.from({length: n}, (_, index) => (index < 2 ? `値${index}` : String(index * 100)));
const sheet = (name, head, meta = []) => ({name, rows: [...meta, head, dataRow(head.length), dataRow(head.length)]});

test('FR-REV-INTAKE-092 ファイル名の形は拡張子を外し、数字の並びを # にならす', () => {
  assert.equal(fileNamePattern('架空配信U_済12_2027-03.xlsx'), '架空配信u_済#_#-#');
  assert.equal(fileNamePattern('架空配信U_済7_2026-11.xlsx'), fileNamePattern('架空配信U_済12_2027-03.xlsx'));
  assert.notEqual(fileNamePattern('H_report_202702.xlsx'), fileNamePattern('架空配信U_済12_2027-03.xlsx'));
});

test('FR-REV-INTAKE-092 見出し・シート名・シートの組み・ファイル名の形がすべて同じなら満点10で決まり、根拠を4つ返す', () => {
  const features = fileFeatures({fileName: '架空配信U_済13_2027-03.xlsx', sheets: [{name: 'ヘッダー', rows: [['対象月', '2027-03']]}, sheet('作品一覧', U_HEAD, [['架空配信U 分配明細'], []])]});
  const result = detectFormat(features, [sampleU, sampleH]);
  assert.equal(result.status, 'matched');
  assert.equal(result.best.partnerId, 1);
  assert.equal(result.best.mappingVersionId, 101);
  assert.equal(result.best.score, 10);
  assert.equal(result.best.sheetName, '作品一覧');
  assert.equal(result.best.headerRow, 3);
  assert.equal(result.best.reasons.length, 4);
  assert.match(result.best.reasons[0], /6列がすべて同じ/);
  assert.deepEqual(result.candidates.map((item) => item.partnerId), [1]);
});

test('FR-REV-INTAKE-092 見出しの列名が手本の半分に満たなければ、シート名とファイル名が同じでも候補にしない', () => {
  const head = ['作品コード', '作品名', '金額'];
  const features = fileFeatures({fileName: '架空配信U_済13_2027-03.xlsx', sheets: [{name: 'ヘッダー', rows: [['x']]}, sheet('作品一覧', head)]});
  const result = detectFormat(features, [sampleU]);
  assert.equal(result.status, 'none');
  assert.equal(result.best, null);
  assert.deepEqual(result.candidates, []);
  // 7列のうち3列（半分のすぐ下）も候補にしない
  const seven = {...sampleU, headers: [...U_HEAD, '残MG']};
  const near = detectFormat(fileFeatures({fileName: 'x.xlsx', sheets: [sheet('作品一覧', ['作品コード', '作品名', '商品種別', 'X', 'Y'])]}), [seven]);
  assert.deepEqual(near.candidates, []);
});

test('FR-REV-INTAKE-092 見出しがちょうど半分なら候補に入るが、点が6未満なので決めない', () => {
  const features = fileFeatures({fileName: 'other.xlsx', sheets: [sheet('別', ['作品コード', '作品名', '商品種別', 'A列', 'B列', 'C列'])]});
  const result = detectFormat(features, [sampleU]);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].score, 3);
  assert.equal(result.status, 'none');
});

test('FR-REV-INTAKE-092 上位2つの差が1点未満で取引先が違えば決めず、差が1点以上なら決める', () => {
  const twin = {...sampleU, partnerId: 3, partnerName: '架空配信V（架空）', profileId: 13, profileName: 'V型', mappingVersionId: 103, fileName: 'V_2027-02.xlsx'};
  const features = fileFeatures({fileName: 'new.xlsx', sheets: [sheet('作品一覧', U_HEAD)]});
  const tie = detectFormat(features, [sampleU, twin]);
  assert.equal(tie.status, 'ambiguous');
  assert.deepEqual(tie.candidates.map((item) => item.partnerId).sort(), [1, 3]);
  const named = fileFeatures({fileName: '架空配信U_済13_2027-03.xlsx', sheets: [sheet('作品一覧', U_HEAD)]});
  const decided = detectFormat(named, [sampleU, twin]);
  assert.equal(decided.status, 'matched');
  assert.equal(decided.best.partnerId, 1);
  assert.equal(decided.best.score - decided.candidates[1].score, 1);
});

test('FR-REV-INTAKE-092 同じ列対応の手本が2つあれば点のよい方だけを候補に残す', () => {
  const older = {...sampleU, sheetName: '旧', fileName: 'x.xlsx', sheetNames: ['旧']};
  const features = fileFeatures({fileName: '架空配信U_済13_2027-03.xlsx', sheets: [sheet('作品一覧', U_HEAD)]});
  const result = detectFormat(features, [older, sampleU]);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].score, 9);
});

test('FR-REV-INTAKE-092 保存した表の1行目は CSV の引用を外して列名に戻す', () => {
  assert.deepEqual(csvHeaderLine('作品コード,"金額,税抜","名前""A"""\n1,2,3'), ['作品コード', '金額,税抜', '名前"A"']);
  assert.deepEqual(csvHeaderLine(''), ['']);
});
