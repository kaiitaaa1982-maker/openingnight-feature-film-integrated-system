#!/usr/bin/env node
// DEMO-LIBRARY の放送の売上（流通ID B001 放送_FLAT・B002 放送_RS）から、放送の契約・許諾回数・放送枠・実放送・売上の紐付けを架空で作る。
// 放送の売上とウィンドウの一覧（GET /api/broadcast/ledger）の中身になる。値の決まり（試験はこの決まりから期待値を書き下す）:
// - 契約は「作品×放送局×契約期間」。FLAT の行は固定データの FLAT 期間（flat_start_on〜flat_end_on）が契約期間で、契約額は FLAT の金額（税抜）。
//   期間の無い行（RS）は、同じ作品×局の売上の月が続く間を1つの契約にまとめ（1か月でも空けば別の契約）、契約期間はその最初の月の1日〜最後の月の末日。
//   RS の契約額は未確認（空欄）。暦に無い日付（2025-09-31 など）は読まず、その日付を未確認（空欄）にする
// - 契約1件ごとに、販売契約（販路は放送）と、局ごとの取引先別リスト「放送の許諾（架空）」の明細（契約を指す）と、その明細の許諾回数を作る。
//   契約は作品・局・開始日の順に並べて1から番号を振り（契約コード LBC-0001…）、番号を n として
//   許諾回数は FLAT が 2＋(n mod 3)、RS が売上の月の数×2
// - 放送枠は契約の売上の月ごとに1つ（局名は取引先名、取引先は局）。期間はその月と契約期間の重なり（重ならなければその月の全体）。
//   予定回数は、FLAT で売上の月が1つなら許諾回数、それ以外は 1＋(n mod 2)。状態は確定まで進める（一次申請→仮押さえ→最終申請→確定）。
//   同じ作品・月・局の枠が先の契約で作られていれば、その枠に売上を紐付ける（放送枠の二重登録の決まり）
// - 実放送は n mod 5 = 1 の契約の、契約期間と重なる最初の枠にだけ1件（放送日はその枠の期間の初日、回数は min(予定回数, 1＋(n mod 2))）
// - 売上の明細は、その月の枠へ1行ずつ紐付ける
// すべて実際の API で作る（販売契約・取引先別リスト・許諾回数・放送枠と状態・実放送・売上の紐付け）。DEMO-LIBRARY の量（契約 約550・枠 約1,000・売上 約1,200）で、
// 1件数ミリ秒の API を約1万回呼び、1分前後で終わる。2回流しても増えない（契約コード LBC- の販売契約があれば止まる）。組織が demo でなければ何も書かない。
//
// 使い方: node scripts/library-demo/seed-library-broadcast.mjs --db data/library-demo.sqlite（先に seed-library-demo.mjs と seed-library-catalog.mjs を流す）
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LocalDatabase} from '../../src/db.mjs';
import {createApp} from '../../src/app.mjs';
import {LIBRARY_DEMO, loadFixture, FIXTURE_DIR} from './seed-library-demo.mjs';

export const BROADCAST_CODES = Object.freeze(['B001', 'B002']);
export const LIST_NAME = '放送の許諾（架空）';
const SOURCE = '架空データ（ライブラリ販売のデモ）';
const pad = (n, w = 2) => String(n).padStart(w, '0');
const monthIndex = (ym) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const monthOf = (index) => `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
// 暦に無い日付（固定データには 2025-09-31 のような行が残っている）は読まず、未確認（null）にする
export const readDate = (value) => {
  const text = String(value ?? '');
  const time = Date.parse(`${text}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text ? text : null;
};
const lastDay = (ym) => `${ym}-${pad(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate())}`;

// 放送の契約と枠の計画（純関数）。fixture は loadFixture の形
export function broadcastPlan(fixture) {
  const sales = fixture.sales.filter((s) => BROADCAST_CODES.includes(s.distribution_code));
  const drafts = new Map();
  const add = (key, init, row) => {
    if (!drafts.has(key)) drafts.set(key, {...init, rows: []});
    drafts.get(key).rows.push(row);
  };
  const open = new Map();
  for (const s of sales) {
    if (s.flat_start_on) {
      add(`F|${s.work}|${s.partner}|${s.flat_start_on}|${s.flat_end_on}`,
        {work: s.work, partner: s.partner, code: s.distribution_code, settlement: 'FLAT', start: readDate(s.flat_start_on), end: readDate(s.flat_end_on),
          amount: s.flat_amount_ex_tax === '' ? null : Number(s.flat_amount_ex_tax)}, s);
    } else {
      const k = `${s.work}|${s.partner}`;
      if (!open.has(k)) open.set(k, []);
      open.get(k).push(s);
    }
  }
  // 期間の無い行は、続く月ごとに1つの契約
  for (const list of open.values()) {
    const months = [...new Set(list.map((s) => s.accounting_month))].sort();
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const first = run[0], last = run.at(-1), set = new Set(run);
      const rows = list.filter((s) => set.has(s.accounting_month));
      const s0 = rows[0];
      for (const row of rows) add(`R|${s0.work}|${s0.partner}|${first}`, {work: s0.work, partner: s0.partner, code: s0.distribution_code, settlement: 'RS',
        start: `${first}-01`, end: lastDay(last), amount: null}, row);
      run = [];
    };
    for (const m of months) {
      if (run.length && monthIndex(m) !== monthIndex(run.at(-1)) + 1) flush();
      run.push(m);
    }
    flush();
  }
  const contracts = [...drafts.values()].sort((a, b) => a.work.localeCompare(b.work) || a.partner.localeCompare(b.partner)
    || String(a.start ?? '').localeCompare(String(b.start ?? '')) || String(a.end ?? '').localeCompare(String(b.end ?? '')));
  const slots = new Map();
  contracts.forEach((c, i) => {
    const n = i + 1;
    c.n = n;
    c.contractCode = `LBC-${pad(n, 4)}`;
    c.months = [...new Set(c.rows.map((r) => r.accounting_month))].sort();
    c.licensedRuns = c.settlement === 'FLAT' ? 2 + (n % 3) : c.months.length * 2;
    c.product = c.rows[0].product || null;
    let aired = false;
    for (const m of c.months) {
      const key = `${c.work}|${c.partner}|${m}`;
      let slot = slots.get(key);
      if (!slot) {
        const from = c.start && c.start > `${m}-01` ? c.start : `${m}-01`;
        const to = c.end && c.end < lastDay(m) ? c.end : lastDay(m);
        const inside = from <= to;
        slot = {key, owner: n, work: c.work, partner: c.partner, month: m, periodFrom: inside ? from : `${m}-01`, periodTo: inside ? to : lastDay(m), inside,
          plannedRuns: c.settlement === 'FLAT' && c.months.length === 1 ? c.licensedRuns : 1 + (n % 2), rows: [], airing: null};
        if (!aired && inside && n % 5 === 1) {
          slot.airing = {airedOn: slot.periodFrom, runCount: Math.min(slot.plannedRuns, 1 + (n % 2))};
          aired = true;
        }
        slots.set(key, slot);
      }
      slot.rows.push(...c.rows.filter((r) => r.accounting_month === m));
    }
  });
  return {contracts, slots: [...slots.values()]};
}

export async function seedLibraryBroadcast(db, {fixture = loadFixture(), log = () => {}} = {}) {
  const org = await db.get('SELECT id,kind FROM organizations WHERE code=?', [LIBRARY_DEMO.orgCode]);
  if (!org) throw new Error(`${LIBRARY_DEMO.orgCode} がありません。先に seed-library-demo.mjs を流してください`);
  if (org.kind !== 'demo') throw Object.assign(new Error(`${LIBRARY_DEMO.orgCode} は本番（kind=${org.kind}）です。何も書いていません`), {code: 'real_org_refused'});
  const orgId = org.id;
  if (await db.get("SELECT 1 FROM sales_agreements WHERE org_id=? AND contract_code LIKE 'LBC-%'", [orgId])) return {skipped: true, orgId};

  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (path, payload) => {
    const response = await app.request(`/api${path}`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`POST ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 400)}`);
    return data;
  };

  const plan = broadcastPlan(fixture);
  const workId = new Map((await db.all('SELECT id,code FROM works WHERE org_id=?', [orgId])).map((w) => [w.code, w.id]));
  const partners = new Map((await db.all('SELECT id,code,name FROM partners WHERE org_id=?', [orgId])).map((p) => [p.code, p]));
  const productId = new Map((await db.all('SELECT id,sku FROM products WHERE org_id=?', [orgId])).map((p) => [p.sku, p.id]));
  // 売上の明細は固定データの行番号（source_row）で引く
  const saleId = new Map((await db.all(`SELECT s.id,s.source_row FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
    WHERE s.org_id=? AND r.kind='broadcast'`, [orgId])).map((s) => [String(s.source_row), s.id]));

  const opportunity = new Map(), agreementOf = new Map(), lists = new Map();
  for (const c of plan.contracts) {
    const wid = workId.get(c.work), partner = partners.get(c.partner);
    if (!wid || !partner) throw new Error(`作品 ${c.work} か取引先 ${c.partner} がありません`);
    const ok = `${c.work}|${c.partner}`;
    if (!opportunity.has(ok)) opportunity.set(ok, (await call('/sales-opportunities', {workId: wid, partnerId: partner.id, name: `放送 ${partner.name}`, stage: 'won'})).opportunityId);
    const created = await call('/sales-agreements', {workId: wid, opportunityId: opportunity.get(ok), productId: c.product ? productId.get(c.product) ?? null : null,
      contractCode: c.contractCode, title: `放送 ${partner.name}（${c.settlement}）`,
      terms: {channel: 'broadcast', licenseStart: c.start, licenseEnd: c.end, expectedAmountYen: c.amount, note: SOURCE}});
    agreementOf.set(c.n, created.agreementId);
    if (!lists.has(c.partner)) lists.set(c.partner, (await call('/partner-lists', {partnerId: partner.id, listKind: 'sales', name: LIST_NAME, reason: `放送の契約の明細（${SOURCE}）`})).id);
    const entry = await call(`/partner-lists/${lists.get(c.partner)}/entries`, {workId: wid, reason: `放送の契約（${SOURCE}）`, values: {
      distribution_code: c.code, contract_start: c.start, contract_end: c.end, status: 'contracted', settlement_method: c.settlement,
      ...(c.amount == null ? {} : {amount_ex_tax: c.amount}), agreement_code: c.contractCode, source_reference: SOURCE}});
    await call(`/partner-list-entries/${entry.entryId}/broadcast-terms`, {licensedRuns: c.licensedRuns, holdbackMonths: null, reason: `許諾回数（${SOURCE}）`, baseVersion: 0});
    if (c.n % 100 === 0) log(`契約 ${c.n}/${plan.contracts.length}`);
  }

  let links = 0, airings = 0;
  for (const [index, s] of plan.slots.entries()) {
    const partner = partners.get(s.partner);
    const created = await call('/broadcast/slots', {workId: workId.get(s.work), broadcastMonth: s.month, stationName: partner.name, customerPartnerId: partner.id,
      agreementId: agreementOf.get(s.owner), periodFrom: s.periodFrom, periodTo: s.periodTo, plannedRuns: s.plannedRuns, sourceReference: SOURCE, reason: '放送の売上から作った枠（架空）'});
    let revision = created.revision;
    for (const status of ['pending_first', 'tentative', 'pending_final', 'confirmed']) revision = (await call(`/broadcast/slots/${created.slotId}/transition`, {baseRevision: revision, status})).revision;
    if (s.airing) {
      await call(`/broadcast/slots/${created.slotId}/airings`, {airedOn: s.airing.airedOn, runCount: s.airing.runCount, sourceReference: SOURCE});
      airings += 1;
    }
    for (const row of s.rows) {
      const id = saleId.get(String(row.row));
      if (!id) throw new Error(`固定データの行 ${row.row} の売上の明細がありません`);
      await call(`/broadcast/slots/${created.slotId}/sales`, {saleId: id});
      links += 1;
    }
    if ((index + 1) % 200 === 0) log(`放送枠 ${index + 1}/${plan.slots.length}`);
  }
  return {orgId, contracts: plan.contracts.length, lists: lists.size, slots: plan.slots.length, airings, links};
}

async function main() {
  const args = process.argv.slice(2);
  const path = args[args.indexOf('--db') + 1];
  if (!args.includes('--db') || !path) throw new Error('--db <SQLite> が必要です');
  const db = new LocalDatabase(resolve(path));
  const started = Date.now();
  const result = await seedLibraryBroadcast(db, {fixture: loadFixture(FIXTURE_DIR), log: (m) => console.log(`  ${m}`)});
  console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
