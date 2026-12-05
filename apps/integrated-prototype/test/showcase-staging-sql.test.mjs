// staging の DEMO-SALES へ進捗報告会のデモの作品を追記する SQL（scripts/showcase-staging-sql.mjs）の試験。ON_TEST_DB=pg で PostgreSQL にも当てる。
// ・ほかの行が先にある DEMO-SALES に当てても、ID を振り直して入り、画面と同じ受け口で作り元と同じ数が読める（台本・撮影日・小道具・予算書・試算の比較・売上・道路使用）
// ・当てたあとに画面から足す行が ID でぶつからない（PostgreSQL の identity を進める）
// ・2回目は先頭の止めで何も書かない
// ・差分（--part formats）: staging に当てた生成済みの SQL（demo-fixtures/showcase/staging-pg.sql。5つの書式の前）のあとに当てると、5つの書式の2月分が足され、2回目は止まる
import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {SALES_DEMO, createOrganization} from '../scripts/seed-sales-demo.mjs';
import {buildShowcaseSql, captureShowcase, splitStatements} from '../scripts/showcase-staging-sql.mjs';
import {loadShowcaseSource} from '../scripts/seed-showcase-demo.mjs';

const python = process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
let captured, formats, source;
before(async () => {
  captured = await captureShowcase({python});
  formats = await captureShowcase({python, part: 'formats'});
  source = await loadShowcaseSource();
});

async function target(t) {
  const db = await openTestDb({t});
  await createOrganization(db);
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, body: await response.json()};
  };
  // staging と同じく、販売の窓の種別は採用済みで、ほかの作品・取引先・商品の行が先にある（ID がずれる）
  assert.equal((await call('POST', '/release-window-types/adopt', {reason: '試験の前提'})).status, 201);
  const project = (await call('POST', '/projects', {code: 'DEMO-OTHER', title: '先にある案件（架空）', status: 'active', budget_yen: 1000})).body.id;
  for (let n = 1; n <= 3; n += 1) await call('POST', '/works', {project_id: project, code: `DEMO-OTHER-${n}`, title: `先にある作品${n}（架空）`, format: 'film'});
  await call('POST', '/partners', {code: 'DEMO-OTHER-P', name: '先にある取引先（架空）', kind: 'platform', region: '全国'});
  return {db, call};
}

const apply = async (db, sql) => db.batch(splitStatements(sql).map((statement) => ({sql: statement, params: []})));

test('ほかの行が先にある DEMO-SALES に当てると、作り元と同じ数が受け口から読める', async (t) => {
  const {db, call} = await target(t);
  const sql = buildShowcaseSql(captured, {dialect: db.dialect === 'postgres' ? 'pg' : 'sqlite', source});
  await apply(db, sql);
  const work = (await call('GET', '/bootstrap')).body.works.find((w) => w.code === 'DEMO-S60');
  assert.ok(work, '作品 DEMO-S60 が無い');
  const production = (await call('GET', `/production?workId=${work.id}`)).body;
  assert.equal(production.scenes.length, source.scenes.length);
  assert.equal(production.days.length, 5);
  assert.equal(production.days.reduce((n, d) => n + d.assignments.length, 0), source.scenes.length);
  assert.equal(production.characters.length, source.characters.length);
  const props = (await call('GET', `/props?workId=${work.id}`)).body.items;
  assert.equal(props.length, source.props.length);
  const book = (await call('GET', `/planning/projects/${work.project_id}/budget`)).body;
  assert.deepEqual([book.versions.length, book.fixedVersionNo], [2, 2]);
  const compared = (await call('GET', `/planning/projects/${work.project_id}/trial-compare`)).body;
  assert.equal(compared.status, 'ready');
  assert.deepEqual(compared.columns.map((c) => c.revenueYen), [14000000, 26000000, 45000000]);
  const roads = (await call('GET', `/production/${work.id}/road-use-requests?locationKey=L08`)).body.requests;
  assert.deepEqual(roads.map((r) => r.state).sort(), ['drafted', 'requested']);
  const lines = (await call('GET', `/expenses/works/${work.id}/actual-lines`)).body;
  assert.deepEqual([lines.lines.length, lines.unconfirmedCount], [12, 6]);
  const sales = await db.get(`SELECT COUNT(*) AS n, SUM(s.amount_ex_tax) AS amount FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
    WHERE r.work_id=? AND r.status='active'`, [work.id]);
  assert.deepEqual([Number(sales.n), Number(sales.amount)], [6 + 19, 2914800 + 787590], '縦型アプリの2月分と、5つの書式の2月分');
  // 当てたあとに画面から足す行は ID がぶつからない
  const added = await call('POST', '/works', {project_id: work.project_id, code: 'DEMO-S60-NEXT', title: '後から足す作品（架空）', format: 'series'});
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const partner = await call('POST', '/partners', {code: 'DEMO-AFTER', name: '後から足す取引先（架空）', kind: 'platform', region: '全国'});
  assert.equal(partner.status, 201, JSON.stringify(partner.body));
});

test('2回目は先頭の止めで何も書かない', async (t) => {
  const {db} = await target(t);
  const sql = buildShowcaseSql(captured, {dialect: db.dialect === 'postgres' ? 'pg' : 'sqlite', source});
  await apply(db, sql);
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM scenes')).n);
  await assert.rejects(apply(db, sql), (error) => ['check', 'raise'].includes(error.dbError?.kind));
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM scenes')).n), before);
});

test('差分: 生成済みの SQL（5つの書式の前）を当てた DEMO-SALES に当てると、5つの書式の2月分が足され、2回目は止まる', async (t) => {
  const {db, call} = await target(t);
  const pg = db.dialect === 'postgres';
  const base = await readFile(new URL('../demo-fixtures/showcase/staging-pg.sql', import.meta.url), 'utf8');
  await db.batch(splitStatements(base).filter((statement) => pg || !statement.startsWith('SELECT setval')).map((statement) => ({sql: statement, params: []})));
  const work = (await call('GET', '/bootstrap')).body.works.find((w) => w.code === 'DEMO-S60');
  const count = async () => Number((await db.get("SELECT COUNT(*) AS n FROM sale_lines WHERE work_id=?", [work.id])).n);
  assert.equal(await count(), 6, '差分の前は縦型アプリの2月分だけ');
  const delta = buildShowcaseSql(formats, {dialect: pg ? 'pg' : 'sqlite', source});
  await apply(db, delta);
  const rows = await db.all(`SELECT p.code, COUNT(*) AS n, SUM(s.amount_ex_tax) AS amount FROM sale_lines s JOIN partners p ON p.org_id=s.org_id AND p.id=s.partner_id
    WHERE s.work_id=? AND p.code LIKE 'DEMO-FD-%' GROUP BY p.code ORDER BY p.code`, [work.id]);
  assert.deepEqual(rows.map((r) => [r.code, Number(r.n), Number(r.amount)]),
    [['DEMO-FD-B', 4, 112770], ['DEMO-FD-H', 4, 158000], ['DEMO-FD-M', 5, 161280], ['DEMO-FD-T', 3, 42500], ['DEMO-FD-U', 3, 313040]]);
  const profiles = await db.all("SELECT p.name FROM report_mapping_profiles p JOIN partners pa ON pa.org_id=p.org_id AND pa.id=p.partner_id WHERE pa.code LIKE 'DEMO-FD-%'");
  assert.equal(profiles.length, 5);
  const commits = await db.get("SELECT COUNT(*) AS n FROM sales_source_commits WHERE work_id=?", [work.id]);
  assert.equal(Number(commits.n), 6, '書式の判定の手本になる登録（縦型アプリ1＋5つの書式）');
  await assert.rejects(apply(db, delta), (error) => ['check', 'raise'].includes(error.dbError?.kind));
  assert.equal(await count(), 6 + 19);
  const partner = await call('POST', '/partners', {code: 'DEMO-AFTER-FD', name: '後から足す取引先（架空）', kind: 'platform', region: '全国'});
  assert.equal(partner.status, 201, JSON.stringify(partner.body));
});
