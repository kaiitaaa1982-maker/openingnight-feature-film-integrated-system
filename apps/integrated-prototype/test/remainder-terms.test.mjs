// 取り分の条件の版（移行 20261129T0803）と、受託費率を未入力・0〜100% で持つ契約の版（移行 20261129T0802）を、DB の制約・受け口・お金の1枚で確かめる。
// 期待値は要件 docs/requirements/expenses/remainder-share.md（FR-EXP-REMAIN-001・003〜020・028・038・045）と、revenue/contract-work.md の FR-REV-CWORK-035、
// 受け入れシナリオ（数字は架空）から持ってくる。ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb, testDbKind, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {dbErrorKind} from '../src/data-platform/db-errors.mjs';
import * as planning from '../src/planning/planning-store.mjs';
import {contractVersionComplete} from '../src/planning/contract-production/contract-production-model.mjs';
import {readLatestContract} from '../src/expenses/project-money/project-money-routes.mjs';
import {identityForUser} from '../src/session-org.mjs';
import {allowedAiWrite} from '../src/auth/ai-allowlist-model.mjs';

const ADMIN = 1;
const EMAIL = {admin: 'admin@openingnight.invalid', editor: 'editor@openingnight.invalid', production: 'production@openingnight.invalid', outsider: 'outsider@other.invalid'};
const FORBIDDEN = 'この案件の取り分の条件への権限がありません';
const rejects = (promise, kind, message) => assert.rejects(promise, (error) => {
  assert.equal(dbErrorKind(error), kind, error.message);
  if (message) assert.match(error.message, message);
  return true;
});

const createProject = (db, code, overrides = {}) => planning.createProject(db, 1, {
  code, title: `${code}（架空）`, projectType: 'contract_production', earningType: 'contract_work', baseAmountYen: null, revenueRateBps: null,
  counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null, ...overrides,
}, {createdBy: ADMIN});
const addPartner = async (db, code, orgId = 1) => Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(?,?,?) RETURNING id', [orgId, code, `${code}（架空）`])).id);
const addWork = async (db, projectId, code) => Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, code, `${code}（架空）`])).id);

// 条件の版を SQL で直に足す（アプリを通さない書き込み。DB の決まりを確かめる）
const insertVersion = (db, projectId, {versionNo = 1, parties = 0, fees = 0, destinations = 0, deficit = null, placement = null} = {}) => db.run(
  `INSERT INTO remainder_terms_versions(org_id,project_id,version_no,fee_placement,deficit_bearing,contract_check,party_count,fee_count,destination_count,created_by)
   VALUES(1,?,?,?,?,'unchecked',?,?,?,1)`, [projectId, versionNo, placement, deficit, parties, fees, destinations]);
const insertParty = (db, projectId, {versionNo = 1, seq, side = 'external', partnerId = null, role = null, share = null}) => db.run(
  'INSERT INTO remainder_terms_parties(org_id,project_id,version_no,seq,side,partner_id,role,deficit_share_bps) VALUES(1,?,?,?,?,?,?,?)',
  [projectId, versionNo, seq, side, partnerId, role, share]);
const insertDestination = (db, projectId, {versionNo = 1, seq, kind = 'company', partySeq = null, share = null, amount = null, holding = null, target = null, workId = null}) => db.run(
  `INSERT INTO remainder_terms_destinations(org_id,project_id,version_no,seq,kind,party_seq,share_bps,amount_yen,pool_holding,pool_target,pool_work_id)
   VALUES(1,?,?,?,?,?,?,?,?,?,?)`, [projectId, versionNo, seq, kind, partySeq, share, amount, holding, target, workId]);
const count = async (db, table, projectId) => Number((await db.get(`SELECT count(*) AS n FROM ${table} WHERE org_id=1 AND project_id=?`, [projectId])).n);

async function appWithLogin(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    const text = await response.text();
    return {status: response.status, body: text ? JSON.parse(text) : null};
  };
  return {login, call};
}

// AI（サービストークン）の呼び出し。本番の Worker が付ける印（via・auth_kind）を、認証の差し替えで同じ形に作る（test/compensation.test.mjs と同じ）。役割は管理者
async function aiApp(db) {
  const identity = await identityForUser(db, {user_id: ADMIN, email: EMAIL.admin, display_name: '管理者'}, null);
  const app = createApp({db, mode: 'production', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
  return async (path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const text = await response.text();
    return {status: response.status, body: text ? JSON.parse(text) : null};
  };
}

const ok = (result, label) => assert.ok(result.status >= 200 && result.status < 300, `${label}: ${result.status} ${JSON.stringify(result.body)}`);

// 受け入れシナリオ1 の架空の案件 X: 予算書の確定版の総合計 950万円（直接制作費 900万円・予備費 50万円）、受託制作の契約の版は総製作費 950万円・率 8%（受託費 76万円）、
// 実費は確認済みで 800万円。条件の版は呼ぶ試験ごとに足す
async function seedScenario(db, call, admin, code, {markupBps = 800, managementFeeYen = 0, actual = [5500000, 2500000]} = {}) {
  const projectId = await createProject(db, code);
  const workId = await addWork(db, projectId, `${code}-W1`);
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 0, budgetYen: 9500000, ...(markupBps === null ? {} : {markupBps}), milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}}), `${code} 契約の版`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版', managementFeeYen, contingencyYen: 500000,
    lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]}}), `${code} 予算書`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), `${code} 確定`);
  const lineIds = [];
  for (const [i, exTaxYen] of actual.entries()) {
    const taxYen = exTaxYen / 10;
    const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: `2026-10-0${i + 1}`, categoryCode: i ? 'F' : 'B',
      payeeName: `架空の支払先${i + 1}`, incTaxYen: exTaxYen + taxYen, exTaxYen, taxYen, entryMethod: 'human'}]}});
    ok(added, `${code} 実費${i + 1}`);
    lineIds.push(added.body.lineIds[0]);
  }
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds}}), `${code} 確認`);
  return {projectId, workId};
}

const scenarioTerms = (partnerId, overrides = {}) => ({
  previousVersionNo: 0, feePlacement: 'outside',
  parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId, role: 'line_producer'}, {side: 'external', partnerId, role: 'producer'}],
  fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
  destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}],
  ...overrides,
});

test('FR-EXP-REMAIN-001 FR-EXP-REMAIN-003 FR-EXP-REMAIN-045 条件の版は型「受託制作」の案件にだけ足せ、連番の追記だけで、書き換え・削除・番号の飛ばしをアプリを通さない書き込みでも DB が断る', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-DB1');
  const partnerId = await addPartner(db, 'FICT-RT-P1');
  await insertVersion(db, projectId, {parties: 1, destinations: 1});
  await insertParty(db, projectId, {seq: 1, partnerId, role: 'line_producer'});
  await insertDestination(db, projectId, {seq: 1, kind: 'person', partySeq: 1, share: 10000});
  // 番号の飛ばし・同じ番号の入れ直しは断る（古い画面からの書き込み）
  await rejects(insertVersion(db, projectId, {versionNo: 3}), 'raise', /stale remainder terms version/);
  await rejects(insertVersion(db, projectId, {versionNo: 1}), 'raise', /stale remainder terms version/);
  // 版と子の行は書き換えも削除もできない
  for (const table of ['remainder_terms_versions', 'remainder_terms_parties', 'remainder_terms_destinations']) {
    await rejects(db.run(`UPDATE ${table} SET version_no=version_no WHERE org_id=1 AND project_id=?`, [projectId]), 'raise', /append-only/);
    await rejects(db.run(`DELETE FROM ${table} WHERE org_id=1 AND project_id=?`, [projectId]), 'raise', /append-only/);
  }
  // 型が受託制作でない案件（買付）と型の無い既存の案件（PRJ-DEMO）には足せない。別の組織の案件は外部キーで断る
  const acquisition = await createProject(db, 'FICT-RT-ACQ', {projectType: 'acquisition', earningType: 'acquisition'});
  await rejects(insertVersion(db, acquisition), 'raise', /need a contract production project/);
  await rejects(insertVersion(db, 1), 'raise', /need a contract production project/);
  const otherOrgProject = Number((await db.get("SELECT id FROM projects WHERE org_id=2 AND code='PRJ-OTHER'")).id);
  await rejects(insertVersion(db, otherOrgProject), 'foreign_key');
  // 子の行の数を超える行・連番の飛ばしは断る
  await insertVersion(db, projectId, {versionNo: 2, parties: 1});
  await rejects(insertParty(db, projectId, {versionNo: 2, seq: 2, partnerId}), 'raise', /out of order/);
  await insertParty(db, projectId, {versionNo: 2, seq: 1, side: 'self'});
  await rejects(insertParty(db, projectId, {versionNo: 2, seq: 2, partnerId}), 'raise', /beyond the count/);
  assert.deepEqual([await count(db, 'remainder_terms_versions', projectId), await count(db, 'remainder_terms_parties', projectId)], [2, 2]);
});

test('FR-EXP-REMAIN-011 行き先の行がすべて割合の版は、最後の行で和がちょうど 10000 でなければ DB が断り、額の行を含む版と行き先が0行の版はこの決まりに当てない', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-SUM');
  // 和 8000（会社 50%・会社 30%）は断る。和が 10000 を超える途中の行も断る
  await insertVersion(db, projectId, {destinations: 2});
  await insertDestination(db, projectId, {seq: 1, share: 5000});
  await rejects(insertDestination(db, projectId, {seq: 2, share: 3000}), 'raise', /must total 10000/);
  await rejects(insertDestination(db, projectId, {seq: 2, share: 5001}), 'raise', /must total 10000/);
  await insertDestination(db, projectId, {seq: 2, share: 5000});
  // 額の行を含む版は、割合の和が 10000 未満でも足せる（額の和は残金と照らして決めるときに確かめる。FR-EXP-REMAIN-024・031）
  await insertVersion(db, projectId, {versionNo: 2, destinations: 2});
  await insertDestination(db, projectId, {versionNo: 2, seq: 1, amount: 720000});
  await insertDestination(db, projectId, {versionNo: 2, seq: 2, share: 3000});
  // 額の行があっても、割合の和は 10000 を超えられない
  await insertVersion(db, projectId, {versionNo: 3, destinations: 2});
  await insertDestination(db, projectId, {versionNo: 3, seq: 1, share: 10000});
  await rejects(insertDestination(db, projectId, {versionNo: 3, seq: 2, share: 1}), 'raise', /must total 10000/);
  // 行き先が0行の版（行き先が未入力）は足せる
  await insertVersion(db, projectId, {versionNo: 4});
  assert.equal(await count(db, 'remainder_terms_destinations', projectId), 5);
});

test('FR-EXP-REMAIN-004 FR-EXP-REMAIN-006 FR-EXP-REMAIN-008 FR-EXP-REMAIN-010 FR-EXP-REMAIN-012 FR-EXP-REMAIN-013 FR-EXP-REMAIN-015 FR-EXP-REMAIN-016 欄は未入力（NULL）のまま足せ、割合か額のどちらか一方・個人の行の受け取り手・プールの送り先・負担の割合の形を DB が断る', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-CHK');
  const workId = await addWork(db, projectId, 'FICT-RT-CHK-W');
  const partnerId = await addPartner(db, 'FICT-RT-P2');
  // 内か外か・赤字の負担・口座・役・フィーの額・プールの持ち方と送り先は未入力のまま入る（既定の値を持たない）
  await insertVersion(db, projectId, {parties: 2, fees: 1, destinations: 1});
  const row = await db.get('SELECT fee_placement,receiving_account,deficit_bearing,source_document_id,contract_check FROM remainder_terms_versions WHERE org_id=1 AND project_id=?', [projectId]);
  assert.deepEqual({...row}, {fee_placement: null, receiving_account: null, deficit_bearing: null, source_document_id: null, contract_check: 'unchecked'});
  await insertParty(db, projectId, {seq: 1, side: 'self'});
  await insertParty(db, projectId, {seq: 2, partnerId});
  await db.run('INSERT INTO remainder_terms_fees(org_id,project_id,version_no,seq,party_seq,fee_yen) VALUES(1,?,1,1,1,NULL)', [projectId]);
  await insertDestination(db, projectId, {seq: 1, kind: 'pool', share: 10000});
  // 割合か額のどちらか一方（両方・どちらも無しは断る）。割合は 1〜10000、額は1円以上
  await insertVersion(db, projectId, {versionNo: 2, parties: 2, destinations: 2, deficit: 'company_all'});
  await insertParty(db, projectId, {versionNo: 2, seq: 1, side: 'self'});
  await insertParty(db, projectId, {versionNo: 2, seq: 2, partnerId});
  for (const bad of [{share: 5000, amount: 1}, {}, {share: 0}, {amount: 0}]) {
    await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, ...bad}), 'check');
  }
  // 10000 を超える割合は、割合の和の決まり（トリガー）が CHECK より先に断る
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, share: 10001}), 'raise', /must total 10000/);
  // 個人の行は受け取り手が要り、自社の行は指せない。会社・プールの行は受け取り手を持たない
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'person', share: 10000}), 'check');
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'person', partySeq: 1, share: 10000}), 'raise', /needs an external party/);
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'company', partySeq: 2, share: 10000}), 'check');
  // プールの持ち方と送り先はプールの行だけ。送り先が作品なら作品が要り、未定なら作品を持たない
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'company', share: 10000, holding: 'keep_in_company'}), 'check');
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'pool', share: 10000, target: 'work'}), 'check');
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'pool', share: 10000, target: 'undecided', workId}), 'check');
  await rejects(insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'pool', share: 10000, workId}), 'check');
  await insertDestination(db, projectId, {versionNo: 2, seq: 1, kind: 'pool', share: 10000, holding: 'carry_over', target: 'work', workId});
  // 自社の行は取引先を指さず、取引先の行は取引先が要る。役は4つのどれか
  await insertVersion(db, projectId, {versionNo: 3, parties: 1});
  await rejects(insertParty(db, projectId, {versionNo: 3, seq: 1, side: 'self', partnerId}), 'check');
  await rejects(insertParty(db, projectId, {versionNo: 3, seq: 1, side: 'external'}), 'check');
  await rejects(insertParty(db, projectId, {versionNo: 3, seq: 1, partnerId, role: 'director'}), 'check');
  // 負担の割合は、赤字の負担が「受け手ごとに割合を入れる」の版だけ（0〜10000）
  await rejects(insertParty(db, projectId, {versionNo: 3, seq: 1, partnerId, share: 5000}), 'raise', /needs per recipient bearing/);
  await insertVersion(db, projectId, {versionNo: 4, parties: 1, deficit: 'per_recipient'});
  // 10000 を超える割合は、負担の割合の和の決まり（トリガー）が CHECK より先に断る
  await rejects(insertParty(db, projectId, {versionNo: 4, seq: 1, partnerId, share: 10001}), 'raise', /deficit shares must total 10000/);
  await insertParty(db, projectId, {versionNo: 4, seq: 1, partnerId, share: 10000});
  // 赤字の負担・内か外か・口座は選択肢の外を断る
  await rejects(db.run("INSERT INTO remainder_terms_versions(org_id,project_id,version_no,deficit_bearing,contract_check,party_count,fee_count,destination_count,created_by) VALUES(1,?,5,'client',  'unchecked',0,0,0,1)", [projectId]), 'check');
  await rejects(db.run("INSERT INTO remainder_terms_versions(org_id,project_id,version_no,receiving_account,contract_check,party_count,fee_count,destination_count,created_by) VALUES(1,?,5,'bank','unchecked',0,0,0,1)", [projectId]), 'check');
});

test('FR-EXP-REMAIN-005 FR-EXP-REMAIN-008 FR-EXP-REMAIN-014 FR-EXP-REMAIN-015 原本を指さない「確かめた」の版・負担の割合の和の外れ・同じ受け手の2つのフィーの行・その時点の最新でない法人か個人かの連番を、アプリを通さない書き込みでも DB が断る', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-DB2');
  const partnerId = await addPartner(db, 'FICT-RT-P8');
  // 「契約書で確かめた」の版は原本を指す（原本なしの確かめは表の CHECK が断る）
  await rejects(db.run(`INSERT INTO remainder_terms_versions(org_id,project_id,version_no,contract_check,party_count,fee_count,destination_count,created_by)
    VALUES(1,?,1,'checked',0,0,0,1)`, [projectId]), 'check');
  // 負担の割合: 途中の行で和が 10000 を超えれば断り、全員分が入った最後の行で和が 10000 でなければ断る。未入力の行がある版は和が 10000 未満でも足せる
  await insertVersion(db, projectId, {parties: 3, deficit: 'per_recipient'});
  await insertParty(db, projectId, {seq: 1, side: 'self', share: 6000});
  await rejects(insertParty(db, projectId, {seq: 2, partnerId, role: 'producer', share: 5000}), 'raise', /deficit shares must total 10000/);
  await insertParty(db, projectId, {seq: 2, partnerId, role: 'producer', share: 3000});
  await rejects(insertParty(db, projectId, {seq: 3, partnerId, role: 'line_producer', share: 500}), 'raise', /deficit shares must total 10000/);
  await insertParty(db, projectId, {seq: 3, partnerId, role: 'line_producer', share: 1000});
  await insertVersion(db, projectId, {versionNo: 2, parties: 2, deficit: 'per_recipient'});
  await insertParty(db, projectId, {versionNo: 2, seq: 1, side: 'self', share: 6000});
  await insertParty(db, projectId, {versionNo: 2, seq: 2, partnerId, share: null});
  // 1つの受け取り手に付けるフィーの行は1つ（一意の違反）
  await insertVersion(db, projectId, {versionNo: 3, parties: 1, fees: 2});
  await insertParty(db, projectId, {versionNo: 3, seq: 1, side: 'self'});
  await db.run('INSERT INTO remainder_terms_fees(org_id,project_id,version_no,seq,party_seq,fee_yen) VALUES(1,?,3,1,1,300000)', [projectId]);
  await rejects(db.run('INSERT INTO remainder_terms_fees(org_id,project_id,version_no,seq,party_seq,fee_yen) VALUES(1,?,3,2,1,100000)', [projectId]), 'unique');
  // 取引先の行は、その時点で最新の法人か個人かの連番を持つ（古い連番・型の行があるのに無し・無い連番は断る）
  await db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,1,'individual',1)", [partnerId]);
  await db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,2,'corporation',1)", [partnerId]);
  await insertVersion(db, projectId, {versionNo: 4, parties: 1});
  const party = (legalFormSeq) => db.run("INSERT INTO remainder_terms_parties(org_id,project_id,version_no,seq,side,partner_id,legal_form_seq) VALUES(1,?,4,1,'external',?,?)",
    [projectId, partnerId, legalFormSeq]);
  for (const stale of [1, null, 3]) await rejects(party(stale), 'raise', /stale partner legal form/);
  await rejects(db.run("INSERT INTO remainder_terms_parties(org_id,project_id,version_no,seq,side,legal_form_seq) VALUES(1,?,4,1,'self',2)", [projectId]), 'check');
  await party(2);
  assert.deepEqual((await db.all('SELECT version_no,seq,legal_form_seq FROM remainder_terms_parties WHERE org_id=1 AND project_id=? AND version_no=4', [projectId]))
    .map((r) => [Number(r.version_no), Number(r.seq), Number(r.legal_form_seq)]), [[4, 1, 2]]);
});

test('FR-EXP-REMAIN-014 受け取り手の行は版を足した時点の法人か個人かを持ち、あとで取引先の型が直っても前の版はその時点の型で読む', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P9');
  const first = await createProject(db, 'FICT-RT-LFA');
  const second = await createProject(db, 'FICT-RT-LFB');
  const versions = (projectId) => `/expenses/projects/${projectId}/remainder-terms/versions`;
  const read = async (projectId) => (await call(admin, `/expenses/projects/${projectId}/remainder-terms`)).body;
  const terms = (previousVersionNo, legalForm) => ({previousVersionNo, parties: [{side: 'external', partnerId, role: 'producer', ...(legalForm ? {legalForm} : {})}],
    destinations: [{kind: 'company', shareBps: 10000}]});
  ok(await call(admin, versions(first), {method: 'POST', payload: terms(0, 'individual')}), '案件1 の版1（個人）');
  ok(await call(admin, versions(second), {method: 'POST', payload: terms(0, 'corporation')}), '案件2 の版1（法人に直す）');
  // 案件1 の版1 は足した時点の「個人」のまま。取引先のいまの型は「法人」
  const before = await read(first);
  assert.deepEqual([before.current.parties[0].legalForm, before.partners.find((p) => p.id === partnerId).legalForm], ['individual', 'corporation']);
  assert.equal((await read(second)).current.parties[0].legalForm, 'corporation');
  // 型を送らずに案件1 の版2 を足すと、その時点の型（法人）を持つ。版1 の行は書き換えない
  ok(await call(admin, versions(first), {method: 'POST', payload: terms(1)}), '案件1 の版2');
  assert.equal((await read(first)).current.parties[0].legalForm, 'corporation');
  assert.deepEqual((await db.all('SELECT version_no,legal_form_seq FROM remainder_terms_parties WHERE org_id=1 AND project_id=? ORDER BY version_no', [first]))
    .map((r) => [Number(r.version_no), Number(r.legal_form_seq)]), [[1, 1], [2, 2]]);
  assert.equal(Number((await db.get('SELECT count(*) AS n FROM partner_legal_forms WHERE org_id=1 AND partner_id=?', [partnerId])).n), 2, '型を送らない版は型の行を足さない');
});

test('FR-EXP-REMAIN-014 取引先の法人か個人かは連番の追記だけで、いまある取引先の行は書き換えず、行の無い取引先は型を持たない', async (t) => {
  const db = await openTestDb({t});
  const partnerId = await addPartner(db, 'FICT-RT-LF');
  const before = await db.all('SELECT id,code,name,kind,region,version FROM partners WHERE org_id=1 ORDER BY id');
  await db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,1,'individual',1)", [partnerId]);
  await rejects(db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,3,'corporation',1)", [partnerId]), 'raise', /stale partner legal form/);
  await rejects(db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,2,'company',1)", [partnerId]), 'check');
  await rejects(db.run("UPDATE partner_legal_forms SET legal_form='corporation' WHERE org_id=1 AND partner_id=?", [partnerId]), 'raise', /append-only/);
  await rejects(db.run('DELETE FROM partner_legal_forms WHERE org_id=1 AND partner_id=?', [partnerId]), 'raise', /append-only/);
  // 別の組織の取引先は指せない
  const foreign = await addPartner(db, 'FICT-RT-LF2', 2);
  await rejects(db.run("INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(1,?,1,'individual',1)", [foreign]), 'foreign_key');
  assert.deepEqual(await db.all('SELECT id,code,name,kind,region,version FROM partners WHERE org_id=1 ORDER BY id'), before, '取引先の行は変わらない');
});

test('FR-REV-CWORK-035 これから足す契約の版の受託費率は未入力（NULL）か 0〜10000 bps で、100% を超える値・負の値・式と違う受託費を DB が断り、前からある版の行と番号の続きを変えない', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-CW');
  // 移行 0013 の表の版（2026-11-29 より前の形。既定 1000）は、そのまま残って読める
  await db.run('INSERT INTO contract_production_versions(org_id,project_id,version_no,budget_yen,fee_yen,milestone_count,created_by) VALUES(1,?,1,1000000,100000,1,1)', [projectId]);
  await db.run("INSERT INTO contract_production_milestones(org_id,project_id,version_no,seq,due_on,share_bps) VALUES(1,?,1,1,'2026-05-01',10000)", [projectId]);
  const v2 = (versionNo, markup, fee) => db.run('INSERT INTO contract_production_versions_v2(org_id,project_id,version_no,budget_yen,markup_bps,fee_yen,milestone_count,created_by) VALUES(1,?,?,1000000,?,?,1,1)',
    [projectId, versionNo, markup, fee]);
  // 番号は 0013 の表と通して数える（1 は使われている。3 は飛ばし）
  await rejects(v2(1, 800, 80000), 'raise', /stale contract production version/);
  await rejects(v2(3, 800, 80000), 'raise', /stale contract production version/);
  // 率の幅は 0〜10000。外は断る。率が無ければ受託費も無い。式と違う受託費は断る
  for (const [markup, fee] of [[10001, 1000100], [-1, 0], [800, 80001], [800, null], [null, 0]]) await rejects(v2(2, markup, fee), 'check');
  await v2(2, null, null);
  await v2(3, 0, 0);
  await v2(4, 10000, 1000000);
  await v2(5, 2000, 200000);
  // _v2 に版のある案件には、0013 の表へ版を足せない（古い Worker からの書き込みが番号を取り違えない）
  await rejects(db.run('INSERT INTO contract_production_versions(org_id,project_id,version_no,budget_yen,markup_bps,fee_yen,milestone_count,created_by) VALUES(1,?,6,1000000,1000,100000,1,1)', [projectId]),
    'raise', /stale contract production version/);
  await rejects(db.run('UPDATE contract_production_versions_v2 SET markup_bps=900 WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
  await rejects(db.run('DELETE FROM contract_production_versions_v2 WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
  // 0013 の表の CHECK と既定はそのまま（その表に足す版は 1000〜1500）
  const other = await createProject(db, 'FICT-RT-CW2');
  await rejects(db.run('INSERT INTO contract_production_versions(org_id,project_id,version_no,budget_yen,markup_bps,fee_yen,milestone_count,created_by) VALUES(1,?,1,1000000,800,80000,1,1)', [other]), 'check');
  const {versions} = await planning.readContractVersions(db, 1, projectId);
  assert.deepEqual(versions.map((v) => [Number(v.version_no), v.markup_bps === null ? null : Number(v.markup_bps), v.fee_yen === null ? null : Number(v.fee_yen)]),
    [[1, 1000, 100000], [2, null, null], [3, 0, 0], [4, 10000, 1000000], [5, 2000, 200000]]);
});

test('FR-REV-CWORK-035 版の番号は2つの表に通した控えが1つしか受けず、ほかの書き込みが先に取った番号の版は一意の違反で落ちて受け口は 409 にし、控えは書き換えも削除もできない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const projectId = await createProject(db, 'FICT-RT-RACE');
  // 移行 0013 の表の版1（古い Worker の書き込み）も、控えに番号が入る
  await db.run('INSERT INTO contract_production_versions(org_id,project_id,version_no,budget_yen,fee_yen,milestone_count,created_by) VALUES(1,?,1,1000000,100000,1,1)', [projectId]);
  await db.run("INSERT INTO contract_production_milestones(org_id,project_id,version_no,seq,due_on,share_bps) VALUES(1,?,1,1,'2026-05-01',10000)", [projectId]);
  const numbers = async () => (await db.all('SELECT version_no FROM contract_production_version_numbers WHERE org_id=1 AND project_id=? ORDER BY version_no', [projectId]))
    .map((r) => Number(r.version_no));
  assert.deepEqual(await numbers(), [1]);
  // ほかの書き込みが番号2 を先に取った（PostgreSQL で2つの表へ同時に足し、互いの版をまだ見ていない形）。_v2 の版2 は番号の決まりを通っても、控えの一意の違反で落ちる
  await db.run('INSERT INTO contract_production_version_numbers(org_id,project_id,version_no) VALUES(1,?,2)', [projectId]);
  await rejects(db.run('INSERT INTO contract_production_versions_v2(org_id,project_id,version_no,budget_yen,markup_bps,fee_yen,milestone_count,created_by) VALUES(1,?,2,1000000,800,80000,1,1)',
    [projectId]), 'unique');
  const lost = await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 1, budgetYen: 1000000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}});
  assert.equal(lost.status, 409);
  assert.equal(Number((await db.get('SELECT count(*) AS n FROM contract_production_versions_v2 WHERE org_id=1 AND project_id=?', [projectId])).n), 0, '落ちた版は何も残さない');
  await rejects(db.run('UPDATE contract_production_version_numbers SET version_no=3 WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
  await rejects(db.run('DELETE FROM contract_production_version_numbers WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
});

test('FR-REV-CWORK-035 FR-EXP-REMAIN-006 同じ版の番号が2つの表に並んだら、読む側はその版を揃っていない扱いにし（率と受託費を使わない）、案件の行を2つにしない', async (t) => {
  const db = await openTestDb({t});
  const projectId = await createProject(db, 'FICT-RT-DUP');
  // _v2 の版1（節目の行は無い）を足したあと、守りのトリガーを外した DB で 0013 の表にも版1 と節目を入れる（アプリと守りが揃っていれば起きない形）。
  // 2つをつなぐと節目の数と割合の和は揃って見えるので、同じ番号の行の数で見分けないと版を使ってしまう
  await db.run('INSERT INTO contract_production_versions_v2(org_id,project_id,version_no,budget_yen,markup_bps,fee_yen,milestone_count,created_by) VALUES(1,?,1,1000000,800,80000,1,1)', [projectId]);
  for (const name of ['contract_production_versions_after_v2', 'contract_production_versions_number']) {
    await db.run(testDbKind() === 'pg' ? `DROP TRIGGER ${name} ON contract_production_versions` : `DROP TRIGGER ${name}`);
  }
  await db.run('INSERT INTO contract_production_versions(org_id,project_id,version_no,budget_yen,fee_yen,milestone_count,created_by) VALUES(1,?,1,1000000,100000,1,1)', [projectId]);
  await db.run("INSERT INTO contract_production_milestones(org_id,project_id,version_no,seq,due_on,share_bps) VALUES(1,?,1,1,'2026-05-01',10000)", [projectId]);
  const {versions} = await planning.readContractVersions(db, 1, projectId);
  assert.deepEqual(versions.map((v) => [Number(v.version_no), Number(v.same_version_rows)]), [[1, 2], [1, 2]]);
  const latest = await planning.readLatestContractVersions(db, 1, [projectId]);
  assert.deepEqual([latest.length, Number(latest[0].same_version_rows), Number(latest[0].recorded_milestones), Number(latest[0].share_total_bps)], [1, 2, 1, 10000]);
  assert.equal(contractVersionComplete(latest[0]), false);
  assert.equal(contractVersionComplete({...latest[0], same_version_rows: 1}), true, '同じ番号の行が1つなら揃っている形');
  assert.deepEqual(await readLatestContract(db, 1, projectId), {versionNo: 1, markupBps: 800, feeYen: 80000, complete: false});
  const work = await planning.readContractWorkSourceRows(db, 1, [projectId]);
  assert.deepEqual([work.projects.length, Number(work.projects[0].same_version_rows)], [1, 2]);
  const [bases] = await db.readBatch([planning.projectRevenueBasesStatement(1, {sql: '?', params: [projectId]})]);
  assert.deepEqual([bases.length, Number(bases[0].contract_same_version_rows)], [1, 2]);
});

test('FR-EXP-REMAIN-017 FR-EXP-REMAIN-038 条件を読めるのは管理者と財務の権限のある編集担当、足せるのは管理者の人のログインだけで、AI・編集担当・制作担当・別の組織の管理者と編集担当は何も書けない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const editor = await login(EMAIL.editor);
  const production = await login(EMAIL.production);
  const outsider = await login(EMAIL.outsider);
  // 別の組織の編集担当（その組織の案件には編集の権限で所属している）
  const otherEditorId = Number((await db.get("INSERT INTO users(email,display_name) VALUES('rt-other-editor@other.invalid','架空の別組織の編集担当') RETURNING id")).id);
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(2,?,'editor')", [otherEditorId]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(2,2,?,'edit')", [otherEditorId]);
  const otherEditor = await login('rt-other-editor@other.invalid');
  const ai = await aiApp(db);
  const projectId = await createProject(db, 'FICT-RT-ROLE');
  const partnerId = await addPartner(db, 'FICT-RT-P3');
  const path = `/expenses/projects/${projectId}/remainder-terms`;
  // 権限だけを見る本文（個人・プールを増やさないので、予算書の無い案件でも超過の判定に当たらない）
  const body = scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 10000}]});
  // この受け口は AI の書き込みの許可の一覧に載っていない（受け口より手前で断る）
  assert.equal(allowedAiWrite('POST', `/api${path}/versions`), null);
  // 編集担当は所属の無い案件は読めない。編集の権限で所属すると読めるが足せない
  assert.deepEqual([(await call(editor, path)).status, (await call(editor, path)).body.error], [403, FORBIDDEN]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const read = await call(editor, path);
  assert.deepEqual([read.status, read.body.canWrite, read.body.current], [200, false, null]);
  assert.equal((await call(editor, `${path}/versions`, {method: 'POST', payload: body})).status, 403);
  // AI（サービストークン）は役割が管理者でも足せない（AI の書き込みの許可の一覧に無く、受け口も人のログインだけを通す）
  assert.equal((await ai(`${path}/versions`, {method: 'POST', payload: body})).status, 403);
  // 制作担当は案件を読む前に同じ 403。別の組織の管理者には、ある案件も無い案件も同じ 403
  for (const id of [projectId, 1, 999999, 'abc']) {
    const refused = await call(production, `/expenses/projects/${id}/remainder-terms`);
    assert.deepEqual([refused.status, refused.body.error], [403, FORBIDDEN]);
  }
  assert.equal((await call(production, `${path}/versions`, {method: 'POST', payload: body})).status, 403);
  for (const target of [path, '/expenses/projects/999999/remainder-terms']) assert.deepEqual([(await call(outsider, target)).status, (await call(outsider, target)).body.error], [403, FORBIDDEN]);
  assert.equal((await call(outsider, `${path}/versions`, {method: 'POST', payload: body})).status, 403);
  // 別の組織の編集担当にも、ある案件も無い案件も同じ 403（読むのも足すのも）
  for (const target of [path, '/expenses/projects/999999/remainder-terms']) assert.deepEqual([(await call(otherEditor, target)).status, (await call(otherEditor, target)).body.error], [403, FORBIDDEN]);
  assert.equal((await call(otherEditor, `${path}/versions`, {method: 'POST', payload: body})).status, 403);
  assert.equal(await count(db, 'remainder_terms_versions', projectId), 0, '断った書き込みは何も残さない');
  // 管理者の人のログインは足せる
  const added = await call(admin, `${path}/versions`, {method: 'POST', payload: body});
  assert.deepEqual([added.status, added.body.versionNo, added.body.contractChecked], [201, 1, false]);
  assert.equal((await call(admin, path)).body.canWrite, true);
  // 型が受託制作でない案件は読むのも足すのも 409
  const acquisition = await createProject(db, 'FICT-RT-ACQ2', {projectType: 'acquisition', earningType: 'acquisition'});
  assert.equal((await call(admin, `/expenses/projects/${acquisition}/remainder-terms`)).status, 409);
  assert.equal((await call(admin, `/expenses/projects/${acquisition}/remainder-terms/versions`, {method: 'POST', payload: body})).status, 409);
});

test('FR-EXP-REMAIN-018 FR-EXP-REMAIN-003 FR-EXP-REMAIN-005 知らない欄・外れた値は何も書かずに 400、古い画面からの版は 409、版を足すと同じ batch で変更の記録が1行残り、金額・割合・名前を残さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  // 個人の行き先を足すので、超過かを判定できる案件（予算書の確定版・確認済みの実費。シナリオ1）
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RT-IN');
  const partnerId = await addPartner(db, 'FICT-RT-P4');
  const path = `/expenses/projects/${projectId}/remainder-terms/versions`;
  const audits = async () => db.all("SELECT action,entity_type,entity_id,detail_json FROM audit_log WHERE org_id=1 AND entity_type IN ('remainder_terms_version','partner_legal_form') ORDER BY id");
  // 知らない欄（版・子の行）は欄の名前と受け付ける欄を返して 400
  const unknown = await call(admin, path, {method: 'POST', payload: {...scenarioTerms(partnerId), rateBps: 800}});
  assert.equal(unknown.status, 400);
  assert.deepEqual(unknown.body.details.errors.map((e) => e.field), ['rateBps']);
  assert.ok(unknown.body.details.errors[0].allowed.includes('destinations'));
  const nested = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {fees: [{partySeq: 1, feeYen: 300000, taxYen: 1}]})});
  assert.deepEqual(nested.body.details.errors.map((e) => e.field), ['fees.0.taxYen']);
  // 行き先の和が 80%（シナリオ6）は、行き先なしの額を示す外れとして 400。受け手を選ばない個人の行も 400
  const short = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000}]})});
  assert.deepEqual([short.status, short.body.details.problems], [400, [{kind: 'destination_share_total', totalBps: 8000}]]);
  const noParty = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', shareBps: 4000}]})});
  assert.deepEqual(noParty.body.details.problems, [{kind: 'destination_party_missing', index: 1}]);
  // 別の組織の取引先・作品・原本を指す本文は 400
  const foreignPartner = await addPartner(db, 'FICT-RT-P5', 2);
  const foreign = await call(admin, path, {method: 'POST', payload: scenarioTerms(foreignPartner)});
  assert.deepEqual([foreign.status, foreign.body.details.errors.map((e) => e.field)], [400, ['parties.1.partnerId', 'parties.2.partnerId']]);
  assert.equal((await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {sourceDocumentId: 999999})})).status, 400);
  // 原本を選ばずに「契約書で確かめた」は 400（モック 20 の外れた操作）
  const checkWithoutDoc = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {contractChecked: true})});
  assert.deepEqual([checkWithoutDoc.status, checkWithoutDoc.body.details.problems], [400, [{kind: 'check_without_document'}]]);
  assert.deepEqual([await count(db, 'remainder_terms_versions', projectId), (await audits()).length], [0, 0], '断った書き込みは何も残さない');
  // 足すと版1。法人か個人かを入れた取引先は、同じ batch で型の行と記録が残る
  const first = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {parties: [{side: 'self', role: 'production_company'},
    {side: 'external', partnerId, role: 'line_producer', legalForm: 'individual'}, {side: 'external', partnerId, role: 'producer'}]})});
  assert.equal(first.status, 201);
  const rows = await audits();
  assert.deepEqual(rows.map((r) => [r.action, r.entity_type, r.entity_id]), [['append', 'partner_legal_form', `${partnerId}:1`], ['append', 'remainder_terms_version', `${projectId}:1`]]);
  assert.deepEqual(JSON.parse(rows[1].detail_json), {projectId, versionNo: 1, partyCount: 3, feeCount: 2, destinationCount: 2});
  assert.doesNotMatch(rows.map((r) => r.detail_json).join(' '), /300000|200000|6000|4000|FICT-RT-P4|架空|individual/, '記録に額・割合・名前・型を残さない');
  // 古い画面（版0を見ていた）からの書き込みは 409 で何も書かない
  const stale = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId)});
  assert.equal(stale.status, 409);
  assert.equal(await count(db, 'remainder_terms_versions', projectId), 1);
  // 読むと、いまの版と受け取り手の法人か個人か（行の無い取引先は unverified）
  const read = await call(admin, `/expenses/projects/${projectId}/remainder-terms`);
  assert.deepEqual(read.body.current.parties.map((p) => [p.side, p.role, p.legalForm]), [['self', 'production_company', null], ['external', 'line_producer', 'individual'], ['external', 'producer', 'individual']]);
  assert.deepEqual(read.body.current.destinations.map((d) => [d.kind, d.partySeq, d.shareBps, d.amountYen]), [['company', null, 6000, null], ['person', 2, 4000, null]]);
  assert.equal(read.body.partners.find((p) => p.code === 'PT-CINEMA').legalForm, 'unverified');
  // 未入力の欄を残したまま次の版を足せる（既定の値で埋めない）
  const second = await call(admin, path, {method: 'POST', payload: {previousVersionNo: 1}});
  assert.equal(second.status, 201);
  const empty = (await call(admin, `/expenses/projects/${projectId}/remainder-terms`)).body.current;
  assert.deepEqual([empty.versionNo, empty.feePlacement, empty.receivingAccount, empty.deficitBearing, empty.parties, empty.destinations], [2, null, null, null, [], []]);
});

test('FR-EXP-REMAIN-028 超過のあいだは、個人とプールの行き先を足す版を断り、前の版と同じ行き先のまま直す版は足せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P6');
  // 実費 1,010万円（超過 60万円。予算書の総合計 950万円）
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RT-OVER', {actual: [5500000, 4600000]});
  const path = `/expenses/projects/${projectId}/remainder-terms/versions`;
  const money = await call(admin, `/expenses/projects/${projectId}/money`);
  assert.deepEqual([money.body.remainder.over, money.body.remainder.yen], [true, -600000]);
  // 足そうとする版の自社の取り分（30万円）を引いた残金で決める（950 − 30 − 1,010 = −90万円）
  const refused = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId)});
  assert.deepEqual([refused.status, refused.body.details.problems, refused.body.details.overage],
    [409, [{kind: 'overage_destination', destinationKind: 'person', change: 'recipient', state: 'over'}], {state: 'over', reason: null, yen: -900000}]);
  const pool = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 8000}, {kind: 'pool', shareBps: 2000}]})});
  assert.deepEqual(pool.body.details.problems, [{kind: 'overage_destination', destinationKind: 'pool', change: 'recipient', state: 'over'}]);
  // 会社の行だけの版は足せ、その版と同じ行き先のまま赤字の負担を入れる版も足せる
  assert.equal((await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 10000}]})})).status, 201);
  assert.equal((await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {previousVersionNo: 1, deficitBearing: 'company_all',
    destinations: [{kind: 'company', shareBps: 10000}]})})).status, 201);
  assert.equal(await count(db, 'remainder_terms_versions', projectId), 2);
});

test('FR-EXP-REMAIN-028 超過のあいだは、行の数のほかに、新しい個人の受け取り手と、個人の割合の増加も断り、減らす版と同じ版は足せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P10');
  const otherId = await addPartner(db, 'FICT-RT-P11');
  // 超過でないうちに（残金 120万円）個人 L 40% の版1 を足す
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RT-OVER2');
  const path = `/expenses/projects/${projectId}/remainder-terms/versions`;
  ok(await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId)}), '版1');
  // 実費が 180万円増えて超過（950 − 30 − 980 = −60万円）
  const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: '2026-10-09', categoryCode: 'F',
    payeeName: '架空の支払先9', incTaxYen: 1980000, exTaxYen: 1800000, taxYen: 180000, entryMethod: 'human'}]}});
  ok(added, '実費の追加');
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.body.lineIds}}), '実費の確認');
  const destinations = (company, person, extra = []) => [{kind: 'company', shareBps: company}, {kind: 'person', partySeq: 2, shareBps: person}, ...extra];
  // 同じ行き先の版は足せる。個人の割合を増やす版・行を増やす版・新しい取引先の個人は断る。個人を減らす版は足せる
  ok(await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {previousVersionNo: 1, destinations: destinations(6000, 4000)})}), '版2 同じ行き先');
  const share = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {previousVersionNo: 2, destinations: destinations(5000, 5000)})});
  assert.deepEqual([share.status, share.body.details.problems], [409, [{kind: 'overage_destination', destinationKind: 'person', change: 'share', state: 'over'}]]);
  const rows = await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {previousVersionNo: 2,
    destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 2000}, {kind: 'person', partySeq: 2, shareBps: 2000}]})});
  assert.deepEqual(rows.body.details.problems, [{kind: 'overage_destination', destinationKind: 'person', change: 'count', state: 'over'}]);
  const swapped = scenarioTerms(partnerId, {previousVersionNo: 2, parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: otherId, role: 'line_producer'},
    {side: 'external', partnerId, role: 'producer'}], destinations: destinations(6000, 4000)});
  assert.deepEqual((await call(admin, path, {method: 'POST', payload: swapped})).body.details.problems,
    [{kind: 'overage_destination', destinationKind: 'person', change: 'recipient', state: 'over'}]);
  ok(await call(admin, path, {method: 'POST', payload: scenarioTerms(partnerId, {previousVersionNo: 2, destinations: destinations(7000, 3000)})}), '版3 個人を減らす');
  assert.equal(await count(db, 'remainder_terms_versions', projectId), 3);
});

test('FR-EXP-REMAIN-028 超過か判定できないあいだ（予算書が無い・税抜が不明の実費がある・自社の取り分が未入力）は、個人とプールを増やす版を断って理由を返し、増やさない版は足せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P12');
  const post = (projectId, payload) => call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload});
  const reasonOf = (result) => [result.status, result.body.details.problems.map((p) => [p.destinationKind, p.state, p.reason]), result.body.details.overage.reason];
  // 予算書が無い案件
  const bare = await createProject(db, 'FICT-RT-UNK1');
  assert.deepEqual(reasonOf(await post(bare, scenarioTerms(partnerId))), [409, [['person', 'unknown', 'no_budget']], 'no_budget']);
  // 自社の取り分が未入力（内か外かが未入力・自社の受け手にフィーの行が無い）。残金が出ていても判定できない
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RT-UNK2');
  assert.deepEqual(reasonOf(await post(projectId, scenarioTerms(partnerId, {feePlacement: null}))), [409, [['person', 'unknown', 'own_share']], 'own_share']);
  assert.deepEqual(reasonOf(await post(projectId, scenarioTerms(partnerId, {fees: [{partySeq: 3, feeYen: 200000}]}))), [409, [['person', 'unknown', 'own_share']], 'own_share']);
  // 税抜が不明の実費の行がある
  ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: '2026-10-09', categoryCode: 'F', payeeName: '架空の支払先10',
    incTaxYen: 110000, entryMethod: 'human'}]}}), '税抜が不明の行');
  const pool = await post(projectId, scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 8000}, {kind: 'pool', shareBps: 2000}]}));
  assert.deepEqual(reasonOf(pool), [409, [['pool', 'unknown', 'tax_unknown']], 'tax_unknown']);
  // 個人・プールを増やさない版は、判定できなくても足せる
  ok(await post(bare, scenarioTerms(partnerId, {destinations: [{kind: 'company', shareBps: 10000}]})), '予算書の無い案件の会社だけの版');
  ok(await post(projectId, scenarioTerms(partnerId, {feePlacement: null, destinations: [{kind: 'company', shareBps: 10000}]})), '会社だけの版');
  assert.deepEqual([await count(db, 'remainder_terms_versions', bare), await count(db, 'remainder_terms_versions', projectId)], [1, 1]);
});

test('FR-EXP-REMAIN-019 FR-EXP-REMAIN-020 FR-EXP-PCOST-055 お金の1枚は、条件の版から決まった自社の取り分を残金から引き、決まらないあいだは未入力として引かない（シナリオ1〜4）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P7');
  const remainderOf = async (projectId) => (await call(admin, `/expenses/projects/${projectId}/money`)).body.remainder;
  const addTerms = (projectId, overrides) => call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: scenarioTerms(partnerId, overrides)});

  // シナリオ2: 条件の版が無い → 自社の取り分は未入力で引かず、残金は引く前の 150万円（0円で埋めない）
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RT-S1');
  const none = await remainderOf(projectId);
  assert.deepEqual([none.yen, none.ownShareDeducted, none.ownShare.state, none.ownShare.yen, none.ownShare.missing], [1500000, false, 'unentered', null, ['terms']]);
  // シナリオ1: 外・自社のフィー 30万円・外へ払うフィー 20万円（実費に入った額として数え、ここでは引かない）→ 残金 120万円（950 − 30 − 800）
  ok(await addTerms(projectId), '条件の版1');
  const one = await remainderOf(projectId);
  assert.deepEqual([one.yen, one.confirmedYen, one.ownShareDeducted, one.ownShare.state, one.ownShare.yen, one.ownShare.unchecked], [1200000, 1200000, true, 'entered', 300000, true]);
  // 内か外かが未入力・自社のフィーの額が未入力なら、項は未入力で引かない
  ok(await addTerms(projectId, {previousVersionNo: 1, feePlacement: null}), '条件の版2');
  assert.deepEqual([(await remainderOf(projectId)).yen, (await remainderOf(projectId)).ownShare.missing], [1500000, ['fee_placement']]);
  ok(await addTerms(projectId, {previousVersionNo: 2, fees: [{partySeq: 1, feeYen: null}]}), '条件の版3');
  assert.deepEqual([(await remainderOf(projectId)).yen, (await remainderOf(projectId)).ownShare.missing], [1500000, ['self_fee']]);
  // シナリオ4 の式: 内・制作委託費 76万円（契約の版の受託費）→ 950 − (30 + 76) − 800 = 44万円
  ok(await addTerms(projectId, {previousVersionNo: 3, feePlacement: 'inside'}), '条件の版4');
  const inside = await remainderOf(projectId);
  assert.deepEqual([inside.yen, inside.ownShare.yen, inside.ownShare.selfFeeYen, inside.ownShare.contractFeeYen], [440000, 1060000, 300000, 760000]);

  // シナリオ3: 契約の版の受託費率が未入力 → 外なら残金 120万円は出る。内なら制作委託費が未入力で項は未入力（引かない）
  const {projectId: unrated} = await seedScenario(db, call, admin, 'FICT-RT-S3', {markupBps: null});
  ok(await addTerms(unrated), '率が未入力の案件の条件');
  assert.equal((await remainderOf(unrated)).yen, 1200000);
  ok(await addTerms(unrated, {previousVersionNo: 1, feePlacement: 'inside'}), '率が未入力の案件の内の条件');
  const unratedInside = await remainderOf(unrated);
  assert.deepEqual([unratedInside.yen, unratedInside.ownShareDeducted, unratedInside.ownShare.missing], [1500000, false, ['contract_rate']]);
  // 率 0%（制作委託費なし）の版は、内でも 0円として数え、未入力と混ぜない
  const zero = await call(admin, `/planning/projects/${unrated}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 1, budgetYen: 9500000, markupBps: 0, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}});
  assert.deepEqual([zero.status, zero.body.feeYen], [201, 0]);
  const zeroInside = await remainderOf(unrated);
  assert.deepEqual([zeroInside.yen, zeroInside.ownShare.state, zeroInside.ownShare.contractFeeYen], [1200000, 'entered', 0]);
});

test('FR-EXP-REMAIN-021 FR-EXP-REMAIN-023 FR-EXP-REMAIN-024 FR-EXP-REMAIN-026 FR-EXP-REMAIN-027 お金の1枚の受け口は、受託制作の案件で行き先ごとの額と会社に残る額を読むたびに出して何も書かず、受託制作でない案件には出さない（シナリオ1・8・9・10）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const partnerId = await addPartner(db, 'FICT-RT-P8');
  const money = async (projectId) => (await call(admin, `/expenses/projects/${projectId}/money`)).body;
  const addTerms = (projectId, overrides) => call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: scenarioTerms(partnerId, overrides)});
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RT-A1');

  // シナリオ2: 条件の版が無いあいだは、行き先の額も会社に残る額も出さない（0円で埋めない）。鎖の「行き先」は止まっている段
  const none = await money(projectId);
  assert.deepEqual([none.project.contractProduction, none.amounts.state, none.amounts.missing, none.amounts.destinations, none.amounts.keep.yen],
    [true, 'unavailable', ['own_share'], [], null]);
  assert.deepEqual([none.chain.find((s) => s.key === 'alloc').state, none.now], ['stop', 'alloc']);

  // シナリオ1: 会社 72万円・個人 L 48万円、会社に残る額は純額 178万円で総額と差0円。受け取り手の名前と源泉の札が付く
  ok(await addTerms(projectId), '条件の版1');
  const before = await writeMark(db);
  const one = await money(projectId);
  assert.deepEqual(await writeMark(db), before, '読むだけで何も書かない（額を保存しない）');
  assert.deepEqual(one.amounts.destinations.map((d) => [d.kind, d.yen, d.partnerName, d.role, d.withholding]),
    [['company', 720000, null, null, null], ['person', 480000, 'FICT-RT-P8（架空）', 'line_producer', 'pending']]);
  assert.deepEqual([one.amounts.leftYen, one.amounts.keep.yen, one.amounts.keep.grossYen, one.amounts.unchecked], [0, 1780000, 1780000, true]);
  assert.deepEqual([one.chain.find((s) => s.key === 'alloc').state, one.now], ['todo', 'alloc']);

  // シナリオ9: プール 20% は会社に残る額に入らない（76 ＋ 30 ＋ 60 ＝ 166万円）。送り先の作品の名前は、管理者には財務の権限の一覧（組織の全案件）から出る
  ok(await addTerms(projectId, {previousVersionNo: 1, destinations: [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000},
    {kind: 'pool', shareBps: 2000, poolTarget: 'work', poolWorkId: workId}]}), '条件の版2');
  const pool = await money(projectId);
  assert.deepEqual([pool.amounts.destinations.map((d) => d.yen), pool.amounts.keep.yen, pool.amounts.destinations[2].poolWorkId, pool.poolWorks],
    [[600000, 360000, 240000], 1660000, workId, [{id: workId, title: 'FICT-RT-A1-W1（架空）'}]]);

  // シナリオ8: 額の行 72万円・48万円のまま実費を10万円足すと「10万円 多く割り振った」。行の額は直さず、会社に残る額は出さない
  ok(await addTerms(projectId, {previousVersionNo: 2, destinations: [{kind: 'company', amountYen: 720000}, {kind: 'person', partySeq: 2, amountYen: 480000}]}), '条件の版3');
  const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: '2026-10-05', categoryCode: 'F',
    payeeName: '架空の支払先3', incTaxYen: 110000, exTaxYen: 100000, taxYen: 10000, entryMethod: 'human'}]}});
  ok(added, '実費3');
  const more = await money(projectId);
  assert.deepEqual([more.remainder.yen, more.amounts.destinations.map((d) => d.yen), more.amounts.leftYen, more.amounts.keep.state, more.amounts.prospective],
    [1100000, [720000, 480000], -100000, 'unentered', true]);
  assert.equal(more.chain.find((s) => s.key === 'alloc').state, 'stop');

  // シナリオ10: 実費が予算書を超えると分けない。赤字の負担が未入力なら負担も出さず、制作会社が全部負うなら会社の負担＝超過の額
  ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: '2026-10-06', categoryCode: 'F',
    payeeName: '架空の支払先4', incTaxYen: 2200000, exTaxYen: 2000000, taxYen: 200000, entryMethod: 'human'}]}}), '実費4');
  const over = await money(projectId);
  assert.deepEqual([over.remainder.yen, over.amounts.state, over.amounts.destinations.map((d) => d.yen), over.amounts.deficit.state, over.amounts.deficit.rows],
    [-900000, 'over', [null, null], 'unentered', []]);
  ok(await addTerms(projectId, {previousVersionNo: 3, deficitBearing: 'company_all', destinations: [{kind: 'company', amountYen: 720000}, {kind: 'person', partySeq: 2, amountYen: 480000}]}), '条件の版4');
  const borne = (await money(projectId)).amounts;
  assert.deepEqual([borne.deficit.rows.map((r) => [r.bearer, r.yen]), borne.keep.yen, borne.keep.grossYen], [[['company', 900000]], 160000, 160000]);

  // 受託制作でない案件（PRJ-DEMO）の1枚は、取り分の額を出さず、鎖の「行き先」は未着手のまま
  const plain = await money(1);
  assert.deepEqual([plain.project.contractProduction, plain.amounts, plain.chain.find((s) => s.key === 'alloc').state], [false, null, 'not_built']);
});
