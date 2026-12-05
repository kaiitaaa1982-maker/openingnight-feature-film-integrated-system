#!/usr/bin/env node
// DEMO-LIBRARY の取引先に、固定データ fixtures/library-demo-services.csv のサービス（取引先 → サービス → 流通ID → 販売方式 → 並び順）を入れる。
// - サービスは取引先別の配信・販売リストの1件（名前とサービス名はサービス名、流通ID と並び順は列 distribution_code・sort_order）。
//   列を足す前に「流通ID｜サービス名」の名前で入れたリストも、同じサービスとして数えて作り直さない
//   リストの種類は 配信（D）・業務用VOD（V）が配信リスト、ほか（放送 B・調整 F）が販売リスト。販売方式は流通マスタから引けるので持たない
// - サービスを2つ以上持つ取引先を代理店、サービスの流通ID の最も多い頭の文字が B の取引先を放送局として、取引先の区分に足す（前の版の値は写す）
// - どれも実際の API（取引先別リストの作成・取引先の情報の新しい版）で入れる
// - 組織が無い・demo でなければ止まる。2回流しても増えない（同じ取引先・同じ名前のリストは作らず、区分がそろっていれば版を足さない）
//
// 使い方: node scripts/library-demo/seed-library-services.mjs --db data/library-demo.sqlite（先に seed-library-demo.mjs を流す）
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LocalDatabase} from '../../src/db.mjs';
import {createApp} from '../../src/app.mjs';
import {LIBRARY_DEMO, loadFixture, FIXTURE_DIR} from './seed-library-demo.mjs';
import {listServiceOf, listKindOfCode, serviceRoles} from '../../src/sales-ops/partner-service-model.mjs';

const PROFILE_KEYS = ['invoice_registration_number', 'postal_code', 'address', 'phone', 'contact_name', 'contact_email', 'billing_note', 'effective_from'];
const REASON = '取引先のサービス（架空の固定データ library-demo-services.csv。seed-library-services）';

// 固定データの行 → 並び順の順のサービス
export function servicePlan(fixture) {
  return fixture.services.map((s) => ({partner: s.partner, code: s.distribution_code, service: s.service, sortOrder: Number(s.sort_order)}))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function seedLibraryServices(db, {fixture = loadFixture(), log = () => {}} = {}) {
  const org = await db.get('SELECT id,kind FROM organizations WHERE code=?', [LIBRARY_DEMO.orgCode]);
  if (!org) throw new Error(`${LIBRARY_DEMO.orgCode} がありません。先に seed-library-demo.mjs を流してください`);
  if (org.kind !== 'demo') throw Object.assign(new Error(`${LIBRARY_DEMO.orgCode} は本番（kind=${org.kind}）です。何も書いていません`), {code: 'real_org_refused'});
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`${method} ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 400)}`);
    return data;
  };
  const session = await call('GET', '/session');
  if (session.user?.orgId !== org.id) throw new Error(`架空の管理者が ${LIBRARY_DEMO.orgCode} で入れていません`);

  const meta = await call('GET', '/partner-lists');
  const partnerId = new Map(meta.partners.map((p) => [p.code, p.id]));
  // 取引先×流通ID×サービス名。列を先に読み、列の無い古いリストは名前の頭を読む
  const keyOf = (partner, code, service) => `${partner}|${code}|${service}`;
  const existing = new Set(meta.lists.map((l) => { const item = listServiceOf(l); return keyOf(l.partner_id, item.code, item.service); }));
  const plan = servicePlan(fixture);
  let created = 0, kept = 0;
  for (const item of plan) {
    const id = partnerId.get(item.partner);
    if (!id) throw new Error(`取引先 ${item.partner} がありません（seed-library-demo.mjs の取引先と固定データが合いません）`);
    const key = keyOf(id, item.code, item.service);
    if (existing.has(key)) { kept += 1; continue; }
    await call('POST', '/partner-lists', {partnerId: id, listKind: listKindOfCode(item.code), name: item.service, serviceName: item.service,
      distributionCode: item.code, sortOrder: item.sortOrder, reason: REASON});
    existing.add(key);
    created += 1;
  }
  log(`サービス: 作成 ${created}件・作成済み ${kept}件`);

  let profiles = 0;
  for (const [partner, roles] of serviceRoles(plan)) {
    if (!roles.length) continue;
    const id = partnerId.get(partner);
    const {current} = await call('GET', `/partners/${id}/profile`);
    const have = current?.roles || [];
    if (roles.every((role) => have.includes(role))) continue;
    const values = Object.fromEntries(PROFILE_KEYS.map((key) => [key, current?.[key] ?? null]));
    await call('POST', `/partners/${id}/profile-versions`, {...values, roles: [...new Set([...have, ...roles])], baseVersion: current?.version_no ?? 0});
    profiles += 1;
  }
  log(`取引先の区分: 新しい版 ${profiles}件`);
  return {orgId: org.id, services: plan.length, created, kept, profiles};
}

async function main() {
  const args = process.argv.slice(2);
  const path = args[args.indexOf('--db') + 1];
  if (!args.includes('--db') || !path) throw new Error('--db <SQLite> が必要です');
  const db = new LocalDatabase(resolve(path));
  const started = Date.now();
  const result = await seedLibraryServices(db, {fixture: loadFixture(FIXTURE_DIR), log: (m) => console.log(`  ${m}`)});
  console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
