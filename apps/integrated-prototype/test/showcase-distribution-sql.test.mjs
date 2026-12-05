// staging の DEMO-S60 の売上に流通区分を足す差分（scripts/showcase-distribution-sql.mjs。PostgreSQL だけ）の試験。
// ・差分が足す2月分の区分（取引先×原本の行×区分）は、新しい種（列対応に区分の行がある）で取り込んだときに登録が書く区分と同じ
// ・区分の無い2月分が入った DEMO-SALES に当てると、25行に区分の最初の版が入り、売上管理表の2月の「流通未分類」が0円になる。2回目は何も足さない
// ・最新の列対応に区分の行が無い取引先には、区分の行を入れた次の版が足され、その定義と指紋はアプリの canonical・sha256 と同じ
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {SALES_DEMO, createOrganization} from '../scripts/seed-sales-demo.mjs';
import {splitStatements} from '../scripts/showcase-staging-sql.mjs';
import {MONTH, buildDistributionSql, canonical, showcaseDistributionPlan} from '../scripts/showcase-distribution-sql.mjs';

const read = (name) => readFile(new URL(`../demo-fixtures/showcase/${name}`, import.meta.url), 'utf8');
const apply = async (db, sql) => db.batch(splitStatements(sql).map((statement) => ({sql: statement, params: []})));
const PG_ONLY = '差分は PostgreSQL の sha256 を使うので PostgreSQL で流す（ON_TEST_DB=pg・CI の postgres）';

async function target(t, {withDistribution}) {
  const db = await openTestDb({t});
  if (db.dialect !== 'postgres') return {db, skipped: true};
  await createOrganization(db);
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (path) => (await app.request(`/api${path}`, {headers: {cookie}})).json();
  // staging と同じく、販売の窓の種別は採用済み（手順13の SQL の前提）
  const adopt = await app.request('/api/release-window-types/adopt', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({reason: '試験の前提'})});
  assert.equal(adopt.status, 201);
  // 手順13・13b の生成済みの SQL。いまの staging は区分の無いときに入れたので、区分の行を外して当てる
  const keep = (statement) => withDistribution || !statement.startsWith('INSERT INTO sale_distribution_versions');
  for (const name of ['staging-pg.sql', 'staging-formats-pg.sql']) {
    await db.batch(splitStatements(await read(name)).filter(keep).map((statement) => ({sql: statement, params: []})));
  }
  return {db, call};
}

const linesOf = async (db) => (await db.all(`SELECT p.code AS partner_code, s.description, s.amount_ex_tax, d.distribution_code AS code FROM sale_distribution_versions d
  JOIN sale_lines s ON s.org_id=d.org_id AND s.id=d.sale_id JOIN partners p ON p.org_id=s.org_id AND p.id=s.partner_id JOIN works w ON w.org_id=s.org_id AND w.id=s.work_id
  WHERE w.code='DEMO-S60' AND s.accounting_month=? AND d.version_no=1`, [MONTH]))
  .map((row) => ({partnerCode: row.partner_code, description: row.description, amount: Number(row.amount_ex_tax), code: row.code}));
const sorted = (lines) => [...lines].sort((a, b) => a.partnerCode.localeCompare(b.partnerCode) || a.description.localeCompare(b.description) || a.amount - b.amount);

test('FR-REV-INTAKE-098 差分の2月分の区分は、区分の行のある列対応で取り込んだときに登録が書く区分と同じ', async (t) => {
  const {db, skipped} = await target(t, {withDistribution: true});
  if (skipped) return t.skip(PG_ONLY);
  // 手順13の SQL（5つの書式の前）の縦型アプリの6行には区分が無く、手順13b の SQL（区分の行のある列対応で作り直した）の19行には区分がある
  const plan = showcaseDistributionPlan();
  assert.equal(plan.lines.length, 25);
  assert.deepEqual(sorted(await linesOf(db)), sorted(plan.lines.filter((line) => line.partnerCode.startsWith('DEMO-FD-'))));
});

test('FR-REV-INTAKE-098 区分の無い2月分に当てると25行に区分が入り、2月の流通未分類が0円になり、2回目は何も足さない', async (t) => {
  const {db, call, skipped} = await target(t, {withDistribution: false});
  if (skipped) return t.skip(PG_ONLY);
  const versionsBefore = Number((await db.get('SELECT COUNT(*) AS n FROM report_mapping_versions')).n);
  const sql = buildDistributionSql();
  await apply(db, sql);
  assert.deepEqual(sorted(await linesOf(db)), sorted(showcaseDistributionPlan().lines));
  // 5つの書式の列対応は手順13b の SQL で区分の行が入っているので足さず、縦型アプリA（手順13の SQL。書式の前）だけ次の版を足す
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM report_mapping_versions')).n), versionsBefore + 1);
  const annual = await call(`/reports/annual-sales?from=${MONTH}&to=${MONTH}&axis=method&tax=ex`);
  const amount = (label) => Number(annual.rows.find((row) => row.label === label)?.values?.[0] || 0);
  assert.equal(amount('流通未分類'), 0);
  assert.equal(amount('T-VOD') + amount('EST') + amount('S-VOD（F-VOD）'), 3702390);
  const rowsBefore = Number((await db.get('SELECT COUNT(*) AS n FROM sale_distribution_versions')).n);
  await apply(db, sql);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sale_distribution_versions')).n), rowsBefore);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM report_mapping_versions')).n), versionsBefore + 1);
});

test('FR-REV-INTAKE-098 原本の行と明細が1対1で当たらなければ（1行欠けて同じ摘要・税抜額の明細が1行余る）、何も書かずに止める', async (t) => {
  const {db, skipped} = await target(t, {withDistribution: false});
  if (skipped) return t.skip(PG_ONLY);
  // 縦型アプリA の2月分の1行と同じ摘要・税抜額の明細を、同じ報告の別の行として足す
  const cols = (await db.all("SELECT column_name FROM information_schema.columns WHERE table_name='sale_lines' AND table_schema=current_schema() ORDER BY ordinal_position")).map((row) => row.column_name);
  const copy = cols.map((col) => (col === 'id' ? '(SELECT MAX(id)+1 FROM sale_lines)' : col === 'source_row' ? '9999' : col)).join(',');
  const one = await db.get(`SELECT s.id FROM sale_lines s JOIN partners p ON p.org_id=s.org_id AND p.id=s.partner_id WHERE p.code='DEMO-SC-APP' AND s.accounting_month=? ORDER BY s.id LIMIT 1`, [MONTH]);
  await db.run(`INSERT INTO sale_lines(${cols.join(',')}) SELECT ${copy} FROM sale_lines WHERE id=?`, [one.id]);
  // 別の1行は摘要を変えて当たらなくする（件数は25のままで、1行欠けて1行余る）
  await db.run(`UPDATE sale_lines SET description='（試験で変えた摘要）' WHERE id=(SELECT s.id FROM sale_lines s JOIN partners p ON p.org_id=s.org_id AND p.id=s.partner_id WHERE p.code='DEMO-FD-U' AND s.accounting_month=? ORDER BY s.id LIMIT 1)`, [MONTH]);
  const versionsBefore = Number((await db.get('SELECT COUNT(*) AS n FROM report_mapping_versions')).n);
  await assert.rejects(() => apply(db, buildDistributionSql()), (error) => error.dbError?.kind === 'check');
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sale_distribution_versions')).n), 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM report_mapping_versions')).n), versionsBefore);
});

test('FR-REV-INTAKE-097 最新の列対応に区分の行が無い取引先には、区分の行を入れた次の版をアプリと同じ定義と指紋で足す', async (t) => {
  const {db, skipped} = await target(t, {withDistribution: false});
  if (skipped) return t.skip(PG_ONLY);
  // 区分の無い古い列対応を最新の版にする（いまの staging の形）
  const profiles = await db.all(`SELECT p.id, pa.code, pa.id AS partner_id, (SELECT v.definition_json FROM report_mapping_versions v WHERE v.org_id=p.org_id AND v.profile_id=p.id ORDER BY v.version_no DESC LIMIT 1) AS def,
    (SELECT MAX(v.version_no) FROM report_mapping_versions v WHERE v.org_id=p.org_id AND v.profile_id=p.id) AS n
    FROM report_mapping_profiles p JOIN partners pa ON pa.org_id=p.org_id AND pa.id=p.partner_id WHERE pa.code LIKE 'DEMO-FD-%' OR pa.code='DEMO-SC-APP'`);
  assert.equal(profiles.length, 6);
  const org = (await db.get("SELECT id FROM organizations WHERE code='DEMO-SALES'")).id;
  const user = (await db.get('SELECT user_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=? AND u.email=?', [org, SALES_DEMO.adminEmail])).user_id;
  for (const p of profiles) {
    const old = JSON.parse(p.def);
    const rule = old.mappings.find((item) => item.target === 'distribution_code');
    old.mappings = old.mappings.filter((item) => item.target !== 'distribution_code');
    if (rule?.mode === 'lookup' && !old.mappings.some((item) => item.source === rule.source)) old.ignoredColumns.push(rule.source);
    const text = canonical(old);
    await db.run('INSERT INTO report_mapping_versions(id,org_id,profile_id,version_no,definition_json,definition_hash,created_by) VALUES((SELECT COALESCE(MAX(id),0)+1 FROM report_mapping_versions),?,?,?,?,?,?)',
      [org, p.id, Number(p.n) + 1, text, createHash('sha256').update(text).digest('hex'), user]);
  }
  await apply(db, buildDistributionSql());
  const plan = showcaseDistributionPlan();
  for (const p of profiles) {
    const planned = plan.profiles.find((item) => item.partnerCode === p.code);
    const productId = (await db.get('SELECT id FROM products WHERE org_id=? AND sku=?', [org, planned.productSku])).id;
    const expected = planned.definitionText.replace('"value":"900000001"', `"value":"${p.partner_id}"`).replace('"value":"900000002"', `"value":"${productId}"`);
    const latest = await db.get('SELECT version_no, definition_json, definition_hash FROM report_mapping_versions WHERE org_id=? AND profile_id=? ORDER BY version_no DESC LIMIT 1', [org, p.id]);
    assert.equal(Number(latest.version_no), Number(p.n) + 2, p.code);
    assert.equal(latest.definition_json, expected, `${p.code}: 種の列対応（区分の行あり）と同じ定義`);
    assert.match(latest.definition_json, /"target":"distribution_code"/);
    assert.equal(latest.definition_hash, createHash('sha256').update(latest.definition_json).digest('hex'));
  }
});
