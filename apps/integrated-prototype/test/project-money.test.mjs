// 案件の「お金」の1枚の受け口（GET /api/expenses/projects/:projectId/money。src/expenses/project-money/project-money-routes.mjs）を、
// 予算書と実費の行のいまの受け口から架空の行を入れて読み、src を読まずに作った正解表（test/fixtures/project-money/cases.json）と差0円で照らす。
// 権限は実費の受け口と同じ（管理者と、案件の財務の権限を持つ編集担当。制作担当・権限の無い案件・別の組織は同じ 403）。ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {documentKey} from '../src/expenses/project-money/invoice-document-routes.mjs';
import {MONEY_CASES, caseLines, caseVersions, comparable} from './project-money-fixture.mjs';

const FORBIDDEN = 'この案件のお金への権限がありません';

async function appWithLogin(db, options = {}) {
  const app = createApp({db, mode: 'local', ...options});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    const text = await response.text();
    const json = (response.headers.get('content-type') ?? '').includes('application/json');
    return {status: response.status, body: json ? JSON.parse(text) : text};
  };
  return {login, call};
}

async function addProject(db, code) {
  const projectId = Number((await db.get("INSERT INTO projects(org_id,code,title,status) VALUES(1,?,?,'active') RETURNING id", [code, `${code}（架空）`])).id);
  const works = [];
  for (const n of [1, 2]) works.push(Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, `${code}-W${n}`, `架空の作品${n}`])).id));
  return {projectId, works};
}

const ok = (result, label) => assert.ok(result.status >= 200 && result.status < 300, `${label}: ${result.status} ${JSON.stringify(result.body)}`);
const linePayload = ({spentOn, categoryCode, payeeName, incTaxYen, exTaxYen, taxYen}) => ({spentOn, categoryCode, payeeName, incTaxYen, exTaxYen, taxYen, entryMethod: 'human'});

// 正解表の1件を、予算書と実費の行のいまの受け口で入れる。返すのは案件と作品の ID
async function seedCase(db, call, admin, entry, code) {
  const {projectId, works} = await addProject(db, code);
  for (const version of caseVersions(entry)) {
    ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版',
      managementFeeYen: version.managementFeeYen, contingencyYen: version.contingencyYen, lines: version.lines}}), `${entry.name} 版${version.versionNo}`);
  }
  for (const fix of entry.budget.fixes) {
    ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: fix.action, versionNo: fix.versionNo, reason: '架空'}}), `${entry.name} 確定`);
  }
  const toCheck = [];
  for (const line of caseLines(entry)) {
    const workId = works[line.work - 1];
    const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [linePayload(line)]}});
    ok(added, `${entry.name} 行${line.id}`);
    const lineId = added.body.lineIds[0];
    if (line.checked) toCheck.push([workId, lineId]);
    if (line.void) {
      const replacement = line.void.replacement;
      const voided = await call(admin, `/expenses/works/${workId}/actual-lines/${lineId}/void`, {method: 'POST',
        payload: {reason: '架空の取消', ...(replacement ? {replacement: linePayload(replacement)} : {})}});
      ok(voided, `${entry.name} 取消${line.id}`);
      if (replacement?.checked) toCheck.push([workId, voided.body.replacementLineId]);
    }
  }
  for (const [workId, lineId] of toCheck) {
    // 取消した行の確認は飛ばされる（確かめたあとに取り消した行と同じ形）。先に確かめてから取り消す正解表の行は、確かめる順を問わない
    ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: [lineId]}}), `${entry.name} 確認`);
  }
  return {projectId, works};
}

test('FR-EXP-PCOST-054 FR-EXP-PCOST-055 FR-EXP-PCOST-056 FR-EXP-PCOST-057 FR-EXP-PCOST-058 FR-EXP-PCOST-059 予算書と実費の受け口から入れた案件を読むと、正解表のどの場合とも差0円で一致する', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  for (const [index, entry] of MONEY_CASES.cases.entries()) {
    const {projectId, works} = await seedCase(db, call, admin, entry, `FICT-PM-${index + 1}`);
    const read = await call(admin, `/expenses/projects/${projectId}/money`);
    assert.equal(read.status, 200, `${entry.name}: ${JSON.stringify(read.body)}`);
    assert.deepEqual(comparable(read.body, (id) => works.indexOf(id) + 1), entry.expected, entry.name);
    assert.deepEqual([read.body.project.id, read.body.works.map((w) => w.id)], [projectId, works]);
  }
});

test('FR-EXP-PCOST-059 止まっている段の未確認の行は、作品の ID と行の番号で実費の画面へ移れる形で返る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const entry = MONEY_CASES.cases.find((c) => c.name === '税抜が不明の行がある（未確認）');
  const {projectId, works} = await seedCase(db, call, admin, entry, 'FICT-PM-STOP');
  const read = await call(admin, `/expenses/projects/${projectId}/money`);
  const stop = read.body.stops.find((s) => s.kind === 'unconfirmed');
  const lines = (await call(admin, `/expenses/works/${works[1]}/actual-lines`)).body.lines;
  const bento = lines.find((l) => l.payeeName === '架空弁当店');
  assert.deepEqual(stop.lines.map((l) => [l.id, l.workId, l.incTaxYen, l.exTaxYen]), [[bento.id, works[1], 33000, null]]);
});

test('FR-EXP-PCOST-060 読めるのは管理者と案件の財務の権限を持つ編集担当だけで、制作担当・権限の無い案件・別の組織・無い案件は同じ 403、書き込みの受け口は無い', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const production = await login('production@openingnight.invalid');
  const outsider = await login('outsider@other.invalid');
  const entry = MONEY_CASES.cases[0];
  const {projectId} = await seedCase(db, call, admin, entry, 'FICT-PM-ROLE');
  // 編集担当は、所属の無い案件は 403。編集の権限で所属すると読める
  const before = await call(editor, `/expenses/projects/${projectId}/money`);
  assert.deepEqual([before.status, before.body.error, before.body.remainder], [403, FORBIDDEN, undefined]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const after = await call(editor, `/expenses/projects/${projectId}/money`);
  assert.deepEqual([after.status, after.body.remainder.yen], [200, 1500000]);
  // 編集担当でも、制作の権限での所属（財務の権限ではない）と、期限の切れた編集の所属では 403（所属の権限は edit と production の2つだけ）
  const {projectId: other} = await seedCase(db, call, admin, entry, 'FICT-PM-ROLE2');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'production')", [other]);
  const asProduction = await call(editor, `/expenses/projects/${other}/money`);
  assert.deepEqual([asProduction.status, asProduction.body.error], [403, FORBIDDEN]);
  const {projectId: expired} = await seedCase(db, call, admin, entry, 'FICT-PM-ROLE3');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission,expires_at) VALUES(1,?,2,'edit','2000-01-01T00:00:00.000Z')", [expired]);
  const asExpired = await call(editor, `/expenses/projects/${expired}/money`);
  assert.deepEqual([asExpired.status, asExpired.body.error], [403, FORBIDDEN]);
  // 制作担当は、制作の所属のある案件（案件1）でも、所属の無い案件でも、番号の形が違っても、案件を読む前に同じ 403
  for (const id of [1, projectId, 999999, 'abc']) {
    const refused = await call(production, `/expenses/projects/${id}/money`);
    assert.deepEqual([refused.status, refused.body.error, refused.body.remainder], [403, FORBIDDEN, undefined]);
  }
  // 別の組織の管理者には、ある案件も無い案件も同じ 403（有無を見せない）
  const foreign = await call(outsider, `/expenses/projects/${projectId}/money`);
  const missing = await call(outsider, '/expenses/projects/999999/money');
  assert.deepEqual([foreign.status, foreign.body.error, missing.status, missing.body.error], [403, FORBIDDEN, 403, FORBIDDEN]);
  assert.equal((await call(admin, '/expenses/projects/abc/money')).status, 400);
  // 書き込みの受け口は無い（POST・PUT は受け口に当たらない）
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await call(admin, `/expenses/projects/${projectId}/money`, {method, payload: {}})).status, 404, method);
});

test('FR-EXP-PCOST-054 版と確定の記録が読み直しても食い違うときは、500 でなく 409 と読み直しの文を返し、1回だけ食い違うときは読み直して答える', async (t) => {
  const db = await openTestDb({t});
  const seeded = await appWithLogin(db);
  const admin = await seeded.login('admin@openingnight.invalid');
  const {projectId} = await seedCase(db, seeded.call, admin, MONEY_CASES.cases[0], 'FICT-PM-STALE');
  // 案件の版の一覧を読む文だけを、決めた回数だけ別の版の番号にずらす（確定の記録は版1を指したまま。読んだ間に版が入れ替わった形）
  let hide = 0;
  const VERSIONS = /FROM budget_versions WHERE org_id=\? AND project_id=\? ORDER BY version_no/;
  const racing = new Proxy(db, {get(target, key) {
    if (key === 'all') return async (sql, params) => {
      const rows = await target.all(sql, params);
      if (!VERSIONS.test(sql) || hide <= 0) return rows;
      hide -= 1;
      return rows.map((row) => ({...row, version_no: Number(row.version_no) + 10}));
    };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  const {login, call} = await appWithLogin(racing);
  const cookie = await login('admin@openingnight.invalid');
  hide = 2;
  const stale = await call(cookie, `/expenses/projects/${projectId}/money`);
  assert.deepEqual([stale.status, stale.body.error], [409, '読んでいる間に予算書の版が変わりました。読み直してください']);
  hide = 1;
  const retried = await call(cookie, `/expenses/projects/${projectId}/money`);
  assert.deepEqual([retried.status, retried.body.remainder.yen], [200, 1500000]);
});

test('FR-EXP-LEDGER-001 FR-EXP-LEDGER-002 FR-EXP-LEDGER-012 現場台帳は分割請求を重複計上せず、同じ版の再送と競合を区別する', async t => {
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const db = await openTestDb({t});
  const {login,call} = await appWithLogin(db);
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db,'FICT-LP');
  const path = '/expenses/projects/'+projectId+'/line-ledger';
  const ledger = {code:'FICT-LP',budget:1000,floor:0.10,contractFee:100,producerFee:0,
    orders:[['S1','10','撮影',null,800,null]],
    invoices:[['R1','S1','2026-01-01','2026-02-01',400,null,40],['R2','S1','2026-01-01','2026-03-01',400,null,40]],
    payments:[['P1','S1','R1','2026-02-01',400,null,40,null,null,null,'既存実績',null]]};
  const summary = summarizeLedger(ledger,ledger.code,'2026-12-03');
  assert.deepEqual([summary.forecast,summary.paid,summary.unpaid,summary.available,summary.remaining],[800,440,440,200,100]);
  const post = (previousVersion,book) => call(cookie,path,{method:'POST',payload:{previousVersion,ledger:book}});
  assert.equal((await post(0,ledger)).status,201);
  assert.equal((await post(0,ledger)).status,200);
  assert.equal((await post(0,{...ledger,producerFee:10})).status,409);
  assert.equal((await post(1,{...ledger,code:'FICT-OTHER'})).status,400);
  assert.deepEqual((await call(cookie,path)).body.ledger,ledger);
});

test('FR-EXP-LEDGER-010 管理下限額は率を整数の bp で読み、1円未満の端数だけを切り上げる（浮動小数の掛け算を丸めない）', async () => {
  const {floorRateBps, reserveYen} = await import('../src/expenses/project-money/money-line-ledger.mjs');
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const reserve = (budget, rate) => reserveYen(budget, floorRateBps(rate));
  assert.equal(reserve(1000, 0.1), 100, '割り切れるときは1円も足さない');
  assert.equal(reserve(1000001, 0.1), 100001, '100000.1 は切り上げ');
  assert.equal(reserve(3, 0.35), 2, '1.05 は切り上げ');
  assert.equal(reserve(1, 1), 1);
  // 浮動小数では 1e12 × 0.1254 が 125400000000.00002 になり、1円多く出ていた
  assert.equal(reserve(1_000_000_000_000, 0.1254), 125_400_000_000);
  const book = {code: 'RES', budget: 1_000_000_000_000, floor: 0.1254, producerFee: 0, contractFee: null, orders: [], invoices: [], payments: []};
  assert.equal(summarizeLedger(book, 'RES', '2026-12-03').reserve, 125_400_000_000);
  // 別の式（分母−1 を足して割る）との照合。予算の桁と、0.01% 刻みのすべての率で
  for (const budget of [1, 7, 999, 1000, 123457, 98765432101, 999_999_999_999]) {
    for (let bps = 1000; bps <= 10000; bps += 1) {
      assert.equal(reserveYen(budget, bps), Number((BigInt(budget) * BigInt(bps) + 9999n) / 10000n), `${budget} × ${bps}bp`);
    }
  }
  // 率は10〜100%・小数4桁（0.01%刻み）まで。ノイズのある小数・桁の多い値・数でない値は丸めずに断る
  for (const rate of [0.30000000000000004, 0.12345, 0.0999, 1.0001, 0.09, 1.01, '0.1', null, undefined, Number.NaN, Infinity]) {
    assert.throws(() => floorRateBps(rate), /管理下限は10〜100%/, String(rate));
  }
  assert.throws(() => summarizeLedger({...book, floor: 0.30000000000000004}, 'RES', '2026-12-03'), /管理下限は10〜100%/);
  assert.throws(() => reserveYen(1.5, 1000), /整数/);
});

test('FR-EXP-LEDGER-011 管理下限の％の入力は文のまま bp に読み、0.01%刻みのどの値も往復して同じになる', async () => {
  const {floorRateBps, percentTextToFloorRate, floorRateToPercent} = await import('../src/expenses/project-money/money-line-ledger.mjs');
  for (let bps = 1000; bps <= 10000; bps += 1) {
    const text = String(bps / 100);
    const rate = percentTextToFloorRate(text);
    assert.equal(floorRateBps(rate), bps, `${text}% は ${bps}bp`);
    assert.equal(floorRateToPercent(rate), bps / 100, `${text}% の欄の表示`);
  }
  // Number(文字) / 100 では 10.1% が 0.10099999999999999 になり、保存で断られていた
  assert.equal(percentTextToFloorRate('10.1'), 0.101);
  assert.equal(percentTextToFloorRate('10.10'), 0.101);
  assert.equal(percentTextToFloorRate(''), null);
  for (const text of ['10.123', 'abc', '10.', '1e1']) assert.ok(Number.isNaN(percentTextToFloorRate(text)), text);
  assert.equal(percentTextToFloorRate('-5'), -0.05, '読める値は読む。範囲の外はサーバー（floorRateBps）が断る');
  assert.throws(() => floorRateBps(percentTextToFloorRate('-5')), /管理下限は10〜100%/);
  assert.throws(() => floorRateBps(percentTextToFloorRate('150')), /管理下限は10〜100%/);
  assert.equal(floorRateToPercent(null), '');
  assert.equal(floorRateToPercent(0.29), 29, '0.29 × 100 の 28.999999999999996 を出さない');
});

test('FR-EXP-LEDGER-006 現場台帳の保存は本文・台帳・請求書原本の記録の知らない欄を、何も書かずに400で断る', async t => {
  const db = await openTestDb({t});
  const {login,call} = await appWithLogin(db);
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db,'FICT-UF');
  const path = '/expenses/projects/'+projectId+'/line-ledger';
  const ledger = {code:'FICT-UF',budget:1000,floor:0.1,contractFee:null,producerFee:0,
    orders:[['S1','10','撮影',null,800,null]],invoices:[['R1','S1','2026-01-01','2026-02-01',400,null,40]],payments:[]};
  const post = payload => call(cookie,path,{method:'POST',payload});
  const refused = async (payload, field) => {
    const response = await post(payload);
    assert.equal(response.status, 400, field);
    assert.equal(response.body.details.errors[0].field, field);
    assert.match(response.body.error, new RegExp(field.replaceAll('.', '\\.')));
    assert.match(response.body.error, /知らない欄です/);
  };
  await refused({previousVersion:0,ledger,floorPercent:10}, 'floorPercent');
  await refused({previousVersion:0,ledger:{...ledger,floorPercent:10}}, 'ledger.floorPercent');
  await refused({previousVersion:0,ledger:{...ledger,invoiceDocuments:[{invoiceId:'R1',freee:'登録済み',memo:'x'}]}}, 'ledger.invoiceDocuments.0.memo');
  const none = await call(cookie,path);
  assert.deepEqual([none.body.version,none.body.ledger],[0,null], '断った本文は版として残らない');
  const known = {...ledger,invoiceDocuments:[{invoiceId:'R1',freee:'登録済み',ref:'取引1'}]};
  assert.equal((await post({previousVersion:0,ledger:known})).status, 201, '知っている欄だけなら通る');
});

test('FR-EXP-LEDGER-021 請求の分割出金は事務の完了連絡と照合し、帳票と画面が同じ残額を返す', async () => {
  const {summarizeLedger}=await import('../src/expenses/project-money/line-ledger-model.mjs');
  const {ledgerReport}=await import('../src/expenses/project-money/line-ledger-report.mjs');
  const book={code:'TEST',budget:2000000,floor:0.1,producerFee:0,contractFee:null,
    orders:[['B1','3010','撮影','撮影社',1200000,null]],
    invoices:[['R1','B1','2026-10-01','2026-11-30',1200000,null,0]],payments:[]};
  const view=()=>summarizeLedger(book,'TEST','2026-12-03');
  assert.equal(view().disbursements[0].gross,1200000);
  const row=['P1','B1','R1','2026-11-30',400000,'返信1',0,'2026-11-30',400000,'撮影社','支払予定の連絡'];
  book.payments.push(row);
  assert.equal(view().paid,0);
  row[10]='支払済の連絡';row[8]=410000;
  assert.equal(view().disbursements[0].status,'要照合');assert.equal(view().paid,0);
  row[8]=400000;
  assert.equal(view().unpaid,800000);assert.equal(view().invoices[0].status,'一部支払');
  const report=name=>ledgerReport(book,view()).find(sheet=>sheet.name===name).rows;
  assert.equal(report('出金リスト').at(-1)[4],800000);
  book.payments.push(['P2','B1','R1','2026-12-01',800000,'返信2',0,'2026-12-01',800000,'撮影社','支払済の連絡']);
  assert.equal(view().invoices[0].status,'完了');assert.equal(view().unpaid,0);
  // 支払済の連絡でも、確認メール・実出金日・事務連絡の支払先のどれかが欠ければ「照合待ち」、支払先が予算行と違えば「要照合」。どちらも支払確認済みに数えない。種類の無い行は「予定」
  const single=cells=>summarizeLedger({...book,payments:[['P9','B1','R1','2026-12-01',1200000,'返信9',0,'2026-12-01',1200000,'撮影社','支払済の連絡'].map((v,n)=>n in cells?cells[n]:v)]},'TEST','2026-12-03');
  for (const [label,cells,status,paid] of [['確認メールが無い',{5:null},'照合待ち',0],['実出金日が無い',{3:null},'照合待ち',0],['事務連絡の支払先が無い',{9:null},'照合待ち',0],
    ['支払先が予算行と違う',{9:'別の会社'},'要照合',0],['種類が無い',{10:null},'予定',0],['そろっている',{},'完了',1200000]]) {
    const result=single(cells);
    assert.deepEqual([result.disbursements[0].status,result.paid],[status,paid],label);
  }
});

test('FR-EXP-LEDGER-020 出金の充当は請求の税抜・税額ごとに守る（税込の合計だけを見て、税0のまま税抜欄へ税込を入れた出金を通さない）', async () => {
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const book = (payments) => ({code: 'ALC', budget: 100000, floor: 0.1, producerFee: 0, contractFee: null,
    orders: [['S1', '10', '撮影', '撮影社', 1000, null]],
    invoices: [['R1', 'S1', '2026-01-01', '2026-02-01', 1000, null, 100]], payments});
  const confirmed = (id, net, tax, reported = net + tax) => [id, 'S1', 'R1', '2026-02-01', net, '振込明細', tax, '2026-02-01', reported, '撮影社', '支払済の連絡'];
  // 請求の税抜1000・税100に、税抜1100・税0（税込は同じ1100）。税込の合計は合うが、税抜の取り分が1100になり着地見込が膨らんでいた
  assert.throws(() => summarizeLedger(book([confirmed('P1', 1100, 0)]), 'ALC', '2026-12-03'), /P1を含む出金予定の税抜額・税額が、請求の税抜額・税額を超えています/);
  // 税抜だけ・税額だけの超過もそれぞれ断る
  assert.throws(() => summarizeLedger(book([confirmed('P1', 1001, 99)]), 'ALC', '2026-12-03'), /税抜額・税額が/);
  assert.throws(() => summarizeLedger(book([confirmed('P1', 999, 101)]), 'ALC', '2026-12-03'), /税抜額・税額が/);
  // 分割の合計が税抜・税額それぞれで請求に収まれば通り、ちょうど請求と一致したときだけ完了
  const split = summarizeLedger(book([confirmed('P1', 500, 50), confirmed('P2', 500, 50)]), 'ALC', '2026-12-03');
  assert.deepEqual([split.invoices[0].status, split.invoices[0].balance, split.paid, split.orders[0].paid, split.orders[0].forecast], ['完了', 0, 1100, 1000, 1000]);
  // 分割の2つ目で超えるときも、どの出金の行かを示して断る
  assert.throws(() => summarizeLedger(book([confirmed('P1', 500, 50), confirmed('P2', 600, 50)]), 'ALC', '2026-12-03'), /P2を含む出金予定の合計が請求額を超えています/);
  // 税抜・税額の割り振りが分割ごとにずれていても、合計が請求の内訳に収まるなら通る
  assert.equal(summarizeLedger(book([confirmed('P1', 900, 0), confirmed('P2', 100, 100)]), 'ALC', '2026-12-03').invoices[0].status, '完了');
});

test('FR-EXP-LEDGER-003 現場台帳の保存した版は DB が追記だけに守る（書き換え・削除・番号の飛びを断り、読んだ後に同じ版を足された側は409）', async t => {
  const db = await openTestDb({t});
  // 最新の版を読む文だけを、1回だけ版2のままにする（読んだ後に別の保存が版3を足した形。読み直さずに版3を足そうとして DB に断られる）
  let stale = false;
  const LATEST = /FROM line_ledger_versions WHERE org_id=\? AND project_id=\? ORDER BY version_no DESC LIMIT 1/;
  const racing = new Proxy(db, {get(target, key) {
    if (key === 'get') return async (sql, params) => {
      const row = await target.get(sql, params);
      if (!stale || !LATEST.test(sql)) return row;
      stale = false;
      return {...row, version_no: 2, ledger_json: JSON.stringify({...JSON.parse(row.ledger_json), producerFee: 10})};
    };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  const {login,call} = await appWithLogin(racing);
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db,'FICT-AO');
  const path = '/expenses/projects/'+projectId+'/line-ledger';
  const ledger = {code:'FICT-AO',budget:1000,floor:0.1,contractFee:null,producerFee:0,orders:[['S1','10','撮影',null,800,null]],invoices:[],payments:[]};
  const post = (previousVersion,book) => call(cookie,path,{method:'POST',payload:{previousVersion,ledger:book}});
  assert.equal((await post(0,ledger)).status,201);
  assert.equal((await post(1,{...ledger,producerFee:10})).status,201);
  const rejected = (promise, pattern) => assert.rejects(promise, error => error.dbError?.kind === 'raise' && pattern.test(error.message));
  await rejected(db.run("UPDATE line_ledger_versions SET ledger_json='{}' WHERE project_id=? AND version_no=1",[projectId]), /immutable/);
  await rejected(db.run('DELETE FROM line_ledger_versions WHERE project_id=? AND version_no=2',[projectId]), /immutable/);
  const insert = version => db.run('INSERT INTO line_ledger_versions(org_id,project_id,version_no,ledger_json,created_by) SELECT org_id,project_id,?,ledger_json,created_by FROM line_ledger_versions WHERE project_id=? AND version_no=1',[version,projectId]);
  await rejected(insert(4), /stale line ledger/);
  await rejected(insert(2), /stale line ledger/);
  const stored = async () => (await db.all('SELECT version_no FROM line_ledger_versions WHERE project_id=? ORDER BY version_no',[projectId])).map(row => Number(row.version_no));
  assert.deepEqual(await stored(), [1,2], '断った操作は何も残さない');
  // 版3がすでにあるのに、版2を最新と読んだ保存は、連番の拒否（または主キーの重複）を 409 に直し、500 にしない
  assert.equal((await post(2,{...ledger,producerFee:20})).status,201);
  stale = true;
  const lost = await post(2,{...ledger,producerFee:30});
  assert.deepEqual([lost.status,lost.body.error],[409,'別の版が登録されています。読み直してください']);
  assert.deepEqual(await stored(), [1,2,3], '負けた保存は版も監査も残さない');
  assert.equal(Number((await db.get("SELECT COUNT(*) n FROM audit_log WHERE entity_type='line_ledger_version' AND entity_id=?",[String(projectId)])).n), 3);
});

const ledgerOf = (payments, extra = {}) => ({code: 'WH', budget: 1000000, floor: 0.1, producerFee: 0, contractFee: null,
  orders: [['S1', '10', '撮影', '撮影社', 100000, null]],
  invoices: [['R1', 'S1', '2026-01-01', '2026-02-01', 100000, null, 10000]], payments, ...extra});
// [出金ID,予算行,請求ID,実出金日,税抜額,確認メール,税額,予定日,事務連絡の金額（振込額）,事務連絡の支払先,種類,源泉徴収額]
const paidRow = (id, net, tax, reported, withholding) => [id, 'S1', 'R1', '2026-02-01', net, '振込明細', tax, '2026-02-01', reported, '撮影社', '支払済の連絡', withholding];

test('FR-EXP-LEDGER-022 源泉徴収額の欄: 請求への充当は税込のまま数え、事務連絡の金額は振込額（税込−源泉）と照合する。源泉は人が入れた値だけで推測しない', async () => {
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const run = payments => summarizeLedger(ledgerOf(payments), 'WH', '2026-12-03');
  // 税込110,000円・源泉10,210円・振込99,790円（メール記載も振込額）
  const matched = run([paidRow('P1', 100000, 10000, 99790, 10210)]);
  assert.deepEqual([matched.disbursements[0].status, matched.disbursements[0].gross, matched.disbursements[0].withholding, matched.disbursements[0].transfer], ['完了', 110000, 10210, 99790]);
  assert.deepEqual([matched.invoices[0].status, matched.invoices[0].balance, matched.paid, matched.unpaid], ['完了', 0, 110000, 0]);
  // メールが税込（源泉を引く前）の額なら、振込額と合わないので要照合のまま
  const mismatch = run([paidRow('P1', 100000, 10000, 110000, 10210)]);
  assert.deepEqual([mismatch.disbursements[0].status, mismatch.paid, mismatch.invoices[0].status], ['要照合', 0, '未払い']);
  // 源泉の欄が空（null）・0・11列の古い形は、源泉なし（振込額＝税込）
  for (const row of [paidRow('P1', 100000, 10000, 110000, null), paidRow('P1', 100000, 10000, 110000, 0), paidRow('P1', 100000, 10000, 110000).slice(0, 11)]) {
    const result = run([row]);
    assert.deepEqual([result.disbursements[0].status, result.disbursements[0].withholding, result.disbursements[0].transfer], ['完了', 0, 110000]);
  }
  // 源泉は円の整数で、0以上、支払額（税込）未満
  for (const bad of [-1, 1.5, '10210', 110000, 110001]) assert.throws(() => run([paidRow('P1', 100000, 10000, 1, bad)]), /源泉徴収額/, String(bad));
  // 源泉があっても、請求の税抜・税額の範囲を超える充当は断る（取り分と着地見込は税抜で数える）
  assert.throws(() => run([paidRow('P1', 110000, 0, 99790, 10210)]), /税抜額・税額が、請求の税抜額・税額を超えています/);
  // 分割払いで源泉を分ける
  const split = run([paidRow('P1', 50000, 5000, 49895, 5105), paidRow('P2', 50000, 5000, 49895, 5105)]);
  assert.deepEqual([split.invoices[0].status, split.paid, split.disbursements.map(p => p.transfer)], ['完了', 110000, [49895, 49895]]);
});

test('FR-EXP-LEDGER-012 FR-EXP-LEDGER-013 請求のない予定の直接出金も着地見込に入れる（確認を待つと委託費に充てられる額が多く出る）。確認済みになっても二重に数えない', async () => {
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const direct = (kind, date, reported) => ['D1', 'S1', null, date, 5000000, kind === '支払済の連絡' ? '振込明細' : null, 500000, '2026-12-01', reported, kind === '支払済の連絡' ? '撮影社' : null, kind, null];
  const book = payments => ({...ledgerOf(payments), invoices: [], budget: 100000000});
  const planned = summarizeLedger(book([direct('支払予定の連絡', null, null)]), 'WH', '2026-12-03');
  assert.deepEqual([planned.disbursements[0].status, planned.disbursements[0].confirmed, planned.orders[0].direct, planned.orders[0].paid, planned.orders[0].forecast, planned.forecast], ['予定', false, 5000000, 0, 5000000, 5000000]);
  assert.equal(planned.available, 100000000 - 5000000, '委託費に充てられる額も予定の分だけ減る');
  const confirmed = summarizeLedger(book([direct('支払済の連絡', '2026-12-01', 5500000)]), 'WH', '2026-12-03');
  assert.deepEqual([confirmed.disbursements[0].status, confirmed.orders[0].direct, confirmed.orders[0].paid, confirmed.orders[0].forecast, confirmed.paid], ['完了', 5000000, 5000000, 5000000, 5500000]);
  // 見込額（最新見込額）のほうが大きければ、見込額のまま
  const large = {...book([direct('支払予定の連絡', null, null)]), orders: [['S1', '10', '撮影', '撮影社', 100000, 9000000]]};
  assert.equal(summarizeLedger(large, 'WH', '2026-12-03').orders[0].forecast, 9000000);
});

test('FR-EXP-LEDGER-023 既存実績は種類の欄に明示した行だけ（行の長さで見分けない）。7列の旧形式は断り、共有用 Excel の取り込みは明示の形に直す', async () => {
  const {summarizeLedger, ledgerFromSheets, LEGACY_KIND} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const legacy = ['P1', 'S1', 'R1', '2026-02-01', 100000, '旧台帳', 10000, null, null, null, LEGACY_KIND, null];
  const result = summarizeLedger(ledgerOf([legacy]), 'WH', '2026-12-03');
  assert.deepEqual([result.disbursements[0].status, result.disbursements[0].confirmed, result.paid, result.invoices[0].status], ['完了（既存実績）', true, 110000, '完了']);
  // 実出金日の無い既存実績は断る
  assert.throws(() => summarizeLedger(ledgerOf([[...legacy.slice(0, 3), null, ...legacy.slice(4)]]), 'WH', '2026-12-03'), /実出金日/);
  // 7列の旧形式を API に送っても、事務連絡の照合を迂回して確認済みにはならない
  assert.throws(() => summarizeLedger(ledgerOf([legacy.slice(0, 7)]), 'WH', '2026-12-03'), /出金の形式を確認してください/);
  // 種類を書かない11列・12列の行は、これまでどおり照合が要る（確認済みにならない）
  assert.equal(summarizeLedger(ledgerOf([['P1', 'S1', 'R1', null, 100000, null, 10000, '2026-02-01', null, null, null, null]]), 'WH', '2026-12-03').paid, 0);
  const row = (...cells) => Object.assign(Array(10).fill(null), cells);
  const book = ledgerFromSheets([
    {name: '案件サマリー', rows: [['案件コード（基幹と同じ表記）', 'WH'], ['', 1000000], ['', 0.1], ...Array(21).fill([]), ['', null], ['', 0]]},
    {name: '現場予算', rows: [[], ['S1', '10', '撮影', '撮影社', 100000, null]]},
    {name: '請求', rows: [[], row('R1', 'S1', '2026-01-01', '2026-02-01', 100000, null, null, null, null, 10000)]},
    {name: '出金', rows: [[], row('P1', 'S1', 'R1', '2026-02-01', 100000, '旧台帳', null, null, 10000)]},
  ]);
  assert.equal(book.payments[0].length, 12);
  assert.equal(book.payments[0][10], LEGACY_KIND);
});

test('FR-EXP-LEDGER-040 台帳の画面の部品: 12列にそろえる・請求を除くとその請求の原本記録も除く・日本時間の今日は時計の引数で決まる', async () => {
  const {editableLedger, withoutRow, jstToday, summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const old = ledgerOf([paidRow('P1', 100000, 10000, 110000).slice(0, 11)], {invoiceDocuments: [{invoiceId: 'R1', name: 'a.pdf', hash: 'a'.repeat(64)}, {invoiceId: 'R2', freee: '登録済み'}]});
  assert.deepEqual(editableLedger(old).payments[0].slice(10), ['支払済の連絡', null]);
  assert.equal(editableLedger(editableLedger(old)).payments[0].length, 12, '2回通しても12列のまま');
  const removed = withoutRow(editableLedger(old), 'invoices', 0);
  assert.deepEqual([removed.invoices.length, removed.invoiceDocuments.map(doc => doc.invoiceId)], [0, ['R2']]);
  assert.equal(old.invoiceDocuments.length, 2, '元の台帳は変えない');
  assert.equal(withoutRow(old, 'payments', 0).invoiceDocuments.length, 2, '請求以外の行を除いても原本の記録は残す');
  // 請求を除いても出金が結んだままなら、保存の前の確認が請求IDの誤りとして断る（画面が理由を出す）
  assert.throws(() => summarizeLedger({...removed, invoiceDocuments: []}, 'WH', '2026-12-03'), /請求ID/);
  assert.equal(jstToday(Date.parse('2026-12-03T14:59:59.999Z')), '2026-12-03');
  assert.equal(jstToday(Date.parse('2026-12-03T15:00:00.000Z')), '2026-12-04');
});

test('FR-EXP-LEDGER-024 FR-EXP-LEDGER-030 金額未確認の請求は件数を返し、Excel 帳票は合計を予算書の表に混ぜず、請求・出金の合計は画面と一致する', async () => {
  const {summarizeLedger} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const {ledgerReport} = await import('../src/expenses/project-money/line-ledger-report.mjs');
  const book = ledgerOf([paidRow('P1', 40000, 4000, 44000, null)], {invoices: [['R1', 'S1', '2026-01-01', '2026-02-01', 100000, null, 10000], ['R2', 'S1', '2026-01-01', null, null, null, null]]});
  const summary = summarizeLedger(book, 'WH', '2026-12-03');
  assert.equal(summary.unconfirmed, 1);
  assert.equal(summary.unpaid, 110000 - 44000, '未確認の請求は未払残に入らない（件数で示す）');
  assert.deepEqual(summary.invoices.map(invoice => [invoice.id, invoice.status, invoice.gross]), [['R1', '一部支払', 110000], ['R2', '金額未確認', null]], '未確認の請求は額を推測せず、状態だけを出す');
  const pending = summary.disbursements.find(row => row.invoiceId === 'R2');
  assert.deepEqual([pending.status, pending.gross, pending.confirmed], ['金額未確認', null, false]);
  const sheets = Object.fromEntries(ledgerReport(book, summary).map(sheet => [sheet.name, sheet.rows]));
  assert.deepEqual(Object.keys(sheets), ['予算書', '案件合計', '請求リスト', '出金リスト']);
  assert.equal(sheets['予算書'].length, 1 + book.orders.length, '予算書の表は見出しと予算の行だけ（合計の行を混ぜない）');
  assert.ok(sheets['予算書'].slice(1).every(row => row[0] === 'WH' && row[1] != null));
  const column = (rows, name) => rows[0].indexOf(name);
  const sum = (rows, name) => rows.slice(1).reduce((total, row) => total + (row[column(rows, name)] ?? 0), 0);
  assert.equal(sum(sheets['請求リスト'], '未払残'), summary.unpaid);
  assert.equal(sum(sheets['出金リスト'], '確認済額（充当・税込）'), summary.paid);
  assert.equal(sum(sheets['予算書'], '着地見込（税抜）'), summary.forecast, '予算書の着地見込の列の合計は画面の着地見込と一致する');
  const totals = Object.fromEntries(sheets['案件合計'].slice(1).map(row => [row[1], row[2]]));
  assert.deepEqual([totals['金額未確認の請求（件）'], totals['未払残（税込・判明分）'], totals['支払確認済み（税込）']], [1, summary.unpaid, summary.paid]);
  // 源泉と振込額の列
  const withheld = summarizeLedger(ledgerOf([paidRow('P1', 100000, 10000, 99790, 10210)]), 'WH', '2026-12-03');
  const payments = ledgerReport(ledgerOf([]), withheld).find(sheet => sheet.name === '出金リスト').rows;
  assert.deepEqual([payments[1][column(payments, '源泉徴収額')], payments[1][column(payments, '振込額')]], [10210, 99790]);
});

test('FR-EXP-LEDGER-004 FR-EXP-LEDGER-064 台帳を読めるのはお金の1枚と同じ人で、書けるのは管理者の人と案件の財務の権限を持つ編集担当の人だけ（AI の経路・制作担当・別の組織は書けず、版も監査も残らない）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const production = await login('production@openingnight.invalid');
  const outsider = await login('outsider@other.invalid');
  const {projectId} = await addProject(db, 'FICT-LR');
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const ledger = {code: 'FICT-LR', budget: 1000, floor: 0.1, contractFee: null, producerFee: 0, orders: [['S1', '10', '撮影', null, 800, null]], invoices: [], payments: []};
  const withInvoice = {...ledger, invoices: [['R1', 'S1', '2026-12-01', '2026-12-31', 500, null, 50]]};
  const save = (cookie, previousVersion = 0, body = ledger) => call(cookie, path, {method: 'POST', payload: {previousVersion, ledger: body}});
  const versions = async () => Number((await db.get('SELECT COUNT(*) n FROM line_ledger_versions WHERE project_id=?', [projectId])).n);
  const audits = async () => Number((await db.get("SELECT COUNT(*) n FROM audit_log WHERE entity_type='line_ledger_version' AND entity_id=?", [String(projectId)])).n);

  // 管理者は読めて全部を書ける（editScope が all）
  const first = await call(admin, path);
  assert.deepEqual([first.status, first.body.version, first.body.ledger, first.body.editable, first.body.editScope], [200, 0, null, true, 'all']);
  assert.equal((await save(admin)).status, 201);
  // 財務の権限（編集での所属）を持つ編集担当は読めて、請求・出金・照合を書ける（editScope が claims）
  assert.equal((await call(editor, path)).status, 403, '所属が無いあいだは読めない');
  assert.equal((await save(editor, 1, withInvoice)).status, 403, '所属が無いあいだは書けない');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'production')", [projectId]);
  assert.equal((await call(editor, path)).status, 403, '制作の権限での所属では読めない');
  assert.equal((await save(editor, 1, withInvoice)).status, 403, '制作の権限での所属では書けない');
  await db.run("UPDATE project_memberships SET permission='edit' WHERE org_id=1 AND project_id=? AND user_id=2", [projectId]);
  const read = await call(editor, path);
  assert.deepEqual([read.status, read.body.version, read.body.editable, read.body.editScope, read.body.ledger], [200, 1, true, 'claims', ledger]);
  const added = await save(editor, 1, withInvoice);
  assert.deepEqual([added.status, added.body.version], [201, 2]);
  assert.deepEqual((await call(admin, path)).body.ledger, withInvoice);
  // 制作担当・別の組織は、有無を見せない同じ 403 で、読むことも書くこともできない
  for (const [who, cookie] of [['制作担当', production], ['別の組織', outsider]]) {
    for (const [label, result] of [['読む', await call(cookie, path)], ['書く', await save(cookie, 2, {...withInvoice, invoices: []})]]) {
      assert.equal(result.status, 403, `${who}が${label}`);
      assert.equal(result.body.ledger, undefined, `${who}が${label}: 台帳の中身を返さない`);
    }
  }
  // AI（サービストークン）の経路は読めるが、書けない。受け口の許可の一覧に無い書き込みは、台帳の判定の前に断られる
  const identity = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const aiApp = createApp({db, mode: 'worker', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
  const ai = async (method, payload) => {
    const response = await aiApp.request(`/api${path}`, {method, headers: payload ? {'content-type': 'application/json'} : {}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  const aiRead = await ai('GET');
  assert.deepEqual([aiRead.status, aiRead.body.version, aiRead.body.editable, aiRead.body.editScope], [200, 2, false, null]);
  assert.equal((await ai('POST', {previousVersion: 2, ledger: {...withInvoice, producerFee: 10}})).status, 403);
  // 断られた書き込みは、版も監査も残さない（管理者の1回と編集担当の1回だけ）
  assert.deepEqual([await versions(), await audits()], [2, 2]);
});

test('FR-EXP-LEDGER-065 編集担当の保存は、前の版から枠（案件コード・承認予算・管理下限・委託費・Pフィー・現場予算）が1つでも変われば何も書かずに 403 で変わった欄の名前を返し、台帳がまだ無い案件では始められない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const {projectId} = await addProject(db, 'FICT-LF');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const ledger = {code: 'FICT-LF', budget: 1000, floor: 0.1, contractFee: 300, producerFee: 0, orders: [['S1', '10', '撮影', null, 800, null]], invoices: [], payments: []};
  const save = (cookie, previousVersion, body) => call(cookie, path, {method: 'POST', payload: {previousVersion, ledger: body}});
  const versions = async () => Number((await db.get('SELECT COUNT(*) n FROM line_ledger_versions WHERE project_id=?', [projectId])).n);

  // 台帳がまだ無い案件では、編集担当は始められない（予算の登録は管理者）
  const start = await save(editor, 0, ledger);
  assert.deepEqual([start.status, start.body.error, await versions()], [403, '台帳を始める（予算を登録する）のは管理者です', 0]);
  assert.equal((await save(admin, 0, ledger)).status, 201);
  // 枠の欄を1つずつ変えると、その欄の名前を返して断る。版は増えない
  const cases = [
    ['budget', 2000, '承認予算'], ['floor', 0.2, '管理下限'], ['contractFee', 400, '委託費'], ['producerFee', 10, '予算内の自社Pフィー'],
    ['orders', [['S1', '10', '撮影', null, 900, null]], '現場予算'], ['orders', [...ledger.orders, ['S2', '20', '照明', null, 100, null]], '現場予算'],
  ];
  for (const [key, value, label] of cases) {
    const result = await save(editor, 1, {...ledger, [key]: value});
    assert.equal(result.status, 403, `${key} を変えた`);
    assert.equal(result.body.error, `${label}は管理者が直します。請求・出金・事務連絡の照合だけを直して保存してください`, `${key} を変えた`);
  }
  const two = await save(editor, 1, {...ledger, budget: 2000, contractFee: 400});
  assert.equal(two.body.error, '承認予算・委託費は管理者が直します。請求・出金・事務連絡の照合だけを直して保存してください');
  assert.equal(await versions(), 1);
  // 請求・出金・事務連絡の照合だけを変えた保存は通る
  const invoiced = {...ledger, invoices: [['R1', 'S1', '2026-12-01', '2026-12-31', 500, null, 50]]};
  assert.equal((await save(editor, 1, invoiced)).status, 201);
  const paid = {...invoiced, payments: [['P1', 'S1', 'R1', '2026-12-01', 500, '件名: 架空の振込連絡', 50, '2026-12-01', 550, 'S1', '支払済の連絡', null]]};
  assert.equal((await save(editor, 2, paid)).status, 201);
  // 管理者は枠も直せる
  assert.equal((await save(admin, 3, {...paid, budget: 2000})).status, 201);
  assert.equal(await versions(), 4);
});

test('FR-EXP-LEDGER-070 編集担当は既存実績の出金を足す・直す・種類を既存実績に変える保存ができず 403 で、管理者が入れた既存実績を残したままの保存と、除く保存は通る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const {projectId} = await addProject(db, 'FICT-LG');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const save = (cookie, previousVersion, body) => call(cookie, path, {method: 'POST', payload: {previousVersion, ledger: body}});
  const versions = async () => Number((await db.get('SELECT COUNT(*) n FROM line_ledger_versions WHERE project_id=?', [projectId])).n);
  const legacy = ['P1', 'S1', 'R1', '2026-11-01', 500, '架空の旧台帳', 50, null, null, null, '既存実績', null];
  const planned = ['P2', 'S1', 'R2', null, 300, null, 30, '2026-12-20', null, null, '支払予定の連絡', null];
  const ledger = {code: 'FICT-LG', budget: 1000, floor: 0.1, contractFee: null, producerFee: 0, orders: [['S1', '10', '撮影', null, 800, null]],
    invoices: [['R1', 'S1', '2026-11-01', '2026-11-01', 500, null, 50], ['R2', 'S1', '2026-11-05', '2026-12-20', 300, null, 30]], payments: [legacy, planned]};
  // 管理者は既存実績を入れて始められる
  assert.equal((await save(admin, 0, ledger)).status, 201);
  const refused = '既存実績の出金は管理者が入れます。事務連絡と照合する出金として直して保存してください';
  // 既存実績の行を足す・額を直す・照合の出金の種類を既存実績に変える保存は 403。版は増えない
  const cases = [
    ['足す', {...ledger, invoices: [...ledger.invoices, ['R3', 'S1', '2026-11-06', '2026-11-06', 100, null, 10]], payments: [...ledger.payments, ['P3', 'S1', 'R3', '2026-11-06', 100, null, 10, null, null, null, '既存実績', null]]}],
    ['額を直す', {...ledger, payments: [[...legacy.slice(0, 4), 400, ...legacy.slice(5)], planned]}],
    ['種類を変える', {...ledger, payments: [legacy, ['P2', 'S1', 'R2', '2026-11-30', 300, null, 30, '2026-12-20', null, null, '既存実績', null]]}],
  ];
  for (const [label, body] of cases) {
    const result = await save(editor, 1, body);
    assert.deepEqual([result.status, result.body.error], [403, refused], label);
  }
  assert.equal(await versions(), 1);
  // 既存実績をそのまま残し、照合の出金だけを直す保存は通る
  assert.equal((await save(editor, 1, {...ledger, payments: [legacy, [...planned.slice(0, 5), '件名: 架空の予定', ...planned.slice(6)]]})).status, 201);
  // 既存実績を除く保存も通る（支払確認済みは減る側）
  assert.equal((await save(editor, 2, {...ledger, payments: [planned]})).status, 201);
  // 管理者は既存実績を足せる
  assert.equal((await save(admin, 3, ledger)).status, 201);
  // 源泉の欄の無い11列の版の既存実績は、画面が12列にそろえて保存しても直したと数えない
  assert.equal((await save(admin, 4, {...ledger, payments: [legacy.slice(0, 11), planned]})).status, 201);
  assert.equal((await save(editor, 5, {...ledger, payments: [legacy, planned]})).status, 201);
  assert.equal(await versions(), 6);
});

test('FR-EXP-LEDGER-007 台帳の本文の形が外れていれば、理由の文つきの 400 で、版も監査も残さない（金額・率・行・ID・日付・版の番号）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db, 'FICT-VD');
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const base = {code: 'FICT-VD', budget: 1000, floor: 0.1, contractFee: null, producerFee: 0,
    orders: [['S1', '10', '撮影', '撮影社', 800, null]],
    invoices: [['R1', 'S1', '2026-01-01', '2026-02-01', 400, null, 40]],
    payments: []};
  // 行の一部の列だけを入れ替える（{列の番号: 値}）
  const withCells = (row, changes) => row.map((value, n) => (n in changes ? changes[n] : value));
  const payment = (changes = {}) => withCells(['P1', 'S1', 'R1', null, 400, null, 40, '2026-02-01', null, null, null, null], changes);
  const orderRow = (changes = {}) => withCells(['S1', '10', '撮影', '撮影社', 800, null], changes);
  const refuse = async (label, ledger, pattern, previousVersion = 0) => {
    const result = await call(cookie, path, {method: 'POST', payload: {previousVersion, ledger}});
    assert.equal(result.status, 400, label);
    assert.match(result.body.error, pattern, label);
  };
  await refuse('承認予算が0', {...base, budget: 0}, /承認予算を円単位で確認してください/);
  await refuse('承認予算が小数', {...base, budget: 1.5}, /承認予算を円単位/);
  await refuse('承認予算が上限（1兆円）超', {...base, budget: 1_000_000_000_001}, /承認予算を円単位/);
  await refuse('自社Pフィーが負', {...base, producerFee: -1}, /自社Pフィーを円単位/);
  await refuse('契約委託費が負', {...base, contractFee: -1}, /契約委託費を円単位/);
  await refuse('管理下限が10%未満', {...base, floor: 0.09}, /管理下限は10〜100%/);
  await refuse('予算配分が小数', {...base, orders: [orderRow({4: 800.5})]}, /予算配分を円単位/);
  await refuse('費目・業務が空', {...base, orders: [orderRow({2: ''})]}, /S1の費目・業務が空欄です/);
  await refuse('現場予算のIDが重複（大文字小文字を区別しない）', {...base, orders: [orderRow(), orderRow({0: 's1'})]}, /現場予算のIDが空欄・重複または不正です/);
  await refuse('IDに使えない文字', {...base, orders: [orderRow({0: 'S*1'})]}, /現場予算のIDが空欄・重複または不正です/);
  await refuse('現場予算の行数が200を超える', {...base, orders: Array.from({length: 201}, (_, n) => orderRow({0: 'S' + n}))}, /現場予算の行数を確認してください/);
  await refuse('請求の受領日が実在しない日', {...base, invoices: [['R1', 'S1', '2026-02-30', null, 400, null, 40]]}, /R1の管理No・受領日・支払期日を確認してください/);
  await refuse('請求が無い予算行を指す', {...base, invoices: [['R1', 'S9', '2026-01-01', null, 400, null, 40]]}, /R1の管理No/);
  await refuse('請求額が0', {...base, invoices: [['R1', 'S1', '2026-01-01', null, 0, null, 40]]}, /請求額を円単位/);
  await refuse('出金の列の数が違う', {...base, payments: [payment().slice(0, 8)]}, /出金の形式を確認してください/);
  await refuse('出金予定日が無い', {...base, payments: [payment({7: null})]}, /P1の出金予定日を入力してください/);
  await refuse('実出金日が今日より先', {...base, payments: [payment({3: '2999-01-01', 10: '支払済の連絡'})]}, /P1の実出金日を確認してください/);
  await refuse('出金が結ぶ請求が別の予算行のもの', {...base, orders: [...base.orders, orderRow({0: 'S2'})], payments: [payment({1: 'S2'})]}, /P1の予算行・請求IDを確認してください/);
  await refuse('出金の事務連絡の種類が知らない語', {...base, payments: [payment({10: '連絡済み'})]}, /事務連絡の種類を確認してください/);
  await refuse('台帳の案件コードが違う', {...base, code: 'FICT-OTHER'}, /案件コードが一致しません/);
  for (const previousVersion of [-1, 1.5, '0', null]) await refuse(`版の番号 ${previousVersion}`, base, /版または入力サイズを確認してください/, previousVersion);
  const omitted = await call(cookie, path, {method: 'POST', payload: {ledger: base}});
  assert.deepEqual([omitted.status, omitted.body.error], [400, '版または入力サイズを確認してください'], '版の番号を送らない');
  const none = await call(cookie, path);
  assert.deepEqual([none.body.version, none.body.ledger], [0, null], '断った本文は版として残らない');
  assert.equal(Number((await db.get("SELECT COUNT(*) n FROM audit_log WHERE entity_type='line_ledger_version' AND entity_id=?", [String(projectId)])).n), 0);
  // 同じ本文の境界: 予算配分と請求は上限ちょうどまで通る（上限の1つ外が上で断られている）
  const edge = {...base, budget: 1_000_000_000_000, orders: [orderRow({4: 1_000_000_000_000})], invoices: []};
  assert.equal((await call(cookie, path, {method: 'POST', payload: {previousVersion: 0, ledger: edge}})).status, 201);
});

test('FR-EXP-LEDGER-007 行数の上限（現場予算200・請求500・出金500）と、版として保存する JSON の大きさ（500,000バイト）は、ちょうどまで通り、1つ外を断る。本文の上限（512,000バイト）を超えれば 413', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db, 'FICT-LIM');
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const base = {code: 'FICT-LIM', budget: 1_000_000, floor: 0.1, contractFee: null, producerFee: 0, orders: [], invoices: [], payments: []};
  const orderRows = (count) => Array.from({length: count}, (_, n) => ['S' + n, '10', '撮影', '撮影社', 1, null]);
  const invoiceRows = (count) => Array.from({length: count}, (_, n) => ['R' + n, 'S0', '2026-01-01', null, 1, null, 0]);
  const directRows = (count) => Array.from({length: count}, (_, n) => ['D' + n, 'S0', null, null, 1, null, 0, '2026-02-01', null, null, null, null]);
  let version = 0;
  const post = (ledger) => call(cookie, path, {method: 'POST', payload: {previousVersion: version, ledger}});
  const save = async (label, ledger) => {
    const result = await post(ledger);
    assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.body).slice(0, 200)}`);
    version = result.body.version;
  };
  const refuse = async (label, ledger, pattern, status = 400) => {
    const result = await post(ledger);
    assert.equal(result.status, status, label);
    assert.match(result.body.error, pattern, label);
  };
  // 行数: 上限ちょうどは通り、1行多いと、その表の名前の文で断る
  await save('現場予算200・請求500・出金500', {...base, orders: orderRows(200), invoices: invoiceRows(500), payments: directRows(500)});
  await refuse('現場予算201', {...base, orders: orderRows(201)}, /現場予算の行数を確認してください/);
  await refuse('請求501', {...base, orders: orderRows(1), invoices: invoiceRows(501)}, /請求の行数を確認してください/);
  await refuse('出金501', {...base, orders: orderRows(1), payments: directRows(501)}, /出金の行数を確認してください/);
  assert.equal((await call(cookie, path)).body.version, 1, '断った本文は版にならない');
  // 版として保存する JSON の大きさ: ちょうど 500,000 バイトまで通る（本文の上限 512,000 の内側）
  const sizeOf = (ledger) => new TextEncoder().encode(JSON.stringify(ledger)).length;
  const sized = (target) => {
    const rows = Array.from({length: 200}, (_, n) => ['S' + n, '10', 'x'.repeat(1000), 'y'.repeat(1000), 1, null]);
    const extra = target - sizeOf({...base, orders: rows});
    assert.ok(extra > 0 && extra < 200 * 1000, '行の長さの上限（2000字）の内側で目標の大きさに届く');
    const share = Math.floor(extra / 200), rest = extra % 200;
    for (const [n, row] of rows.entries()) row[2] += 'x'.repeat(share + (n < rest ? 1 : 0));
    const ledger = {...base, orders: rows};
    assert.equal(sizeOf(ledger), target);
    return ledger;
  };
  await save('ちょうど 500,000 バイト', sized(500_000));
  await refuse('500,001 バイト', sized(500_001), /版または入力サイズを確認してください/);
  await refuse('本文が 512,000 バイトを超える', sized(512_100), /入力は500KB以内です/, 413);
  assert.equal((await call(cookie, path)).body.version, 2, '断った本文は版にならない');
  assert.equal(Number((await db.get("SELECT COUNT(*) n FROM audit_log WHERE entity_type='line_ledger_version' AND entity_id=?", [String(projectId)])).n), 2);
});

test('FR-EXP-LEDGER-008 請求書の原本を結ぶ保存は、その案件に保管した原本だけを通す。前の版がすでに結んだ原本と、原本を持たない freee の記録は確かめ直さない', async (t) => {
  const db = await openTestDb({t});
  const objects = new Set();
  const reads = [];
  const invoiceStorage = {readBusinessObject: async (key, options) => { reads.push(key); return objects.has(key) ? {size: 1} : null; }};
  const {login, call} = await appWithLogin(db, {invoiceStorage});
  const cookie = await login('admin@openingnight.invalid');
  const {projectId} = await addProject(db, 'FICT-OD');
  const {projectId: other} = await addProject(db, 'FICT-OD2');
  const path = `/expenses/projects/${projectId}/line-ledger`;
  const hash = 'a'.repeat(64);
  const keyIn = (project) => `${documentKey(1, project, hash)}original`;
  const book = (documents, producerFee = 0) => ({code: 'FICT-OD', budget: 1000, floor: 0.1, contractFee: null, producerFee,
    orders: [['S1', '10', '撮影', '撮影社', 800, null]], invoices: [['R1', 'S1', '2026-01-01', null, 400, null, 40], ['R2', 'S1', '2026-01-02', null, 400, null, 40]],
    payments: [], invoiceDocuments: documents});
  const post = (previousVersion, ledger) => call(cookie, path, {method: 'POST', payload: {previousVersion, ledger}});
  const withOriginal = [{invoiceId: 'R1', name: 'a.pdf', hash}];
  const NEEDS_ORIGINAL = 'この案件に保管した原本を選んでください';
  // 原本が保管されていなければ断る
  const missing = await post(0, book(withOriginal));
  assert.deepEqual([missing.status, missing.body.error], [400, NEEDS_ORIGINAL]);
  // 別の案件に保管された原本は、この案件のものではない
  objects.add(keyIn(other));
  assert.equal((await post(0, book(withOriginal))).status, 400);
  // 原本を持たない freee の記録だけなら、置き場を見に行かずに通る
  const readsBefore = reads.length;
  assert.equal((await post(0, book([{invoiceId: 'R2', freee: '登録済み', ref: '取引1'}]))).status, 201);
  assert.equal(reads.length, readsBefore, 'freee の記録だけの保存は置き場を読まない');
  // この案件の置き場に原本があれば通る
  objects.add(keyIn(projectId));
  assert.equal((await post(1, book([...withOriginal, {invoiceId: 'R2', freee: '登録済み'}]))).status, 201);
  // 前の版がすでに結んでいる原本は、置き場から消えていても保存のたびには確かめ直さない（直せなくならない）
  objects.delete(keyIn(projectId));
  const resaved = await post(2, book([...withOriginal, {invoiceId: 'R2', freee: '登録済み'}], 10));
  assert.deepEqual([resaved.status, resaved.body.version], [201, 3]);
  // 新しく結ぶ別の原本は、置き場に無ければやはり断る
  const another = [...withOriginal, {invoiceId: 'R2', name: 'b.pdf', hash: 'b'.repeat(64)}];
  assert.equal((await post(3, book(another, 10))).status, 400);
});

test('FR-EXP-LEDGER-068 共有用の制作費管理 Excel から台帳を始める前の確かめ: 書き出して読み戻した Excel の件数・額を返し、別の案件コード・共有用でない Excel・不正な行は理由つきで断る', async () => {
  const {ledgerImport, LEGACY_KIND} = await import('../src/expenses/project-money/line-ledger-model.mjs');
  const {encodeXlsx, decodeXlsx} = await import('../src/xlsx.mjs');
  const row = (...cells) => Object.assign(Array(10).fill(null), cells);
  const sheets = (code, invoiceAmount = 100000) => [
    {name: '案件サマリー', rows: [['案件コード（基幹と同じ表記）', code], ['承認予算', 1000000], ['管理下限', 0.1], ...Array(21).fill(['']), ['委託費', null], ['自社Pフィー', 50000]]},
    {name: '現場予算', rows: [['管理No'], ['S1', '10', '撮影', '架空撮影社', 300000, 280000], ['S2', '20', '美術', '架空美術社', 200000, null], ['S3', '30', '録音', '架空録音社', 100000, null]]},
    {name: '請求', rows: [['請求ID'], row('R1', 'S1', '2026-01-10', '2026-02-28', invoiceAmount, null, null, null, null, 10000), row('R2', 'S2', '2026-01-15', null, null, null, null, null, null, null)]},
    {name: '出金', rows: [['出金ID'], row('P1', 'S1', 'R1', '2026-02-28', 100000, '架空の件名', null, null, 10000)]},
  ];
  const read = list => decodeXlsx(encodeXlsx(list), {formulas: 'cached'});
  const result = ledgerImport(read(sheets('WH')), 'WH', '2026-12-05');
  assert.deepEqual(result.counts, {orders: 3, invoices: 2, payments: 1});
  assert.deepEqual([result.book.code, result.book.budget, result.book.floor, result.book.producerFee, result.book.contractFee], ['WH', 1000000, 0.1, 50000, null]);
  assert.equal(result.book.payments[0][10], LEGACY_KIND, '共有用 Excel の出金は既存実績として入る');
  assert.deepEqual([result.summary.paid, result.summary.unpaid, result.summary.unconfirmed], [110000, 0, 1], '支払済の既存実績は確認済み、額の無い請求は未確認の件数に出る');
  // 別の案件の Excel は、どちらの案件コードかを示して断る
  assert.throws(() => ledgerImport(read(sheets('ZZ')), 'WH', '2026-12-05'), /Excel の案件コード「ZZ」が、この案件「WH」と違います/);
  // 共有用でない Excel（案件サマリーの見出しが違う・シートが無い）
  assert.throws(() => ledgerImport(read([{name: '案件サマリー', rows: [['別の表', 'WH']]}, ...sheets('WH').slice(1)]), 'WH', '2026-12-05'), /共有用の制作費管理Excelを選んでください/);
  assert.throws(() => ledgerImport(read(sheets('WH').slice(0, 3)), 'WH', '2026-12-05'), /出金シートがありません/);
  // 円でない額（小数）の行は、保存の確かめと同じ理由で断る
  assert.throws(() => ledgerImport(read(sheets('WH', 100000.5)), 'WH', '2026-12-05'), /円単位で確認してください/);
  // 空のセル（空文字）は値なしとして読む（委託費・最新見込額の空文字で断らない）
  const blanks = sheets('WH');
  blanks[0].rows[24] = ['委託費', ''];
  blanks[1].rows[1] = ['S1', '10', '撮影', '架空撮影社', 300000, ''];
  const blank = ledgerImport(blanks, 'WH', '2026-12-05');
  assert.deepEqual([blank.book.contractFee, blank.book.orders[0][5]], [null, null]);
  // 数のセルの ID は文字にそろえ、請求・出金の結びも文字で残る
  const numeric = sheets('WH');
  numeric[1].rows[1] = [101, 10, '撮影', '架空撮影社', 300000, 280000];
  numeric[2].rows[1] = row(201, 101, '2026-01-10', '2026-02-28', 100000, null, null, null, null, 10000);
  numeric[3].rows[1] = row(301, 101, 201, '2026-02-28', 100000, '架空の件名', null, null, 10000);
  const ids = ledgerImport(read(numeric), 'WH', '2026-12-05').book;
  assert.deepEqual([ids.orders[0].slice(0, 2), ids.invoices[0].slice(0, 2), ids.payments[0].slice(0, 3)], [['101', '10'], ['201', '101'], ['301', '101', '201']]);
  // 大文字と小文字だけ違う出金IDは重複として断る
  const twice = sheets('WH');
  twice[3].rows.push(row('p1', 'S1', 'R1', '2026-02-28', 0, null, null, null, 0));
  assert.throws(() => ledgerImport(read(twice), 'WH', '2026-12-05'), /重複/);
  // 実出金日が未来の既存実績は断る
  const future = sheets('WH');
  future[3].rows[1] = row('P1', 'S1', 'R1', '2026-12-06', 100000, '架空の件名', null, null, 10000);
  assert.throws(() => ledgerImport(read(future), 'WH', '2026-12-05'), /実出金日/);
});
