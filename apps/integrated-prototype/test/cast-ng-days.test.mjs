// キャストの NG 日（src/production/cast/cast-ng-*、移行 20261203T0036_cast_ng_days）。期待値は要件 docs/requirements/production/cast-list.md の
// FR-PROD-CAST-010・011・014・030・034〜036 と受け入れシナリオ 5・6 から手で書いた。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerCastRoutes} from '../src/production/cast/cast-routes.mjs';
import {registerCastNgRoutes} from '../src/production/cast/cast-ng-routes.mjs';
import {ngOverlaps, readReceiptInput} from '../src/production/cast/cast-ng-model.mjs';
import {registerWorkQueueRoutes} from '../src/work-queue.mjs';

const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);
const TODAY = '2026-12-01';

async function fixture({t}) {
  const db = await openTestDb({t});
  // 作品1の役（架空）と、撮影日 12/3（S#1 に花、S#2 に空）・11/20（過ぎた日。S#1）
  await db.batch([
    {sql: "INSERT INTO production_characters(org_id,work_id,key,name) VALUES(1,1,'role:hana','花'),(1,1,'role:sora','空')", params: []},
    {sql: "INSERT INTO scenes(id,org_id,project_id,work_id,scene_no) VALUES(901,1,1,1,'1'),(902,1,1,1,'2')", params: []},
    {sql: "INSERT INTO production_appearances(org_id,work_id,scene_id,character_key) VALUES(1,1,901,'role:hana'),(1,1,902,'role:sora')", params: []},
    {sql: "INSERT INTO shooting_days(id,org_id,project_id,work_id,shoot_date,unit,label,created_by) VALUES(801,1,1,1,'2026-12-03','A','1日目',1),(802,1,1,1,'2026-11-20','A','過ぎた日',1)", params: []},
    {sql: "INSERT INTO day_scene_assignments(org_id,work_id,shooting_day_id,scene_id,sequence_order) VALUES(1,1,801,901,1),(1,1,801,902,2),(1,1,802,901,1)", params: []},
    // 制作担当（3）に作品1の制作部の役目
    {sql: "INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(1,1,1,3,'production_dept','grant',1)", params: []},
  ]);
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin'});
    await next();
  });
  const permittedProjects = async (_db, identity) => _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]);
  registerCastRoutes(app, {db, bad, body: (c) => c.req.json(), permittedProjects});
  registerCastNgRoutes(app, {db, bad, body: (c) => c.req.json(), permittedProjects, today: () => TODAY});
  registerWorkQueueRoutes(app, {db, permittedProjects, settlementWork: async () => false});
  async function req(path, {method = 'GET', payload, as} = {}) {
    const who = {admin: {}, editor: {'x-role': 'editor', 'x-user': '2'}, production: {'x-role': 'production', 'x-user': '3'}, other: {'x-org': '2', 'x-user': '4'}}[as || 'admin'];
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...who}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  const hana = (await req('/production/cast', {method: 'POST', payload: {name: '架空 花子', link: {workId: 1, characterKey: 'role:hana'}}})).data.id;
  return {db, req, hana};
}
const receipt = (days, extra = {}) => ({periodFrom: '2026-12-01', periodTo: '2026-12-31', receivedOn: '2026-11-25', channel: 'agency', days, ...extra});

test('FR-PROD-CAST-010 FR-PROD-CAST-036 受け取りごとに期間・受け取った日・経路と、NG 日の時間帯と確からしさを残し、NG 日が0件の受け取りも残せる', async (t) => {
  const {db, req, hana} = await fixture({t});
  const added = await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([
    {date: '2026-12-10', timeBand: 'all_day', certainty: 'firm'},
    {date: '2026-12-05', timeBand: 'range', timeFrom: '18:00', timeTo: '22:00', certainty: 'tentative'}])});
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.equal((await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([], {periodFrom: '2027-01-01', periodTo: '2027-01-31', channel: 'phone'})})).status, 201, 'NG 日が0件でもよい');
  const view = (await req(`/production/cast/${hana}/ng`)).data;
  assert.deepEqual(view.receipts.map((r) => [r.periodFrom, r.periodTo, r.receivedOn, r.channelLabel, r.days.length]),
    [['2027-01-01', '2027-01-31', '2026-11-25', '電話', 0], ['2026-12-01', '2026-12-31', '2026-11-25', '事務所', 2]], '新しい受け取りから');
  assert.deepEqual(view.receipts[1].days.map((d) => [d.date, d.timeBandLabel, d.timeFrom, d.timeTo, d.certaintyLabel]),
    [['2026-12-05', '時刻の範囲', '18:00', '22:00', '調整できるかもしれない'], ['2026-12-10', '終日', null, null, '確定']]);
  // 入力の形: 期間の外・同じ日の2回・時刻の逆・語彙の外・期間の逆
  for (const payload of [receipt([{date: '2027-01-02', timeBand: 'all_day', certainty: 'firm'}]),
    receipt([{date: '2026-12-02', timeBand: 'all_day', certainty: 'firm'}, {date: '2026-12-02', timeBand: 'morning', certainty: 'firm'}]),
    receipt([{date: '2026-12-02', timeBand: 'range', timeFrom: '22:00', timeTo: '18:00', certainty: 'firm'}]),
    receipt([{date: '2026-12-02', timeBand: 'night', certainty: 'firm'}]), receipt([], {channel: 'fax'}),
    receipt([], {periodFrom: '2026-12-31', periodTo: '2026-12-01'}), receipt([], {receivedOn: '2026-02-30'}),
    receipt([], {extra: 1})]) {
    assert.equal((await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload})).status, 400, JSON.stringify(payload));
  }
  // 監査の記録は件数と期間だけ（氏名を残さない）
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='cast_ng_receipt' ORDER BY id");
  assert.deepEqual(audit.map((r) => JSON.parse(r.detail_json).days), [2, 0]);
  assert.equal(audit.some((r) => r.detail_json.includes('架空')), false);
});

test('FR-PROD-CAST-011 取り下げは元の NG 日を残して取り下げの行を足し、書き換え・削除・期間の外の行はトリガーが止める', async (t) => {
  const {db, req, hana} = await fixture({t});
  await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([{date: '2026-12-03', timeBand: 'all_day', certainty: 'firm'}])});
  const dayId = (await req(`/production/cast/${hana}/ng`)).data.receipts[0].days[0].id;
  assert.equal((await req(`/production/cast-ng-days/${dayId}/withdraw`, {method: 'POST', payload: {reason: '事務所から取り下げの連絡'}})).status, 201);
  assert.equal((await req(`/production/cast-ng-days/${dayId}/withdraw`, {method: 'POST', payload: {}})).status, 409, '二度は取り下げられない');
  const day = (await req(`/production/cast/${hana}/ng`)).data.receipts[0].days[0];
  assert.deepEqual([day.date, day.withdrawn, day.withdrawReason], ['2026-12-03', true, '事務所から取り下げの連絡']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM cast_ng_days WHERE org_id=1')).n), 2, '追加1行と取り下げ1行');
  await assert.rejects(db.run("UPDATE cast_ng_days SET certainty='tentative' WHERE org_id=1"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM cast_ng_receipts WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  const receiptId = Number((await db.get('SELECT id FROM cast_ng_receipts WHERE org_id=1')).id);
  await assert.rejects(db.run("INSERT INTO cast_ng_days(id,org_id,cast_id,kind,receipt_id,ng_date,time_band,certainty,entered_by) VALUES(99,1,?,'add',?,'2027-03-01','all_day','firm',1)", [hana, receiptId]),
    (e) => e.dbError?.kind === 'raise', '受け取った期間の外は DB も断る');
});

test('FR-PROD-CAST-014 組んだ撮影日と重なる NG 日を止めずに示し、取り下げた日・過ぎた日・結んでいない役は出さない', async (t) => {
  const {req, hana} = await fixture({t});
  // 12/3 は花が S#1 で撮影日に入っている。入れることは止めない（受け入れシナリオ 5）
  const added = await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([
    {date: '2026-12-03', timeBand: 'afternoon', certainty: 'tentative'}, {date: '2026-12-04', timeBand: 'all_day', certainty: 'firm'}])});
  assert.equal(added.status, 201);
  const first = (await req('/production/works/1/cast-ng-overlaps')).data;
  assert.deepEqual(first.overlaps.map((o) => [o.date, o.castName, o.sceneNos, o.timeBandLabel, o.certaintyLabel]),
    [['2026-12-03', '架空 花子', ['1'], '午後', '調整できるかもしれない']], '撮影日の無い 12/4 と、花の出ない S#2 は出ない');
  // 確定の NG を過ぎた日（11/20 も撮影日に S#1）に入れても、過ぎた日は数えない
  await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([{date: '2026-11-20', timeBand: 'all_day', certainty: 'firm'}], {periodFrom: '2026-11-01', periodTo: '2026-11-30'})});
  assert.equal((await req('/production/works/1/cast-ng-overlaps')).data.overlaps.length, 1);
  // 取り下げると消える
  const dayId = first.overlaps[0].ngDayId;
  await req(`/production/cast-ng-days/${dayId}/withdraw`, {method: 'POST', payload: {}});
  assert.deepEqual((await req('/production/works/1/cast-ng-overlaps')).data.overlaps, []);
  // 純関数: 確定を先に並べ、同じ NG 日・撮影日のシーンは1件にまとめる
  const rows = ngOverlaps({today: '2026-12-01', castNames: new Map([[7, '架空']]),
    ngDays: [{id: 1, castId: 7, date: '2026-12-05', timeBand: 'all_day', certainty: 'tentative'}, {id: 2, castId: 7, date: '2026-12-06', timeBand: 'all_day', certainty: 'firm'}],
    links: [{workId: 1, characterKey: 'k', castId: 7}],
    schedule: [{work_id: 1, day_id: 10, shoot_date: '2026-12-05', scene_no: '3', character_key: 'k'}, {work_id: 1, day_id: 10, shoot_date: '2026-12-05', scene_no: '4', character_key: 'k'},
      {work_id: 1, day_id: 11, shoot_date: '2026-12-06', scene_no: '5', character_key: 'k'}, {work_id: 2, day_id: 12, shoot_date: '2026-12-06', scene_no: '6', character_key: 'k'}]});
  assert.deepEqual(rows.map((r) => [r.date, r.sceneNos]), [['2026-12-06', ['5']], ['2026-12-05', ['3', '4']]]);
  // 今日より前の NG 日は、撮影日の行が渡されても数えない（FR-PROD-CAST-034）
  assert.deepEqual(ngOverlaps({today: '2026-12-01', ngDays: [{id: 3, castId: 7, date: '2026-11-30', timeBand: 'all_day', certainty: 'firm'}],
    links: [{workId: 1, characterKey: 'k', castId: 7}], schedule: [{work_id: 1, day_id: 13, shoot_date: '2026-11-30', scene_no: '7', character_key: 'k'}]}), []);
});

test('FR-PROD-CAST-030 NG 日はキャストが見える人なら誰でも見られ、入れる・取り下げるのは管理者と制作部・助監督の役目の人だけ', async (t) => {
  const {db, req, hana} = await fixture({t});
  const n = async () => Number((await db.get('SELECT COUNT(*) AS n FROM cast_ng_receipts WHERE org_id=1')).n);
  const asEditor = await req(`/production/cast/${hana}/ng`, {as: 'editor'});
  assert.deepEqual([asEditor.status, asEditor.data.canEdit], [200, false], '案件に入っている編集担当は見られる');
  assert.equal((await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([]), as: 'editor'})).status, 403);
  assert.equal((await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([{date: '2026-12-09', timeBand: 'morning', certainty: 'firm'}]), as: 'production'})).status, 201, '制作部の役目の人は入れられる');
  const dayId = (await req(`/production/cast/${hana}/ng`)).data.receipts[0].days[0].id;
  assert.equal((await req(`/production/cast-ng-days/${dayId}/withdraw`, {method: 'POST', payload: {}, as: 'editor'})).status, 403);
  // 別の組織には見せない
  assert.equal((await req(`/production/cast/${hana}/ng`, {as: 'other'})).status, 403);
  assert.equal((await req('/production/works/1/cast-ng-overlaps', {as: 'other'})).status, 403);
  assert.equal(await n(), 1, '断ったときは何も書かない');
  assert.throws(() => readReceiptInput({periodFrom: '2026-01-01', periodTo: '2027-01-02', receivedOn: '2026-01-01', channel: 'agency'}), /366日/);
});

test('FR-PROD-CAST-014 ホームの作業キューに、NG 日と重なる撮影日を出し、確定の NG があれば赤にする', async (t) => {
  const {req, hana} = await fixture({t});
  const before = (await req(`/work-queue?today=${TODAY}`, {as: 'production'})).data.items.find((item) => item.id === 'cast-ng-overlaps');
  assert.equal(before, undefined, 'NG 日が無ければ項目を出さない');
  await req(`/production/cast/${hana}/ng-receipts`, {method: 'POST', payload: receipt([{date: '2026-12-03', timeBand: 'all_day', certainty: 'firm'}])});
  const item = (await req(`/work-queue?today=${TODAY}`, {as: 'production'})).data.items.find((x) => x.id === 'cast-ng-overlaps');
  assert.deepEqual([item.count, item.tone, item.page, item.params.tab], [1, 'bad', '制作', 'cast']);
  assert.match(item.rows[0].label, /2026\/12\/03・架空 花子/);
  assert.match(item.rows[0].detail, /S#1・終日・確定/);
});
