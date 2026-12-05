#!/usr/bin/env node
// 現場台帳（案件の請求・支払確認。お金の1枚の view=ledger）の架空データを、組織 DEMO-SALES の受託制作の案件 FICT-DEMO-CP1 に入れる
// （seed-all-demo.mjs の節 line-ledger。会社ルートの plans/2026-11-30-demo-real-parity.md。verify の line-ledger をデモの組織で試せるようにする。要件は
// docs/requirements/expenses/line-ledger.md）。人が画面でするのと同じ受け口（POST /api/expenses/projects/:projectId/line-ledger）を、架空のデモ管理者で呼んで
// 版1を1つ入れる。案件 FICT-DEMO-CP1 は節 contract-production が作る（無ければ何もしない＝skipped）。
//   承認予算 950万円・自社Pフィー 30万円・契約委託費 76万円（予算書の確定版・契約の版と同じ数字）。現場予算は撮影・美術・脚本・編集の4行。
//   ・撮影（R1）: 請求を2回に分けて払う。1回目は事務連絡と一致して完了、2回目は予定
//   ・美術（R2）: 事務連絡の金額が振込額と合わず「要照合」
//   ・脚本（R3）: 源泉徴収あり。人が入れた源泉 61,260円を引いた振込額 538,740円で完了
//   ・編集（R4）: 金額未確認の請求。請求のない予定の直接出金（30万円）は着地見込に入る
//   承認予算 950万円に対し、着地見込 640万円・委託費に充てられる額 280万円・残金見込 204万円が出る
// 原本（請求書の PDF）は入れない（置き場を使わないので、本番・staging のデモの組織へ入れる記録にもできる）。数字・名前はすべて架空
// 使い方: node scripts/seed-line-ledger-demo.mjs --db <SQLiteのパス>
// ・--db の指定は必須。data/integrated.sqlite へは --allow-main-db を付けたときだけ書く。2回流しても増えない（版があれば飛ばす）
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {SALES_DEMO} from './seed-sales-demo.mjs';

export const LINE_LEDGER_DEMO = Object.freeze({
  projectCode: 'FICT-DEMO-CP1',
  // 出金の行は12列: [出金ID,予算行,請求ID,実出金日,税抜額,確認メール,税額,予定日,事務連絡の金額（振込額）,事務連絡の支払先,種類,源泉徴収額]
  ledger: Object.freeze({
    code: 'FICT-DEMO-CP1', budget: 9500000, floor: 0.1, producerFee: 300000, contractFee: 760000,
    orders: [
      ['B1', '10', '撮影', '架空の撮影社（デモ）', 3000000, null],
      ['B2', '20', '美術', '架空の美術社（デモ）', 1500000, null],
      ['B3', '30', '脚本', '架空の脚本家（デモ）', 600000, null],
      ['B4', '40', '編集', '架空の編集社（デモ）', 1200000, 1300000],
    ],
    invoices: [
      ['R1', 'B1', '2026-10-20', '2026-11-30', 1500000, null, 150000],
      ['R2', 'B2', '2026-11-05', '2026-11-30', 1500000, null, 150000],
      ['R3', 'B3', '2026-11-10', '2026-11-30', 600000, null, 0],
      ['R4', 'B4', '2026-11-25', null, null, null, null],
    ],
    payments: [
      ['P1', 'B1', 'R1', '2026-11-30', 750000, '受領メール（デモ）', 75000, '2026-11-30', 825000, '架空の撮影社（デモ）', '支払済の連絡', null],
      ['P2', 'B1', 'R1', null, 750000, null, 75000, '2026-12-28', null, null, '支払予定の連絡', null],
      ['P3', 'B2', 'R2', '2026-11-30', 1500000, '受領メール（デモ）', 150000, '2026-11-30', 1600000, '架空の美術社（デモ）', '支払済の連絡', null],
      ['P4', 'B3', 'R3', '2026-11-28', 600000, '受領メール（デモ）', 0, '2026-11-28', 538740, '架空の脚本家（デモ）', '支払済の連絡', 61260],
      ['D1', 'B4', null, null, 300000, null, 30000, '2026-12-20', null, null, '支払予定の連絡', null],
    ],
  }),
});

export async function seedLineLedgerDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  const project = org ? await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [org.id, LINE_LEDGER_DEMO.projectCode]) : null;
  if (!project) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} の案件 ${LINE_LEDGER_DEMO.projectCode} がありません（節 contract-production を先に流す）`};
  const projectId = Number(project.id);
  if (await db.get('SELECT 1 AS present FROM line_ledger_versions WHERE org_id=? AND project_id=?', [org.id, projectId])) return {skipped: true, projectId};

  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const response = await app.request(`/api/expenses/projects/${projectId}/line-ledger`, {method: 'POST',
    headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({previousVersion: 0, ledger: LINE_LEDGER_DEMO.ledger})});
  const data = await response.json();
  if (response.status !== 201) throw new Error(`POST line-ledger: ${response.status} ${data.error || JSON.stringify(data).slice(0, 600)}`);
  const {ledger} = LINE_LEDGER_DEMO;
  log(`現場台帳: 案件 ${LINE_LEDGER_DEMO.projectCode} に版${data.version}（現場予算 ${ledger.orders.length}行・請求 ${ledger.invoices.length}件・出金 ${ledger.payments.length}件）`);
  return {skipped: false, projectId, version: data.version, orders: ledger.orders.length, invoices: ledger.invoices.length, payments: ledger.payments.length};
}

async function main(argv) {
  const at = argv.indexOf('--db');
  if (at < 0 || !argv[at + 1]) throw new Error('使い方: node scripts/seed-line-ledger-demo.mjs --db <SQLiteのパス> [--allow-main-db]');
  const path = resolve(argv[at + 1]);
  if (path === resolve(fileURLToPath(new URL('../data/integrated.sqlite', import.meta.url))) && !argv.includes('--allow-main-db')) {
    throw new Error('data/integrated.sqlite へは --allow-main-db を付けたときだけ書く');
  }
  const db = new LocalDatabase(path);
  try { console.log(JSON.stringify(await seedLineLedgerDemo(db, {log: (line) => console.log(line)}))); } finally { db.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
