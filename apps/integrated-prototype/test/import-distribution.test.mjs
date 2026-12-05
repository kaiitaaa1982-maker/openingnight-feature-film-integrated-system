// 売上報告の取込の列対応で流通区分（売上管理表の販売方式）を決める。報告ごとに1つ（固定）と、列の値の読み替えの2つの形。
// 期待: 読み替えた区分が明細の流通区分の最初の版になり、売上管理表（年次の売上・販売方式別）がその行に分かれる。
// 読み替えに無い値は区分を書かず「流通未分類」に残る。報告の種類で使えない区分・形の崩れた読み替えは何も書かずに断る。
import test from 'node:test';
import assert from 'node:assert/strict';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {toCsv} from '../src/csv.mjs';
import {normalizeLookupRule, lookupValue, distributionProblem, distributionRuleProblem, suggestedCode, choicesForKind, distinctValues, unclassifiedCount} from '../src/import/distribution-mapping-model.mjs';
import {buildDefinition, defaultFields, fieldsFromDefinition, evaluateRule} from '../src/import/wizard-model.mjs';

test('FR-REV-INTAKE-097 読み替えは前後の空白を除いた値で引き、読み替えに無い値は区分を書かない', () => {
  const rule = normalizeLookupRule({source: '販売種別', map: [{from: ' TVOD ', to: 'tvod'}, {from: 'EST', to: 'est'}]});
  assert.deepEqual(rule, {target: 'distribution_code', mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}, {from: 'EST', to: 'est'}]});
  assert.equal(lookupValue(rule, {販売種別: ' TVOD'}), 'tvod');
  assert.equal(lookupValue(rule, {販売種別: 'EST'}), 'est');
  assert.equal(lookupValue(rule, {販売種別: 'SVOD'}), '');
  assert.equal(lookupValue(rule, {販売種別: ''}), '');
  // 全角・半角と大文字・小文字はそろえて引く（ＴＶＯＤ・tvod・Ｅｓｔ）。綴りの違う値（T-VOD）は読み替えない
  assert.equal(lookupValue(rule, {販売種別: 'ＴＶＯＤ'}), 'tvod');
  assert.equal(lookupValue(rule, {販売種別: 'tvod'}), 'tvod');
  assert.equal(lookupValue(rule, {販売種別: 'Ｅｓｔ'}), 'est');
  assert.equal(lookupValue(rule, {販売種別: 'T-VOD'}), '');
  // 同じ値とみるものは、画面の読み替えの表に1つだけ出し、読み替えに2つ書けば重なりとして断る
  assert.deepEqual(distinctValues([{c: 'TVOD'}, {c: 'tvod'}, {c: 'ＴＶＯＤ'}, {c: 'EST'}], 'c'), ['TVOD', 'EST']);
  assert.throws(() => normalizeLookupRule({source: '列', map: [{from: 'TVOD', to: 'tvod'}, {from: 'ｔｖｏｄ', to: 'est'}]}), /重なっています: ｔｖｏｄ/);
});

test('FR-REV-INTAKE-099 確かめの表で、区分が決まらない売上の行を数える（列対応に区分の行が無ければ数えない）', () => {
  const rows = [{destination: 'sale_lines', distributionCode: 'tvod'}, {destination: 'sale_lines'}, {destination: 'sale_lines'}, {destination: 'package_report_observations'}];
  assert.equal(unclassifiedCount([{target: 'distribution_code', mode: 'lookup'}], rows), 2);
  assert.equal(unclassifiedCount([{target: 'description', mode: 'source'}], rows), 0);
  assert.equal(unclassifiedCount([{target: 'distribution_code', mode: 'literal'}], [{destination: 'sale_lines', distributionCode: 'svod'}]), 0);
});

test('FR-REV-INTAKE-099 読み替えの形が崩れていれば何の誤りかを返して断る', () => {
  assert.throws(() => normalizeLookupRule({source: '', map: [{from: 'A', to: 'tvod'}]}), /元の列が空です/);
  assert.throws(() => normalizeLookupRule({source: '列', map: []}), /1〜200件です/);
  assert.throws(() => normalizeLookupRule({source: '列', map: [{from: 'A', to: 'tvod'}, {from: 'A', to: 'est'}]}), /重なっています: A/);
  assert.throws(() => normalizeLookupRule({source: '列', map: [{from: 'A', to: 'digital_unknown'}]}), /「digital_unknown」は選べません/);
  assert.throws(() => normalizeLookupRule({source: '列', map: [{from: '', to: 'tvod'}]}), /1〜200文字です/);
});

test('FR-REV-INTAKE-099 区分は報告の種類に合うものだけを選べる', () => {
  assert.equal(distributionProblem('tvod', 'digital'), null);
  assert.equal(distributionProblem('tvod', 'package'), '流通区分「配信・TVOD」はこの報告の種類では使えません');
  assert.equal(distributionProblem('nope', 'digital'), '流通区分「nope」は選べません');
  assert.deepEqual(choicesForKind('digital').map((c) => c.code), ['est', 'tvod', 'svod', 'avod']);
  assert.equal(suggestedCode('TOD', 'digital'), 'tvod');
  assert.equal(suggestedCode('SOD', 'digital'), 'svod');
  assert.equal(suggestedCode('TVOD-VOD', 'digital'), '');
  assert.equal(suggestedCode('TVOD', 'package'), '');
  // 列対応の区分の行と報告の種類
  assert.equal(distributionRuleProblem(null, 'publicity'), null);
  assert.equal(distributionRuleProblem({mode: 'literal', value: 'tvod'}, 'digital'), null);
  assert.equal(distributionRuleProblem({mode: 'literal', value: 'tvod'}, 'publicity'), 'この報告の種類では流通区分を使えません。流通区分の行を外してください');
  assert.equal(distributionRuleProblem({mode: 'lookup', map: [{from: 'A', to: 'tvod'}, {from: 'B', to: 'package_sell'}]}, 'digital'), '流通区分「ビデオグラム・セル」はこの報告の種類では使えません');
});

test('FR-REV-INTAKE-097 画面の欄から列対応を作り、前回の列対応から欄へ戻せる（固定・読み替え・使わない）', () => {
  const headers = ['販売種別', '金額'];
  const base = defaultFields({headers, sampleRows: [['TVOD', '100']], productIds: [1], period: null});
  assert.equal(base.fields.distribution_code.mode, 'none');
  const common = {...base.fields, report_key: {mode: 'literal', value: 'R1', source: '', operands: ['', '']}, period_from: {mode: 'literal', value: '2026-09-01'}, period_to: {mode: 'literal', value: '2026-09-30'},
    recognition_basis_id: {mode: 'none'}, accounting_month: {mode: 'literal', value: '2026-09'}, amount_ex_tax: {mode: 'source', source: '金額'}, tax_amount: {mode: 'zero'}, amount_inc_tax: {mode: 'same_ex'}};
  const none = buildDefinition(common, {headers, partnerId: 2, autoKey: 'R1'});
  assert.deepEqual(none.errors, []);
  assert.equal(none.definition.mappings.some((rule) => rule.target === 'distribution_code'), false);
  assert.ok(none.definition.ignoredColumns.includes('販売種別'));

  const lookup = buildDefinition({...common, distribution_code: {mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}, {from: 'EST', to: ''}]}}, {headers, partnerId: 2, autoKey: 'R1'});
  assert.deepEqual(lookup.errors, []);
  const rule = lookup.definition.mappings.find((item) => item.target === 'distribution_code');
  assert.deepEqual(rule, {target: 'distribution_code', mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}]});
  assert.equal(lookup.definition.ignoredColumns.includes('販売種別'), false);
  assert.deepEqual(evaluateRule(rule, {販売種別: 'TVOD'}), {value: 'tvod', error: null});
  assert.deepEqual(fieldsFromDefinition(lookup.definition, headers).distribution_code.map, [{from: 'TVOD', to: 'tvod'}]);

  const literal = buildDefinition({...common, distribution_code: {mode: 'literal', value: 'svod'}}, {headers, partnerId: 2, autoKey: 'R1'});
  assert.deepEqual(literal.definition.mappings.find((item) => item.target === 'distribution_code'), {target: 'distribution_code', mode: 'literal', valueType: 'string', value: 'svod'});
  assert.equal(fieldsFromDefinition(literal.definition, headers).distribution_code.value, 'svod');

  assert.deepEqual(buildDefinition({...common, distribution_code: {mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: ''}]}}, {headers, partnerId: 2, autoKey: 'R1'}).errors,
    [{target: 'distribution_code', message: '列の値ごとの流通区分を1つ以上選んでください'}]);
  assert.deepEqual(buildDefinition({...common, distribution_code: {mode: 'literal', value: ''}}, {headers, partnerId: 2, autoKey: 'R1'}).errors,
    [{target: 'distribution_code', message: '流通区分を選んでください（使わないときは「使わない」）'}]);
});

async function session(t) {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(path, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, body: await response.json()};
  };
  return {db, call};
}

const mappings = (distribution) => [
  {target: 'report_key', mode: 'literal', valueType: 'string', value: 'DIST-2026-09'},
  {target: 'partner_id', mode: 'literal', valueType: 'integer', value: '2'},
  {target: 'product_id', mode: 'literal', valueType: 'integer', value: '1'},
  {target: 'period_from', mode: 'literal', valueType: 'string', value: '2026-09-01'},
  {target: 'period_to', mode: 'literal', valueType: 'string', value: '2026-09-30'},
  {target: 'accounting_month', mode: 'literal', valueType: 'string', value: '2026-09'},
  {target: 'description', mode: 'source', source: '販売種別'},
  {target: 'amount_ex_tax', mode: 'source', source: '金額'},
  {target: 'tax_amount', mode: 'literal', valueType: 'integer', value: '0'},
  {target: 'amount_inc_tax', mode: 'source', source: '金額'},
  ...(distribution ? [distribution] : []),
];
const REPORT = toCsv(['販売種別', '金額'], [['TVOD', '3000'], ['EST', '1500'], ['SVOD', '800'], ['不明な種別', '200']]);

let profileNo = 0;
async function profileVersion(call, distribution) {
  const profile = await call('POST', '/api/mapping-profiles', {partnerId: 2, kind: 'digital', name: `流通区分の試験${++profileNo}（架空）`});
  assert.equal(profile.status, 201, JSON.stringify(profile.body));
  return call('POST', `/api/mapping-profiles/${profile.body.profileId}/versions`, {ignoredColumns: [], mappings: mappings(distribution)});
}

test('FR-REV-INTAKE-097 FR-REV-INTAKE-098 列の値の読み替えで取り込むと、明細の流通区分が入り、売上管理表の販売方式が分かれる', async (t) => {
  const {db, call} = await session(t);
  const version = await profileVersion(call, {target: 'distribution_code', mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}, {from: 'EST', to: 'est'}, {from: 'SVOD', to: 'svod'}]});
  assert.equal(version.status, 201, JSON.stringify(version.body));
  const preview = await call('POST', '/api/mapped-imports/preview', {workId: 1, mappingVersionId: version.body.mappingVersionId, text: REPORT});
  assert.equal(preview.body.ok, true, JSON.stringify(preview.body.errors));
  const commit = await call('POST', '/api/mapped-imports/commit', {token: preview.body.token});
  assert.equal(commit.body.ok, true, JSON.stringify(commit.body));

  const rows = await db.all(`SELECT s.description, d.distribution_code, d.version_no, d.settlement_method, d.reason FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
    LEFT JOIN sale_distribution_versions d ON d.org_id=s.org_id AND d.sale_id=s.id WHERE r.report_key='DIST-2026-09' ORDER BY s.source_row`);
  assert.deepEqual(rows.map((row) => [row.description, row.distribution_code, row.version_no == null ? null : Number(row.version_no)]),
    [['TVOD', 'tvod', 1], ['EST', 'est', 1], ['SVOD', 'svod', 1], ['不明な種別', null, null]]);
  assert.ok(rows.filter((row) => row.distribution_code).every((row) => row.settlement_method === 'unverified' && row.reason === '取込の列対応から'));

  const annual = await call('GET', '/api/reports/annual-sales?from=2026-09&to=2026-09&axis=method&tax=ex');
  assert.equal(annual.status, 200, JSON.stringify(annual.body));
  const byMethod = Object.fromEntries(annual.body.rows.filter((row) => row.values.some((v) => Number(v))).map((row) => [row.label, row.values.reduce((a, v) => a + Number(v || 0), 0)]));
  assert.equal(byMethod['T-VOD'], 3000);
  assert.equal(byMethod.EST, 1500);
  assert.equal(byMethod['S-VOD（F-VOD）'], 800);
  assert.equal(byMethod['流通未分類'], 200);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-REV-INTAKE-097 FR-REV-INTAKE-098 報告ごとに1つの区分にすると全部の行がその区分になる', async (t) => {
  const {db, call} = await session(t);
  const version = await profileVersion(call, {target: 'distribution_code', mode: 'literal', valueType: 'string', value: 'tvod'});
  const preview = await call('POST', '/api/mapped-imports/preview', {workId: 1, mappingVersionId: version.body.mappingVersionId, text: REPORT});
  assert.equal(preview.body.ok, true, JSON.stringify(preview.body.errors));
  assert.equal((await call('POST', '/api/mapped-imports/commit', {token: preview.body.token})).body.ok, true);
  const codes = await db.all(`SELECT d.distribution_code FROM sale_distribution_versions d JOIN sale_lines s ON s.org_id=d.org_id AND s.id=d.sale_id
    JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id WHERE r.report_key='DIST-2026-09'`);
  assert.deepEqual(codes.map((row) => row.distribution_code), ['tvod', 'tvod', 'tvod', 'tvod']);
});

test('FR-REV-INTAKE-099 報告の種類で使えない区分・形の崩れた読み替えは、何も書かずに断る', async (t) => {
  const {db, call} = await session(t);
  const broken = await profileVersion(call, {target: 'distribution_code', mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}, {from: 'TVOD', to: 'est'}]});
  assert.equal(broken.status, 400);
  assert.match(broken.body.error, /重なっています: TVOD/);
  const wrongTarget = await call('POST', '/api/mapping-profiles/1/versions', {ignoredColumns: [], mappings: [...mappings(null).slice(0, 6), {target: 'description', mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}]}, ...mappings(null).slice(7)]});
  assert.equal(wrongTarget.status, 400);

  // 配信の列対応にビデオグラムの区分は保存できない
  const pkg = await profileVersion(call, {target: 'distribution_code', mode: 'literal', valueType: 'string', value: 'package_rental'});
  assert.equal(pkg.status, 400);
  assert.equal(pkg.body.error, '流通区分「ビデオグラム・レンタル」はこの報告の種類では使えません');
  // 区分の無い報告の種類（その他）の列対応には、区分の行を保存できない
  const publicity = await call('POST', '/api/mapping-profiles', {partnerId: 2, kind: 'other', name: '流通区分の試験・その他（架空）'});
  assert.equal(publicity.status, 201, JSON.stringify(publicity.body));
  const publicityVersion = await call('POST', `/api/mapping-profiles/${publicity.body.profileId}/versions`, {ignoredColumns: [], mappings: mappings({target: 'distribution_code', mode: 'literal', valueType: 'string', value: 'tvod'})});
  assert.equal(publicityVersion.status, 400);
  assert.equal(publicityVersion.body.error, 'この報告の種類では流通区分を使えません。流通区分の行を外してください');
  // 列をそのまま区分として読むと、確かめで区分の一覧に無い値を断る
  const direct = await profileVersion(call, {target: 'distribution_code', mode: 'source', source: '販売種別'});
  assert.equal(direct.status, 201, JSON.stringify(direct.body));
  const preview = await call('POST', '/api/mapped-imports/preview', {workId: 1, mappingVersionId: direct.body.mappingVersionId, text: REPORT});
  assert.equal(preview.body.ok, false);
  assert.deepEqual([...new Set(preview.body.errors.map((error) => error.message))], ['流通区分「TVOD」は選べません', '流通区分「EST」は選べません', '流通区分「SVOD」は選べません', '流通区分「不明な種別」は選べません']);
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM report_imports WHERE report_key='DIST-2026-09'")).n), 0);
});
