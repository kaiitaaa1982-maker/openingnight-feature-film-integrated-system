// ロケ香盤・予算の見通し・進言の受け口（src/production/line-producer/*-routes.mjs、移行 20261204T1010_script_revisions）。
// 期待値は要件 docs/requirements/production/line-producer-outlook.md と、会社ルートの plans/2026-12-04-line-producer-outlook.md の式から手で計算した。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerCastRoutes} from '../src/production/cast/cast-routes.mjs';
import {registerCastNgRoutes} from '../src/production/cast/cast-ng-routes.mjs';
import {registerLineProducerRoutes} from '../src/production/line-producer/line-producer-routes.mjs';
import {addBudgetVersion} from '../src/planning/budget/budget-store.mjs';

const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);
const TODAY = '2026-12-04';
const W = '/production/works/1';

// 稿1（決定稿）: S#1 カフェ昼（花・空 10分）、S#2 路地夜（花 5分）、S#3 カフェ昼（空 8分）
// 稿2（改稿）: S#1 同じ、S#2 路地夜（花・空 15分）、S#3 は消え、S#4 公園夜（花 10分）が足された
const rev1 = () => ({label: '決定稿', receivedOn: '2026-11-09', scenes: [
  {sceneNo: '1', dayNight: 'D', location: 'カフェ', synopsis: '二人が会う', cast: ['花', '空'], estimatedMinutes: 10, pageEighths: 8},
  {sceneNo: '2', dayNight: 'N', location: '路地', synopsis: '花が歩く', cast: ['花'], estimatedMinutes: 5, pageEighths: 4},
  {sceneNo: '3', dayNight: 'D', location: 'カフェ', synopsis: '空が待つ', cast: ['空'], estimatedMinutes: 8, pageEighths: 5}]});
const rev2 = () => ({label: '改稿1', receivedOn: '2026-11-20', scenes: [
  {sceneNo: '1', dayNight: 'D', location: 'カフェ', synopsis: '二人が会う', cast: ['花', '空'], estimatedMinutes: 10, pageEighths: 8},
  {sceneNo: '2', dayNight: 'N', location: '路地', synopsis: '花が歩く', cast: ['花', '空'], estimatedMinutes: 15, pageEighths: 4},
  {sceneNo: '4', dayNight: 'N', location: '公園', synopsis: '花が走る', cast: ['花'], estimatedMinutes: 10, pageEighths: 6}]});

async function fixture({t, wrap = (d) => d}) {
  const rawDb = await openTestDb({t});
  const db = rawDb;
  await db.batch([
    {sql: "INSERT INTO production_characters(org_id,work_id,key,name) VALUES(1,1,'role:hana','花'),(1,1,'role:sora','空')", params: []},
    {sql: "INSERT INTO scenes(id,org_id,project_id,work_id,scene_no) VALUES(901,1,1,1,'1'),(902,1,1,1,'2')", params: []},
    {sql: "INSERT INTO shooting_days(id,org_id,project_id,work_id,shoot_date,unit,label,created_by) VALUES(801,1,1,1,'2026-12-10','A','1日目',1)", params: []},
    {sql: 'INSERT INTO day_scene_assignments(org_id,work_id,shooting_day_id,scene_id,sequence_order) VALUES(1,1,801,901,1),(1,1,801,902,2)', params: []},
    // 制作担当（3）に作品1の制作部の役目。編集担当（2）には役目なし
    {sql: "INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(1,1,1,3,'production_dept','grant',1)", params: []},
  ]);
  // 予算書の版1: 総合計の予備費 50万円。A-1 脚本料（固定）、D-1 撮影日（日×単価10万円・10日分=100万円）、D-2 夜間割増（夜1回2万円 ×3夜=6万円）、D-3 ロケ地使用料（ratio 20万円）
  await addBudgetVersion(db, 1, 1, {versionNo: 1, sourceKind: 'screen', taxRateBps: 1000, managementFeeYen: 0, contingencyYen: 500000, reason: '架空の見積り', title: '第1案',
    check: {verdict: 'draft_ok', passed: 1, failed: 0, checks: []}, lines: [
      {categoryCode: 'A', lineNo: 1, name: '脚本料', amountExTaxYen: 300000, confirmedSource: 'none'},
      {categoryCode: 'D', lineNo: 1, name: '撮影日の人件費', unitPriceYen: 100000, qtyMilli: 10000, unit: '日', amountExTaxYen: 1000000, confirmedSource: 'none'},
      {categoryCode: 'D', lineNo: 2, name: '夜間割増', unitPriceYen: 20000, qtyMilli: 3000, unit: '夜', amountExTaxYen: 60000, confirmedSource: 'none'},
      {categoryCode: 'E', lineNo: 1, name: 'ロケ地使用料', amountExTaxYen: 200000, confirmedSource: 'none'}]}, {createdBy: 1});
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin'});
    await next();
  });
  const permittedProjects = async (_db, identity) => _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]);
  const body = (c) => c.req.json();
  registerCastRoutes(app, {db, bad, body, permittedProjects});
  registerCastNgRoutes(app, {db, bad, body, permittedProjects, today: () => TODAY});
  registerLineProducerRoutes(app, {db: wrap(db), bad, body, permittedProjects, today: () => TODAY});
  const WHO = {admin: {}, editor: {'x-role': 'editor', 'x-user': '2'}, production: {'x-role': 'production', 'x-user': '3'}, other: {'x-org': '2', 'x-user': '4'}};
  async function req(path, {method = 'GET', payload, as} = {}) {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...WHO[as || 'admin']}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  return {db, req};
}

test('FR-PROD-LPO-001 FR-PROD-LPO-004 稿は作品ごとの連番で追記だけで登録でき、検査は何も書かず、登録できる人は管理者と作品の役目を持つ人だけで、組織の外は見えない', async (t) => {
  const {db, req} = await fixture({t});
  const check = await req(`${W}/script-revisions/check`, {method: 'POST', payload: rev1()});
  assert.equal(check.status, 200, JSON.stringify(check.data));
  assert.deepEqual([check.data.summary.sceneCount, check.data.summary.roleCount, check.data.summary.locationCount, check.data.summary.nightScenes, check.data.summary.totalMinutes], [3, 2, 2, 1, 23]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM script_revisions')).n), 0, '検査は書かない');
  const first = await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  assert.deepEqual([first.status, first.data.revisionNo, first.data.sceneCount], [201, 1, 3], JSON.stringify(first.data));
  const second = await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  assert.deepEqual([second.status, second.data.revisionNo], [201, 2]);
  const list = (await req(`${W}/script-revisions`)).data;
  assert.deepEqual(list.revisions.map((r) => [r.revisionNo, r.label, r.receivedOn, r.sceneCount]), [[1, '決定稿', '2026-11-09', 3], [2, '改稿1', '2026-11-20', 3]]);
  assert.equal(list.canRegister, true);
  // 台本の中身・役の名前を、監査の記録に残さない
  const audit = (await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='script_revision'")).map((r) => r.detail_json).join('');
  assert.equal(audit.includes('二人が会う') || audit.includes('花'), false);
  // 誤りは全部まとめて 400 と場所を返す
  const wrong = await req(`${W}/script-revisions`, {method: 'POST', payload: {label: '', scenes: [{sceneNo: '1'}, {sceneNo: '1', dayNight: 'X'}]}});
  assert.equal(wrong.status, 400);
  assert.deepEqual(wrong.data.details.problems.map((p) => p.where), ['label', 'scenes[1].sceneNo', 'scenes[1].dayNight']);
  assert.equal((await req(`${W}/script-revisions`, {method: 'POST', payload: {...rev1(), sourceDocumentId: 99999}})).status, 400, '無い原本は結べない');
  // 権限: 制作部の役目を持つ人は登録できる。役目の無い編集担当は読めるが登録できない。別の組織は作品の有無も分からない
  assert.equal((await req(`${W}/script-revisions`, {method: 'POST', payload: {...rev1(), label: '制作部の登録'}, as: 'production'})).status, 201);
  const editor = await req(`${W}/script-revisions`, {as: 'editor'});
  assert.deepEqual([editor.status, editor.data.canRegister], [200, false]);
  assert.equal((await req(`${W}/script-revisions`, {method: 'POST', payload: rev1(), as: 'editor'})).status, 403);
  assert.equal((await req(`${W}/script-revisions/check`, {method: 'POST', payload: rev1(), as: 'editor'})).status, 403);
  assert.equal((await req(`${W}/script-revisions`, {as: 'other'})).status, 403);
  assert.equal((await req('/production/works/999/script-revisions', {as: 'other'})).status, 403, '無い作品と見えない作品を区別しない');
  assert.equal((await req('/production/works/abc/script-revisions')).status, 400);
});

test('FR-PROD-LPO-003 稿・シーン・出演は書き換え・削除・番号の飛びを DB が断り、同時に同じ番号で登録しても片方だけが通る', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await assert.rejects(db.run("UPDATE script_revisions SET label='書き換え'"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM script_revision_scenes'), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM script_revision_scene_roles'), (e) => e.dbError?.kind === 'raise');
  const revisionId = Number((await db.get('SELECT id FROM script_revisions')).id);
  const insertRevision = (id, no) => db.run("INSERT INTO script_revisions(id,org_id,work_id,revision_no,label,scene_count,created_by) VALUES(?,1,1,?,'飛ばし',1,1)", [id, no]);
  await assert.rejects(insertRevision(50, 3), (e) => e.dbError?.kind === 'raise', '番号の飛び');
  await assert.rejects(insertRevision(51, 1), (e) => e.dbError?.kind === 'unique' || e.dbError?.kind === 'raise', '同じ番号');
  await assert.rejects(db.run("INSERT INTO script_revision_scenes(id,org_id,work_id,revision_id,ord,scene_no) VALUES(900,1,1,?,9,'9')", [revisionId]), (e) => e.dbError?.kind === 'raise', 'シーン数を超える順');
  // 同時の登録: 同じ「次の番号」を読んだ2つのうち片方は 409
  const results = await Promise.all([req(`${W}/script-revisions`, {method: 'POST', payload: {...rev1(), label: 'A'}}), req(`${W}/script-revisions`, {method: 'POST', payload: {...rev1(), label: 'B'}})]);
  const statuses = results.map((r) => r.status).sort();
  assert.ok(statuses.includes(201), `どちらかは通る: ${statuses}`);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM script_revisions WHERE org_id=1')).n), statuses.filter((s) => s === 201).length + 1);
  assert.ok(statuses.every((s) => s === 201 || s === 409), `通らない側は 409: ${statuses}`);
  const numbers = (await db.all('SELECT revision_no FROM script_revisions ORDER BY revision_no')).map((r) => Number(r.revision_no));
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1), '番号は飛ばない');
});

test('FR-PROD-LPO-010 FR-PROD-LPO-012 FR-PROD-LPO-013 ロケ香盤は稿のシーンごとに出演・小道具・撮影日を並べ、日々スケの割り当てが無ければ撮影日を空にし、1日の撮影分は範囲の外を断る', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  // 役に結んだキャストの名前（役 花 → 架空 花子）
  const hanaId = (await req('/production/cast', {method: 'POST', payload: {name: '架空 花子', phone: '03-0000-1111', email: 'fict-hana@example.invalid', notes: '架空の健康メモ', link: {workId: 1, characterKey: 'role:hana'}}})).data.id;
  // NG 日: 12/10（日々スケの撮影日と重なる）と、11/01（今日 12/04 より前なので数えない）
  const ng = await req(`/production/cast/${hanaId}/ng-receipts`, {method: 'POST', payload: {periodFrom: '2026-11-01', periodTo: '2026-12-31', receivedOn: '2026-11-02', channel: 'agency', days: [
    {date: '2026-12-10', timeBand: 'all_day', certainty: 'firm'}, {date: '2026-11-01', timeBand: 'all_day', certainty: 'firm'}]}});
  assert.equal(ng.status, 201, JSON.stringify(ng.data));
  // 小道具: 手紙（#1・#2 に出る・2点）と、消え物の弁当（#2）。シーンの文字は稿の S# に結ぶ。#9 は稿に無いので「指す先の無い品目」に出る
  const addProp = async (itemKey, name, kind, sceneLabel, quantity) => {
    const id = (await db.get('INSERT INTO prop_items(org_id,work_id,item_key,created_by) VALUES(1,1,?,1) RETURNING id', [itemKey])).id;
    await db.run(`INSERT INTO prop_item_versions(org_id,item_id,version_no,name,kind,state,source,scene_label,quantity,created_by) VALUES(1,?,1,?,?,'unassigned','manual',?,?,1)`, [id, name, kind, sceneLabel, quantity]);
  };
  await addProp('K-1', '手紙', 'hand', '#1・#2', 2);
  await addProp('K-2', '弁当', 'consumable', '#2', 1);
  await addProp('K-3', '地図', 'hand', '#9', 1);
  const sheet = await req(`${W}/script-revisions/1/sheet?dayMinutes=480`);
  assert.equal(sheet.status, 200, JSON.stringify(sheet.data));
  const rows = sheet.data.sheet.rows;
  assert.deepEqual(rows.map((r) => [r.sceneNo, r.location, r.dayNightLabel, r.shootDates]), [
    ['1', 'カフェ', '昼', ['2026-12-10']], ['2', '路地', '夜', ['2026-12-10']], ['3', 'カフェ', '昼', []]], '日々スケに無い S#3 の撮影日は空');
  assert.deepEqual(rows[0].cast, [{role: '花', castName: '架空 花子'}, {role: '空', castName: null}]);
  assert.deepEqual(rows.map((r) => [r.sceneNo, r.props.count, r.props.items.map((p) => p.name).sort()]), [['1', 1, ['手紙']], ['2', 2, ['弁当', '手紙']], ['3', 0, []]], '小道具のシーンの文字を稿の S# に結ぶ');
  assert.deepEqual(sheet.data.sheet.propsDangling.map((p) => p.name), ['地図'], '稿に無い S# を指す品目は別に出す');
  const hana = sheet.data.sheet.castStatus.find((r) => r.role === '花');
  assert.deepEqual([hana.sceneCount, hana.scheduledDays, hana.daysSource, hana.castName], [2, 1, 'schedule', '架空 花子']);
  assert.deepEqual(hana.ngOverlaps.map((o) => [o.date, o.certaintyLabel, o.sceneNos]), [['2026-12-10', '確定', ['1', '2']]], '今日より前の NG 日は数えない');
  assert.equal(sheet.data.sheet.ngOverlaps.length, 1);
  // 連絡先・メモなど、キャストの個人の項目は応答に出さない
  const text = JSON.stringify(sheet.data);
  for (const secret of ['03-0000-1111', 'fict-hana@example.invalid', '架空の健康メモ']) assert.equal(text.includes(secret), false, secret);
  const sora = sheet.data.sheet.castStatus.find((r) => r.role === '空');
  assert.deepEqual([sora.sceneCount, sora.scheduledDays, sora.unassignedScenes], [2, 1, 1]);
  assert.equal(sheet.data.dayMinutes, 480);
  // 撮影日の案は、1日の撮影分が無ければ出さない
  assert.equal((await req(`${W}/script-revisions/1/sheet`)).data.estimate.ok, false);
  for (const bad of ['29', '1441', 'abc', '1.5']) assert.equal((await req(`${W}/script-revisions/1/sheet?dayMinutes=${bad}`)).status, 400, bad);
  assert.equal((await req(`${W}/script-revisions/9/sheet`)).status, 404);
  assert.equal((await req(`${W}/script-revisions/1/sheet`, {as: 'other'})).status, 403);
  // 読み取りは何も書かない
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM audit_log')).n);
  await req(`${W}/script-revisions/1/sheet?dayMinutes=480`);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM audit_log')).n), before);
});

test('FR-PROD-LPO-020 FR-PROD-LPO-022 稿の差分は足された・消えた・変わった場面を返し、動いた S# を人が結ぶと同じ場面として扱い、前の稿に無い S# や別の場面への二重の結びは断る', async (t) => {
  const {req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  assert.equal((await req(`${W}/script-revisions/1/diff`)).status, 400, '最初の稿には前が無い');
  const diff = (await req(`${W}/script-revisions/2/diff`)).data.diff;
  assert.deepEqual(diff.added.map((s) => s.sceneNo), ['4']);
  assert.deepEqual(diff.removed.map((s) => s.sceneNo), ['3']);
  assert.deepEqual(diff.changed.map((c) => [c.sceneNo, c.changes.map((x) => x.field).sort()]), [['2', ['cast', 'estimatedMinutes']]]);
  // S#4 は前の S#3 が動いたものだと人が結ぶと、追加・削除ではなく変更になる
  const match = await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '3'}});
  assert.equal(match.status, 201, JSON.stringify(match.data));
  const matched = (await req(`${W}/script-revisions/2/diff`)).data.diff;
  assert.deepEqual([matched.added.length, matched.removed.length], [0, 0]);
  assert.deepEqual(matched.changed.map((c) => c.sceneNo).sort(), ['2', '4']);
  // 前の稿の S#1 は S#1 に結ばれているので、S#4 をそこへ結び直すと別の場面が二重になる
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '1'}})).status, 409);
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '99'}})).status, 400);
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '77', prevSceneNo: '3'}})).status, 400);
  assert.equal((await req(`${W}/script-revisions/1/scene-matches`, {method: 'POST', payload: {sceneNo: '1', prevSceneNo: '1'}})).status, 400, '最初の稿には結ぶ前が無い');
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '3', extra: 1}})).status, 400);
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '４', prevSceneNo: null}})).status, 201, '全角の S# で送っても、半角で持つ稿の S#4 に結ぶ（新しい場面と決める）');
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '４', prevSceneNo: '３'}})).status, 201, '前の稿の S# も全角で送れる');
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '3'}, as: 'editor'})).status, 403);
});

test('FR-PROD-LPO-031 FR-PROD-LPO-032 FR-PROD-LPO-037 印と基準稿は追記だけで最新が効き、見通しは保存せず読むたびに計算し直し、基準稿・前提・印を結果と一緒に返す', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  const marks = (list, extra = {}) => ({budgetVersionNo: 1, marks: list, ...extra});
  // 稿2の夜シーンは S#2 と S#4 の2つ、稿1は1つ。ratio: 20万円 × 2 ÷ 1 = 40万円（差 +20万円）
  const ok = await req(`${W}/outlook-marks`, {method: 'POST', payload: marks([{categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'ratio'}])});
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  // 基準稿が無い間は数を出さない（0円で埋めない）
  let outlook = (await req(`${W}/budget-outlook?revisionNo=2`)).data;
  assert.deepEqual([outlook.outlook.signal, outlook.outlook.incomplete, outlook.outlook.totals.unknownRows, outlook.baseRevision], ['unknown', true, 1, null]);
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, baseRevisionNo: 1}})).status, 201);
  outlook = (await req(`${W}/budget-outlook?revisionNo=2`)).data;
  assert.deepEqual([outlook.outlook.signal, outlook.outlook.totals.deltaYen, outlook.outlook.totals.projectedTotalExTaxYen, outlook.baseRevision.revisionNo], ['within_contingency', 200000, 2260000, 1]); // 予算書の合計 = 直接費156万 + 予備費50万 = 206万、見込みはそこへ +20万
  assert.equal(outlook.markCount, 1);
  // 印の付け替えは追記で、最新が効く。fixed に戻すと印が外れ、行は予算書の額のまま
  await req(`${W}/outlook-marks`, {method: 'POST', payload: marks([{categoryCode: 'E', lineNo: 1, driver: 'fixed'}])});
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_driver_marks')).n), 2, '追記で2行');
  assert.equal((await req(`${W}/budget-outlook?revisionNo=2`)).data.outlook.signal, 'unknown', '印が1つも無ければ前提が足りない');
  // 保存しない: 見通しの読み取りは何も書かない
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM audit_log')).n);
  await req(`${W}/budget-outlook?revisionNo=2`);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM audit_log')).n), before);
  // 準備の画面の材料: 行と印と設定
  const setup = (await req(`${W}/outlook-setup`)).data;
  assert.deepEqual(setup.lines.map((l) => `${l.categoryCode}-${l.lineNo}`), ['A-1', 'D-1', 'D-2', 'E-1']);
  assert.deepEqual(setup.settings, {baseRevisionNo: 1, dayMinutes: null});
  assert.equal(setup.canEdit, true);
  // 入力の誤り: 無い行・重複・知らない量・ratio/qty の外・fixed に比べ方・知らない欄・空の設定・範囲外の撮影分
  const problems = async (payload) => (await req(`${W}/outlook-marks`, {method: 'POST', payload})).data.details?.problems.map((p) => p.where);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 9, driver: 'night_scenes', basis: 'ratio'}])), ['marks[0]']);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'ratio'}, {categoryCode: 'E', lineNo: 1, driver: 'fixed'}])), ['marks[1]']);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 1, driver: 'moon', basis: 'ratio'}])), ['marks[0].driver']);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'half'}])), ['marks[0].basis']);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 1, driver: 'fixed', basis: 'ratio'}])), ['marks[0].basis']);
  assert.deepEqual(await problems(marks([{categoryCode: 'E', lineNo: 1, driver: 'fixed', extra: 1}])), ['marks[0].extra']);
  assert.deepEqual(await problems(marks([])), ['marks']);
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1}})).status, 400, '何も入れない設定');
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, dayMinutes: 20}})).status, 400);
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, baseRevisionNo: 9}})).status, 400, '無い稿は基準にできない');
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 7, dayMinutes: 480}})).status, 404);
  assert.equal((await req(`${W}/outlook-marks`, {method: 'POST', payload: marks([{categoryCode: 'E', lineNo: 1, driver: 'fixed'}], {budgetVersionNo: 7})})).status, 404);
  // 後の設定に値の無い欄は前の値を残す（基準稿はそのまま、撮影分だけ足す）
  await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, dayMinutes: 480}});
  assert.deepEqual((await req(`${W}/outlook-setup`)).data.settings, {baseRevisionNo: 1, dayMinutes: 480});
  // 書き換え・削除は DB が断る
  await assert.rejects(db.run("UPDATE budget_driver_marks SET driver='fixed'"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM budget_outlook_settings'), (e) => e.dbError?.kind === 'raise');
});

test('FR-PROD-LPO-031 FR-PROD-LPO-035 見通しと印の受け口は、予算書を読めない人（制作担当）・役目の無い編集担当の書き込み・別の組織を断る', async (t) => {
  const {req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  const mark = {budgetVersionNo: 1, marks: [{categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'ratio'}]};
  // 制作担当（役 production）は稿を登録できても、予算の見通しと印は 403（予算書を読めない）
  assert.equal((await req(`${W}/budget-outlook`, {as: 'production'})).status, 403);
  assert.equal((await req(`${W}/outlook-setup`, {as: 'production'})).status, 403);
  assert.equal((await req(`${W}/outlook-marks`, {method: 'POST', payload: mark, as: 'production'})).status, 403);
  // 編集担当は読めるが、役目が無ければ書けない
  assert.equal((await req(`${W}/budget-outlook`, {as: 'editor'})).status, 200);
  assert.equal((await req(`${W}/outlook-marks`, {method: 'POST', payload: mark, as: 'editor'})).status, 403);
  assert.equal((await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, dayMinutes: 480}, as: 'editor'})).status, 403);
  assert.equal((await req(`${W}/budget-outlook`, {as: 'other'})).status, 403);
  assert.equal((await req(`${W}/budget-outlook?budgetVersionNo=abc`)).status, 400);
  assert.equal((await req(`${W}/budget-outlook?budgetVersionNo=9`)).status, 404);
  assert.equal((await req(`${W}/budget-outlook?revisionNo=9`)).status, 404);
});

test('FR-PROD-LPO-040 FR-PROD-LPO-041 FR-PROD-LPO-042 FR-PROD-LPO-043 FR-PROD-LPO-044 進言は結果を計算し直して固定し、送られた数を信じず、工夫の案ごとの真偽を必須にし、予算書を読めない人には結果を返さない', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  await req(`${W}/outlook-marks`, {method: 'POST', payload: {budgetVersionNo: 1, marks: [{categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'ratio'}]}});
  await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 1, baseRevisionNo: 1}});
  const input = {budgetVersionNo: 1, revisionNo: 2, body: '夜シーンが増えたため、ロケ地使用料が膨らみます。', ideas: [{text: '公園の夜を昼に変える', touchesContent: true}, {text: '路地と公園を同じ日に撮る', touchesContent: false}]};
  const added = await req(`${W}/advices`, {method: 'POST', payload: input});
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.deepEqual([added.data.signal, added.data.incomplete], ['within_contingency', false]);
  // 送られた数は信じない: 結果の欄を足した本文は知らない欄として断る
  assert.equal((await req(`${W}/advices`, {method: 'POST', payload: {...input, deltaYen: 1, result: {}}})).status, 400);
  // 工夫の案ごとの真偽は必須。案も本文も無い進言は断る
  const wrong = await req(`${W}/advices`, {method: 'POST', payload: {...input, ideas: [{text: '真偽が無い案'}]}});
  assert.deepEqual([wrong.status, wrong.data.details.problems[0].where], [400, 'ideas[0].touchesContent']);
  assert.equal((await req(`${W}/advices`, {method: 'POST', payload: {budgetVersionNo: 1, revisionNo: 2}})).status, 400);
  assert.equal((await req(`${W}/advices`, {method: 'POST', payload: {...input, revisionNo: 9}})).status, 400);
  assert.equal((await req(`${W}/advices`, {method: 'POST', payload: input, as: 'editor'})).status, 403);
  assert.equal((await req(`${W}/advices`, {method: 'POST', payload: input, as: 'production'})).status, 403);
  // 固定した結果は、あとで印や設定を変えても動かない
  await req(`${W}/outlook-marks`, {method: 'POST', payload: {budgetVersionNo: 1, marks: [{categoryCode: 'E', lineNo: 1, driver: 'fixed'}]}});
  const one = (await req(`${W}/advices/${added.data.id}`)).data;
  assert.equal(one.advice.signal, 'within_contingency');
  assert.equal(one.advice.deltaYen, 200000);
  assert.deepEqual(one.advice.ideas.map((i) => i.touchesContent), [true, false]);
  assert.equal(one.advice.result.totals.deltaYen, 200000);
  assert.equal(one.advice.result.markedRows.length, 1);
  assert.equal(one.advice.result.baseRevision.revisionNo, 1);
  // 印刷用の書式（A4 縦）の中身
  assert.equal(one.print.title, '予算の見通しと進言');
  assert.equal(one.print.headline.signalLabel, '予備費の範囲');
  assert.deepEqual(one.print.ideas.map((i) => [i.no, i.touchesLabel]), [[1, '作品の中身に触れる'], [2, '作品の中身に触れない']]);
  // 一覧は新しい順。予算書を読めない人には、いつ誰が出したかだけ返す
  const list = (await req(`${W}/advices`)).data;
  assert.deepEqual([list.advices.length, list.advices[0].signal, list.canSeeResult, list.canCreate], [1, 'within_contingency', true, true]);
  // 一覧の1行は、稿の番号と名前・工夫の案の数・中身に触れる案があるかを返し、結果の全部は載せない
  assert.deepEqual([list.advices[0].revisionNo, list.advices[0].revisionLabel, list.advices[0].ideaCount, list.advices[0].touchesContent, list.advices[0].deltaYen], [2, '改稿1', 2, true, 200000]);
  assert.equal('result' in list.advices[0] || 'ideas' in list.advices[0] || 'body' in list.advices[0], false, '一覧に結果・案・本文の全部は載せない');
  const hidden = (await req(`${W}/advices`, {as: 'production'})).data;
  assert.deepEqual([hidden.canSeeResult, hidden.canCreate, hidden.advices.length, hidden.advices[0].signal, hidden.advices[0].result, hidden.advices[0].deltaYen], [false, false, 1, undefined, undefined, undefined]);
  const hiddenOne = (await req(`${W}/advices/${added.data.id}`, {as: 'production'})).data;
  assert.deepEqual([hiddenOne.advice.result, hiddenOne.advice.ideas, hiddenOne.print], [undefined, undefined, null]);
  assert.equal((await req(`${W}/advices`, {as: 'other'})).status, 403);
  assert.equal((await req(`${W}/advices/999`)).status, 404);
  assert.equal((await req(`${W}/advices/abc`)).status, 400);
  // 書き換え・削除は DB が断り、監査には金額と文を残さない
  await assert.rejects(db.run("UPDATE outlook_advices SET body='書き換え'"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM outlook_advices'), (e) => e.dbError?.kind === 'raise');
  const audit = (await db.all("SELECT detail_json FROM audit_log WHERE entity_type='outlook_advice'")).map((r) => r.detail_json).join('');
  assert.equal(audit.includes('公園') || audit.includes('200000'), false);
});

test('FR-PROD-LPO-041 総額の差が大きすぎて固定できない進言は413で断り、何も書かない', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  // 予算書の版2: 夜シーンに比例する行が2本とも約1兆円。夜は1→2に増えるので、差は約2兆円（1行ずつは安全な額でも、総額が上限の1兆円を超える）
  await addBudgetVersion(db, 1, 1, {versionNo: 2, sourceKind: 'screen', taxRateBps: 1000, managementFeeYen: 0, contingencyYen: 500000, reason: '架空の巨額の見積り', title: '巨額',
    check: {verdict: 'draft_ok', passed: 1, failed: 0, checks: []}, lines: [
      {categoryCode: 'E', lineNo: 1, name: '巨額1', amountExTaxYen: 1000000000000, confirmedSource: 'none'},
      {categoryCode: 'E', lineNo: 2, name: '巨額2', amountExTaxYen: 1000000000000, confirmedSource: 'none'}]}, {createdBy: 1});
  await req(`${W}/outlook-marks`, {method: 'POST', payload: {budgetVersionNo: 2, marks: [
    {categoryCode: 'E', lineNo: 1, driver: 'night_scenes', basis: 'ratio'}, {categoryCode: 'E', lineNo: 2, driver: 'night_scenes', basis: 'ratio'}]}});
  await req(`${W}/outlook-settings`, {method: 'POST', payload: {budgetVersionNo: 2, baseRevisionNo: 1}});
  const outlook = await req(`${W}/budget-outlook?revisionNo=2&budgetVersionNo=2`);
  assert.equal(outlook.status, 200, JSON.stringify(outlook.data));
  assert.equal(outlook.data.outlook.totals.deltaYen, 2000000000000, '見通しそのものは数えられる（見るだけなら止めない）');
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM outlook_advices')).n);
  const refused = await req(`${W}/advices`, {method: 'POST', payload: {budgetVersionNo: 2, revisionNo: 2, body: '巨額です', ideas: []}});
  assert.equal(refused.status, 413, JSON.stringify(refused.data));
  assert.match(refused.data.error, /大きすぎ/);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM outlook_advices')).n), before, '断った進言は何も書かない');
});

test('FR-PROD-LPO-022 結びの追加が同時に重なって DB の一意の制約に当たったときは、500 ではなく開き直しを促す409を返す', async (t) => {
  // 結びの番号を読んだあと・書く前に、ほかの画面が同じ番号で書いた状態を作る（addMatch の batch の直前に、同じ id の行を足す）
  let collide = false;
  const wrap = (db) => new Proxy(db, {get(target, prop) {
    const value = target[prop];
    if (prop !== 'batch') return typeof value === 'function' ? value.bind(target) : value;
    return async (statements, ...rest) => {
      const first = statements[0];
      if (collide && /^INSERT INTO script_scene_matches/.test(first.sql)) {
        collide = false;
        const [id, orgId, workId, revisionId] = first.params;
        await target.run("INSERT INTO script_scene_matches(id,org_id,work_id,revision_id,scene_no,kind,matched_by) VALUES(?,?,?,?,'4','new',1)", [id, orgId, workId, revisionId]);
      }
      return target.batch(statements, ...rest);
    };
  }});
  const {db, req} = await fixture({t, wrap});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  collide = true;
  const conflict = await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '3'}});
  assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
  assert.match(conflict.data.error, /ほかの画面で結びが足されました/);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM script_scene_matches')).n), 1, '先に書かれた1行だけが残る');
  // 開き直してもう一度結べば通る
  assert.equal((await req(`${W}/script-revisions/2/scene-matches`, {method: 'POST', payload: {sceneNo: '4', prevSceneNo: '3'}})).status, 201);
});

test('FR-PROD-LPO-003 FR-PROD-LPO-022 FR-PROD-LPO-031 FR-PROD-LPO-032 FR-PROD-LPO-040 DB は役順の飛び・前の稿でない結び・別の案件の予算書への印と前提と進言を、受け口を通らない書き込みでも断る', async (t) => {
  const {db, req} = await fixture({t});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev1()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: rev2()});
  await req(`${W}/script-revisions`, {method: 'POST', payload: {...rev1(), label: '第3稿'}});
  const raise = (e) => e.dbError?.kind === 'raise';
  // 役の並びは1から飛ばさない
  const scene = await db.get('SELECT id,revision_id FROM script_revision_scenes WHERE revision_id=1 AND scene_no=?', ['1']);
  await assert.rejects(db.run("INSERT INTO script_revision_scene_roles(id,org_id,revision_id,scene_id,ord,role_name) VALUES(990,1,?,?,9,'飛ばし')", [scene.revision_id, scene.id]), raise, '役順の飛び');
  // 結べるのは1つ前の稿だけ（稿3の場面を稿1に結べない）
  await assert.rejects(db.run("INSERT INTO script_scene_matches(id,org_id,work_id,revision_id,scene_no,kind,prev_revision_id,prev_scene_no,matched_by) VALUES(990,1,1,3,'1','same',1,'1',1)"), raise, '前の稿でない結び');
  // 作品の案件と違う案件の予算書の版には、印・前提・進言を足せない（同じ組織に別の案件の予算書を作る）
  await db.batch([
    {sql: "INSERT INTO projects(id,org_id,code,title) VALUES(77,1,'LPO-OTHER','別の案件（架空）')", params: []},
    {sql: "INSERT INTO works(id,org_id,project_id,code,title) VALUES(77,1,77,'LPO-W77','別の作品（架空）')", params: []},
  ]);
  await addBudgetVersion(db, 1, 77, {versionNo: 1, sourceKind: 'screen', taxRateBps: 1000, managementFeeYen: 0, contingencyYen: 0, reason: '別の案件の見積り', title: '別案件',
    check: {verdict: 'draft_ok', passed: 1, failed: 0, checks: []}, lines: [{categoryCode: 'A', lineNo: 1, name: '別の脚本料', amountExTaxYen: 1000, confirmedSource: 'none'}]}, {createdBy: 1});
  const other = Number((await db.get('SELECT id FROM budget_versions WHERE org_id=1 AND project_id=77')).id);
  await assert.rejects(db.run("INSERT INTO budget_driver_marks(id,org_id,work_id,budget_version_id,category_code,line_no,driver,basis,marked_by) VALUES(990,1,1,?,'A',1,'scene_count','ratio',1)", [other]), raise, '別の案件の予算書に印');
  await assert.rejects(db.run("INSERT INTO budget_outlook_settings(id,org_id,work_id,budget_version_id,day_minutes,set_by) VALUES(990,1,1,?,480,1)", [other]), raise, '別の案件の予算書に前提');
  await assert.rejects(db.run("INSERT INTO outlook_advices(id,org_id,work_id,revision_id,budget_version_id,signal,incomplete,delta_yen,ideas_json,result_json,created_by) VALUES(990,1,1,1,?,'ok',0,0,'[]','{}',1)", [other]), raise, '別の案件の予算書に進言');
  // 受け口は版の番号を作品の案件の中で引くので、別の案件に同じ番号 1 の版があっても、印は作品の案件の版にだけ付く
  assert.equal((await req(`${W}/outlook-marks`, {method: 'POST', payload: {budgetVersionNo: 1, marks: [{categoryCode: 'A', lineNo: 1, driver: 'scene_count', basis: 'ratio'}]}})).status, 201);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_driver_marks WHERE budget_version_id=?', [other])).n), 0, '印は作品の案件の版にだけ付く');
});

test('FR-PROD-LPO-001 日本語の長いあらすじの稿は、1つの値が128KBを超えないように分けて書かれ、全シーンが読める（文字数でなくバイト数で分ける）', async (t) => {
  const batches = [];
  const wrap = (db) => new Proxy(db, {get(target, prop) {
    const value = target[prop];
    if (prop !== 'batch') return typeof value === 'function' ? value.bind(target) : value;
    return async (statements, ...rest) => { batches.push(statements); return target.batch(statements, ...rest); };
  }});
  const {db, req} = await fixture({t, wrap});
  // 1シーンのあらすじ 1000文字（日本語は3バイト）× 100シーン = 約30万バイト。文字数（10万）で分けると1つの値が約17万バイトになり、D1 の128KBを超える
  const scenes = Array.from({length: 100}, (_, i) => ({sceneNo: String(i + 1), dayNight: 'D', location: `場所${i % 7}`, synopsis: 'あ'.repeat(1000), cast: ['花'], estimatedMinutes: 1}));
  const added = await req(`${W}/script-revisions`, {method: 'POST', payload: {label: '長い稿', scenes}});
  assert.equal(added.status, 201, JSON.stringify(added.data).slice(0, 300));
  const bytes = (text) => new TextEncoder().encode(text).length;
  const sceneStatements = batches.flat().filter((st) => /INSERT INTO script_revision_scenes/.test(st.sql));
  assert.ok(sceneStatements.length >= 5, `日本語の長い稿は複数の値に分かれる（${sceneStatements.length}）`);
  const largest = Math.max(...sceneStatements.flatMap((st) => st.params.filter((param) => typeof param === 'string').map(bytes)));
  assert.ok(largest < 128 * 1024, `1つの値は128KB未満（最大 ${largest} バイト）`);
  const read = (await req(`${W}/script-revisions/1/sheet`)).data;
  assert.equal(read.revision.sceneCount, 100);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM script_revision_scenes')).n), 100);
});
