// 撮影の切り替えの決まりの版と、役ごとの準備の分の版（移行 20261127T0930。会社ルートの plans/2026-11-24-shooting-transitions.md の手順3b）。
// 版を足して読み戻す・既定値との区別・組織の境界・DB の制約を、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。値は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {addCharacterPrepVersion, addTransitionRuleVersion, readCharacterPrepRows, readTransitionRuleRows} from '../src/production/production-store.mjs';
import {DEFAULT_TRANSITION_RULES, prepFromVersions, rulesFromVersions, TransitionInputError} from '../src/production/transition-model.mjs';

// 試験の DB の組織1（作品1・利用者1）と組織2（作品2・利用者4）
const ORG = 1, WORK = 1, USER = 1, OTHER_ORG = 2, OTHER_WORK = 2, OTHER_USER = 4;
const kindOf = (e) => e?.dbError?.kind;

test('FR-PROD-SCHED-121 決まりの版を足すと種類ごとに最新の版で読み戻せ、行の無い種類は既定値として区別できる', async (t) => {
  const db = await openTestDb({t});
  assert.deepEqual(await readTransitionRuleRows(db, ORG), []);
  const first = await addTransitionRuleVersion(db, {orgId: ORG, kind: 'scene_change', minMinutes: 5, maxMinutes: 5, note: '架空の聞き取り', userId: USER});
  const second = await addTransitionRuleVersion(db, {orgId: ORG, kind: 'scene_change', minMinutes: 10, maxMinutes: 10, userId: USER});
  const move = await addTransitionRuleVersion(db, {orgId: ORG, kind: 'location_move', minMinutes: 40, maxMinutes: null, userId: USER});
  assert.deepEqual([Number(first.version_no), Number(second.version_no), Number(move.version_no)], [1, 2, 1]);
  const rows = await readTransitionRuleRows(db, ORG);
  assert.deepEqual(rows.map((r) => [r.kind, Number(r.version_no), Number(r.min_minutes), r.max_minutes == null ? null : Number(r.max_minutes)]),
    [['location_move', 1, 40, null], ['scene_change', 2, 10, 10]]);
  const {rules, sources} = rulesFromVersions(rows.map((r) => ({...r, version_no: Number(r.version_no), min_minutes: Number(r.min_minutes), max_minutes: r.max_minutes == null ? null : Number(r.max_minutes)})));
  assert.deepEqual(rules.scene_change, {min: 10, max: 10});
  assert.deepEqual(rules.location_move, {min: 40, max: null});
  assert.deepEqual(rules.look_change, DEFAULT_TRANSITION_RULES.look_change);
  assert.deepEqual([sources.scene_change.versionNo, sources.look_change], [2, null]);
  // 別の組織からは見えない
  assert.deepEqual(await readTransitionRuleRows(db, OTHER_ORG), []);
});

test('FR-PROD-SCHED-122 役ごとの準備の分を版で持ち、未確定と0分を分けて読み戻せる。別の作品・組織の行は混ざらない', async (t) => {
  const db = await openTestDb({t});
  await addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'hana', minMinutes: null, maxMinutes: null, userId: USER});
  await addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'hana', minMinutes: 15, maxMinutes: 30, note: '架空の聞き取り', userId: USER});
  await addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'taro', minMinutes: 0, maxMinutes: 0, userId: USER});
  await addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'jiro', userId: USER});
  await addCharacterPrepVersion(db, {orgId: OTHER_ORG, workId: OTHER_WORK, characterKey: 'hana', minMinutes: 60, maxMinutes: 60, userId: OTHER_USER});
  const rows = await readCharacterPrepRows(db, ORG, WORK);
  const num = (v) => (v == null ? null : Number(v));
  const prep = prepFromVersions(rows.map((r) => ({...r, prep_min_minutes: num(r.prep_min_minutes), prep_max_minutes: num(r.prep_max_minutes)})));
  assert.deepEqual(prep, {hana: {min: 15, max: 30}, jiro: {min: null, max: null}, taro: {min: 0, max: 0}});
  assert.deepEqual(rows.map((r) => [r.character_key, Number(r.version_no)]), [['hana', 2], ['jiro', 1], ['taro', 1]]);
  const other = await readCharacterPrepRows(db, OTHER_ORG, OTHER_WORK);
  assert.deepEqual(other.map((r) => [r.character_key, Number(r.prep_min_minutes)]), [['hana', 60]]);
  // 組織1から組織2の作品を指しても行は返らない
  assert.deepEqual(await readCharacterPrepRows(db, ORG, OTHER_WORK), []);
});

test('FR-PROD-SCHED-123 決まりと準備の分の版は書き換え・消去・番号の飛びを DB が断る', async (t) => {
  const db = await openTestDb({t});
  await addTransitionRuleVersion(db, {orgId: ORG, kind: 'cast_prep', minMinutes: 15, maxMinutes: 30, userId: USER});
  await addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'hana', minMinutes: 15, maxMinutes: 30, userId: USER});
  await assert.rejects(db.run('UPDATE shooting_transition_rule_versions SET min_minutes=20 WHERE org_id=?', [ORG]), (e) => kindOf(e) === 'raise');
  await assert.rejects(db.run('DELETE FROM shooting_transition_rule_versions WHERE org_id=?', [ORG]), (e) => kindOf(e) === 'raise');
  await assert.rejects(db.run('UPDATE production_character_prep_versions SET prep_min_minutes=20 WHERE org_id=?', [ORG]), (e) => kindOf(e) === 'raise');
  await assert.rejects(db.run('DELETE FROM production_character_prep_versions WHERE org_id=?', [ORG]), (e) => kindOf(e) === 'raise');
  // 版の番号を飛ばす・重ねる
  await assert.rejects(db.run('INSERT INTO shooting_transition_rule_versions(org_id,kind,version_no,min_minutes,max_minutes,created_by) VALUES(?,?,?,?,?,?)', [ORG, 'cast_prep', 3, 15, 30, USER]), (e) => kindOf(e) === 'raise');
  await assert.rejects(db.run('INSERT INTO production_character_prep_versions(org_id,work_id,character_key,version_no,prep_min_minutes,prep_max_minutes,created_by) VALUES(?,?,?,?,?,?,?)', [ORG, WORK, 'hana', 1, 15, 30, USER]), (e) => ['raise', 'unique'].includes(kindOf(e)));
  const rows = await readTransitionRuleRows(db, ORG);
  assert.deepEqual(rows.map((r) => [r.kind, Number(r.version_no), Number(r.min_minutes)]), [['cast_prep', 1, 15]]);
});

test('FR-PROD-SCHED-123 分の範囲・最大と最小の順・片方だけの未確定・知らない種類・別の組織の作成者を DB が断る', async (t) => {
  const db = await openTestDb({t});
  const rule = (kind, min, max, userId = USER) => addTransitionRuleVersion(db, {orgId: ORG, kind, minMinutes: min, maxMinutes: max, userId});
  const prep = (min, max) => addCharacterPrepVersion(db, {orgId: ORG, workId: WORK, characterKey: 'hana', minMinutes: min, maxMinutes: max, userId: USER});
  await assert.rejects(rule('scene_change', 10, 5), (e) => kindOf(e) === 'check');
  await assert.rejects(rule('scene_change', -1, 5), (e) => kindOf(e) === 'check');
  await assert.rejects(rule('scene_change', 0, 1441), (e) => kindOf(e) === 'check');
  await assert.rejects(rule('lunch', 5, 5), (e) => kindOf(e) === 'check');
  await assert.rejects(rule('scene_change', 5, 5, OTHER_USER), (e) => kindOf(e) === 'foreign_key');
  await assert.rejects(prep(15, null), (e) => kindOf(e) === 'check');
  await assert.rejects(prep(null, 30), (e) => kindOf(e) === 'check');
  await assert.rejects(prep(30, 15), (e) => kindOf(e) === 'check');
  // 境界: ちょうど 0 と 1440、最小＝最大は入る
  assert.equal(Number((await rule('scene_change', 0, 1440)).version_no), 1);
  assert.equal(Number((await prep(1440, 1440)).version_no), 1);
  assert.deepEqual(await readCharacterPrepRows(db, ORG, WORK).then((r) => r.map((x) => Number(x.prep_min_minutes))), [1440]);
});

test('決まりの行に読めない値があれば、計算へ渡す前に止める', () => {
  assert.throws(() => rulesFromVersions([{kind: 'scene_change', version_no: 1, min_minutes: 10, max_minutes: 5}]), (e) => e instanceof TransitionInputError && e.field === 'rules.scene_change.max');
  assert.throws(() => prepFromVersions([{character_key: 'hana', prep_min_minutes: 15, prep_max_minutes: null}]), (e) => e instanceof TransitionInputError && e.field === 'prep.hana.max');
});
