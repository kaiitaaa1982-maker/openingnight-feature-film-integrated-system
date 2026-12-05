// 締め（実費の確定の記録。移行 20261130T2211）を、DB の制約・受け口・お金の1枚で確かめる。期待値は要件 docs/requirements/expenses/remainder-share.md
// （FR-EXP-REMAIN-005・018・030〜034・038・045・046）の受け入れシナリオ1・13・14（数字は架空）と、計画の手順9 の受け入れ基準から持ってくる。
// ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPeerConnection, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {dbErrorKind, isGuardViolation} from '../src/data-platform/db-errors.mjs';
import * as planning from '../src/planning/planning-store.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {actualLinesUnchangedGuard, readCloseMark} from '../src/expenses/expenses-store.mjs';
import {identityForUser} from '../src/session-org.mjs';
import {allowedAiWrite} from '../src/auth/ai-allowlist-model.mjs';

const ADMIN = 1;
const EMAIL = {admin: 'admin@openingnight.invalid', editor: 'editor@openingnight.invalid', production: 'production@openingnight.invalid', outsider: 'outsider@other.invalid'};
const FORBIDDEN = 'この案件の締めへの権限がありません';
const rejects = (promise, kind, message) => assert.rejects(promise, (error) => {
  assert.equal(dbErrorKind(error), kind, error.message);
  if (message) assert.match(error.message, message);
  return true;
});

const createProject = (db, code, overrides = {}) => planning.createProject(db, 1, {
  code, title: `${code}（架空）`, projectType: 'contract_production', earningType: 'contract_work', baseAmountYen: null, revenueRateBps: null,
  counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null, ...overrides,
}, {createdBy: ADMIN});
const addPartner = async (db, code) => Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(1,?,?) RETURNING id', [code, `${code}（架空）`])).id);
const addWork = async (db, projectId, code) => Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, code, `${code}（架空）`])).id);
const addContract = async (db, code) => (await registerSourceDocument(db, {orgId: 1, userId: ADMIN, kind: 'contract', fileName: `${code}-架空の契約書.pdf`,
  mediaType: 'application/pdf', receivedOn: '2026-10-01', bytes: new TextEncoder().encode(`架空の契約書 ${code}`)})).id;
const count = async (db, table, projectId) => Number((await db.get(`SELECT count(*) AS n FROM ${table} WHERE org_id=1 AND project_id=?`, [projectId])).n);
const rows = (db, table, projectId) => db.all(`SELECT * FROM ${table} WHERE org_id=1 AND project_id=? ORDER BY 1,2,3`, [projectId]);

// appDb は受け口に渡す DB（試験で、読んだあとと書く前の間に別の書き込みを差し込むときだけ包む）
async function appWithLogin(db, appDb = db) {
  const app = createApp({db: appDb, mode: 'local'});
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

// AI（サービストークン）の呼び出し。本番の Worker が付ける印（via・auth_kind）を、認証の差し替えで同じ形に作る（test/remainder-terms.test.mjs と同じ）。役割は管理者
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
const human = (spentOn, categoryCode, payeeName, exTaxYen) => ({spentOn, categoryCode, payeeName, incTaxYen: exTaxYen + exTaxYen / 10, exTaxYen, taxYen: exTaxYen / 10,
  entryMethod: 'human'});

// 受け入れシナリオ1 の架空の案件 X: 予算書の確定版の総合計 950万円（直接 900万円・予備費 50万円）、受託制作の契約の版は総製作費 950万円・率 8%（受託費 76万円）、
// 実費は確認済みで 800万円。条件の版1（外・自社のフィー 30万円・個人P 20万円・会社 60%・個人L 40%・赤字は制作会社が全部負う）を契約書の原本つきで確かめた
async function seedScenario(db, call, admin, code, {checked = true, terms = {}, actual = [5500000, 2500000]} = {}) {
  const projectId = await createProject(db, code);
  const workId = await addWork(db, projectId, `${code}-W1`);
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 0, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}}), `${code} 契約の版`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版', managementFeeYen: 0, contingencyYen: 500000,
    lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]}}), `${code} 予算書`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), `${code} 確定`);
  const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: actual.map((yen, i) =>
    human(`2026-10-0${i + 1}`, i ? 'F' : 'B', `架空の支払先${i + 1}`, yen))}});
  ok(added, `${code} 実費`);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.body.lineIds}}), `${code} 確認`);
  const lp = await addPartner(db, `${code}-L`);
  const pr = await addPartner(db, `${code}-P`);
  const documentId = await addContract(db, code);
  const body = termsBody({lp, pr, documentId, checked, ...terms});
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: body}), `${code} 条件の版`);
  return {projectId, workId, lp, pr, documentId};
}

const termsBody = ({lp, pr, documentId, checked = true, previousVersionNo = 0, ...overrides}) => ({
  previousVersionNo, sourceDocumentId: documentId, contractChecked: checked, feePlacement: 'outside', receivingAccount: 'company_account', deficitBearing: 'company_all',
  parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp, role: 'line_producer', legalForm: 'individual'},
    {side: 'external', partnerId: pr, role: 'producer', legalForm: 'individual'}],
  fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
  destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}],
  ...overrides,
});

const money = async (call, cookie, projectId) => {
  const read = await call(cookie, `/expenses/projects/${projectId}/money`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  return read.body;
};
// 画面と同じ本文: お金の1枚の close.expect と最新の締めの番号を送り返す
const closeBody = (view, extra = {}) => ({previousClosingNo: view.close.latestNo, ...view.close.expect, ...extra});
const close = async (call, cookie, projectId, extra = {}) => call(cookie, `/expenses/projects/${projectId}/remainder-closings`,
  {method: 'POST', payload: closeBody(await money(call, cookie, projectId), extra)});
const kinds = (result) => (result.body?.details?.problems ?? []).map((p) => p.kind);

test('FR-EXP-REMAIN-030 FR-EXP-REMAIN-018 シナリオ1を締めると、締めた人・日時・予算書と条件と契約の版の番号・予算・自社の取り分・実費・残金・行き先ごとの額・会社に残る額が1つの記録に残り、お金の1枚は締めた枠になる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp} = await seedScenario(db, call, admin, 'FICT-RC-1');
  const before = await money(call, admin, projectId);
  assert.deepEqual([before.canClose, before.close.state, before.close.problems, before.close.latestNo], [true, 'none', [], 0]);
  assert.deepEqual(before.close.expect, {budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, remainderYen: 1200000, companyKeepYen: 1780000});
  const closed = await close(call, admin, projectId);
  assert.deepEqual([closed.status, closed.body.closingNo, closed.body.termsVersionNo, closed.body.termsAdded], [201, 1, 1, false]);
  const [header] = await rows(db, 'remainder_closings', projectId);
  assert.deepEqual([header.closing_no, header.budget_version_no, header.terms_version_no, header.contract_version_no, header.fee_placement].map(String), ['1', '1', '1', '1', 'outside']);
  assert.deepEqual([header.budget_ex_tax_yen, header.commission_yen, header.self_fee_yen, header.own_share_yen, header.actual_ex_tax_yen, header.actual_line_count,
    header.remainder_yen, header.company_part_yen, header.company_keep_yen, header.line_count, header.closed_by].map(Number),
  [9500000, 760000, 300000, 300000, 8000000, 2, 1200000, 720000, 1780000, 2, ADMIN]);
  assert.match(header.closed_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  const lines = await rows(db, 'remainder_closing_lines', projectId);
  assert.deepEqual(lines.map((l) => [l.kind, Number(l.yen), l.partner_id === null ? null : Number(l.partner_id), l.legal_form, l.share_bps === null ? null : Number(l.share_bps)]),
    [['company', 720000, null, null, 6000], ['person', 480000, lp, 'individual', 4000]]);
  // 変更の記録は同じ batch で1行。案件の ID・番号・版の番号・行の数だけで、金額を残さない（FR-EXP-REMAIN-018）
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='remainder_closing' AND entity_id=?", [`${projectId}:1`]);
  assert.equal(audit.length, 1);
  assert.deepEqual(JSON.parse(audit[0].detail_json), {projectId, closingNo: 1, budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, lineCount: 2});
  assert.doesNotMatch(audit[0].detail_json, /1200000|720000|480000|1780000/);
  // お金の1枚: いまの材料と最新の締めが同じなので締めた枠。鎖の「行き先」は済み
  const after = await money(call, admin, projectId);
  assert.deepEqual([after.close.state, after.close.latestNo, after.close.count, after.close.latest.companyKeepYen, after.close.latest.lines.map((l) => l.yen)],
    ['closed', 1, 1, 1780000, [720000, 480000]]);
  assert.equal(after.chain.find((s) => s.key === 'alloc').state, 'done');
  // 同じ材料でもう一度決めても、同じ記録は足さない
  const again = await close(call, admin, projectId);
  assert.deepEqual([again.status, kinds(again)], [409, ['unchanged']]);
  assert.equal(await count(db, 'remainder_closings', projectId), 1);
});

test('FR-EXP-REMAIN-032 FR-EXP-REMAIN-045 締めの記録と行は、アプリを通さない書き込みでも書き換え・削除・番号の飛ばし・最新でない版を指す記録・和の合わない行を DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RC-DB');
  ok(await close(call, admin, projectId), '締め1');
  const snapshot = [await rows(db, 'remainder_closings', projectId), await rows(db, 'remainder_closing_lines', projectId)];
  for (const table of ['remainder_closings', 'remainder_closing_lines']) {
    await rejects(db.run(`UPDATE ${table} SET closing_no=closing_no WHERE org_id=1 AND project_id=?`, [projectId]), 'raise', /append-only/);
    await rejects(db.run(`DELETE FROM ${table} WHERE org_id=1 AND project_id=?`, [projectId]), 'raise', /append-only/);
  }
  assert.deepEqual([await rows(db, 'remainder_closings', projectId), await rows(db, 'remainder_closing_lines', projectId)], snapshot, '記録は変わらない');
  // 記録を直に足す（シナリオ1 の額。番号・版の番号は上書きで変える）
  const insert = (o = {}) => db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,
      budget_ex_tax_yen,commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,?,?,?,?,'outside',9500000,760000,300000,300000,8000000,2,?,?,?,2,1)`,
  [projectId, o.no ?? 2, o.budget ?? 1, o.terms ?? 1, o.contract ?? 1, o.remainder ?? 1200000, o.part ?? 720000, o.keep ?? 1780000]);
  await rejects(insert({no: 3}), 'raise', /stale remainder closing/);
  await rejects(insert({no: 1}), 'raise', /stale remainder closing/);
  await rejects(insert({terms: 2}), 'raise', /stale remainder closing/);
  await rejects(insert({contract: 2}), 'raise', /stale remainder closing/);
  await rejects(insert({budget: 2}), 'raise', /stale remainder closing/);
  // 式の恒等: 残金＝予算−取り分−実費、会社に残る＝委託費＋自社のフィー＋会社の分
  await rejects(insert({remainder: 1200001}), 'check');
  await rejects(insert({keep: 1780001}), 'check');
  // 予算書の確定を取り消すと、確定していない版を指す締めは断る
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'void', versionNo: 1, reason: '架空の取消'}}), '確定の取消');
  await rejects(insert(), 'raise', /stale remainder closing/);
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空の確定'}}), '確定し直す');
  await insert();
  const line = (seq, kind, yen, partnerId = null) => db.run(`INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,partner_id,yen)
    VALUES(1,?,2,?,?,?,?)`, [projectId, seq, kind, partnerId, yen]);
  await rejects(line(2, 'company', 720000), 'raise', /out of order/);
  await rejects(line(1, 'client', 720000), 'raise', /kind does not fit/);
  await line(1, 'company', 720000);
  const partner = await addPartner(db, 'FICT-RC-DB-X');
  // 最後の行で、全部の行の和が残金と、会社の行の和が会社の分と合わなければ断る
  await rejects(line(2, 'person', 480001, partner), 'raise', /must total the remainder/);
  await rejects(line(2, 'company', 480000), 'raise', /must total the remainder/);
  await line(2, 'person', 480000, partner);
  await rejects(line(3, 'company', 0), 'raise', /beyond the count/);
  // 型が受託制作でない案件には締めを足せない
  const acquisition = await createProject(db, 'FICT-RC-ACQ', {projectType: 'acquisition', earningType: 'acquisition'});
  await rejects(db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
      commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,1,1,1,1,'outside',0,0,0,0,0,0,0,0,0,0,1)`, [acquisition]), 'raise', /needs a contract production project/);
  // プールの行は持ち方と送り先を必ず持つ（締め3: 残金 120万円をプール1行へ。会社の分 0円）
  await db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
      commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,3,1,1,1,'outside',9500000,760000,300000,300000,8000000,2,1200000,0,1060000,1,1)`, [projectId]);
  const pool = (holding) => db.run(`INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,pool_holding,pool_target,yen)
    VALUES(1,?,3,1,'pool',?,'undecided',1200000)`, [projectId, holding]);
  await rejects(pool(null), 'check');
  await pool('carry_over');
});

test('FR-EXP-REMAIN-031 未確認の実費・税抜が不明の行・条件の版が未確認のあいだは何も書かずに断り、直すと締められる（どれも両側）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, workId, lp, pr, documentId} = await seedScenario(db, call, admin, 'FICT-RC-GATE', {checked: false});
  // (5) 条件の版が未確認（口述で入れた版）
  let refused = await close(call, admin, projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['unchecked']]);
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: termsBody({lp, pr, documentId, previousVersionNo: 1})}), '確かめた版');
  // (2) 実費に未確認の行（10万円）・(3) 税抜が不明の行（税込 11万円）
  const unconfirmed = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-05', 'F', '架空の追加', 100000)]}});
  ok(unconfirmed, '未確認の行');
  refused = await close(call, admin, projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['unconfirmed']]);
  assert.equal(refused.body.details.problems[0].count, 1);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: unconfirmed.body.lineIds}}), '確認');
  const unknown = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [{spentOn: '2026-10-06', categoryCode: 'F',
    payeeName: '架空の税抜不明', incTaxYen: 110000, exTaxYen: null, taxYen: null, entryMethod: 'human'}]}});
  ok(unknown, '税抜が不明の行');
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: unknown.body.lineIds}}), '確認');
  refused = await close(call, admin, projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['tax_unknown']]);
  assert.equal(await count(db, 'remainder_closings', projectId), 0, '断った締めは何も残さない');
  // 税抜を入れた行に置き換える（取消と置き換え）と締められる。残金は 950 − 30 − 820 = 100万円
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/${unknown.body.lineIds[0]}/void`, {method: 'POST',
    payload: {reason: '税抜を入れる', replacement: human('2026-10-06', 'F', '架空の税抜不明', 100000)}}), '置き換え');
  const view = await money(call, admin, projectId);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: view.stops.find((s) => s.kind === 'unconfirmed').lines.map((l) => l.id)}}), '置き換えの確認');
  const closed = await close(call, admin, projectId);
  assert.equal(closed.status, 201, JSON.stringify(closed.body));
  const [header] = await rows(db, 'remainder_closings', projectId);
  assert.deepEqual([header.terms_version_no, header.actual_ex_tax_yen, header.actual_line_count, header.remainder_yen, header.company_keep_yen].map(Number), [2, 8200000, 4, 1000000, 1660000]);
});

test('FR-EXP-REMAIN-031 FR-EXP-REMAIN-007 FR-EXP-REMAIN-024 超過で赤字の負担が未入力・行き先の和が合わない・制作管理費と制作委託費が違う・個人の法人か個人かが未確認・プールの持ち方が未入力のあいだは断り、入れると締められる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  // 超過: 条件の版を入れたあとに実費が 1,010万円になった（超過 90万円）。赤字の負担が未入力なら断る
  const over = await seedScenario(db, call, admin, 'FICT-RC-OVER', {terms: {deficitBearing: null}});
  const more = await call(admin, `/expenses/works/${over.workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-09', 'F', '架空の追加の機材', 2100000)]}});
  ok(more, '超過の実費');
  ok(await call(admin, `/expenses/works/${over.workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: more.body.lineIds}}), '確認');
  let refused = await close(call, admin, over.projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['deficit']]);
  ok(await call(admin, `/expenses/projects/${over.projectId}/remainder-terms/versions`, {method: 'POST',
    payload: termsBody({lp: over.lp, pr: over.pr, documentId: over.documentId, previousVersionNo: 1})}), '負担を入れた版');
  const closed = await close(call, admin, over.projectId);
  assert.equal(closed.status, 201, JSON.stringify(closed.body));
  const [header] = await rows(db, 'remainder_closings', over.projectId);
  // 残金 −90万円、会社の負担 90万円、会社に残る額 76 + 30 − 90 = 16万円
  assert.deepEqual([header.remainder_yen, header.company_part_yen, header.company_keep_yen].map(Number), [-900000, -900000, 160000]);
  assert.deepEqual((await rows(db, 'remainder_closing_lines', over.projectId)).map((l) => [l.kind, Number(l.yen)]), [['company', 900000]]);
  // 行き先の額の行の和が残金と合わない（額 70万円・個人 40%＝48万円。残り 2万円）。法人か個人かが未確認の個人・持ち方が未入力のプール
  const mixed = await seedScenario(db, call, admin, 'FICT-RC-MIX');
  const lp2 = await addPartner(db, 'FICT-RC-MIX-U');
  const unverified = termsBody({lp: lp2, pr: mixed.pr, documentId: mixed.documentId, previousVersionNo: 1,
    parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp2, role: 'line_producer'}], fees: [{partySeq: 1, feeYen: 300000}],
    destinations: [{kind: 'company', amountYen: 700000}, {kind: 'person', partySeq: 2, shareBps: 4000}, {kind: 'pool', amountYen: 20000, poolTarget: 'undecided'}]});
  ok(await call(admin, `/expenses/projects/${mixed.projectId}/remainder-terms/versions`, {method: 'POST', payload: unverified}), '和の合わない版');
  // 残金 950 − 30 − 800 = 120万円。会社 70・個人 48・プール 2 = 120万円で合う。個人は法人か個人かが未確認、プールは持ち方が未入力
  refused = await close(call, admin, mixed.projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['legal_form', 'pool']]);
  const fixed = {...unverified, previousVersionNo: 2, parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp2, role: 'line_producer', legalForm: 'corporation'}],
    destinations: [{kind: 'company', amountYen: 700000}, {kind: 'person', partySeq: 2, shareBps: 4000}, {kind: 'pool', amountYen: 10000, poolTarget: 'undecided', poolHolding: 'keep_in_company'}]};
  ok(await call(admin, `/expenses/projects/${mixed.projectId}/remainder-terms/versions`, {method: 'POST', payload: fixed}), '直した版');
  refused = await close(call, admin, mixed.projectId);
  assert.deepEqual([refused.status, kinds(refused), refused.body.details.problems[0].leftYen], [409, ['allocation'], 10000]);
  ok(await call(admin, `/expenses/projects/${mixed.projectId}/remainder-terms/versions`, {method: 'POST', payload: {...fixed, previousVersionNo: 3,
    destinations: [{kind: 'company', amountYen: 710000}, ...fixed.destinations.slice(1)]}}), '和を合わせた版');
  const mixedClosed = await close(call, admin, mixed.projectId);
  assert.equal(mixedClosed.status, 201, JSON.stringify(mixedClosed.body));
  assert.deepEqual((await rows(db, 'remainder_closing_lines', mixed.projectId)).map((l) => [l.kind, Number(l.yen), l.pool_holding, l.pool_target]),
    [['company', 710000, null, null], ['person', 480000, null, null], ['pool', 10000, 'keep_in_company', 'undecided']]);
  // 内で、予算書の制作管理費（0円）と制作委託費（76万円）が違えば断る（要確認4）
  const inside = await seedScenario(db, call, admin, 'FICT-RC-IN', {terms: {feePlacement: 'inside'}});
  refused = await close(call, admin, inside.projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['management_fee_diff']]);
  assert.equal(await count(db, 'remainder_closings', inside.projectId), 0);
});

test('FR-EXP-REMAIN-033 締めたあとに届いた請求は実費の行として足し、決め直すと次の締めの記録が足され、前の記録は変わらない（シナリオ14）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RC-2ND');
  ok(await close(call, admin, projectId), '締め1');
  const first = [await rows(db, 'remainder_closings', projectId), await rows(db, 'remainder_closing_lines', projectId)];
  // 請求が1件届いた（税抜 10万円）。未確認のあいだは決め直せない
  const invoice = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-11-01', 'F', '架空の請求', 100000)]}});
  ok(invoice, '請求');
  const changed = await money(call, admin, projectId);
  assert.deepEqual([changed.close.state, changed.close.latestNo, changed.close.latest.remainderYen, changed.remainder.yen], ['changed', 1, 1200000, 1100000]);
  assert.notEqual(changed.chain.find((s) => s.key === 'alloc').state, 'done');
  const refused = await close(call, admin, projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['unconfirmed']]);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: invoice.body.lineIds}}), '確認');
  const second = await close(call, admin, projectId);
  assert.deepEqual([second.status, second.body.closingNo], [201, 2]);
  const headers = await rows(db, 'remainder_closings', projectId);
  assert.deepEqual(headers.map((h) => [Number(h.closing_no), Number(h.remainder_yen), Number(h.company_keep_yen)]), [[1, 1200000, 1780000], [2, 1100000, 1720000]]);
  // 前の記録は書き換わらない
  assert.deepEqual([headers.filter((h) => Number(h.closing_no) === 1), (await rows(db, 'remainder_closing_lines', projectId)).filter((l) => Number(l.closing_no) === 1)], first);
  const view = await money(call, admin, projectId);
  assert.deepEqual([view.close.state, view.close.latestNo, view.close.count, view.close.closings.map((c) => c.closingNo)], ['closed', 2, 2, [1, 2]]);
});

test('FR-EXP-REMAIN-005 FR-EXP-REMAIN-046 条件の版を確かめたあとに契約の版が足されると、制作委託費から出した額を未確認にして締めを断り、「決める」で確かめ直した版と締めを同じ batch で足せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp, pr, documentId} = await seedScenario(db, call, admin, 'FICT-RC-NEW', {terms: {feePlacement: 'inside'}});
  // 条件の版は、足した時点の契約の最新の版の番号を持つ
  assert.equal(Number((await db.get('SELECT contract_version_no FROM remainder_terms_versions WHERE org_id=1 AND project_id=? AND version_no=1', [projectId])).contract_version_no), 1);
  const checked = await money(call, admin, projectId);
  assert.deepEqual([checked.amounts.contractStale, checked.amounts.unchecked, checked.remainder.ownShare.unchecked], [false, false, false]);
  // 契約の版2（率 8% のまま総製作費だけ直す）を足すと、確かめた印のある版でも未確認になる
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 1, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-06-01', shareBps: 10000}]}}), '契約の版2');
  const stale = await money(call, admin, projectId);
  assert.deepEqual([stale.amounts.contractStale, stale.amounts.unchecked, stale.remainder.ownShare.unchecked], [true, true, true]);
  const terms = await call(admin, `/expenses/projects/${projectId}/remainder-terms`);
  assert.deepEqual([terms.body.current.contractChecked, terms.body.current.contractVersionNo, terms.body.contractStale], [true, 1, true]);
  // 予算書の制作管理費を 76万円にした版を確定し（要確認4 の差を無くす）、締めは契約の版が新しいので断る
  ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版2', managementFeeYen: 760000, contingencyYen: 500000,
    lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]}}), '予算書2');
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 2, reason: '架空'}}), '確定2');
  let refused = await close(call, admin, projectId);
  assert.deepEqual([refused.status, kinds(refused)], [409, ['contract_newer']]);
  // 確かめた時点の契約の版の番号が最新でない版は、アプリを通さない書き込みでも DB が断る
  await rejects(db.run(`INSERT INTO remainder_terms_versions(org_id,project_id,version_no,contract_check,party_count,fee_count,destination_count,contract_version_no,created_by)
    VALUES(1,?,2,'unchecked',0,0,0,1,1)`, [projectId]), 'raise', /contract version is not the latest/);
  // 「決める」で、印の無い版を一緒に足そうとしても断り、版も締めも書かない（FR-EXP-REMAIN-046）
  const view = await money(call, admin, projectId);
  const draft = termsBody({lp, pr, documentId, previousVersionNo: 1, feePlacement: 'inside', checked: false});
  refused = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view, {terms: draft})});
  assert.deepEqual([refused.status, kinds(refused)], [409, ['unchecked']]);
  assert.deepEqual([await count(db, 'remainder_terms_versions', projectId), await count(db, 'remainder_closings', projectId)], [1, 0]);
  // その場で「契約書で確かめた」を付けて決めると、確かめ直した版（契約の版2）と締めが同じ batch で入る
  const closed = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view, {terms: {...draft, contractChecked: true}})});
  assert.deepEqual([closed.status, closed.body.closingNo, closed.body.termsVersionNo, closed.body.termsAdded], [201, 1, 2, true]);
  const version = await db.get('SELECT contract_check,contract_version_no FROM remainder_terms_versions WHERE org_id=1 AND project_id=? AND version_no=2', [projectId]);
  assert.deepEqual([version.contract_check, Number(version.contract_version_no)], ['checked', 2]);
  const [header] = await rows(db, 'remainder_closings', projectId);
  // 内: 予算 1,026万円 − 取り分 106万円（自社のフィー 30 ＋ 委託費 76）− 実費 800万円 = 120万円
  assert.deepEqual([header.budget_version_no, header.terms_version_no, header.contract_version_no, header.own_share_yen, header.remainder_yen, header.company_keep_yen].map(Number),
    [2, 2, 2, 1060000, 1200000, 1780000]);
});

test('FR-EXP-REMAIN-032 画面が見ていた材料や締めの番号と読み直した材料が違えば何も書かずに 409、知らない欄は 400、読んだあとに実費が足された batch は止めで何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RC-STALE');
  const view = await money(call, admin, projectId);
  const path = `/expenses/projects/${projectId}/remainder-closings`;
  const unknown = await call(admin, path, {method: 'POST', payload: closeBody(view, {lineYens: [1]})});
  assert.deepEqual([unknown.status, unknown.body.details.errors.map((e) => e.field)], [400, ['lineYens']]);
  for (const [extra, field] of [[{remainderYen: 1100000}, 'remainderYen'], [{companyKeepYen: 1}, 'companyKeepYen'], [{termsVersionNo: 2}, 'termsVersionNo'],
    [{contractVersionNo: 2}, 'contractVersionNo'], [{budgetVersionNo: 2}, 'budgetVersionNo'], [{previousClosingNo: 1}, 'previousClosingNo']]) {
    const stale = await call(admin, path, {method: 'POST', payload: closeBody(view, extra)});
    assert.deepEqual([stale.status, stale.body.details.changed], [409, [field]], field);
  }
  assert.equal(await count(db, 'remainder_closings', projectId), 0);
  // 読んだあとに実費の行・取消・確認が足されたら、同じ batch の止めが記録ごと断る（DB の止め。受け口は読み直して 409 にする）
  const marks = {lineCount: 2, voidCount: 0, checkCount: 2};
  const insertClosing = {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(1,1,?,?,?,?)', params: ['append', 'remainder_closing_probe', 'x', '{}']};
  await db.batch([actualLinesUnchangedGuard(1, projectId, marks), insertClosing]);
  for (const changed of [{lineCount: 3}, {voidCount: 1}, {checkCount: 1}]) {
    await assert.rejects(db.batch([actualLinesUnchangedGuard(1, projectId, {...marks, ...changed}), insertClosing]), (error) => isGuardViolation(error));
  }
  assert.equal(Number((await db.get("SELECT count(*) AS n FROM audit_log WHERE org_id=1 AND entity_type='remainder_closing_probe'")).n), 1);
});

test('FR-EXP-REMAIN-034 FR-EXP-REMAIN-038 締めの記録を読めるのは管理者と財務の権限のある編集担当、締められるのは管理者の人のログインだけで、AI・編集担当・制作担当・別の組織の人は何も書けない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const editor = await login(EMAIL.editor);
  const production = await login(EMAIL.production);
  const outsider = await login(EMAIL.outsider);
  const ai = await aiApp(db);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RC-ROLE');
  const path = `/expenses/projects/${projectId}/remainder-closings`;
  const payload = closeBody(await money(call, admin, projectId));
  // この受け口は AI の書き込みの許可の一覧に載っていない（受け口より手前で断る）
  assert.equal(allowedAiWrite('POST', `/api${path}`), null);
  assert.equal((await ai(path, {method: 'POST', payload})).status, 403);
  // 編集担当は所属の無い案件は読めず締められない。編集の権限で所属すると、締めの節を読めるが締められない（押す所も出ない）
  assert.deepEqual([(await call(editor, path, {method: 'POST', payload})).status, (await call(editor, path, {method: 'POST', payload})).body.error], [403, FORBIDDEN]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const read = await money(call, editor, projectId);
  assert.deepEqual([read.canClose, read.close.state, read.close.expect.remainderYen], [false, 'none', 1200000]);
  assert.equal((await call(editor, path, {method: 'POST', payload})).status, 403);
  // 制作担当は案件を読む前に同じ 403。別の組織の管理者には、ある案件も無い案件も同じ 403
  for (const id of [projectId, 999999]) {
    for (const who of [production, outsider]) {
      const refused = await call(who, `/expenses/projects/${id}/remainder-closings`, {method: 'POST', payload});
      assert.deepEqual([refused.status, refused.body.error], [403, FORBIDDEN]);
    }
  }
  assert.equal((await call(production, `/expenses/projects/${projectId}/money`)).status, 403);
  assert.equal(await count(db, 'remainder_closings', projectId), 0, '断った書き込みは何も残さない');
  // 管理者の人のログインは締められ、締めの記録は財務の権限のある編集担当も読める
  ok(await call(admin, path, {method: 'POST', payload}), '締め');
  const after = await money(call, editor, projectId);
  assert.deepEqual([after.close.state, after.close.latest.closingNo, after.close.latest.companyKeepYen], ['closed', 1, 1780000]);
  // 型が受託制作でない案件は 409
  const acquisition = await createProject(db, 'FICT-RC-ACQ2', {projectType: 'acquisition', earningType: 'acquisition'});
  assert.equal((await call(admin, `/expenses/projects/${acquisition}/remainder-closings`, {method: 'POST', payload})).status, 409);
});

// 締めの batch（remainder_closings へ足す文を含む batch）の直前に、別の接続の書き込みを1回だけ差し込む DB の包み（PGlite は1接続なので、
// 読んだあとと書く前の間に commit された書き込みを、この形で再現する）。tamper は締めの batch の文を書き換える（DB の制約の違反を起こす試験）
const interleave = (db, {before = null, tamper = null} = {}) => {
  let done = false;
  return new Proxy(db, {get(target, prop) {
    if (prop === 'batch') {
      return async (statements, ...rest) => {
        if (!done && statements.some((st) => /INSERT INTO remainder_closings\(/.test(st.sql))) {
          done = true;
          if (before) await before();
          if (tamper) statements = tamper(statements);
        }
        return target.batch(statements, ...rest);
      };
    }
    const value = target[prop];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
};
const mark = (db, projectId) => readCloseMark(db, 1, projectId);

test('FR-EXP-REMAIN-032 締めの材料の書き込み（実費の行・取消・確認・条件の版・契約の版・予算書の確定）と締めは、どれも案件の止めの行を1つ進め、止めの行は進める以外の変更と削除を断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  // 新しい案件には 0 の止めの行が入る
  const fresh = await createProject(db, 'FICT-RC-MARK0');
  assert.equal(await mark(db, fresh), 0);
  const {projectId, workId, lp, pr, documentId} = await seedScenario(db, call, admin, 'FICT-RC-MARK');
  const steps = [];
  const step = async (label, run) => { const before = await mark(db, projectId); await run(); steps.push([label, (await mark(db, projectId)) - before]); };
  let lineId;
  await step('実費の行', async () => { lineId = (await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-08', 'F', '架空の追加', 10000)]}})).body.lineIds[0]; });
  await step('確認', async () => ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: [lineId]}}), '確認'));
  await step('取消', async () => ok(await call(admin, `/expenses/works/${workId}/actual-lines/${lineId}/void`, {method: 'POST', payload: {reason: '架空の取消'}}), '取消'));
  await step('条件の版', async () => ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST',
    payload: termsBody({lp, pr, documentId, previousVersionNo: 1})}), '条件の版2'));
  await step('契約の版', async () => ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 1, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}}), '契約の版2'));
  await step('予算書の確定の取消', async () => ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'void', versionNo: 1, reason: '架空'}}), '取消'));
  await step('予算書の確定', async () => ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), '確定'));
  await step('締め（版を一緒に足す）', async () => {
    const view = await money(call, admin, projectId);
    ok(await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view, {terms: termsBody({lp, pr, documentId, previousVersionNo: 2})})}), '締め');
  });
  // 締めは止めの行を1つ、一緒に足した条件の版がもう1つ進める
  assert.deepEqual(steps, [['実費の行', 1], ['確認', 1], ['取消', 1], ['条件の版', 1], ['契約の版', 1], ['予算書の確定の取消', 1], ['予算書の確定', 1], ['締め（版を一緒に足す）', 2]]);
  // 進める以外の変更と削除は断る
  await rejects(db.run('UPDATE remainder_close_marks SET change_count=change_count+2 WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /only steps forward/);
  await rejects(db.run('UPDATE remainder_close_marks SET change_count=0 WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /only steps forward/);
  await rejects(db.run('DELETE FROM remainder_close_marks WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /is kept/);
});

test('FR-EXP-REMAIN-032 締めの受け口が材料を読んだあと、書く前に別の書き込みが commit されたら（ほかの止めに当たらない予算書の確定のやり直しでも）、止めの行の値が合わずに何も書かずに 409', async (t) => {
  const db = await openTestDb({t});
  const seeding = await appWithLogin(db);
  const seedAdmin = await seeding.login(EMAIL.admin);
  const {projectId} = await seedScenario(db, seeding.call, seedAdmin, 'FICT-RC-RACE');
  const versionId = Number((await db.get('SELECT id FROM budget_versions WHERE org_id=1 AND project_id=? AND version_no=1', [projectId])).id);
  // 読んだあとに、予算書の確定を取り消して同じ版を確定し直す（確定の版は同じ・実費も条件も契約も同じなので、ほかの止めには当たらない）
  const refix = async () => {
    for (const action of ['void', 'fix']) {
      const seq = Number((await db.get('SELECT COALESCE(MAX(seq),0)+1 AS n FROM budget_fixes WHERE org_id=1 AND project_id=?', [projectId])).n);
      await db.run('INSERT INTO budget_fixes(org_id,project_id,seq,action,version_id,reason,created_by) VALUES(1,?,?,?,?,?,1)', [projectId, seq, action, versionId, '架空の割り込み']);
    }
  };
  const {login, call} = await appWithLogin(db, interleave(db, {before: refix}));
  const admin = await login(EMAIL.admin);
  const before = await mark(db, projectId);
  const view = await money(call, admin, projectId);
  const raced = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view)});
  assert.deepEqual([raced.status, raced.body.details.reason], [409, 'changed']);
  assert.equal(await count(db, 'remainder_closings', projectId), 0, '何も書かない');
  // 割り込んだ2つの確定の行は残り、締めの進めた分は戻る
  assert.equal(await mark(db, projectId), before + 2);
  // 読み直して決めると締められる
  const again = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(await money(call, admin, projectId))});
  assert.equal(again.status, 201, JSON.stringify(again.body));
});

test('FR-EXP-REMAIN-032 FR-EXP-REMAIN-033 行の欠けた締めの記録は「いまの締め」に使わず、次の締めを受け口も DB も断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RC-HOLE');
  ok(await close(call, admin, projectId), '締め1');
  // アプリを通さない書き込みで、行の数が 2 なのに行が1つだけの締め2 を作る（最後の行で和を確かめるので、1行目までは通る）
  await db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
      commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,2,1,1,1,'outside',9500000,760000,300000,300000,8000000,2,1200000,720000,1780000,2,1)`, [projectId]);
  await db.run("INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,yen) VALUES(1,?,2,1,'company',720000)", [projectId]);
  const view = await money(call, admin, projectId);
  // いまの締めは行の揃った締め1（材料も同じなので unchanged も当たる）
  assert.deepEqual([view.close.state, view.close.latest.closingNo, view.close.latestNo, view.close.problems.map((p) => p.kind)], ['changed', 1, 2, ['incomplete_closing', 'unchanged']]);
  assert.deepEqual(view.close.problems[0].closingNos, [2]);
  assert.notEqual(view.chain.find((s) => s.key === 'alloc').state, 'done');
  const refused = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view)});
  assert.deepEqual([refused.status, refused.body.details.problems.map((p) => p.kind)], [409, ['incomplete_closing', 'unchanged']]);
  // DB も、前の締めの行が欠けているあいだは次の締めを断る
  await rejects(db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
      commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,3,1,1,1,'outside',9500000,760000,300000,300000,8000000,2,1200000,720000,1780000,2,1)`, [projectId]), 'raise', /stale remainder closing/);
  assert.equal(await count(db, 'remainder_closings', projectId), 2);
});

test('FR-EXP-REMAIN-005 FR-EXP-REMAIN-032 締めが指す条件の版は「契約書で確かめた」の版で、確かめた契約の版の番号が締めの契約の版と同じでなければ、アプリを通さない書き込みも DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, documentId} = await seedScenario(db, call, admin, 'FICT-RC-CHK', {checked: false});
  const insert = (terms) => db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,
      budget_ex_tax_yen,commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,1,1,?,1,'outside',9500000,760000,300000,300000,8000000,2,1200000,720000,1780000,2,1)`, [projectId, terms]);
  // 未確認の版1
  await rejects(insert(1), 'raise', /needs checked terms/);
  // 確かめた版2 だが、確かめた契約の版の番号を持たない（移行の前の Worker が足した版と同じ形）
  await db.run(`INSERT INTO remainder_terms_versions(org_id,project_id,version_no,source_document_id,contract_check,party_count,fee_count,destination_count,created_by)
    VALUES(1,?,2,?,'checked',0,0,0,1)`, [projectId, documentId]);
  await rejects(insert(2), 'raise', /needs checked terms/);
  // 確かめた版3（契約の版1 まで確かめた）なら通る
  await db.run(`INSERT INTO remainder_terms_versions(org_id,project_id,version_no,source_document_id,contract_check,party_count,fee_count,destination_count,contract_version_no,created_by)
    VALUES(1,?,3,?,'checked',0,0,0,1,1)`, [projectId, documentId]);
  await insert(3);
  assert.equal(await count(db, 'remainder_closings', projectId), 1);
});

test('FR-EXP-REMAIN-030 FR-EXP-REMAIN-027 超過で制作会社が全部負うときの締めは、負の残金・負の会社の分・正の額の会社の行（和＝会社の分の絶対値）で残り、和の合わない行は DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  // 実費 1,010万円（超過 90万円）。条件の版1 の赤字の負担は「制作会社が全部負う」
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RC-OVER2');
  const more = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-09', 'F', '架空の追加の機材', 2100000)]}});
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: more.body.lineIds}}), '確認');
  const view = await money(call, admin, projectId);
  assert.deepEqual([view.amounts.state, view.close.expect.remainderYen, view.close.expect.companyKeepYen], ['over', -900000, 160000]);
  const closed = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view)});
  assert.equal(closed.status, 201, JSON.stringify(closed.body));
  const [header] = await rows(db, 'remainder_closings', projectId);
  const lines = await rows(db, 'remainder_closing_lines', projectId);
  assert.deepEqual([header.remainder_yen, header.company_part_yen, header.company_keep_yen, header.line_count].map(Number), [-900000, -900000, 160000, 1]);
  assert.deepEqual(lines.map((l) => [l.kind, Number(l.yen)]), [['company', 900000]]);
  const companySum = lines.filter((l) => l.kind === 'company').reduce((sum, l) => sum + Number(l.yen), 0);
  assert.equal(companySum, Math.abs(Number(header.company_part_yen)));
  // 会社に残る額 ＝ 委託費 76万円 ＋ 自社のフィー 30万円 ＋ 会社の分 −90万円
  assert.equal(Number(header.company_keep_yen), Number(header.commission_yen) + Number(header.self_fee_yen) + Number(header.company_part_yen));
  // 同じ材料の締め2 を直に足し、会社の行が 1円少ない（和が会社の分の絶対値と合わない）と DB が断る。超過にプールの行は無い
  await db.run(`INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
      commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
    VALUES(1,?,2,1,1,1,'outside',9500000,760000,300000,300000,10100000,3,-900000,-900000,160000,1,1)`, [projectId]);
  await rejects(db.run("INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,yen) VALUES(1,?,2,1,'company',899999)", [projectId]), 'raise', /must total the remainder/);
  await rejects(db.run("INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,pool_holding,pool_target,yen) VALUES(1,?,2,1,'pool','carry_over','undecided',900000)", [projectId]),
    'raise', /kind does not fit/);
  await db.run("INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,yen) VALUES(1,?,2,1,'company',900000)", [projectId]);
});

test('FR-EXP-REMAIN-034 FR-EXP-REMAIN-018 書けない人には受託制作かどうかより先に 403、DB の制約の違反は 500 にせず理由の語つきの 409 で、応答に額を載せない', async (t) => {
  const db = await openTestDb({t});
  // 締めの batch の会社に残る額を1円ずらし、DB の CHECK（会社に残る＝委託費＋フィー＋会社の分）に当てる
  const tamper = (statements) => statements.map((st) => (/INSERT INTO remainder_closings\(/.test(st.sql) ? {...st, params: st.params.map((v, i) => (i === 15 ? v + 1 : v))} : st));
  const {login, call} = await appWithLogin(db, interleave(db, {tamper}));
  const admin = await login(EMAIL.admin);
  const editor = await login(EMAIL.editor);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RC-ERR');
  const refused = await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(await money(call, admin, projectId))});
  assert.deepEqual([refused.status, refused.body.details.reason, refused.body.dbError?.kind], [409, 'check', 'check']);
  assert.doesNotMatch(JSON.stringify(refused.body), /1780001|1780000|1200000|720000/, '応答に額を載せない');
  assert.equal(await count(db, 'remainder_closings', projectId), 0);
  // 財務の権限のある編集担当は、受託制作でない案件にも 403（型を見せない）。管理者には 409
  const acquisition = await createProject(db, 'FICT-RC-ACQ3', {projectType: 'acquisition', earningType: 'acquisition'});
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [acquisition]);
  const payload = {previousClosingNo: 0, budgetVersionNo: 1, termsVersionNo: 0, contractVersionNo: null, remainderYen: null, companyKeepYen: null};
  assert.deepEqual((await call(editor, `/expenses/projects/${acquisition}/remainder-closings`, {method: 'POST', payload})).status, 403);
  assert.deepEqual((await call(admin, `/expenses/projects/${acquisition}/remainder-closings`, {method: 'POST', payload})).status, 409);
});

test('FR-EXP-REMAIN-032 本物の PostgreSQL で、締めの受け口が材料を読んだあとに別の接続が実費の行を足して commit すると、締めの batch は止めの行のロックでその commit を待ってから断り、古い額の締めを残さない', async (t) => {
  const db = await openTestDb({t});
  const peer = await openPeerConnection(db);
  if (!peer) { t.skip('2つの接続が要る（本物の PostgreSQL〈ON_TEST_PG_URL〉で流す。SQLite と PGlite は1接続なので、上の差し込みの試験で確かめる）'); return; }
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-RC-PEER');
  const view = await money(call, admin, projectId);
  const before = await mark(db, projectId);
  // 別の接続が実費の行を足し、commit する前（止めの行を進めるトリガーが行のロックを持っている）
  await peer.query('BEGIN');
  await peer.query(`INSERT INTO production_actual_lines(org_id,project_id,work_id,entry_key,spent_on,category_code,payee_name,inc_tax_yen,ex_tax_yen,tax_yen,entry_method,created_by)
    VALUES(1,$1,$2,'peer-1','2026-11-02','F','架空の同時の請求',110000,100000,10000,'human',1)`, [projectId, workId]);
  // 締めの受け口は、止めの値と材料を読み（別の接続の行はまだ見えない）、締めの batch の最初の文で止めの行のロックを待つ
  const pending = call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: closeBody(view)});
  const waited = async () => (await peer.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rows[0].n;
  let n = 0;
  for (let i = 0; i < 50 && n === 0; i += 1) { await new Promise((resolve) => setTimeout(resolve, 50)); n = await waited(); }
  assert.equal(n, 1, '締めの batch が止めの行のロックを待っている');
  await peer.query('COMMIT');
  const raced = await pending;
  assert.deepEqual([raced.status, raced.body.details.reason], [409, 'changed']);
  assert.equal(await count(db, 'remainder_closings', projectId), 0, '古い額の締めを残さない');
  assert.equal(await mark(db, projectId), before + 1, '別の接続の実費の行だけが止めの行を進めた');
});
