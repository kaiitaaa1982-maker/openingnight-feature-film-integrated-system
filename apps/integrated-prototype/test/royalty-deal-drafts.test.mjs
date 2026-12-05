// ロイヤリティの条件版の下書き（条件書の2回の読みの突き合わせ）と、人の承認・差し戻し（段 B1）を確かめる。
// 期待値は docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-017〜023 と、会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B1 の作り」から。
// 架空のデータだけを使う。ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {ROYALTY_DEAL_MINI_SAMPLE} from '../src/royalty/royalty-deal-guide.mjs';
import {reconcileReads, sourceContentPath, DRAFT_JSON_MAX_BYTES} from '../src/royalty/royalty-term-draft-model.mjs';
import {listDrafts} from '../src/royalty/royalty-term-draft-store.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {insertPlacement} from '../src/preprod/vault-store.mjs';
import {aiWriteRefusal} from '../src/auth/ai-allowlist-model.mjs';

const FIRST = 'claude-opus-5-5';
const SECOND = 'claude-sonnet-5';
// 条件書（架空）: 2025-04 から、窓口手数料20%を引いた額の5%、配信だけ
const deal = (change) => {
  const d = structuredClone(ROYALTY_DEAL_MINI_SAMPLE);
  d.effectiveFrom.value = '2025-04';
  d.terms.channels.value = ['digital'];
  change?.(d);
  return d;
};
// 2回目の読み（架空）: 比べる欄の値は1回目と同じで、権利者の名前の空白だけが違う（同じ中身の写しは独立した読みとみないので、別の読みにする）
const twin = (change) => deal((d) => { d.holder.partyName = '架空　太郎'; change?.(d); });
const reads = (a = deal(), b = twin(), extra = {}) => ({first: {model: FIRST, deal: a}, second: {model: SECOND, deal: b}, ...extra});
// 見本の値ごとの条項とページから作った根拠の条項（FR-SETL-DEAL-006 の作り方を手で当てたもの）
const CLAUSE = '「架空の監督契約書.pdf」第8条1項（4ページ。効く月）／第5条1項（3ページ。計算の方法・基礎・料率）／第5条2項（3ページ。窓口手数料率）／第2条（2ページ。対象の流通）';

async function fixture(t) {
  const db = await openTestDb({t});
  const local = createApp({db, mode: 'local'});
  const login = async (email) => (await local.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})})).headers.get('set-cookie').split(';')[0];
  const send = (target, cookie) => async (path, {method = 'GET', body, raw} = {}) => {
    const response = await target.request(`/api${path}`, {method, headers: {...(cookie ? {cookie} : {}), 'content-type': 'application/json'}, body: raw ?? (body === undefined ? undefined : JSON.stringify(body))});
    const text = await response.text();
    return {status: response.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })()};
  };
  const adminIdentity = async () => identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const workerAs = (marks) => send(createApp({db, mode: 'worker', authenticate: async () => ({...await adminIdentity(), ...marks})}), null);
  const as = {
    admin: send(local, await login('admin@openingnight.invalid')),
    ai: workerAs({via: 'service_token', auth_kind: 'service_token'}),
    bare: workerAs({}),
    access: workerAs({via: 'access', auth_kind: 'person'}),
    login: async (email) => send(local, await login(email)),
  };
  await db.run("INSERT INTO partners(id,org_id,code,name,kind) VALUES(10,1,'PT-RD-DIR','架空 太郎','other')");
  const create = async (overrides = {}) => {
    const r = await as.admin('/royalty/agreements', {method: 'POST', body: {workId: 1, holderPartnerId: 10, category: 'director', agreementCode: 'RD-DIR-1', title: '架空の監督料契約',
      term: {effectiveFrom: '2025-01', calcMethod: 'rate', baseKind: 'gross_sales', rateBps: 1000, clauseReference: '第8条（架空）'},
      schedule: {phases: [{startsMonth: '2025-01', cycleKind: 'monthly'}]}, ...overrides}});
    assert.equal(r.status, 201, r.text);
    return r.json.agreementId;
  };
  const addDraft = async (agreementId, body = reads(), who = 'ai') => {
    const r = await as[who](`/royalty/agreements/${agreementId}/term-drafts`, {method: 'POST', body});
    assert.equal(r.status, 201, r.text);
    return r.json.draft;
  };
  const versions = async (agreementId) => f.db.all('SELECT version_no,effective_from,calc_method,base_kind,rate_bps,window_fee_bps,fixed_amount_yen,advance_yen,min_payment_yen,clause_reference,reason FROM royalty_term_versions WHERE org_id=1 AND agreement_id=? ORDER BY version_no', [agreementId]);
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);
  const f = {db, as, create, addDraft, versions, count};
  return f;
}

// ---- 突き合わせ（純関数） ----

test('FR-SETL-DEAL-018 同じ条件書の2回の読みは、すべての欄が条件版の入力の形（率は bp・額は円・書いていない前払金は0円）で一致し、割れた欄も人が見るものも無い', () => {
  const r = reconcileReads(deal(), deal());
  assert.deepEqual(r.agreed, {
    effectiveFrom: '2025-04', 'terms.calcMethod': 'rate', 'terms.baseKind': 'after_window_fee', 'terms.rate': 500, 'terms.windowFeeRate': 2000,
    'terms.fixedAmount': null, 'terms.advance': 0, 'terms.minPayment': null, 'terms.channels': ['digital'], 'terms.expenseCategories': [], clauseReference: CLAUSE,
  });
  assert.deepEqual([r.split, r.needsPerson, r.pending], [[], {unread: [], unsupported: []}, []]);
});

test('FR-SETL-DEAL-018 違う値・片方だけにある欄・片方だけ読めない欄は割れた欄に2つの読みを残して値を入れず、同じ値の別の書き方（0円と省略・流通の並び・全角の%）は一致とみる', () => {
  const a = deal((d) => {
    d.terms.rate.value = '5%';
    d.terms.minPayment = {value: '100,000円', clause: '第5条1項', page: 3};
    d.terms.advance = {value: '0円', clause: '第5条1項', page: 3};
    d.terms.channels.value = ['digital', 'broadcast'];
    d.terms.windowFeeRate.value = '20％';
  });
  const b = deal((d) => {
    d.terms.rate.value = '5.5%';
    d.terms.channels.value = ['broadcast', 'digital'];
    delete d.terms.windowFeeRate;
    d.unread.push({field: 'terms.windowFeeRate', reason: '窓口手数料が「二割」と書かれ数字にできない（架空）'});
  });
  const r = reconcileReads(a, b);
  assert.deepEqual(r.split.map((s) => [s.field, s.path, s.first.state, s.first.value, s.first.text, s.second.state, s.second.value, s.second.text]), [
    ['terms.rate', '$.terms.rate', 'value', 500, '5%', 'value', 550, '5.5%'],
    ['terms.windowFeeRate', '$.terms.windowFeeRate', 'value', 2000, '20％', 'unread', null, null],
    ['terms.minPayment', '$.terms.minPayment', 'value', 100000, '100,000円', 'absent', null, null],
    // 片方の読みが読めない欄の条項を持たないので、根拠の条項の文字も割れる
    ['clauseReference', null, 'value', r.split[3].first.value, null, 'value', r.split[3].second.value, null],
  ]);
  assert.notEqual(r.split[3].first.value, r.split[3].second.value);
  for (const field of ['terms.rate', 'terms.windowFeeRate', 'terms.minPayment', 'clauseReference']) assert.ok(!Object.hasOwn(r.agreed, field), field);
  assert.deepEqual([r.agreed['terms.advance'], r.agreed['terms.channels']], [0, ['digital', 'broadcast']]);
  assert.deepEqual(r.needsPerson.unread, [{field: 'terms.windowFeeRate', label: '窓口手数料率', path: '$.terms.windowFeeRate', reads: [{read: 'second', reason: '窓口手数料が「二割」と書かれ数字にできない（架空）'}]}]);
  assert.deepEqual(r.pending, ['terms.rate', 'terms.windowFeeRate', 'terms.minPayment', 'clauseReference']);
});

test('FR-SETL-DEAL-018 2回とも読めなかった欄は割れた欄に入れず人が見るに両方の理由を残し、書けない条件は2回の読みの和（同じ条件は1つにまとめる）を残す', () => {
  const unsupported = {clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を7%に上げる（架空）'};
  const withUnread = (reason, extra) => deal((d) => { delete d.terms.rate; d.unread.push({field: 'terms.rate', reason}); d.unsupported.push(...extra); });
  const r = reconcileReads(withUnread('「五分」（架空）', [unsupported]), withUnread('漢数字（架空）', [unsupported, {clause: '第7条', page: 5, summary: '海外の売上は別の率（架空）'}]));
  assert.deepEqual(r.split, []);
  assert.deepEqual(r.needsPerson.unread.map((u) => [u.field, u.reads]), [['terms.rate', [{read: 'first', reason: '「五分」（架空）'}, {read: 'second', reason: '漢数字（架空）'}]]]);
  assert.deepEqual(r.needsPerson.unsupported, [{reads: ['first', 'second'], ...unsupported}, {reads: ['second'], clause: '第7条', page: 5, summary: '海外の売上は別の率（架空）'}]);
  assert.deepEqual(r.pending, ['terms.rate']);
  assert.equal(r.agreed.clauseReference, '「架空の監督契約書.pdf」第8条1項（4ページ。効く月）／第5条1項（3ページ。計算の方法・基礎）／第5条2項（3ページ。窓口手数料率）／第2条（2ページ。対象の流通）');
});

// ---- 下書きを足す ----

test('FR-SETL-DEAL-017 FR-SETL-DEAL-020 AI のサービストークンは2回の読みから下書きを足せ、一致した値・割れた欄・人が見るもの・モデル・経路が残り、条件版は増えない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const second = deal((d) => { d.terms.rate.value = '6%'; });
  const draft = await f.addDraft(id, reads(deal(), second));
  assert.deepEqual([draft.state, draft.agreementId, draft.models, draft.createdVia, draft.pending], ['pending', id, {first: FIRST, second: SECOND}, 'service_token', ['terms.rate']]);
  assert.deepEqual(draft.split.map((s) => [s.field, s.first.value, s.second.value]), [['terms.rate', 500, 600]]);
  assert.ok(!Object.hasOwn(draft.agreed, 'terms.rate'));
  assert.equal(draft.agreed.clauseReference, CLAUSE);
  assert.deepEqual(draft.counts, {agreed: 10, split: 1, unread: 0, unsupported: 0});
  assert.equal((await f.versions(id)).length, 1);
  const audit = await f.db.get("SELECT action,entity_id,detail_json FROM audit_log WHERE entity_type='royalty_term_draft'");
  assert.deepEqual([audit.action, audit.entity_id], ['create', String(draft.id)]);
  const detail = JSON.parse(audit.detail_json);
  assert.deepEqual([detail.split, detail.agreed, detail.via], [1, 10, 'service_token']);
  assert.doesNotMatch(audit.detail_json, /6%|600|架空 太郎/, '監査の記録に条件の値と名前を残さない');
  const one = (await f.as.ai(`/royalty/term-drafts/${draft.id}`)).json;
  assert.deepEqual(one.draft.reads, {first: {model: FIRST, deal: deal()}, second: {model: SECOND, deal: second}});
  assert.deepEqual(one.order, {previousVersionNo: 1, previousEffectiveFrom: '2025-01', reasonRequired: true});
});

test('FR-SETL-DEAL-017 同じモデルの名前（大文字・小文字と前後の空白の違いを含む）の2回の読みは、受け口が 400 で何も書かず、DB のトリガーも断る', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const before = await writeMark(f.db);
  for (const model of [FIRST, ` ${FIRST.toUpperCase()} `]) {
    const r = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: {first: {model: FIRST, deal: deal()}, second: {model, deal: twin()}}});
    assert.equal(r.status, 400, model);
    assert.deepEqual(r.json.details.errors.map((e) => e.field), ['second.model']);
  }
  assert.deepEqual(await writeMark(f.db), before);
  const draft = await f.addDraft(id);
  const row = await f.db.get('SELECT * FROM royalty_term_drafts WHERE org_id=1 AND id=?', [draft.id]);
  await assert.rejects(f.db.run(`INSERT INTO royalty_term_drafts(id,org_id,agreement_id,format,first_model,second_model,first_deal_json,second_deal_json,agreed_json,split_json,needs_person_json,created_by,created_via)
    VALUES(?,1,?,?,?,?,?,?,?,?,?,?,?)`, [draft.id + 1, id, 'royalty-deal/1', 'model-a', ' MODEL-A', row.first_deal_json, row.second_deal_json, row.agreed_json, row.split_json, row.needs_person_json, row.created_by, 'person']),
  (e) => e.dbError?.kind === 'raise' && /royalty term draft reads not independent/.test(e.message));
});

test('FR-SETL-DEAL-017 どちらかの条件書に誤り（読めない率・前の版より前の月・別の種別）があれば 422 で読みごとの problems を返し、何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const before = await writeMark(f.db);
  const cases = [
    [reads(deal(), twin((d) => { d.terms.rate.value = '五パーセント'; })), [], ['$.terms.rate.value']],
    [reads(deal((d) => { d.effectiveFrom.value = '2025-01'; }), twin()), ['$.effectiveFrom.value'], []],
    [reads(deal((d) => { d.holder.category = 'music'; }), twin((d) => { d.holder.category = 'music'; })), ['$.holder.category'], ['$.holder.category']],
  ];
  for (const [body, first, second] of cases) {
    const r = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body});
    assert.equal(r.status, 422, r.text);
    assert.deepEqual([r.json.wrote, r.json.problems.first.map((p) => p.path), r.json.problems.second.map((p) => p.path)], [false, first, second]);
  }
  // 本文の形の誤り（知らない欄・読みが1つだけ・原本が組織に無い）は 400
  for (const body of [{...reads(), extra: 1}, {first: {model: FIRST, deal: deal()}}, reads(deal(), deal(), {sourceDocumentId: 999999})]) {
    assert.equal((await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body})).status, 400, JSON.stringify(Object.keys(body)));
  }
  assert.deepEqual(await writeMark(f.db), before);
});

test('FR-SETL-DEAL-017 下書きの本文は 128KB・条件書は1つ 64KB・判定の本文は 64KB までで、超えたら 413 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  const before = await writeMark(f.db);
  const padded = (bytes) => ({...deal(), pad: 'x'.repeat(bytes)});
  // ちょうど 64KB の条件書は大きさでは断らない（知らない欄 pad の誤りとして 422）。1バイト超えると 413
  const edge = (bytes) => bytes - Buffer.byteLength(JSON.stringify(padded(0)));
  const atLimit = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(padded(edge(64 * 1024)), deal())});
  assert.equal(atLimit.status, 422, atLimit.text);
  const overDeal = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(padded(edge(64 * 1024) + 1), deal())});
  assert.deepEqual([overDeal.status, overDeal.json.error], [413, '条件書は1つ 64KB までです。契約1つの条件だけを書いてください']);
  const overBody = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(padded(edge(64 * 1024)), padded(edge(64 * 1024)))});
  assert.deepEqual([overBody.status, overBody.json.error], [413, '2回の読みの本文は 128KB までです。契約1つの条件書を2つだけ送ってください']);
  const overDecision = await f.as.admin(`/royalty/term-drafts/${draft.id}/return`, {method: 'POST', raw: JSON.stringify({reason: 'x'.repeat(64 * 1024)})});
  assert.deepEqual([overDecision.status, overDecision.json.error], [413, '判定の本文は 64KB までです']);
  assert.deepEqual(await writeMark(f.db), before);
});

test('FR-SETL-DEAL-017 条件書は上限内でも、書けない条件が多く人が見るものが1つの下書きに入る大きさ（96KB）を超えれば、DB に当てずに 413 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  // 2つの読みで別々の書けない条件を150件ずつ（1件 約330バイト）。条件書は1つ 約52KB で 64KB に収まり、2つの和は 96KB を超える
  const many = (prefix) => (d) => { for (let n = 0; n < 150; n += 1) d.unsupported.push({clause: `第${n + 10}条`, page: 5, summary: `${prefix}${n} ${'x'.repeat(280)}`}); };
  const a = deal(many('A'));
  const b = twin(many('B'));
  for (const d of [a, b]) assert.ok(Buffer.byteLength(JSON.stringify(d)) < 64 * 1024 && Buffer.byteLength(JSON.stringify(d)) > DRAFT_JSON_MAX_BYTES / 2);
  const before = await writeMark(f.db);
  const r = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(a, b)});
  assert.deepEqual([r.status, r.json.details?.oversize], [413, ['needsPerson']], r.text);
  assert.match(r.json.error, /書けない条件 300 件・読めない欄 0 件）が多く、1つの下書きに入る大きさ（96KB）を超えます/);
  assert.deepEqual(await writeMark(f.db), before);
  // 片方の読みだけなら入る（同じ条件は1つにまとめるので、同じ書けない条件を2回読んでも増えない）
  const one = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(a, twin(many('A')))});
  assert.deepEqual([one.status, one.json.draft?.counts.unsupported], [201, 150], one.text);
});

test('FR-SETL-DEAL-017 2つの条件書が欄の並びを揃えると同じ JSON なら、モデルの名前が違っても独立した読みではないとして 400 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const before = await writeMark(f.db);
  const reorder = (value) => (Array.isArray(value) ? value.map(reorder) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reorder(value[key])])) : value);
  for (const copy of [deal(), reorder(deal())]) {
    const r = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(deal(), copy)});
    assert.deepEqual([r.status, r.json.details.errors.map((e) => e.field)], [400, ['second.deal']]);
    assert.match(r.json.error, /2つの条件書が同じ中身です/);
  }
  assert.deepEqual(await writeMark(f.db), before);
  // 流通の並びが違うだけなら、中身の写しではないので足せる（値は一致とみる）
  const draft = await f.addDraft(id, reads(deal((d) => { d.terms.channels.value = ['digital', 'broadcast']; }), deal((d) => { d.terms.channels.value = ['broadcast', 'digital']; })));
  assert.deepEqual(draft.split, []);
});

test('FR-SETL-DEAL-017 契約書の原本は、契約の作品の保管庫か契約の企画の原本に結び付いたものだけを受け、組織にあるだけの原本・別の作品の原本は 400 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const add = async (name) => (await registerSourceDocument(f.db, {orgId: 1, userId: 1, kind: 'contract', fileName: name, mediaType: 'application/pdf', receivedOn: '2026-11-27',
    bytes: new TextEncoder().encode(`架空の契約書 ${name}`)})).id;
  const loose = await add('架空の監督契約書（置いていない）.pdf');
  const vault = await add('架空の監督契約書（保管庫）.pdf');
  const planning = await add('架空の監督契約書（企画）.pdf');
  const other = await add('架空の別作品の契約書.pdf');
  await f.db.run("INSERT INTO projects(id,org_id,code,title,status) VALUES(3,1,'PRJ-RD-OTHER','架空の別案件','active')");
  await f.db.run("INSERT INTO works(id,org_id,project_id,code,title) VALUES(3,1,3,'WRK-RD-OTHER','架空の別作品')");
  const placement = {category: 'contract', episode: null, dated_on: null, origin_path: null, shooting_day_id: null, scene_id: null, note: null};
  await insertPlacement(f.db, 1, 1, 1, vault, placement);
  await insertPlacement(f.db, 1, 1, 3, other, placement);
  const projectId = Number((await f.db.get('SELECT project_id FROM works WHERE org_id=1 AND id=1')).project_id);
  await f.db.run("INSERT INTO planning_documents(org_id,project_id,document_id,kind,created_by) VALUES(1,?,?,'material',1)", [projectId, planning]);
  const before = await writeMark(f.db);
  for (const documentId of [loose, other, 999999]) {
    const r = await f.as.ai(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads(deal(), twin(), {sourceDocumentId: documentId})});
    assert.deepEqual([r.status, r.json.error], [400, '契約書の原本は、この契約の作品の保管庫（プリプロ）か、契約の企画の原本に置いたものから選んでください'], String(documentId));
  }
  assert.deepEqual(await writeMark(f.db), before);
  for (const documentId of [vault, planning]) {
    const draft = await f.addDraft(id, reads(deal(), twin(), {sourceDocumentId: documentId}));
    assert.equal(draft.sourceDocumentId, documentId);
  }
});

// ---- 承認・差し戻しは人だけ ----

test('FR-SETL-DEAL-020 承認・差し戻しは、サービストークンと人のログインの印の無い要求を管理者でも 403 にして何も書かず、許可の一覧には下書きを足す受け口だけが載る', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  const before = await writeMark(f.db);
  for (const who of ['ai', 'bare']) {
    for (const [action, body] of [['approve', {reason: '覚書（架空）'}], ['return', {reason: '架空'}]]) {
      const r = await f.as[who](`/royalty/term-drafts/${draft.id}/${action}`, {method: 'POST', body});
      assert.equal(r.status, 403, `${who} ${action}`);
    }
  }
  assert.deepEqual(await writeMark(f.db), before);
  const ai = {via: 'service_token', auth_kind: 'service_token'};
  assert.equal(aiWriteRefusal(ai, 'POST', `/api/royalty/agreements/${id}/term-drafts`, {mode: 'worker'}), null);
  for (const path of [`/api/royalty/term-drafts/${draft.id}/approve`, `/api/royalty/term-drafts/${draft.id}/return`]) assert.notEqual(aiWriteRefusal(ai, 'POST', path, {mode: 'worker'}), null, path);
  // Access の人のログインの印があれば承認できる
  const approved = await f.as.access(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}});
  assert.equal(approved.status, 201, approved.text);
});

// ---- 承認 ----

test('FR-SETL-DEAL-021 人の承認で、2版目は理由が要り、理由があれば一致した値で版が1つ増え、判定の行と監査の記録が同じ書き込みで入り、下書きは承認になる', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  const noReason = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {}});
  assert.deepEqual([noReason.status, noReason.json.details.errors.map((e) => e.field)], [422, ['reason']]);
  assert.equal(await f.count('royalty_term_draft_decisions'), 0);
  const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}});
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.json.state, r.json.versionNo], ['approved', 2]);
  const added = (await f.versions(id)).at(-1);
  assert.deepEqual({...added}, {version_no: 2, effective_from: '2025-04', calc_method: 'rate', base_kind: 'after_window_fee', rate_bps: 500, window_fee_bps: 2000,
    fixed_amount_yen: null, advance_yen: 0, min_payment_yen: null, clause_reference: CLAUSE, reason: '覚書（架空）'});
  const channels = await f.db.all('SELECT channel_group FROM royalty_term_channels WHERE org_id=1 AND term_version_id=?', [r.json.termVersionId]);
  assert.deepEqual(channels.map((row) => row.channel_group), ['digital']);
  const decision = await f.db.get('SELECT decision,term_version_id,reason,filled_json,unsupported_handled FROM royalty_term_draft_decisions WHERE org_id=1 AND draft_id=?', [draft.id]);
  assert.deepEqual([decision.decision, Number(decision.term_version_id), decision.reason, JSON.parse(decision.filled_json), Number(decision.unsupported_handled)], ['approved', r.json.termVersionId, '覚書（架空）', {}, 0]);
  const audits = await f.db.all("SELECT action,entity_type FROM audit_log WHERE entity_type IN ('royalty_term_draft','royalty_term_version') ORDER BY id");
  assert.deepEqual(audits.map((a) => `${a.action} ${a.entity_type}`), ['create royalty_term_draft', 'append royalty_term_version', 'approve royalty_term_draft']);
  const one = (await f.as.admin(`/royalty/term-drafts/${draft.id}`)).json.draft;
  assert.deepEqual([one.state, one.decision.termVersionId], ['approved', r.json.termVersionId]);
  assert.deepEqual((await f.as.admin('/royalty/term-drafts')).json.drafts, [], '一覧の既定は判定待ちだけ');
  assert.deepEqual((await f.as.admin('/royalty/term-drafts?state=approved')).json.drafts.map((d) => d.id), [draft.id]);
});

test('FR-SETL-DEAL-021 割れた欄を埋めないと断り、一致した欄は直させず、埋めた率は同じ読み取りで読んで丸めず、正しく埋めればその値で版になる', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id, reads(deal(), deal((d) => { d.terms.rate.value = '5.5%'; })));
  const approve = (body) => f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', ...body}});
  const before = await writeMark(f.db);
  const missing = await approve({});
  assert.deepEqual([missing.status, missing.json.details.errors.map((e) => e.field)], [422, ['values.terms.rate']]);
  const agreedField = await approve({values: {'terms.rate': '5%', 'terms.windowFeeRate': '25%'}});
  assert.deepEqual([agreedField.status, agreedField.json.details.errors.map((e) => e.field)], [422, ['values.terms.windowFeeRate']]);
  assert.match(agreedField.json.details.errors[0].message, /一致したので、承認では直しません/);
  for (const value of ['5.555%', '0.05', '五%', 5]) {
    const bad = await approve({values: {'terms.rate': value}});
    assert.deepEqual([bad.status, bad.json.details.errors.map((e) => e.field)], [422, ['values.terms.rate']], String(value));
  }
  const unknown = await approve({values: {'terms.rate': '5%'}, extra: true});
  assert.equal(unknown.status, 400);
  assert.deepEqual(await writeMark(f.db), before);
  const ok = await approve({values: {'terms.rate': '5.5％'}});
  assert.equal(ok.status, 201, ok.text);
  assert.equal((await f.versions(id)).at(-1).rate_bps, 550);
  const decision = await f.db.get('SELECT filled_json FROM royalty_term_draft_decisions WHERE org_id=1 AND draft_id=?', [draft.id]);
  assert.deepEqual(JSON.parse(decision.filled_json), {'terms.rate': '5.5％'});
});

test('FR-SETL-DEAL-021 埋めたあとの組み合わせを条件書と同じ決まりで見る（定額の版に料率を残せない・経費を引く基礎は費目が要る）', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const fixed = deal((d) => {
    d.terms = {calcMethod: {value: 'fixed_monthly', clause: '第5条1項', page: 3}, fixedAmount: {value: '100,000円', clause: '第5条1項', page: 3}};
  });
  const draft = await f.addDraft(id, reads(deal(), fixed));
  assert.deepEqual(draft.pending, ['terms.calcMethod', 'terms.baseKind', 'terms.rate', 'terms.windowFeeRate', 'terms.fixedAmount', 'terms.channels', 'clauseReference']);
  const approve = (values) => f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', values}});
  const clause = '「架空の監督契約書.pdf」第5条1項（3ページ）';
  const mixed = await approve({'terms.calcMethod': 'fixed_monthly', 'terms.baseKind': null, 'terms.rate': '5%', 'terms.windowFeeRate': null, 'terms.fixedAmount': '100,000円', 'terms.channels': null, clauseReference: clause});
  assert.deepEqual([mixed.status, mixed.json.details.errors.map((e) => e.field)], [422, ['values.terms.rate']]);
  const expenses = await approve({'terms.calcMethod': 'rate', 'terms.baseKind': 'after_window_fee_and_expenses', 'terms.rate': '5%', 'terms.windowFeeRate': '20%', 'terms.fixedAmount': null, 'terms.channels': ['digital'], clauseReference: clause});
  // 控除する費目は2回とも書いていない（一致した欄）ので、承認では足せない。差し戻しの道を返す
  assert.deepEqual([expenses.status, expenses.json.details.errors.map((e) => [e.field, e.agreed ?? false]), expenses.json.details.mustReturn, expenses.json.details.returnPath],
    [422, [['terms.expenseCategories', true]], true, `/api/royalty/term-drafts/${draft.id}/return`]);
  assert.match(expenses.json.details.errors[0].message, /2回の読みで一致した値なので、承認では直せません。直すには差し戻して/);
  assert.deepEqual([mixed.json.details.mustReturn, mixed.json.details.returnPath], [false, null], '人が埋めた欄の誤りは、その値を直せばよい');
  assert.equal((await f.versions(id)).length, 1);
  const ok = await approve({'terms.calcMethod': 'fixed_monthly', 'terms.baseKind': null, 'terms.rate': null, 'terms.windowFeeRate': null, 'terms.fixedAmount': '100,000円', 'terms.channels': null, clauseReference: clause});
  assert.equal(ok.status, 201, ok.text);
  const added = (await f.versions(id)).at(-1);
  assert.deepEqual([added.calc_method, added.fixed_amount_yen, added.rate_bps, added.clause_reference], ['fixed_monthly', 100000, null, clause]);
});

test('FR-SETL-DEAL-021 書けない条件がある下書きは、版の外で扱うと明示（unsupportedHandled: true）しないと承認できない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const unsupported = deal((d) => { d.unsupported.push({clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を7%に上げる（架空）'}); });
  const draft = await f.addDraft(id, reads(unsupported, deal()));
  assert.deepEqual([draft.pending, draft.counts.unsupported], [[], 1]);
  for (const body of [{reason: '覚書（架空）'}, {reason: '覚書（架空）', unsupportedHandled: false}]) {
    const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body});
    assert.deepEqual([r.status, r.json.details.errors.map((e) => e.field)], [422, ['unsupportedHandled']]);
  }
  assert.equal((await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', unsupportedHandled: 'yes'}})).status, 422);
  const ok = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', unsupportedHandled: true}});
  assert.equal(ok.status, 201, ok.text);
  assert.equal(Number((await f.db.get('SELECT unsupported_handled FROM royalty_term_draft_decisions WHERE org_id=1 AND draft_id=?', [draft.id])).unsupported_handled), 1);
});

test('FR-SETL-DEAL-021 下書きのあとに人が同じ月の版を足していれば、承認の時点で前の版より後の月かを確かめ直して断り、効く月は一致した欄なので差し戻しの道を返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  const appended = await f.as.admin(`/royalty/agreements/${id}/terms`, {method: 'POST', body: {effectiveFrom: '2025-04', calcMethod: 'rate', baseKind: 'gross_sales', rateBps: 800, clauseReference: '覚書（架空）', reason: '覚書（架空）'}});
  assert.equal(appended.status, 201, appended.text);
  const before = await writeMark(f.db);
  const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}});
  assert.deepEqual([r.status, r.json.details.errors.map((e) => [e.field, e.agreed]), r.json.details.mustReturn], [422, [['effectiveFrom', true]], true]);
  assert.match(r.json.details.errors[0].message, /前の版（2025年4月から）より後の月/);
  assert.match(r.json.details.errors[0].message, /効く月（effectiveFrom）は2回の読みで一致した値なので、承認では直せません/);
  assert.match(r.json.error, /差し戻して（returnPath）/);
  // 一致した効く月は本文で埋め直せない
  const refill = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', values: {effectiveFrom: '2025-05'}}});
  assert.deepEqual([refill.status, refill.json.details.errors.map((e) => e.field)], [422, ['values.effectiveFrom']]);
  assert.deepEqual(await writeMark(f.db), before);
  // 示された道で差し戻せる
  const returned = await f.as.admin(r.json.details.returnPath.replace(/^\/api/, ''), {method: 'POST', body: {reason: '効く月が覚書の版と重なる（架空）'}});
  assert.equal(returned.status, 201, returned.text);
});

test('FR-SETL-DEAL-021 計算の方法が2回とも読めず、人が毎月の定額に埋めたとき、2回とも書いた料率が残る誤りは一致した欄なので差し戻しの道を返し、何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const unreadMethod = (d) => { delete d.terms.calcMethod; d.unread.push({field: 'terms.calcMethod', reason: '計算の方法の条が二通りに読める（架空）'}); };
  const draft = await f.addDraft(id, reads(deal(unreadMethod), twin(unreadMethod)));
  assert.deepEqual([draft.pending, draft.split], [['terms.calcMethod'], []]);
  const before = await writeMark(f.db);
  const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', values: {'terms.calcMethod': 'fixed_monthly'}}});
  assert.equal(r.status, 422, r.text);
  assert.deepEqual(r.json.details.errors.map((e) => [e.field, e.agreed]), [
    ['terms.baseKind', true], ['terms.rate', true], ['terms.windowFeeRate', true], ['terms.fixedAmount', true], ['terms.channels', true],
  ]);
  assert.deepEqual([r.json.details.mustReturn, r.json.details.returnPath], [true, `/api/royalty/term-drafts/${draft.id}/return`]);
  for (const error of r.json.details.errors) assert.match(error.message, /承認では直せません。直すには差し戻して/, error.field);
  assert.deepEqual(await writeMark(f.db), before);
  // 料率で埋めれば、一致した値のまま版になる
  const ok = await f.as.admin(`/royalty/term-drafts/${draft.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）', values: {'terms.calcMethod': 'rate'}}});
  assert.equal(ok.status, 201, ok.text);
  assert.deepEqual([(await f.versions(id)).at(-1).calc_method, (await f.versions(id)).at(-1).rate_bps], ['rate', 500]);
});

test('FR-SETL-DEAL-021 FR-SETL-DEAL-022 承認・差し戻しの本文が JSON のオブジェクトでなければ（配列・文字・null・数・空）400 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  const before = await writeMark(f.db);
  for (const action of ['approve', 'return']) {
    for (const raw of ['[]', '"覚書"', 'null', '5', '', '{"reason":']) {
      const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/${action}`, {method: 'POST', raw});
      assert.equal(r.status, 400, `${action} ${raw}`);
    }
  }
  assert.deepEqual(await writeMark(f.db), before);
  assert.equal(await f.count('royalty_term_draft_decisions'), 0);
});

// ---- 差し戻しと判定済み ----

test('FR-SETL-DEAL-022 差し戻しは理由が要り、差し戻した下書きは承認も差し戻しも 409 で断り、承認した下書きも 409', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const draft = await f.addDraft(id);
  for (const body of [{}, {reason: '   '}]) assert.equal((await f.as.admin(`/royalty/term-drafts/${draft.id}/return`, {method: 'POST', body})).status, 422);
  assert.equal((await f.as.admin(`/royalty/term-drafts/${draft.id}/return`, {method: 'POST', body: {reason: '架空', note: 1}})).status, 400);
  const returned = await f.as.admin(`/royalty/term-drafts/${draft.id}/return`, {method: 'POST', body: {reason: '料率の条項を読み違えている（架空）'}});
  assert.deepEqual([returned.status, returned.json.state], [201, 'returned']);
  const row = await f.db.get('SELECT decision,reason,term_version_id FROM royalty_term_draft_decisions WHERE org_id=1 AND draft_id=?', [draft.id]);
  assert.deepEqual([row.decision, row.reason, row.term_version_id], ['returned', '料率の条項を読み違えている（架空）', null]);
  const before = await writeMark(f.db);
  for (const [action, body] of [['approve', {reason: '覚書（架空）'}], ['return', {reason: '架空'}]]) {
    const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/${action}`, {method: 'POST', body});
    assert.deepEqual([r.status, r.json.error], [409, 'この下書きは判定済みです（承認・差し戻しは1回だけ）。直すときは新しい下書きを足してください'], action);
  }
  assert.deepEqual(await writeMark(f.db), before);
  assert.equal((await f.versions(id)).length, 1);
  const second = await f.addDraft(id);
  assert.equal((await f.as.admin(`/royalty/term-drafts/${second.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}})).status, 201);
  assert.equal((await f.as.admin(`/royalty/term-drafts/${second.id}/return`, {method: 'POST', body: {reason: '架空'}})).status, 409);
  assert.deepEqual((await f.as.admin('/royalty/term-drafts?state=returned')).json.drafts.map((d) => d.id), [draft.id]);
  assert.deepEqual((await f.as.admin('/royalty/term-drafts?state=all')).json.drafts.map((d) => [d.id, d.state]), [[second.id, 'approved'], [draft.id, 'returned']]);
  assert.equal((await f.as.admin('/royalty/term-drafts?state=done')).status, 400);
});

// ---- 権限と組織の境界 ----

test('FR-SETL-DEAL-023 下書きは財務の権限のある契約だけ: 制作担当は 403、財務の権限の無い作品の契約は足せず一覧に出ず 403、別の組織の契約と下書きは 404', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  await f.db.run("INSERT INTO projects(id,org_id,code,title,status) VALUES(3,1,'PRJ-RD-SECRET','架空の別案件','active')");
  await f.db.run("INSERT INTO works(id,org_id,project_id,code,title) VALUES(3,1,3,'WRK-RD-SECRET','架空の別作品')");
  const secret = await f.create({workId: 3, agreementCode: 'RD-DIR-SECRET', title: '架空の別作品の監督料'});
  const open = await f.addDraft(id, reads(), 'admin');
  const hidden = await f.addDraft(secret, reads(), 'admin');
  assert.equal(open.createdVia, 'person');
  const production = await f.as.login('production@openingnight.invalid');
  assert.equal((await production('/royalty/term-drafts')).status, 403);
  assert.equal((await production(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads()})).status, 403);
  const editor = await f.as.login('editor@openingnight.invalid');
  assert.deepEqual((await editor('/royalty/term-drafts')).json.drafts.map((d) => d.id), [open.id], '財務の権限の無い作品の下書きは一覧に出ない');
  assert.deepEqual((await f.as.admin('/royalty/term-drafts')).json.drafts.map((d) => d.id), [hidden.id, open.id]);
  assert.deepEqual((await f.as.admin(`/royalty/term-drafts?agreementId=${id}`)).json.drafts.map((d) => d.id), [open.id]);
  // ログインはセッションを書くので、何も書かないことを見る前に済ませる
  const outsider = await f.as.login('outsider@other.invalid');
  const before = await writeMark(f.db);
  assert.deepEqual([(await editor(`/royalty/agreements/${secret}/term-drafts`, {method: 'POST', body: reads()})).status,
    (await editor(`/royalty/term-drafts/${hidden.id}`)).status,
    (await editor(`/royalty/term-drafts/${hidden.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}})).status,
    (await editor(`/royalty/term-drafts/${hidden.id}/return`, {method: 'POST', body: {reason: '架空'}})).status], [403, 403, 403, 403]);
  assert.deepEqual([(await outsider(`/royalty/agreements/${id}/term-drafts`, {method: 'POST', body: reads()})).status,
    (await outsider(`/royalty/term-drafts/${open.id}`)).status,
    (await outsider(`/royalty/term-drafts/${open.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}})).status,
    (await outsider(`/royalty/term-drafts/${open.id}/return`, {method: 'POST', body: {reason: '架空'}})).status], [404, 404, 404, 404]);
  assert.deepEqual((await outsider('/royalty/term-drafts?state=all')).json.drafts, []);
  assert.deepEqual(await writeMark(f.db), before);
  // 財務の権限のある編集担当は、人のログインなので承認できる
  assert.equal((await editor(`/royalty/term-drafts/${open.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}})).status, 201);
});

test('FR-SETL-DEAL-023 一覧は DB で状態・契約・見てよい作品に絞ってから新しい順に上限の件数で切り、超えたら more を返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const other = await f.create({agreementCode: 'RD-DIR-2', title: '架空の別の監督料契約'});
  const a = await f.addDraft(id);
  const b = await f.addDraft(other);
  const c = await f.addDraft(id);
  await f.as.admin(`/royalty/term-drafts/${c.id}/return`, {method: 'POST', body: {reason: '架空'}});
  const read = (options) => listDrafts(f.db, 1, {workIds: new Set([1]), ...options});
  assert.deepEqual((await read({state: 'pending', limit: 1})).rows.map((r) => Number(r.id)), [b.id]);
  assert.equal((await read({state: 'pending', limit: 1})).more, true);
  assert.deepEqual([(await read({state: 'pending', limit: 2})).rows.map((r) => Number(r.id)), (await read({state: 'pending', limit: 2})).more], [[b.id, a.id], false]);
  assert.deepEqual((await read({state: 'all', agreementId: id})).rows.map((r) => Number(r.id)), [c.id, a.id]);
  assert.deepEqual((await read({state: 'returned'})).rows.map((r) => Number(r.id)), [c.id]);
  assert.deepEqual((await listDrafts(f.db, 1, {workIds: new Set([3]), state: 'all'})).rows, [], '見てよい作品の外は上限の件数を使わない');
  assert.deepEqual((await listDrafts(f.db, 2, {workIds: new Set([1]), state: 'all'})).rows, [], '別の組織の行は出ない');
  const listed = (await f.as.admin('/royalty/term-drafts')).json;
  assert.deepEqual([listed.limit, listed.more, listed.drafts.map((d) => d.id)], [200, false, [b.id, a.id]]);
});

// ---- 表の決まり ----

test('FR-SETL-DEAL-019 下書きと判定の表は追記だけ（直す・消すはトリガーが断る）で、1つの下書きに判定は1つ、承認の版は下書きと同じ契約の版だけ', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const other = await f.create({agreementCode: 'RD-DIR-2', title: '架空の別の監督料契約'});
  const draft = await f.addDraft(id);
  const userId = Number((await f.db.get('SELECT created_by FROM royalty_term_drafts WHERE org_id=1 AND id=?', [draft.id])).created_by);
  const raise = (pattern) => (e) => e.dbError?.kind === 'raise' && pattern.test(e.message);
  await assert.rejects(f.db.run("UPDATE royalty_term_drafts SET split_json='[]' WHERE org_id=1 AND id=?", [draft.id]), raise(/royalty term draft immutable/));
  await assert.rejects(f.db.run('DELETE FROM royalty_term_drafts WHERE org_id=1 AND id=?', [draft.id]), raise(/royalty term draft immutable/));
  const otherVersion = Number((await f.db.get('SELECT id FROM royalty_term_versions WHERE org_id=1 AND agreement_id=?', [other])).id);
  await assert.rejects(f.db.run("INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,filled_json,term_version_id,decided_by) VALUES(900,1,?,'approved','{}',?,?)", [draft.id, otherVersion, userId]),
    raise(/royalty term draft decision agreement mismatch/));
  await f.db.run("INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,reason,decided_by) VALUES(901,1,?,'returned','架空',?)", [draft.id, userId]);
  await assert.rejects(f.db.run("INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,reason,decided_by) VALUES(902,1,?,'returned','架空',?)", [draft.id, userId]),
    (e) => e.dbError?.kind === 'unique');
  await assert.rejects(f.db.run("UPDATE royalty_term_draft_decisions SET reason='直した' WHERE org_id=1 AND id=901"), raise(/royalty term draft decision immutable/));
  await assert.rejects(f.db.run('DELETE FROM royalty_term_draft_decisions WHERE org_id=1 AND id=901'), raise(/royalty term draft decision immutable/));
  // 差し戻しに理由が無い・承認に版が無い行は CHECK が断る
  const second = await f.addDraft(id);
  await assert.rejects(f.db.run("INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,decided_by) VALUES(903,1,?,'returned',?)", [second.id, userId]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(f.db.run("INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,filled_json,decided_by) VALUES(904,1,?,'approved','{}',?)", [second.id, userId]), (e) => e.dbError?.kind === 'check');
});

// ---- 承認の画面（段 B2）が読む・頼むもの ----

test('FR-SETL-DEAL-026 承認の画面の予行は、人が埋めた値を承認と同じ読み取りで当て、条件書の予行と同じ計算で月ごとの額と差を返し、何も書かない（理由と書けない条件の明示は求めない）', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  // 1版目は 2025-01 から売上の10%（全流通）。下書きは 2025-04 から窓口手数料20%を引いた額に、料率が 5% と 5.5% に割れた
  const draft = await f.addDraft(id, reads(deal(), deal((d) => { d.terms.rate.value = '5.5%'; })));
  const preview = (body) => f.as.admin(`/royalty/term-drafts/${draft.id}/preview`, {method: 'POST', body});
  const before = await writeMark(f.db);
  const r = await preview({values: {'terms.rate': '5.5％'}});
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.ok, r.json.wrote, r.json.input.rateBps, r.json.input.effectiveFrom, r.json.preview.versionNo], [true, false, 550, '2025-04', 2]);
  const sample = r.json.preview.sample;
  assert.deepEqual([sample.from, sample.to, sample.months.length, sample.channel], ['2025-04', '2026-03', 12, 'digital']);
  // 架空の売上 1,000,000円 → いまの版は売上の10% = 100,000円、この版は (1,000,000 − 窓口手数料20%) × 5.5% = 44,000円
  assert.deepEqual(sample.months.map((m) => [m.before.royaltyYen, m.after.royaltyYen, m.diffYen]), Array.from({length: 12}, () => [100000, 44000, -56000]));
  assert.deepEqual(sample.totals, {beforeYen: 1200000, afterYen: 528000, diffYen: -672000, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 0});
  // 承認と同じ確かめ: 割れた欄を埋めない・読めない表記・一致した欄を直す・知らない欄
  const missing = await preview({});
  assert.deepEqual([missing.status, missing.json.details.errors.map((e) => e.field)], [422, ['values.terms.rate']]);
  for (const value of ['0.05', '五%', 5]) {
    const bad = await preview({values: {'terms.rate': value}});
    assert.deepEqual([bad.status, bad.json.details.errors.map((e) => e.field)], [422, ['values.terms.rate']], String(value));
  }
  const agreed = await preview({values: {'terms.rate': '5%', 'terms.windowFeeRate': '25%'}});
  assert.deepEqual([agreed.status, agreed.json.details.errors.map((e) => e.field)], [422, ['values.terms.windowFeeRate']]);
  assert.equal((await preview({values: {'terms.rate': '5%'}, extra: true})).status, 400);
  assert.deepEqual(await writeMark(f.db), before, '予行は版も判定も audit も足さない');
  assert.deepEqual([await f.count('royalty_term_draft_decisions'), (await f.versions(id)).length], [0, 1]);
});

test('FR-SETL-DEAL-026 書けない条件のある下書きの予行は、版の外で扱う明示が無くても額を返し、書けない条件が額に入っていないことを注記する', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const unsupported = {clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を7%に上げる（架空）'};
  const draft = await f.addDraft(id, reads(deal((d) => d.unsupported.push(unsupported)), twin((d) => d.unsupported.push(unsupported))));
  const before = await writeMark(f.db);
  const r = await f.as.admin(`/royalty/term-drafts/${draft.id}/preview`, {method: 'POST', body: {}});
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.preview.notes.some((note) => /書けない条件（unsupported）1件は、この額に入っていない/.test(note)), r.json.preview.notes.join('\n'));
  assert.equal(r.json.preview.sample.totals.afterYen, 12 * 40000);
  assert.deepEqual(await writeMark(f.db), before);
});

test('FR-SETL-DEAL-026 承認の画面の予行は人のログインだけ（AI のサービストークンと印の無い要求は 403、許可の一覧に載せない）で、制作担当・財務の権限の無い作品は 403、別の組織は 404、判定済みは 409 で、どれも何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  await f.db.run("INSERT INTO projects(id,org_id,code,title,status) VALUES(3,1,'PRJ-RD-SECRET','架空の別案件','active')");
  await f.db.run("INSERT INTO works(id,org_id,project_id,code,title) VALUES(3,1,3,'WRK-RD-SECRET','架空の別作品')");
  const secret = await f.create({workId: 3, agreementCode: 'RD-DIR-SECRET', title: '架空の別作品の監督料'});
  const open = await f.addDraft(id);
  const hidden = await f.addDraft(secret);
  const decided = await f.addDraft(id, reads(deal((d) => { d.terms.rate.value = '6%'; }), twin((d) => { d.terms.rate.value = '6%'; })));
  assert.equal((await f.as.admin(`/royalty/term-drafts/${decided.id}/return`, {method: 'POST', body: {reason: '架空'}})).status, 201);
  const production = await f.as.login('production@openingnight.invalid');
  const editor = await f.as.login('editor@openingnight.invalid');
  const outsider = await f.as.login('outsider@other.invalid');
  const before = await writeMark(f.db);
  const post = (who, draftId) => who(`/royalty/term-drafts/${draftId}/preview`, {method: 'POST', body: {}});
  for (const who of ['ai', 'bare']) assert.equal((await post(f.as[who], open.id)).status, 403, who);
  assert.notEqual(aiWriteRefusal({via: 'service_token', auth_kind: 'service_token'}, 'POST', `/api/royalty/term-drafts/${open.id}/preview`, {mode: 'worker'}), null);
  assert.deepEqual([(await post(production, open.id)).status, (await post(editor, hidden.id)).status, (await post(outsider, open.id)).status, (await post(f.as.admin, decided.id)).status],
    [403, 403, 404, 409]);
  assert.deepEqual(await writeMark(f.db), before);
  // Access の人のログインの印があれば頼める
  assert.equal((await post(f.as.access, open.id)).status, 200);
});

test('FR-SETL-DEAL-027 一覧の行は権利者の名前を持ち、1件は結んだ原本の名前・種類と開く先（保管庫・企画の受け口）、判定した人の名前と承認で足した版の番号を返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const add = async (name) => (await registerSourceDocument(f.db, {orgId: 1, userId: 1, kind: 'contract', fileName: name, mediaType: 'application/pdf', receivedOn: '2026-11-27',
    bytes: new TextEncoder().encode(`架空の契約書 ${name}`)})).id;
  const vault = await add('架空の監督契約書（保管庫）.pdf');
  const planning = await add('架空の監督契約書（企画）.pdf');
  await insertPlacement(f.db, 1, 1, 1, vault, {category: 'contract', episode: null, dated_on: null, origin_path: null, shooting_day_id: null, scene_id: null, note: null});
  const projectId = Number((await f.db.get('SELECT project_id FROM works WHERE org_id=1 AND id=1')).project_id);
  await f.db.run("INSERT INTO planning_documents(org_id,project_id,document_id,kind,created_by) VALUES(1,?,?,'material',1)", [projectId, planning]);
  const inVault = await f.addDraft(id, reads(deal(), twin(), {sourceDocumentId: vault}));
  const inPlanning = await f.addDraft(id, reads(deal(), twin(), {sourceDocumentId: planning}));
  const none = await f.addDraft(id);
  const list = (await f.as.admin('/royalty/term-drafts')).json.drafts;
  assert.deepEqual(list.map((d) => [d.id, d.agreement.holderName, d.agreement.code]), [[none.id, '架空 太郎', 'RD-DIR-1'], [inPlanning.id, '架空 太郎', 'RD-DIR-1'], [inVault.id, '架空 太郎', 'RD-DIR-1']]);
  const one = async (draftId) => (await f.as.admin(`/royalty/term-drafts/${draftId}`)).json;
  assert.deepEqual((await one(inVault.id)).source, {id: vault, fileName: '架空の監督契約書（保管庫）.pdf', byteLength: (await f.db.get('SELECT byte_length FROM source_documents WHERE id=?', [vault])).byte_length,
    mediaType: 'application/pdf', external: false, contentPath: `/preprod/works/1/documents/${vault}/content`});
  assert.equal((await one(inPlanning.id)).source.contentPath, `/planning/kikaku/${projectId}/documents/${planning}/content`);
  assert.equal((await one(none.id)).source, null);
  // 保管庫の受け口で開く先が実際に原本を返す（見る画面の request と同じ /api の道）
  const content = await f.as.admin(`/preprod/works/1/documents/${vault}/content`);
  assert.deepEqual([content.status, content.text], [200, '架空の契約書 架空の監督契約書（保管庫）.pdf']);
  assert.equal((await one(none.id)).draft.decision, null);
  const approved = await f.as.admin(`/royalty/term-drafts/${none.id}/approve`, {method: 'POST', body: {reason: '覚書（架空）'}});
  assert.equal(approved.status, 201, approved.text);
  const decision = (await one(none.id)).draft.decision;
  assert.deepEqual([decision.decision, decision.decidedByName, decision.versionNo, decision.reason], ['approved', (await f.db.get("SELECT display_name FROM users WHERE email='admin@openingnight.invalid'")).display_name, 2, '覚書（架空）']);
});

test('FR-SETL-DEAL-027 原本を開く先は、保管庫の中身のある原本は保管庫、企画の原本は企画、保管庫に置いた外の置き場の原本は共通の原本の受け口', () => {
  const base = {documentId: 7, workId: 1, projectId: 4};
  assert.equal(sourceContentPath({...base, inVault: true, inPlanning: false, external: false}), '/preprod/works/1/documents/7/content');
  assert.equal(sourceContentPath({...base, inVault: true, inPlanning: true, external: false}), '/preprod/works/1/documents/7/content');
  assert.equal(sourceContentPath({...base, inVault: false, inPlanning: true, external: false}), '/planning/kikaku/4/documents/7/content');
  assert.equal(sourceContentPath({...base, inVault: true, inPlanning: true, external: true}), '/planning/kikaku/4/documents/7/content');
  assert.equal(sourceContentPath({...base, inVault: true, inPlanning: false, external: true}), '/source-documents/7/content');
});
