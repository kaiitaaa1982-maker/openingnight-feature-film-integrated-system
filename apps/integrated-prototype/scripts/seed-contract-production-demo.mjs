#!/usr/bin/env node
// 型「受託制作」の架空の案件（作品1つ）を、使い捨ての SQLite に1つ作る（verify の取り分の条件のレシピの前提。core の .claude/skills/verify/features/remainder-terms.md）。
// 案件の型は登録の受け口が受けない（企画の登録は型「制作」だけ）ので、企画の store の createProject で作る。契約の版・予算書・実費・取り分の条件は、
// レシピが画面と受け口で入れる。
//   node scripts/seed-contract-production-demo.mjs --db <SQLiteのパス> --code <案件コード>
// ・--db の指定は必須。data/integrated.sqlite には書かない。本番の D1・Cloudflare・設定・秘密値には触れない
// ・同じコードの案件があれば何も書かず、その案件の ID を出す（何度流しても増えない）。出力は {projectId, workId} の JSON 1行。数字・名前はすべて架空
//
// seedContractProductionMoneyDemo は、デモの組織（DEMO-SALES）に受託制作の案件を2つ入れる seed-all-demo.mjs の節 contract-production
// （会社ルートの plans/2026-11-30-demo-real-parity.md。verify の project-money・remainder-terms・remainder-amounts をデモの組織で試せるようにする）。
// 案件だけは上の seedContractProductionDemo で作り、契約の版・予算書の版と確定・実費の行と確認・取引先・取り分の条件の版は、人が画面でするのと同じ受け口を
// 架空のデモ管理者で呼んで入れる。原本を書かないので、本番・staging のデモの組織へ入れる記録（seed-all-demo.mjs --record --only contract-production）にできる。
//   FICT-DEMO-CP1: 契約の版（総製作費 950万円・制作委託費率 8%）・予算書の確定版（直接 900万円・予備費 50万円）・確認済みの実費 800万円・条件の版1
//                  （フィーは予算書の外。自社 30万円・プロデューサー 20万円、行き先は会社 60%・ラインプロデューサー 40%、赤字は制作会社が全部負う）。
//                  お金の1枚に 残金 120万円・行き先の帯（会社 72万円・個人 48万円）・会社に残る 178万円が出る
//   FICT-DEMO-CP2: 同じ契約の版と予算書の確定版、実費は確認済み 300万円と未確認 150万円、条件の版なし。お金の1枚に「未確認 1行」のカードと
//                  「取り分 未入力」「条件を入れる」が出て、条件の画面で版を白紙から入れられる
//
// seedContractProductionOriginalDemo は、seed-all-demo.mjs の節 contract-production-original（代表 2026-12-01）。CP1 の作品の保管庫に架空の契約書の原本
// （中身は読まない1ページの小さな PDF）を、人が画面でするのと同じ受け口（POST /api/preprod/works/:workId/documents）で1通置き、それを指す条件の版2
// （値は版1と同じ。「契約書で確かめた」は付けない）を足す。デモの組織で、お金の1枚の行き先のカードの「契約書で確かめた」→「決める」→ 締めた、まで試せる。
// 原本（本番では R2 に置く列 source_documents.content_base64）を書くので、本番・staging のデモの組織へ入れる記録（seed-record-to-sql.mjs）にはできない。
// 原本を書かない節 contract-production と分けたのは、そちらを記録にできるままにするため（経費の原本の例・撮影現場の記録の節と同じ扱い）
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {createProject} from '../src/planning/planning-store.mjs';
import {SALES_DEMO} from './seed-sales-demo.mjs';
import {ensureExpenseDemoSettings} from './seed-expense-support.mjs';

const app = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CODE = /^FICT-[A-Z0-9-]{1,40}$/;

export async function seedContractProductionDemo(db, {code, orgId = 1, createdBy = 1}) {
  if (!CODE.test(code)) throw new Error(`案件コードは FICT- で始まる英大文字・数字・- で渡します: ${code}`);
  const found = await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [orgId, code]);
  const projectId = found ? Number(found.id) : await createProject(db, orgId, {code, title: `架空の受託制作 ${code.slice(5)}`, projectType: 'contract_production',
    earningType: 'contract_work', baseAmountYen: null, revenueRateBps: null, counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null,
    note: null, stage: null}, {createdBy});
  const work = await db.get('SELECT id FROM works WHERE org_id=? AND project_id=? ORDER BY id LIMIT 1', [orgId, projectId])
    ?? await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(?,?,?,?) RETURNING id', [orgId, projectId, `${code}-W1`, '架空の作品']);
  return {projectId, workId: Number(work.id)};
}

const actual = (spentOn, categoryCode, payeeName, exTaxYen) => ({spentOn, categoryCode, payeeName, incTaxYen: exTaxYen + exTaxYen / 10, exTaxYen, taxYen: exTaxYen / 10,
  entryMethod: 'human'});
const CONTRACT = Object.freeze({previousVersionNo: 0, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]});
const BUDGET = Object.freeze({reason: '架空の版（デモ）', managementFeeYen: 0, contingencyYen: 500000,
  lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]});

export const CONTRACT_PRODUCTION_DEMO = Object.freeze({
  partners: Object.freeze([
    Object.freeze({code: 'FICT-DEMO-CP-LP', name: '架空のラインプロデューサー（デモ）', kind: 'other'}),
    Object.freeze({code: 'FICT-DEMO-CP-PR', name: '架空のプロデューサー（デモ）', kind: 'other'}),
  ]),
  projects: Object.freeze([
    Object.freeze({code: 'FICT-DEMO-CP1', contract: CONTRACT, budget: BUDGET, terms: true,
      lines: [actual('2026-10-01', 'B', '架空俳優事務所', 5500000), actual('2026-10-02', 'F', '架空機材店', 2500000)], unchecked: []}),
    Object.freeze({code: 'FICT-DEMO-CP2', contract: CONTRACT, budget: BUDGET, terms: false,
      lines: [actual('2026-10-05', 'B', '架空俳優事務所', 3000000)], unchecked: [actual('2026-10-06', 'F', '架空機材店', 1500000)]}),
  ]),
});

// 条件の版（受け手 = 自社・ラインプロデューサー・プロデューサー。partySeq は受け手の並びの1始まり）。版1は原本を指さず、版2は原本を指す（どちらも未確認）
const termsBody = ([lineProducerId, producerId], {previousVersionNo = 0, sourceDocumentId = null} = {}) => ({previousVersionNo,
  ...(sourceDocumentId ? {sourceDocumentId} : {}), feePlacement: 'outside', receivingAccount: 'company_account', deficitBearing: 'company_all',
  parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lineProducerId, role: 'line_producer', legalForm: 'individual'},
    {side: 'external', partnerId: producerId, role: 'producer', legalForm: 'individual'}],
  fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
  destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}]});

const countOf = async (db, sql, params) => Number((await db.get(sql, params)).n);

// デモの組織の架空の管理者として受け口を呼ぶ口（人が画面でするのと同じ受け口を通す）
async function demoAdminCaller(db, orgId) {
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`${method} ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 600)}`);
    return data;
  };
  const session = (await call('GET', '/session')).user;
  if (session.orgId !== orgId) throw new Error(`架空の管理者が ${SALES_DEMO.orgCode} で入れていません`);
  return {call, session};
}

export async function seedContractProductionMoneyDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  if (!org) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} がありません（売上の架空データを先に入れる）`};
  const orgId = Number(org.id);
  const {call, session} = await demoAdminCaller(db, orgId);

  const added = {newProjects: 0, partners: 0, contracts: 0, budgets: 0, lines: 0, checks: 0, terms: 0};
  const partnerIds = [];
  for (const partner of CONTRACT_PRODUCTION_DEMO.partners) {
    let row = await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, partner.code]);
    if (!row) { await call('POST', '/partners', partner); row = await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, partner.code]); added.partners += 1; }
    partnerIds.push(Number(row.id));
  }
  const projects = [];
  for (const spec of CONTRACT_PRODUCTION_DEMO.projects) {
    if (!(await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [orgId, spec.code]))) added.newProjects += 1;
    const {projectId, workId} = await seedContractProductionDemo(db, {code: spec.code, orgId, createdBy: session.id});
    const has = (table, column, id) => countOf(db, `SELECT COUNT(*) AS n FROM ${table} WHERE org_id=? AND ${column}=?`, [orgId, id]);
    if (await has('contract_production_versions_v2', 'project_id', projectId) === 0) {
      await call('POST', `/planning/projects/${projectId}/contract-versions`, spec.contract);
      added.contracts += 1;
    }
    if (await has('budget_versions', 'project_id', projectId) === 0) {
      await call('POST', `/planning/projects/${projectId}/budget/versions`, spec.budget);
      await call('POST', `/planning/projects/${projectId}/budget/fixes`, {action: 'fix', versionNo: 1, reason: '架空の確定（デモ）'});
      added.budgets += 1;
    }
    if (await has('production_actual_lines', 'work_id', workId) === 0) {
      const checked = (await call('POST', `/expenses/works/${workId}/actual-lines`, {lines: spec.lines})).lineIds;
      await call('POST', `/expenses/works/${workId}/actual-lines/checks`, {lineIds: checked});
      if (spec.unchecked.length) await call('POST', `/expenses/works/${workId}/actual-lines`, {lines: spec.unchecked});
      added.lines += spec.lines.length + spec.unchecked.length;
      added.checks += checked.length;
    }
    if (spec.terms && await has('remainder_terms_versions', 'project_id', projectId) === 0) {
      await call('POST', `/expenses/projects/${projectId}/remainder-terms/versions`, termsBody(partnerIds));
      added.terms += 1;
    }
    projects.push({code: spec.code, projectId, workId});
  }
  log(`受託制作: 案件 ${added.newProjects}件・取引先 ${added.partners}件・契約の版 ${added.contracts}件・予算書の確定版 ${added.budgets}件・実費 ${added.lines}行（うち確認済み ${added.checks}行）・条件の版 ${added.terms}件`);
  return {skipped: Object.values(added).every((n) => n === 0), projects, ...added};
}

// CP1 の条件の版が指す、架空の契約書の原本（節 contract-production-original）
export const CONTRACT_PRODUCTION_ORIGINAL = Object.freeze({projectCode: 'FICT-DEMO-CP1', fileName: 'FICT-DEMO-CP1-架空の制作委託契約書.pdf',
  mediaType: 'application/pdf', category: 'contract'});
// 1ページの架空の PDF（中身は読まない。原本の印にするだけ）
export const fictionalContractPdf = () => Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%FICT-DEMO-CP1 fictional contract (demo)\n%%EOF\n');

export async function seedContractProductionOriginalDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  if (!org) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} がありません（売上の架空データを先に入れる）`};
  const orgId = Number(org.id);
  const spec = CONTRACT_PRODUCTION_ORIGINAL;
  const project = await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [orgId, spec.projectCode]);
  const work = project && await db.get('SELECT id FROM works WHERE org_id=? AND project_id=? ORDER BY id LIMIT 1', [orgId, project.id]);
  if (!work) return {skipped: true, reason: `案件 ${spec.projectCode} がありません（節 contract-production を先に流す）`};
  const projectId = Number(project.id);
  const {call} = await demoAdminCaller(db, orgId);
  const terms = await call('GET', `/expenses/projects/${projectId}/remainder-terms`);
  if (!terms.current) return {skipped: true, reason: `案件 ${spec.projectCode} に条件の版がありません（節 contract-production を先に流す）`};
  // 入れ済み（いまの条件の版が原本を指す）なら何も書かない（何度流しても増えない）
  if (terms.current.sourceDocumentId) return {skipped: true, projectId, documentId: terms.current.sourceDocumentId, termsVersionNo: terms.latestVersionNo};
  // 同じ原本（同じ中身の SHA-256）がもう組織にあれば置かない。原本を置いたあと条件の版を足す前に止まった流し方を流し直しても、PDF を2通にしない
  const bytes = fictionalContractPdf();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const placed = await db.get('SELECT id FROM source_documents WHERE org_id=? AND sha256=?', [orgId, sha256]);
  const document = placed ? {id: Number(placed.id), reused: true}
    : await call('POST', `/preprod/works/${Number(work.id)}/documents`, {fileName: spec.fileName, mediaType: spec.mediaType, category: spec.category,
      base64: bytes.toString('base64')});
  const partnerIds = [];
  for (const partner of CONTRACT_PRODUCTION_DEMO.partners) {
    const row = await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, partner.code]);
    if (!row) return {skipped: true, reason: `取引先 ${partner.code} がありません（節 contract-production を先に流す）`};
    partnerIds.push(Number(row.id));
  }
  const added = await call('POST', `/expenses/projects/${projectId}/remainder-terms/versions`,
    termsBody(partnerIds, {previousVersionNo: terms.latestVersionNo, sourceDocumentId: document.id}));
  log(`受託制作の契約書の原本: 案件 ${spec.projectCode} に架空の PDF ${document.reused ? 'は置き済みのものを使い' : '1通と'}、それを指す条件の版${added.versionNo}（未確認）`);
  return {skipped: false, projectId, documentId: document.id, documentReused: Boolean(document.reused), termsVersionNo: added.versionNo};
}

// seedContractProductionPayoutDemo は、seed-all-demo.mjs の節 contract-production-payout（会社ルートの plans/2026-11-28-production-money-line.md の手順12）。
// 締めた受託制作の案件 FICT-DEMO-CP3 を1つ作り（CP1 と同じ契約の版・予算書の確定版・確認済みの実費 800万円・条件の版1〈契約書で確かめた。架空の契約書の原本を指す〉と
// 締め1。行き先は会社 72万円・個人 48万円）、デモの組織の経費の会計の設定（費用区分・税区分・源泉区分・現預金の科目。scripts/seed-expense-support.mjs の
// ensureExpenseDemoSettings。入れ済みなら何もしない）をそろえる。お金の1枚の「渡す」のカードで、個人の行を渡す → 経費で整える → 出金 → 渡した、まで試せる。
// 渡すは押さない（人が画面で押す）。人が画面でするのと同じ受け口を架空のデモ管理者で呼んで入れる。契約書の原本（本番では R2 に置く列）を書くので、
// 本番・staging の記録では --only から外す（節 contract-production-original と同じ）。先に節 contract-production（取引先）を流す
export const CONTRACT_PRODUCTION_PAYOUT = Object.freeze({projectCode: 'FICT-DEMO-CP3', fileName: 'FICT-DEMO-CP3-架空の制作委託契約書.pdf', mediaType: 'application/pdf',
  category: 'contract'});
// CP3 の架空の PDF（CP1 の原本と中身を変えて、別の原本にする）
const fictionalPayoutPdf = () => Buffer.from(fictionalContractPdf().toString('latin1').replace('%FICT-DEMO-CP1 fictional contract (demo)', '%FICT-DEMO-CP3 fictional contract (demo)'),
  'latin1');

export async function seedContractProductionPayoutDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  if (!org) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} がありません（売上の架空データを先に入れる）`};
  const orgId = Number(org.id);
  const partnerIds = [];
  for (const partner of CONTRACT_PRODUCTION_DEMO.partners) {
    const row = await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, partner.code]);
    if (!row) return {skipped: true, reason: `取引先 ${partner.code} がありません（節 contract-production を先に流す）`};
    partnerIds.push(Number(row.id));
  }
  const spec = CONTRACT_PRODUCTION_PAYOUT;
  const found = await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [orgId, spec.projectCode]);
  // 締めの記録がある（入れ済み）なら何も書かない（何度流しても増えない）
  if (found && Number((await db.get('SELECT COUNT(*) AS n FROM remainder_closings WHERE org_id=? AND project_id=?', [orgId, found.id])).n) > 0) {
    return {skipped: true, projectId: Number(found.id)};
  }
  const {call, session} = await demoAdminCaller(db, orgId);
  const {projectId, workId} = await seedContractProductionDemo(db, {code: spec.projectCode, orgId, createdBy: session.id});
  const has = (table, column, id) => countOf(db, `SELECT COUNT(*) AS n FROM ${table} WHERE org_id=? AND ${column}=?`, [orgId, id]);
  const cp1 = CONTRACT_PRODUCTION_DEMO.projects.find((p) => p.code === 'FICT-DEMO-CP1');
  if (await has('contract_production_versions_v2', 'project_id', projectId) === 0) await call('POST', `/planning/projects/${projectId}/contract-versions`, cp1.contract);
  if (await has('budget_versions', 'project_id', projectId) === 0) {
    await call('POST', `/planning/projects/${projectId}/budget/versions`, cp1.budget);
    await call('POST', `/planning/projects/${projectId}/budget/fixes`, {action: 'fix', versionNo: 1, reason: '架空の確定（デモ）'});
  }
  if (await has('production_actual_lines', 'work_id', workId) === 0) {
    const lineIds = (await call('POST', `/expenses/works/${workId}/actual-lines`, {lines: cp1.lines})).lineIds;
    await call('POST', `/expenses/works/${workId}/actual-lines/checks`, {lineIds});
  }
  if (await has('remainder_terms_versions', 'project_id', projectId) === 0) {
    // 同じ原本（同じ中身の SHA-256）がもう組織にあれば置かない（途中で止まった流し方を流し直しても PDF を2通にしない）
    const bytes = fictionalPayoutPdf();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const placed = await db.get('SELECT id FROM source_documents WHERE org_id=? AND sha256=?', [orgId, sha256]);
    const document = placed ? {id: Number(placed.id)} : await call('POST', `/preprod/works/${workId}/documents`, {fileName: spec.fileName, mediaType: spec.mediaType,
      category: spec.category, base64: bytes.toString('base64')});
    await call('POST', `/expenses/projects/${projectId}/remainder-terms/versions`, {...termsBody(partnerIds, {sourceDocumentId: document.id}), contractChecked: true});
  }
  const money = await call('GET', `/expenses/projects/${projectId}/money`);
  const closed = await call('POST', `/expenses/projects/${projectId}/remainder-closings`, {previousClosingNo: money.close.latestNo, ...money.close.expect});
  // 経費の会計の設定（費用区分・税区分・源泉区分・現預金の科目）。渡すで起きた経費の行を、経費集計シートの「整備」で整えられるようにする
  const settings = await ensureExpenseDemoSettings(db, orgId, (path, payload) => call('POST', path, payload));
  log(`受託制作の渡す: 案件 ${spec.projectCode} を締め${closed.closingNo}まで入れ、経費の会計の設定（費用区分 ${Object.keys(settings.categories).length}）をそろえた`);
  return {skipped: false, projectId, workId, closingNo: closed.closingNo};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : null; };
  const file = value('--db');
  const code = value('--code');
  if (!file || !code) {
    process.stderr.write('使い方: node scripts/seed-contract-production-demo.mjs --db <SQLiteのパス> --code <案件コード>\n');
    process.exit(2);
  }
  if (resolve(file) === resolve(app, 'data/integrated.sqlite')) {
    process.stderr.write('data/integrated.sqlite には書きません（使い捨ての DB を渡してください）\n');
    process.exit(2);
  }
  const db = new LocalDatabase(resolve(file));
  process.stdout.write(`${JSON.stringify(await seedContractProductionDemo(db, {code}))}\n`);
}
