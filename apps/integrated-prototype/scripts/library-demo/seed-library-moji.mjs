#!/usr/bin/env node
// DEMO-LIBRARY のパッケージの商品（セル S・レンタル R）に、文字資料の商品の列の元になる商品の仕様の版（品番・JAN・発売日・セル/レンタル・メディア・定価）を架空で入れる。
// 商品の仕様の原本は残っていないので、値は次の決まりで作る（どれも架空）:
//   メディア＝商品IDの番号が4の倍数なら BD、ほかは DVD。品番＝DEMO-D#####（DVD）・DEMO-B#####（BD）。# は商品IDの番号
//   JAN＝GS1 の事業者の外の範囲（先頭2。店内で使う番号）の13桁: 「20」＋商品IDの番号の10桁＋検査数字
//   発売日＝固定データの売上でその商品が初めて計上された月の1日。売上の無い商品は空（定価も入れない）
//   商品形態コード＝セル（流通ID S）・レンタル（R）
//   税抜定価＝セル DVD 3,800・BD 4,800、レンタル DVD 9,800・BD 12,800。税込＝税抜＋税抜×10% を0の方へ切り捨て。確定・評価日は発売日・根拠は架空データ
// 1商品に1品番。商品ごとの受け口は呼ぶたびに全作品の権限を計算して遅いので（約1,900件）、受け口と同じ入力の検査（normalizeProduct）と
// 版の文（masterSupport の statements・audit）を通してから db.batch で入れる。
// 組織が demo でなければ何も書かずに止まる。2回流しても増えない（最初のパッケージの商品に版があれば止まる）。
//
// 使い方: node scripts/library-demo/seed-library-moji.mjs --db data/library-demo.sqlite（先に seed-library-demo.mjs を流す）
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LocalDatabase} from '../../src/db.mjs';
import {roundRational} from '../../src/tax.mjs';
import {normalizeProduct} from '../../src/master-extensions/product-master-model.mjs';
import {masterSupport} from '../../src/master-extensions/work-master-routes.mjs';
import {LIBRARY_DEMO, loadFixture, FIXTURE_DIR} from './seed-library-demo.mjs';

export const MOJI_PRICES = Object.freeze({sell: {DVD: 3800, BD: 4800}, rental: {DVD: 9800, BD: 12800}});
const TABLE = 'product_master_profile_versions';
const SOURCE = '架空データ（ライブラリ販売のデモ）';

// GS1 の検査数字（12桁の後ろから奇数番目を3倍）
export function janCheckDigit(twelve) {
  const sum = [...twelve].reverse().reduce((n, d, k) => n + Number(d) * (k % 2 === 0 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

// 1商品の仕様（受け口の入力の形）。firstMonth はその商品の最初の計上月（YYYY-MM）か null
export function mojiProductInput(product, firstMonth) {
  const number = Number(product.key.replace(/^\D+/, ''));
  const media = number % 4 === 0 ? 'BD' : 'DVD';
  const form = product.distribution_code.startsWith('R') ? 'rental' : 'sell';
  const twelve = `20${String(number).padStart(10, '0')}`;
  const release = firstMonth ? `${firstMonth}-01` : null;
  const ex = release ? MOJI_PRICES[form][media] : null;
  const price = (yen, basis) => (yen === null ? {} : {[`${basis}_yen`]: yen, [`${basis}_status`]: 'confirmed', [`${basis}_as_of`]: release, [`${basis}_evidence`]: '架空データ'});
  return {
    product_number: `DEMO-${media === 'BD' ? 'B' : 'D'}${String(number).padStart(5, '0')}`, jan_code: twelve + janCheckDigit(twelve),
    media, release_on: release, sales_class: form === 'rental' ? 'レンタル' : 'セル',
    ...price(ex, 'price_ex_tax'), ...price(ex === null ? null : ex + roundRational(ex * 1000, 10000, 0, 'truncate'), 'price_inc_tax'),
  };
}

export async function seedLibraryMoji(db, {fixture = loadFixture(), log = () => {}} = {}) {
  const org = await db.get('SELECT id,kind FROM organizations WHERE code=?', [LIBRARY_DEMO.orgCode]);
  if (!org) throw new Error(`${LIBRARY_DEMO.orgCode} がありません。先に seed-library-demo.mjs を流してください`);
  if (org.kind !== 'demo') throw Object.assign(new Error(`${LIBRARY_DEMO.orgCode} は本番（kind=${org.kind}）です。何も書いていません`), {code: 'real_org_refused'});
  const orgId = org.id;
  const packages = fixture.products.filter((p) => p.channel === 'package').sort((a, b) => a.key.localeCompare(b.key));
  if (!packages.length) return {orgId, products: 0};
  const ids = new Map((await db.all("SELECT id,sku FROM products WHERE org_id=? AND channel='package'", [orgId])).map((p) => [p.sku, p.id]));
  const firstId = ids.get(packages[0].key);
  if (!firstId) throw new Error(`${packages[0].key} の商品がありません。先に seed-library-demo.mjs を流してください`);
  if (await db.get(`SELECT 1 FROM ${TABLE} WHERE org_id=? AND product_id=?`, [orgId, firstId])) return {skipped: true, orgId};
  const user = await db.get('SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id AND m.org_id=? WHERE u.email=?', [orgId, LIBRARY_DEMO.adminEmail]);
  if (!user) throw new Error('架空の管理者の所属がありません');
  const first = new Map();
  for (const s of fixture.sales) if (s.product && (!first.has(s.product) || s.accounting_month < first.get(s.product))) first.set(s.product, s.accounting_month);
  const s = masterSupport({db}), identity = {org_id: orgId, user_id: user.id};
  let statements = [], count = 0;
  const flush = async () => { if (statements.length) await db.batch(statements); statements = []; };
  for (const product of packages) {
    const id = ids.get(product.key);
    if (!id) throw new Error(`${product.key} の商品がありません`);
    const input = {...mojiProductInput(product, first.get(product.key) ?? null), baseRevision: 0, source_reference: SOURCE, reason: '文字資料の商品の列の架空の仕様（seed-library-moji）'};
    const batch = s.statements(TABLE, 'product', identity, id, input, normalizeProduct(input));
    statements.push(...batch.statements, s.audit(identity, TABLE, id, batch.revision));
    count += 1;
    if (statements.length >= 450) await flush();
    if (count % 500 === 0) log(`商品 ${count}/${packages.length}`);
  }
  await flush();
  return {orgId, products: count};
}

async function main() {
  const args = process.argv.slice(2);
  const path = args[args.indexOf('--db') + 1];
  if (!args.includes('--db') || !path) throw new Error('--db <SQLite> が必要です');
  if (resolve(path) === resolve(import.meta.dirname, '../../data/integrated.sqlite')) throw new Error('data/integrated.sqlite へは書きません。別のファイルを指定してください');
  const db = new LocalDatabase(resolve(path));
  const started = Date.now();
  const result = await seedLibraryMoji(db, {fixture: loadFixture(FIXTURE_DIR), log: (m) => console.log(`  ${m}`)});
  console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
