// 書式の自動判定の受け口（POST /api/sales-import/detect-format）。要件 FR-REV-INTAKE-093: 何も保存しない・組織の取込だけを手本にする・
// 手本にした取込のファイル名と作品を返さない・知らない欄は 400。取引先・列名・金額は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openTestDb, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {buildDefinition, defaultFields, guessPeriod} from '../src/import/wizard-model.mjs';

const HEADERS = ['作品CD', '商品ｺｰﾄﾞ', '配信区分', '対象月', '視聴/契約数', '単価(税抜)', '総額', 'PF手数料', '正味売上', '備考'];
const row = (net) => ['WRK-DEMO', 'SKU-DIGI', 'TVOD', '2026/08', '1', net, net, '0', net, ''];

async function fixture({t}) {
  const db = await openTestDb({t});
  const books = new Map();
  const extractDocument = async ({name, base64}) => {
    const bytes = Buffer.from(base64, 'base64');
    return {extractorName: 'test', extractorVersion: '1', rawSha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, name,
      documentType: 'workbook', status: 'extracted', text: '', sheets: books.get(bytes.toString('utf8'))};
  };
  const app = createApp({db, mode: 'local', extractDocument});
  const cookies = {};
  async function call(path, body, email = 'admin@openingnight.invalid') {
    if (!cookies[email]) {
      const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
      cookies[email] = response.headers.get('set-cookie').split(';')[0];
    }
    const response = await app.request(`/api${path}`, {method: body ? 'POST' : 'GET', headers: {cookie: cookies[email], 'content-type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
    return {status: response.status, data: await response.json()};
  }
  const file = (label, sheets) => { books.set(label, sheets); return Buffer.from(label).toString('base64'); };
  return {db, call, file};
}

const book = (data) => [{name: '表紙', rows: [['架空配信 月次報告']]}, {name: '明細', rows: [['架空の配信報告'], HEADERS, ...data]}];

// 架空配信（取引先2）の配信の報告を1件、ウィザードの経路で登録する
async function commitOne(f, label, fileName) {
  const received = await f.call('/sales-import/files', {name: fileName, base64: f.file(label, book([row('1000'), row('2000')])), binding: {mode: 'single_work', workId: 1}});
  assert.equal(received.status, 201, JSON.stringify(received.data));
  const fileId = received.data.fileId;
  const selection = await f.call(`/sales-import/files/${fileId}/selection`, {sheetName: '明細', headerRow: 2, excludedRows: []});
  assert.equal(selection.status, 201, JSON.stringify(selection.data));
  const sample = [row('1000')];
  const {fields} = defaultFields({headers: HEADERS, sampleRows: sample, productIds: [1], period: guessPeriod(HEADERS, sample)});
  fields.report_key = {mode: 'literal', value: `KEY-${label}`, source: '', operands: ['', '']};
  fields.recognition_basis_id = {mode: 'literal', value: '2', source: '', operands: ['', '']};
  fields.basis_date = {mode: 'literal', value: '2026-09-05', source: '', operands: ['', '']};
  fields.basis_reason = {mode: 'literal', value: '月次報告を受領した月で計上', source: '', operands: ['', '']};
  fields.tax_amount = {mode: 'zero', value: '', source: '', operands: ['', '']};
  fields.amount_inc_tax = {mode: 'same_ex', value: '', source: '', operands: ['', '']};
  const built = buildDefinition(fields, {headers: HEADERS, partnerId: 2, autoKey: `KEY-${label}`});
  assert.deepEqual(built.errors, []);
  const profileId = (await f.call('/mapping-profiles', {partnerId: 2, kind: 'digital', name: '架空配信｜配信'})).data.profileId;
  const version = await f.call(`/mapping-profiles/${profileId}/versions`, built.definition);
  assert.equal(version.status, 201, JSON.stringify(version.data));
  const planned = await f.call(`/sales-import/files/${fileId}/partitions`, {kind: 'digital', mappingVersionId: version.data.mappingVersionId, selectionId: selection.data.selectionId});
  assert.equal(planned.status, 200, JSON.stringify(planned.data));
  const [partition] = planned.data.partitions;
  const preview = await f.call('/mapped-imports/preview', {workId: 1, mappingVersionId: version.data.mappingVersionId, text: partition.csv, sourcePartitionId: partition.id});
  assert.equal(preview.data.ok, true, JSON.stringify(preview.data.errors));
  const committed = await f.call('/sales-import/commit', {token: preview.data.token});
  assert.equal(committed.status, 200, JSON.stringify(committed.data));
  return {mappingVersionId: version.data.mappingVersionId, profileId};
}

test('FR-REV-INTAKE-093 登録した取込を手本に、同じ書式の新しいファイルの取引先・種類・列対応を返し、何も保存せず、手本のファイル名と作品は返さない', async (t) => {
  const f = await fixture({t});
  const before = await f.call('/sales-import/detect-format', {name: '架空配信_2026-08.xlsx', base64: f.file('first', book([row('500')]))});
  assert.equal(before.status, 200);
  assert.deepEqual([before.data.status, before.data.sampleCount], ['none', 0], '登録した取込が無ければ判定しない');

  const {mappingVersionId, profileId} = await commitOne(f, 'aug', '架空配信_2026-08.xlsx');
  const mark = await writeMark(f.db);
  const detected = await f.call('/sales-import/detect-format', {name: '架空配信_2026-09.xlsx', base64: f.file('sep', book([row('700')]))});
  assert.equal(detected.status, 200, JSON.stringify(detected.data));
  assert.equal(detected.data.status, 'matched');
  assert.deepEqual([detected.data.best.partnerId, detected.data.best.kind, detected.data.best.profileId, detected.data.best.mappingVersionId], [2, 'digital', profileId, mappingVersionId]);
  assert.equal(detected.data.best.score, 10);
  assert.deepEqual([detected.data.best.sheetName, detected.data.best.headerRow], ['明細', 2]);
  assert.deepEqual(await writeMark(f.db), mark, '判定は何も書かない');
  const text = JSON.stringify(detected.data);
  assert.ok(!text.includes('架空配信_2026-08'), '手本のファイル名を返さない');
  assert.ok(!text.includes('風のあとさき') && !text.includes('WRK-DEMO'), '手本の作品を返さない');

  const other = await f.call('/sales-import/detect-format', {name: 'zzz.xlsx', base64: f.file('other', [{name: 'S', rows: [['日付', '店舗', '数量'], ['2026-08-01', 'A', '3']]}])});
  assert.deepEqual([other.data.status, other.data.best], ['none', null], '見出しの違う書式は推さない');
});

test('FR-REV-INTAKE-093 ほかの組織の取込は手本にせず、知らない欄は 400、制作担当は 403', async (t) => {
  const f = await fixture({t});
  await commitOne(f, 'aug', '架空配信_2026-08.xlsx');
  const outsider = await f.call('/sales-import/detect-format', {name: '架空配信_2026-09.xlsx', base64: f.file('sep', book([row('700')]))}, 'outsider@other.invalid');
  assert.equal(outsider.status, 200, JSON.stringify(outsider.data));
  assert.deepEqual([outsider.data.status, outsider.data.sampleCount, outsider.data.best], ['none', 0, null], 'ほかの組織の取込は手本にしない');
  const unknown = await f.call('/sales-import/detect-format', {name: 'a.xlsx', base64: f.file('x', book([row('1')])), partnerId: 2});
  assert.equal(unknown.status, 400);
  assert.deepEqual(unknown.data.details, {unknown: ['partnerId'], accepted: ['name', 'base64']});
  const production = await f.call('/sales-import/detect-format', {name: 'a.xlsx', base64: f.file('x', book([row('1')]))}, 'production@openingnight.invalid');
  assert.equal(production.status, 403);
});
