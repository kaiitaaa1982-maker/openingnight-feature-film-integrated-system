#!/usr/bin/env node
// staging 専用。ライブラリ販売のデモの2段目。1段目（library-staging-sql.mjs。売上・作品・商品・窓・作品情報）を当てた DEMO-SALES へ、
// 取引先のサービス（C）・放送の契約と枠（F）・パッケージの商品の仕様（D）を追記する SQL を作る。外部へ接続しない。
// 当てるのは代表（core の runbooks/13 の手順12。pg-staging.ps1 -Action library-extras）。
//
// - 中身は3つの seed（seed-library-services・seed-library-broadcast・seed-library-moji）が作るものと同じ。手元の使い捨ての DB に
//   DEMO-LIBRARY を作って3つの seed を流し、できた行を取引先・作品・商品・契約のコード（LP・LW・LS・LBC-）で読み、SQL にする
// - ID は書かない。一時表にコードで積み、当てるときに DEMO-SALES の ID をコードで引いて INSERT … SELECT で入れる
// - 自然なキーの無い行（放送枠・取引先別リストの明細）は、作品（明細はリスト×作品）ごとに数だけ入れ、版のまだ無い行を ID の順に
//   番号で対応させる（版を入れる前の行は、ほかの接続からは見えない。始める前に版の無い行が無いことを止めで確かめる）
// - 版の表（取引先の情報・条件・明細・許諾回数・放送枠・商品の仕様）は版の番号ごとに1文で入れ、版の連番のトリガーを通す。書き換えはしない
// - 監査の記録（audit_log）は写さない（1段目と同じ。staging の DEMO-SALES に架空データを入れた記録は runbooks/13 に残す）
// - 先頭の止め: DEMO-SALES が demo でない・架空の管理者がいない・1段目が当たっていない・コードの引けない作品・取引先・商品がある・
//   流通マスタに無い流通ID がある・もう当ててある（LBC- の販売契約、LP の取引先のリストか情報の版、LS の商品の仕様の版のどれか）・
//   版の無い放送枠か明細がある、のどれかなら何も書かない。後の確かめ: 表ごとの数と契約額の合計が作り元と合わなければ全部戻す
// - SQLite と PostgreSQL の両方で同じ文が通る形（試験 test/library-staging-extras.test.mjs が両方へ当てる）
//
// 使い方: node scripts/library-demo/library-staging-extras-sql.mjs [--out data/library-staging/extras.sql]
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../../src/db.mjs';
import {sqlValue} from '../seed-record-to-sql.mjs';
import {LIBRARY_DEMO, loadFixture, FIXTURE_DIR, seedLibraryDemo} from './seed-library-demo.mjs';
import {seedLibraryCatalog} from './seed-library-catalog.mjs';
import {seedLibraryServices} from './seed-library-services.mjs';
import {seedLibraryBroadcast, BROADCAST_CODES} from './seed-library-broadcast.mjs';
import {seedLibraryMoji} from './seed-library-moji.mjs';
import {STAGING_TARGET, guard, load} from './library-staging-sql.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const v = sqlValue;
const ORG = '(SELECT org_id FROM lib_ctx)', USER = '(SELECT user_id FROM lib_ctx)';
const T = 'TEXT', I = 'INTEGER';
const typed = (type, names) => names.map((name) => [name, type]);

// 写す列（作り元の値をそのまま入れる列）。ID・組織・作った人・作った時刻と、コードで引き直す列は含めない
export const COPY = Object.freeze({
  partner_profile_versions: [['version_no', I], ...typed(T, ['roles_json', 'invoice_registration_number', 'postal_code', 'address', 'phone', 'contact_name', 'contact_email', 'billing_note', 'effective_from'])],
  partner_lists: [...typed(T, ['list_kind', 'name', 'service_name', 'contract_reference', 'reason', 'distribution_code']), ['sort_order', I]],
  sales_opportunities: [...typed(T, ['name', 'stage']), ['expected_yen', I], ['close_date', T], ['version', I]],
  sales_agreements: [...typed(T, ['contract_code', 'title']), ['version', I]],
  sales_agreement_term_versions: [['version_no', I], ...typed(T, ['document_reference', 'version_label', 'channel', 'territory', 'license_start', 'license_end']), ['expected_amount_yen', I], ['note', T]],
  partner_list_entries: [],
  partner_list_entry_versions: [['version_no', I], ...typed(T, ['distribution_code', 'partner_category', 'territory', 'partner_work_code', 'contract_start', 'contract_end', 'end_rule',
    'announce_on', 'exclusivity', 'status', 'settlement_method']), ['amount_ex_tax', I], ['rate_bps', I], ...typed(T, ['source_reference', 'note']), ['source_row', I], ['reason', T]],
  broadcast_entry_term_versions: [['version_no', I], ['licensed_runs', I], ['holdback_months', I], ['reason', T]],
  broadcast_slots: [],
  broadcast_slot_versions: [['revision', I], ...typed(T, ['broadcast_month', 'station_name', 'period_from', 'period_to', 'planned_on']), ['planned_runs', I], ...typed(T, ['status', 'reason', 'source_reference'])],
  broadcast_airings: [['aired_on', T], ['run_count', I], ...typed(T, ['source_reference', 'note'])],
  broadcast_sale_links: [['note', T]],
  product_master_profile_versions: [['revision', I], ...typed(T, ['product_number', 'jan_code', 'product_type', 'media', 'release_on', 'sales_end_on', 'label', 'series', 'sales_class']),
    ['disc_count', I], ...typed(T, ['disc_layer', 'case_color', 'pressing_company', 'audio', 'subtitles', 'video_quality']), ['runtime_minutes', I],
    ...typed(T, ['design', 'video_production_company', 'rights_holder', 'original_rights_holder', 'system_product_name', 'notes', 'other1', 'other2']),
    ['price_yen', I], ...typed(T, ['price_tax_basis', 'price_status', 'price_as_of', 'price_evidence']),
    ['price_ex_tax_yen', I], ...typed(T, ['price_ex_tax_tax_basis', 'price_ex_tax_status', 'price_ex_tax_as_of', 'price_ex_tax_evidence']),
    ['price_inc_tax_yen', I], ...typed(T, ['price_inc_tax_tax_basis', 'price_inc_tax_status', 'price_inc_tax_as_of', 'price_inc_tax_evidence']), ...typed(T, ['source_reference', 'reason'])],
});
// コードで引き直す列（作り元の ID → コード）と、写さない列。空でなければ止める列は MUST_BE_NULL
export const MAPPED = Object.freeze({
  partner_profile_versions: ['partner_id'], partner_lists: ['partner_id'], sales_opportunities: ['project_id', 'work_id', 'partner_id'],
  sales_agreements: ['project_id', 'work_id', 'opportunity_id', 'partner_id', 'product_id'], sales_agreement_term_versions: ['agreement_id'],
  partner_list_entries: ['list_id', 'work_id'], partner_list_entry_versions: ['list_id', 'entry_id', 'work_id', 'product_id', 'billing_partner_id', 'agreement_id'],
  broadcast_entry_term_versions: ['entry_id'], broadcast_slots: ['work_id'],
  broadcast_slot_versions: ['work_id', 'slot_id', 'customer_partner_id', 'agency_partner_id', 'agreement_id'], broadcast_airings: ['work_id', 'slot_id'],
  broadcast_sale_links: ['work_id', 'slot_id', 'sale_id'], product_master_profile_versions: ['product_id', 'publisher_partner_id', 'distributor_partner_id'],
});
export const MUST_BE_NULL = Object.freeze({
  sales_agreements: ['intake_case_id'], sales_agreement_term_versions: ['source_version_id'], partner_list_entries: ['renews_entry_id', 'created_batch_id', 'created_source_row'],
  partner_list_entry_versions: ['import_batch_id'],
});
export const IGNORED = Object.freeze(['id', 'org_id', 'created_by', 'changed_by', 'created_at']);
export const EXTRAS_TABLES = Object.freeze(Object.keys(COPY));

// 作り元の DB（空の DB）に DEMO-LIBRARY を作り、3つの seed を流す。
// 1段目の売上（約20万行）は放送の契約にしか効かないので、既定では放送の売上（B001・B002）だけを入れて速くする（allSales で全部）。
// 商品の仕様の発売日は売上の最初の月から決まるので、seed-library-moji には全部の売上を渡す
export async function seedExtrasSource(db, fixture, {allSales = false} = {}) {
  const base = allSales ? fixture : {...fixture, sales: fixture.sales.filter((s) => BROADCAST_CODES.includes(s.distribution_code))};
  await seedLibraryDemo(db, {fixture: base});
  await seedLibraryCatalog(db, {fixture: base});
  await seedLibraryServices(db, {fixture});
  await seedLibraryBroadcast(db, {fixture: base});
  await seedLibraryMoji(db, {fixture});
}

const byKey = (...keys) => (a, b) => { for (const k of keys) { const x = String(a[k] ?? ''), y = String(b[k] ?? ''); if (x !== y) return x < y ? -1 : 1; } return 0; };
const ints = (rows, k) => [...new Set(rows.map((r) => Number(r[k])))].sort((a, b) => a - b);

// 作り元の行 → 一時表の行（写す列の値と、コードで引き直した列）
function shape(table, row, refs) {
  for (const column of MUST_BE_NULL[table] || []) if (row[column] !== null && row[column] !== undefined) throw new Error(`${table}.${column} が空でない行は写せません`);
  const out = {};
  for (const [name, type] of COPY[table]) {
    const value = row[name];
    if (value === null || value === undefined) out[name] = null;
    else if (type === I) {
      const n = Number(value);
      if (!Number.isSafeInteger(n)) throw new Error(`${table}.${name} が整数でありません`);
      out[name] = n;
    } else out[name] = String(value);
  }
  return {...out, ...refs};
}

// 作り元の DB の DEMO-LIBRARY から、C・F・D の行をコードで読む（純粋に読むだけ）
export async function readExtras(db, {orgCode = LIBRARY_DEMO.orgCode, adminEmail = LIBRARY_DEMO.adminEmail} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [orgCode]);
  if (!org) throw new Error(`作り元に ${orgCode} がありません`);
  const orgId = org.id;
  const user = await db.get('SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id AND m.org_id=? WHERE u.email=?', [orgId, adminEmail]);
  const all = async (table) => {
    const rows = await db.all(`SELECT * FROM ${table} WHERE org_id=?`, [orgId]);
    for (const r of rows) {
      const by = r.created_by ?? r.changed_by;
      if (by !== undefined && Number(by) !== Number(user.id)) throw new Error(`${table} に架空の管理者でない人の行があります`);
      for (const column of Object.keys(r)) if (![...COPY[table].map(([n]) => n), ...MAPPED[table], ...(MUST_BE_NULL[table] || []), ...IGNORED].includes(column)) {
        throw new Error(`${table}.${column} の写し方が決まっていません（COPY か MAPPED に足す）`);
      }
    }
    return rows;
  };
  const codeMap = async (sql) => new Map((await db.all(sql, [orgId])).map((r) => [Number(r.id), r.code]));
  const partner = await codeMap('SELECT id,code FROM partners WHERE org_id=?');
  const work = await codeMap('SELECT id,code FROM works WHERE org_id=?');
  const product = await codeMap('SELECT id,sku AS code FROM products WHERE org_id=?');
  const need = {partner: new Set(), work: new Set(), product: new Set()};
  const ref = (map, kind, id, required = true) => {
    if (id === null || id === undefined) { if (required) throw new Error(`${kind} が空の行があります`); return null; }
    const code = map.get(Number(id));
    if (!code) throw new Error(`${kind} ${id} のコードがありません`);
    if (need[kind]) need[kind].add(code);
    return code;
  };
  const P = (id, required) => ref(partner, 'partner', id, required), W = (id) => ref(work, 'work', id), S = (id) => ref(product, 'product', id, false);

  const out = {};
  out.partner_profile_versions = (await all('partner_profile_versions')).map((r) => shape('partner_profile_versions', r, {partner: P(r.partner_id)})).sort(byKey('partner', 'version_no'));
  const listRows = await all('partner_lists');
  const list = new Map(listRows.map((r) => [Number(r.id), {partner: P(r.partner_id), list_kind: r.list_kind, list_name: r.name}]));
  out.partner_lists = listRows.map((r) => shape('partner_lists', r, {partner: P(r.partner_id)})).sort(byKey('partner', 'list_kind', 'name'));
  const oppRows = await all('sales_opportunities');
  const opp = new Map(oppRows.map((r) => [Number(r.id), {work: W(r.work_id), partner: P(r.partner_id), name: r.name}]));
  out.sales_opportunities = oppRows.map((r) => shape('sales_opportunities', r, {work: W(r.work_id), partner: P(r.partner_id)})).sort(byKey('work', 'partner', 'name'));
  if (new Set(out.sales_opportunities.map((r) => `${r.work}|${r.partner}|${r.name}`)).size !== out.sales_opportunities.length) throw new Error('作品×取引先×名前の同じ商談が2つあります');
  const agreementRows = await all('sales_agreements');
  const agreement = new Map(agreementRows.map((r) => [Number(r.id), r.contract_code]));
  const A = (id) => (id === null || id === undefined ? null : agreement.get(Number(id)) ?? (() => { throw new Error(`販売契約 ${id} がありません`); })());
  out.sales_agreements = agreementRows.map((r) => {
    const o = opp.get(Number(r.opportunity_id));
    if (!o || o.work !== W(r.work_id) || o.partner !== P(r.partner_id)) throw new Error(`${r.contract_code} の商談の作品・取引先が契約と違います`);
    return shape('sales_agreements', r, {work: W(r.work_id), partner: P(r.partner_id), opportunity_name: o.name, product: S(r.product_id)});
  }).sort(byKey('contract_code'));
  out.sales_agreement_term_versions = (await all('sales_agreement_term_versions')).map((r) => shape('sales_agreement_term_versions', r, {contract_code: A(r.agreement_id)}))
    .sort(byKey('contract_code', 'version_no'));

  // 明細は、最初の版の販売契約のコードで呼ぶ（明細の表に自然なキーが無いため）
  const entryVersionRows = await all('partner_list_entry_versions');
  const contractOfEntry = new Map(entryVersionRows.filter((r) => Number(r.version_no) === 1).map((r) => [Number(r.entry_id), A(r.agreement_id)]));
  const entryRows = await all('partner_list_entries');
  const entries = entryRows.map((r) => {
    const contract = contractOfEntry.get(Number(r.id));
    if (!contract) throw new Error(`販売契約を指さない取引先別リストの明細（${r.id}）は写せません`);
    shape('partner_list_entries', r, {});
    return {contract_code: contract, ...list.get(Number(r.list_id)), work: W(r.work_id)};
  }).sort(byKey('partner', 'list_kind', 'list_name', 'work', 'contract_code'));
  if (new Set(entries.map((e) => e.contract_code)).size !== entries.length) throw new Error('同じ販売契約を指す明細が2つあります');
  const seen = new Map();
  out.partner_list_entries = entries.map((e) => { const k = `${e.partner}|${e.list_kind}|${e.list_name}|${e.work}`; seen.set(k, (seen.get(k) || 0) + 1); return {...e, ord: seen.get(k)}; });
  const entryContract = new Map(entryRows.map((r) => [Number(r.id), contractOfEntry.get(Number(r.id))]));
  out.partner_list_entry_versions = entryVersionRows.map((r) => shape('partner_list_entry_versions', r, {contract_code: entryContract.get(Number(r.entry_id)), product: S(r.product_id),
    billing_partner: P(r.billing_partner_id, false), agreement: A(r.agreement_id)})).sort(byKey('contract_code', 'version_no'));
  out.broadcast_entry_term_versions = (await all('broadcast_entry_term_versions')).map((r) => shape('broadcast_entry_term_versions', r, {contract_code: entryContract.get(Number(r.entry_id))}))
    .sort(byKey('contract_code', 'version_no'));

  // 放送枠は、最初の版の 作品｜放送月｜取引先｜局名 で呼ぶ
  const slotVersionRows = await all('broadcast_slot_versions');
  const slotKey = new Map(slotVersionRows.filter((r) => Number(r.revision) === 1)
    .map((r) => [Number(r.slot_id), `${W(r.work_id)}|${r.broadcast_month}|${P(r.customer_partner_id, false) ?? ''}|${r.station_name}`]));
  const slotRows = await all('broadcast_slots');
  const slots = slotRows.map((r) => {
    const key = slotKey.get(Number(r.id));
    if (!key) throw new Error(`版の無い放送枠（${r.id}）は写せません`);
    shape('broadcast_slots', r, {});
    return {slot_key: key, work: W(r.work_id)};
  }).sort(byKey('work', 'slot_key'));
  if (new Set(slots.map((s) => s.slot_key)).size !== slots.length) throw new Error('作品・放送月・取引先・局名の同じ放送枠が2つあります');
  const perWork = new Map();
  out.broadcast_slots = slots.map((s) => { perWork.set(s.work, (perWork.get(s.work) || 0) + 1); return {...s, ord: perWork.get(s.work)}; });
  const K = (id) => slotKey.get(Number(id));
  out.broadcast_slot_versions = slotVersionRows.map((r) => shape('broadcast_slot_versions', r, {slot_key: K(r.slot_id), customer_partner: P(r.customer_partner_id, false),
    agency_partner: P(r.agency_partner_id, false), agreement: A(r.agreement_id)})).sort(byKey('slot_key', 'revision'));
  out.broadcast_airings = (await all('broadcast_airings')).map((r) => shape('broadcast_airings', r, {slot_key: K(r.slot_id)})).sort(byKey('slot_key', 'aired_on', 'run_count'));
  // 売上の明細は、報告のキー（LIB-取引先-計上月）と固定データの行番号で呼ぶ（1段目が同じキーと行番号で入れている）
  const sale = new Map((await db.all(`SELECT s.id,s.source_row,r.report_key FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
    WHERE s.org_id=? AND s.id IN (SELECT sale_id FROM broadcast_sale_links WHERE org_id=?)`, [orgId, orgId])).map((r) => [Number(r.id), {report_key: r.report_key, row_no: Number(r.source_row)}]));
  out.broadcast_sale_links = (await all('broadcast_sale_links')).map((r) => {
    const s = sale.get(Number(r.sale_id));
    if (!s || !String(s.report_key).startsWith('LIB-')) throw new Error(`売上の明細 ${r.sale_id} の報告のキーが LIB- でありません`);
    return shape('broadcast_sale_links', r, {slot_key: K(r.slot_id), ...s});
  }).sort(byKey('report_key', 'row_no'));
  out.product_master_profile_versions = (await all('product_master_profile_versions')).map((r) => shape('product_master_profile_versions', r, {product: S(r.product_id),
    publisher_partner: P(r.publisher_partner_id, false), distributor_partner: P(r.distributor_partner_id, false)})).sort(byKey('product', 'revision'));
  out.need = Object.entries(need).flatMap(([kind, codes]) => [...codes].sort().map((code) => ({kind, code})));
  return out;
}

// 読んだ行 → 当てる SQL
export function libraryExtrasSql(rows) {
  const temp = (table, refs, data) => load(`lib_x_${table}`, [...refs, ...COPY[table]], data);
  const cols = (table, prefix = 'x.') => COPY[table].map(([n]) => `${prefix}${n}`).join(',');
  const names = (table) => COPY[table].map(([n]) => n).join(',');
  const W = `JOIN works w ON w.org_id=${ORG} AND w.code=x.work`, P = `JOIN partners p ON p.org_id=${ORG} AND p.code=x.partner`;
  const LP = (alias, column) => `LEFT JOIN partners ${alias} ON ${alias}.org_id=${ORG} AND ${alias}.code=x.${column}`;
  const LA = (alias, column) => `LEFT JOIN sales_agreements ${alias} ON ${alias}.org_id=${ORG} AND ${alias}.contract_code=x.${column}`;
  const LS = `LEFT JOIN products pr ON pr.org_id=${ORG} AND pr.sku=x.product`;
  const perVersion = (table, key, sql) => ints(rows[table], key).map((n) => `${sql} WHERE x.${key}=${n};`);
  const count = (table) => rows[table].length;
  const amount = rows.sales_agreement_term_versions.reduce((n, r) => n + (r.expected_amount_yen ?? 0), 0);
  const codes = [...new Set([...rows.partner_lists, ...rows.partner_list_entry_versions].map((r) => r.distribution_code).filter(Boolean))].sort();
  const entryMatch = `JOIN partners p ON p.org_id=${ORG} AND p.code=x.partner JOIN partner_lists l ON l.org_id=${ORG} AND l.partner_id=p.id AND l.list_kind=x.list_kind AND l.name=x.list_name ${W}`;
  const unversionedEntries = `SELECT e.id,e.list_id,e.work_id FROM partner_list_entries e WHERE e.org_id=${ORG} AND NOT EXISTS(SELECT 1 FROM partner_list_entry_versions z WHERE z.org_id=e.org_id AND z.entry_id=e.id)`;
  const unversionedSlots = `SELECT s.id,s.work_id FROM broadcast_slots s WHERE s.org_id=${ORG} AND NOT EXISTS(SELECT 1 FROM broadcast_slot_versions z WHERE z.org_id=s.org_id AND z.slot_id=s.id)`;
  const ourPartners = `(SELECT code FROM lib_x_need WHERE kind='partner')`;
  const out = [
    '-- ライブラリ販売のデモ（架空）の2段目。scripts/library-demo/library-staging-extras-sql.mjs が3つの seed の結果から生成。staging の DEMO-SALES へ追記する。',
    '-- 取引先のサービスと区分・放送の契約と枠・パッケージの商品の仕様。1段目（-Action library）を当ててから当てる。',
    '-- psql -1 -v ON_ERROR_STOP=1 で全体を1つのトランザクションとして当てる（途中で止まれば全部戻る）。',
    `CREATE TEMP TABLE lib_ctx AS SELECT o.id AS org_id, (SELECT m.user_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND u.email=${v(STAGING_TARGET.adminEmail)}) AS user_id FROM organizations o WHERE o.code=${v(STAGING_TARGET.orgCode)} AND o.kind='demo';`,
    guard('(SELECT count(*) FROM lib_ctx)<>1'),
    guard(`${USER} IS NULL`),
    // 1段目が当たっている
    guard(`NOT EXISTS(SELECT 1 FROM works WHERE org_id=${ORG} AND code='LW0001')`),
    ...load('lib_x_need', [['kind', T], ['code', T]], rows.need),
    guard(`(SELECT count(*) FROM lib_x_need x WHERE (x.kind='partner' AND EXISTS(SELECT 1 FROM partners p WHERE p.org_id=${ORG} AND p.code=x.code))
      OR (x.kind='work' AND EXISTS(SELECT 1 FROM works w WHERE w.org_id=${ORG} AND w.code=x.code)) OR (x.kind='product' AND EXISTS(SELECT 1 FROM products pr WHERE pr.org_id=${ORG} AND pr.sku=x.code)))<>${rows.need.length}`),
    guard(`(SELECT count(*) FROM distribution_master WHERE code IN (${codes.map(v).join(',') || 'NULL'}))<>${codes.length}`),
    // もう当ててある
    guard(`EXISTS(SELECT 1 FROM sales_agreements WHERE org_id=${ORG} AND contract_code LIKE 'LBC-%')`),
    guard(`EXISTS(SELECT 1 FROM partner_lists l JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id WHERE l.org_id=${ORG} AND p.code IN ${ourPartners})`),
    guard(`EXISTS(SELECT 1 FROM partner_profile_versions x JOIN partners p ON p.org_id=x.org_id AND p.id=x.partner_id WHERE x.org_id=${ORG} AND p.code IN ${ourPartners})`),
    guard(`EXISTS(SELECT 1 FROM product_master_profile_versions x JOIN products pr ON pr.org_id=x.org_id AND pr.id=x.product_id WHERE x.org_id=${ORG} AND pr.sku IN (SELECT code FROM lib_x_need WHERE kind='product'))`),
    // 版の無い行を番号で対応させるので、始める前に版の無い放送枠・明細が無いこと
    guard(`EXISTS(${unversionedEntries})`),
    guard(`EXISTS(${unversionedSlots})`),

    // C: 取引先の情報の版（代理店・放送局の区分）と、取引先別のリスト（サービスと放送の許諾）
    ...temp('partner_profile_versions', [['partner', T]], rows.partner_profile_versions),
    ...perVersion('partner_profile_versions', 'version_no', `INSERT INTO partner_profile_versions(org_id,partner_id,${names('partner_profile_versions')},created_by)
      SELECT ${ORG},p.id,${cols('partner_profile_versions')},${USER} FROM lib_x_partner_profile_versions x ${P}`),
    ...temp('partner_lists', [['partner', T]], rows.partner_lists),
    `INSERT INTO partner_lists(org_id,partner_id,${names('partner_lists')},created_by) SELECT ${ORG},p.id,${cols('partner_lists')},${USER} FROM lib_x_partner_lists x ${P};`,

    // F: 商談・販売契約・条件の版
    ...temp('sales_opportunities', [['work', T], ['partner', T]], rows.sales_opportunities),
    guard(`EXISTS(SELECT 1 FROM lib_x_sales_opportunities x ${W} ${P} JOIN sales_opportunities o ON o.org_id=${ORG} AND o.work_id=w.id AND o.partner_id=p.id AND o.name=x.name)`),
    `INSERT INTO sales_opportunities(org_id,project_id,work_id,partner_id,${names('sales_opportunities')})
      SELECT ${ORG},w.project_id,w.id,p.id,${cols('sales_opportunities')} FROM lib_x_sales_opportunities x ${W} ${P};`,
    ...temp('sales_agreements', [['work', T], ['partner', T], ['opportunity_name', T], ['product', T]], rows.sales_agreements),
    `INSERT INTO sales_agreements(org_id,project_id,work_id,opportunity_id,partner_id,product_id,intake_case_id,${names('sales_agreements')},created_by)
      SELECT ${ORG},w.project_id,w.id,o.id,p.id,pr.id,NULL,${cols('sales_agreements')},${USER} FROM lib_x_sales_agreements x ${W} ${P}
      JOIN sales_opportunities o ON o.org_id=${ORG} AND o.work_id=w.id AND o.partner_id=p.id AND o.name=x.opportunity_name ${LS};`,
    ...temp('sales_agreement_term_versions', [['contract_code', T]], rows.sales_agreement_term_versions),
    ...perVersion('sales_agreement_term_versions', 'version_no', `INSERT INTO sales_agreement_term_versions(org_id,agreement_id,source_version_id,${names('sales_agreement_term_versions')},created_by)
      SELECT ${ORG},a.id,NULL,${cols('sales_agreement_term_versions')},${USER} FROM lib_x_sales_agreement_term_versions x JOIN sales_agreements a ON a.org_id=${ORG} AND a.contract_code=x.contract_code`),

    // F: 取引先別リストの明細（放送の許諾）。リスト×作品ごとに数だけ入れ、版の無い明細を ID の順に番号で対応させる
    ...load('lib_x_partner_list_entries', [['contract_code', T], ['partner', T], ['list_kind', T], ['list_name', T], ['work', T], ['ord', I]], rows.partner_list_entries),
    `INSERT INTO partner_list_entries(org_id,list_id,work_id,renews_entry_id,created_batch_id,created_source_row,created_by)
      SELECT ${ORG},l.id,w.id,NULL,NULL,NULL,${USER} FROM lib_x_partner_list_entries x ${entryMatch};`,
    `CREATE TEMP TABLE lib_x_entry_ids AS SELECT x.contract_code, e.id AS entry_id, e.list_id, e.work_id FROM lib_x_partner_list_entries x ${entryMatch}
      JOIN (SELECT u.id,u.list_id,u.work_id,row_number() OVER (PARTITION BY u.list_id,u.work_id ORDER BY u.id) AS ord FROM (${unversionedEntries}) u) e ON e.list_id=l.id AND e.work_id=w.id AND e.ord=x.ord;`,
    guard(`(SELECT count(*) FROM lib_x_entry_ids)<>${count('partner_list_entries')} OR (SELECT count(DISTINCT entry_id) FROM lib_x_entry_ids)<>${count('partner_list_entries')}`),
    ...temp('partner_list_entry_versions', [['contract_code', T], ['product', T], ['billing_partner', T], ['agreement', T]], rows.partner_list_entry_versions),
    ...perVersion('partner_list_entry_versions', 'version_no', `INSERT INTO partner_list_entry_versions(org_id,list_id,entry_id,work_id,product_id,billing_partner_id,agreement_id,import_batch_id,${names('partner_list_entry_versions')},created_by)
      SELECT ${ORG},m.list_id,m.entry_id,m.work_id,pr.id,bp.id,a.id,NULL,${cols('partner_list_entry_versions')},${USER} FROM lib_x_partner_list_entry_versions x
      JOIN lib_x_entry_ids m ON m.contract_code=x.contract_code ${LS} ${LP('bp', 'billing_partner')} ${LA('a', 'agreement')}`),
    ...temp('broadcast_entry_term_versions', [['contract_code', T]], rows.broadcast_entry_term_versions),
    ...perVersion('broadcast_entry_term_versions', 'version_no', `INSERT INTO broadcast_entry_term_versions(org_id,entry_id,${names('broadcast_entry_term_versions')},created_by)
      SELECT ${ORG},m.entry_id,${cols('broadcast_entry_term_versions')},${USER} FROM lib_x_broadcast_entry_term_versions x JOIN lib_x_entry_ids m ON m.contract_code=x.contract_code`),

    // F: 放送枠。作品ごとに数だけ入れ、版の無い枠を ID の順に番号で対応させる
    ...load('lib_x_broadcast_slots', [['slot_key', T], ['work', T], ['ord', I]], rows.broadcast_slots),
    `INSERT INTO broadcast_slots(org_id,work_id,created_by) SELECT ${ORG},w.id,${USER} FROM lib_x_broadcast_slots x ${W};`,
    `CREATE TEMP TABLE lib_x_slot_ids AS SELECT x.slot_key, s.id AS slot_id, s.work_id FROM lib_x_broadcast_slots x ${W}
      JOIN (SELECT u.id,u.work_id,row_number() OVER (PARTITION BY u.work_id ORDER BY u.id) AS ord FROM (${unversionedSlots}) u) s ON s.work_id=w.id AND s.ord=x.ord;`,
    guard(`(SELECT count(*) FROM lib_x_slot_ids)<>${count('broadcast_slots')} OR (SELECT count(DISTINCT slot_id) FROM lib_x_slot_ids)<>${count('broadcast_slots')}`),
    ...temp('broadcast_slot_versions', [['slot_key', T], ['customer_partner', T], ['agency_partner', T], ['agreement', T]], rows.broadcast_slot_versions),
    ...perVersion('broadcast_slot_versions', 'revision', `INSERT INTO broadcast_slot_versions(org_id,work_id,slot_id,customer_partner_id,agency_partner_id,agreement_id,${names('broadcast_slot_versions')},changed_by)
      SELECT ${ORG},m.work_id,m.slot_id,cp.id,ap.id,a.id,${cols('broadcast_slot_versions')},${USER} FROM lib_x_broadcast_slot_versions x
      JOIN lib_x_slot_ids m ON m.slot_key=x.slot_key ${LP('cp', 'customer_partner')} ${LP('ap', 'agency_partner')} ${LA('a', 'agreement')}`),
    ...temp('broadcast_airings', [['slot_key', T]], rows.broadcast_airings),
    `INSERT INTO broadcast_airings(org_id,work_id,slot_id,${names('broadcast_airings')},created_by)
      SELECT ${ORG},m.work_id,m.slot_id,${cols('broadcast_airings')},${USER} FROM lib_x_broadcast_airings x JOIN lib_x_slot_ids m ON m.slot_key=x.slot_key;`,
    ...temp('broadcast_sale_links', [['slot_key', T], ['report_key', T], ['row_no', I]], rows.broadcast_sale_links),
    `INSERT INTO broadcast_sale_links(org_id,work_id,slot_id,sale_id,${names('broadcast_sale_links')},created_by)
      SELECT ${ORG},m.work_id,m.slot_id,s.id,${cols('broadcast_sale_links')},${USER} FROM lib_x_broadcast_sale_links x JOIN lib_x_slot_ids m ON m.slot_key=x.slot_key
      JOIN report_imports r ON r.org_id=${ORG} AND r.work_id=m.work_id AND r.report_key=x.report_key AND r.status='active'
      JOIN sale_lines s ON s.org_id=${ORG} AND s.report_id=r.id AND s.source_row=x.row_no;`,

    // D: パッケージの商品の仕様の版
    ...temp('product_master_profile_versions', [['product', T], ['publisher_partner', T], ['distributor_partner', T]], rows.product_master_profile_versions),
    ...perVersion('product_master_profile_versions', 'revision', `INSERT INTO product_master_profile_versions(org_id,product_id,publisher_partner_id,distributor_partner_id,${names('product_master_profile_versions')},created_by)
      SELECT ${ORG},pr.id,pp.id,dp.id,${cols('product_master_profile_versions')},${USER} FROM lib_x_product_master_profile_versions x
      JOIN products pr ON pr.org_id=${ORG} AND pr.sku=x.product ${LP('pp', 'publisher_partner')} ${LP('dp', 'distributor_partner')}`),

    // 当てた後の確かめ（数と契約額の合計が作り元と合わなければ全部戻す）
    guard(`(SELECT count(*) FROM partner_profile_versions x JOIN partners p ON p.org_id=x.org_id AND p.id=x.partner_id WHERE x.org_id=${ORG} AND p.code IN ${ourPartners})<>${count('partner_profile_versions')}`),
    guard(`(SELECT count(*) FROM partner_lists l JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id WHERE l.org_id=${ORG} AND p.code IN ${ourPartners})<>${count('partner_lists')}`),
    guard(`(SELECT count(*) FROM sales_opportunities o JOIN lib_x_sales_opportunities x ON x.name=o.name JOIN works w ON w.org_id=o.org_id AND w.id=o.work_id AND w.code=x.work
      JOIN partners p ON p.org_id=o.org_id AND p.id=o.partner_id AND p.code=x.partner WHERE o.org_id=${ORG})<>${count('sales_opportunities')}`),
    guard(`(SELECT count(*) FROM sales_agreements WHERE org_id=${ORG} AND contract_code LIKE 'LBC-%')<>${count('sales_agreements')}`),
    guard(`(SELECT count(*) FROM sales_agreement_term_versions t JOIN sales_agreements a ON a.org_id=t.org_id AND a.id=t.agreement_id WHERE t.org_id=${ORG} AND a.contract_code LIKE 'LBC-%')<>${count('sales_agreement_term_versions')}`),
    guard(`(SELECT COALESCE(SUM(t.expected_amount_yen),0) FROM sales_agreement_term_versions t JOIN sales_agreements a ON a.org_id=t.org_id AND a.id=t.agreement_id WHERE t.org_id=${ORG} AND a.contract_code LIKE 'LBC-%')<>${amount}`),
    guard(`(SELECT count(*) FROM partner_list_entry_versions z WHERE z.org_id=${ORG} AND z.entry_id IN (SELECT entry_id FROM lib_x_entry_ids))<>${count('partner_list_entry_versions')}`),
    guard(`(SELECT count(*) FROM broadcast_entry_term_versions z WHERE z.org_id=${ORG} AND z.entry_id IN (SELECT entry_id FROM lib_x_entry_ids))<>${count('broadcast_entry_term_versions')}`),
    guard(`(SELECT count(*) FROM broadcast_slot_versions z WHERE z.org_id=${ORG} AND z.slot_id IN (SELECT slot_id FROM lib_x_slot_ids))<>${count('broadcast_slot_versions')}`),
    guard(`(SELECT count(*) FROM broadcast_airings z WHERE z.org_id=${ORG} AND z.slot_id IN (SELECT slot_id FROM lib_x_slot_ids))<>${count('broadcast_airings')}`),
    guard(`(SELECT count(*) FROM broadcast_sale_links z WHERE z.org_id=${ORG} AND z.slot_id IN (SELECT slot_id FROM lib_x_slot_ids))<>${count('broadcast_sale_links')}`),
    guard(`(SELECT count(*) FROM product_master_profile_versions x JOIN products pr ON pr.org_id=x.org_id AND pr.id=x.product_id WHERE x.org_id=${ORG} AND pr.sku IN (SELECT code FROM lib_x_need WHERE kind='product'))<>${count('product_master_profile_versions')}`),
    ...['lib_x_product_master_profile_versions', 'lib_x_broadcast_sale_links', 'lib_x_broadcast_airings', 'lib_x_broadcast_slot_versions', 'lib_x_slot_ids', 'lib_x_broadcast_slots',
      'lib_x_broadcast_entry_term_versions', 'lib_x_partner_list_entry_versions', 'lib_x_entry_ids', 'lib_x_partner_list_entries', 'lib_x_sales_agreement_term_versions', 'lib_x_sales_agreements',
      'lib_x_sales_opportunities', 'lib_x_partner_lists', 'lib_x_partner_profile_versions', 'lib_x_need', 'lib_ctx'].map((t) => `DROP TABLE ${t};`),
  ];
  const statements = out.filter((x) => !x.startsWith('--'));
  return {statements, sql: `${out.join('\n')}\n`, counts: {...Object.fromEntries(EXTRAS_TABLES.map((t) => [t, count(t)])), expectedAmountYen: amount}};
}

async function main() {
  const args = process.argv.slice(2);
  const option = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const out = resolve(option('--out') || resolve(here, '../../data/library-staging/extras.sql'));
  const db = new LocalDatabase(':memory:');
  let built;
  try {
    await seedExtrasSource(db, loadFixture(FIXTURE_DIR));
    built = libraryExtrasSql(await readExtras(db));
  } finally { db.close?.(); }
  mkdirSync(dirname(out), {recursive: true});
  writeFileSync(out, built.sql);
  console.log(JSON.stringify({out, bytes: Buffer.byteLength(built.sql), statements: built.statements.length, ...built.counts}));
}

// Windows のパス（C:\…）でも直接の実行を見分ける（seed-all-demo.mjs と同じ判定）
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
