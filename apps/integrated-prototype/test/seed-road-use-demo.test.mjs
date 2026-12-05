// 道路使用の架空データ（scripts/seed-road-use-demo.mjs）の試験（会社ルートの plans/2026-11-30-demo-real-parity.md の手順2）。
// デモの組織 DEMO-SALES の作品 DEMO-W02 で、画面の「申請の下書きを作る」をそのまま試せる依頼と、下書き済みの依頼が受け口から読めることを確かめる。
// ・ロケ地「架空市立自然史博物館」に座標つきの地点が2つ足され、ほかのロケ地の行は変わらない
// ・依頼は2件。1件は依頼中で寸法が未確認、1件は寸法を測って提出先「架空中央警察署」で下書き済み（許可申請は準備の版）
// ・2回目は何も書かない。撮影現場の記録が無くてもロケ地と提出先を足して入れ、原本は書かない。作品 DEMO-W02 が無い DB では何も書かずに skipped
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {seedSalesDemo, SALES_DEMO} from '../scripts/seed-sales-demo.mjs';
import {seedGenbaShowcaseDemo} from '../scripts/seed-genba-showcase-demo.mjs';
import {seedRoadUseDemo} from '../scripts/seed-road-use-demo.mjs';
import {tableCounts} from '../scripts/seed-all-demo.mjs';

async function readAs(db, path) {
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const response = await app.request(`/api${path}`, {headers: {cookie}});
  assert.equal(response.status, 200, path);
  return response.json();
}

test('デモの作品 DEMO-W02 に、依頼中の依頼と下書き済みの依頼が入り、2回目は何も書かない', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  await seedGenbaShowcaseDemo(db);
  const work = await db.get('SELECT w.id FROM works w JOIN organizations o ON o.id=w.org_id WHERE o.code=? AND w.code=?', [SALES_DEMO.orgCode, 'DEMO-W02']);
  const before = await readAs(db, `/production?workId=${work.id}`);

  const first = await seedRoadUseDemo(db);
  assert.deepEqual([first.skipped, first.location, first.office, first.points, first.requests, first.drafted], [false, 0, 0, 2, 2, 1]);

  const production = await readAs(db, `/production?workId=${work.id}`);
  const museum = production.locations.find((l) => l.name === '架空市立自然史博物館');
  assert.deepEqual(museum.points.map((p) => [p.name, p.lat, p.lng]), [['正門前の歩道（架空）', 35.5801, 139.8601], ['裏通りの角（架空）', 35.5812, 139.8622]]);
  // 地点を足す保存で、ほかのロケ地・シーン・役は変わらない
  const strip = (l) => ({...l, points: undefined, parkings: undefined});
  assert.deepEqual(production.locations.filter((l) => l.key !== museum.key).map(strip), before.locations.filter((l) => l.key !== museum.key).map(strip));
  assert.deepEqual(production.scenes.map((s) => [s.id, s.location_key]), before.scenes.map((s) => [s.id, s.location_key]));
  assert.equal(production.characters.length, before.characters.length);

  const {requests} = await readAs(db, `/production/${work.id}/road-use-requests`);
  const byPoint = new Map(requests.map((r) => [r.point.name, r]));
  const waiting = byPoint.get('正門前の歩道（架空）'), drafted = byPoint.get('裏通りの角（架空）');
  assert.deepEqual([waiting.state, waiting.startsOn, waiting.unmeasured.length, waiting.application], ['requested', '2027-01-14', 3, null]);
  assert.deepEqual([drafted.state, drafted.startsOn, drafted.unmeasured.length, drafted.sidewalkWidthCm, drafted.useWidthCm, drafted.lengthCm],
    ['drafted', '2027-01-15', 0, 350, 200, 4000]);
  assert.deepEqual([drafted.application.state, drafted.application.officeName], ['draft', '架空中央警察署']);

  const counts = await tableCounts(db);
  const second = await seedRoadUseDemo(db);
  assert.equal(second.skipped, true);
  assert.deepEqual(await tableCounts(db), counts);
});

test('撮影現場の記録が無い DB でも、ロケ地と提出先を足して依頼を入れ、原本を書かない（本番のデモの組織へ入れる記録にできる）。あとから撮影現場の記録を流しても同じロケ地・提出先を使う', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  const work = await db.get('SELECT w.id FROM works w JOIN organizations o ON o.id=w.org_id WHERE o.code=? AND w.code=?', [SALES_DEMO.orgCode, 'DEMO-W02']);
  const documents = (await tableCounts(db)).source_documents;
  const result = await seedRoadUseDemo(db);
  assert.deepEqual([result.skipped, result.location, result.office, result.points, result.requests, result.drafted], [false, 1, 1, 2, 2, 1]);
  assert.equal((await tableCounts(db)).source_documents, documents, '原本を書かない');
  const {requests} = await readAs(db, `/production/${work.id}/road-use-requests`);
  assert.deepEqual(requests.map((r) => r.state).sort(), ['drafted', 'requested']);
  await seedGenbaShowcaseDemo(db);
  const production = await readAs(db, `/production?workId=${work.id}`);
  assert.equal(production.locations.filter((l) => l.name === '架空市立自然史博物館').length, 1);
  assert.equal((await readAs(db, '/permits')).offices.filter((o) => o.name === '架空中央警察署').length, 1);
  assert.equal((await seedRoadUseDemo(db)).skipped, true);
});

test('作品 DEMO-W02 が無い DB では何も書かずに skipped を返す', async (t) => {
  const db = await openTestDb({t});
  const counts = await tableCounts(db);
  const result = await seedRoadUseDemo(db);
  assert.deepEqual([result.skipped, result.reason], [true, '組織 DEMO-SALES の作品 DEMO-W02 がありません（売上の架空データを先に入れる）']);
  assert.deepEqual(await tableCounts(db), counts);
});
