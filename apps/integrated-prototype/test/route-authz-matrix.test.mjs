// 全部の受け口を、受け口の一覧（app.routes）から機械で作り、架空の DB で3つの立場から叩く試験（core #362。診断の記録
// core の docs/platform/operations/records/2026-11-23-security-diagnosis.md の M3）。
// 認可は受け口ごとの手書きなので、新しい受け口で権限の確かめを書き忘れても、ここが落ちるようにする。
//
// 立場と、落とす条件:
// - 別の組織の管理者（組織2）: 応答のどこにも組織1の印（案件・作品・取引先のコード、題名、金額）が出ない。2xx の書き込みは
//   OUTSIDER_WRITES（自分の組織への書き込み）に載せたものだけで、叩き終えても組織1の表の行の数は変わらない
// - 制作担当（組織1・案件1の production）: 2xx が返った受け口は PRODUCTION_ALLOWED（理由つき）に載せたものだけ。
//   どの応答にも組織1の金額（予算・売上見込）が出ない
// - AI のサービストークン（組織1の管理者として読み替えた identity に、Worker と同じ via の印）: 2xx の書き込みは
//   許可の一覧（src/auth/ai-allowlist-model.mjs）が通すものだけ
// 組織1の管理者でも叩き、2xx が返る受け口の数を数える（id の見本で届く受け口が減って、試験が空振りになっていないか）。
//
// 確かめていないこと（テストの穴）: 書き込みの本文は空のオブジェクトなので、入力の検査で 400 になる書き込みの受け口の認可は、
// ここでは確かめられない（入力の検査が権限の確かめより先にある受け口）。パスの :名前 はどれも 1（組織1の案件・作品）にする。
// 終了の受け口（POST /api/production/work-roles/:grantId/end）は、見本の番号 1 の付与の行を先に置く。行が無いと
// 「役目が無い」で 403 になり、管理者判定（編集担当・制作担当は 403。FR-PROD-SCHED-063）に届かない。
// xlsx などの圧縮した応答は、中の文字を照合できないので、印と金額の漏れの確かめが効かない（状態の番号の表だけで見る）。
// 架空のデータだけを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {readTableSchema} from '../src/admin/er-routes.mjs';
import {aiWriteRefusal} from '../src/auth/ai-allowlist-model.mjs';

const PERSON = {via: 'access', auth_kind: 'person'};
const AI = {via: 'service_token', auth_kind: 'service_token'};

// 組織1の行を、受け口の見本の文（"example":"PRJ-DEMO" など）と重ならない値に書き換えて印にする
const ORG1 = {project: 'PRJ-AUTHZ-ORG1', work: 'WRK-AUTHZ-ORG1', partner: 'PT-AUTHZ-ORG1', title: '組織一の境界の印', budget: 73190421, forecast: 73190437};
const ORG1_TEXT = [ORG1.project, ORG1.work, ORG1.partner, ORG1.title];
const ORG1_MONEY = [String(ORG1.budget), String(ORG1.forecast)];

// 理由
const SESSION = 'ログインした本人の情報・組織の切り替え・ログアウト（だれでも自分の分だけ）';
const MASTER = '会社で共通の定義・選択肢（業務の行を含まない）';
const PROD = '制作の業務（制作担当が持つ案件1の、お金を含まない行）';
const CATALOG = '作品・商品の名前と基本情報（canEdit・canFinance を false で返し、財務の欄を外す）';
const OWN = '本人が作った行だけを返す一覧（ほかの人の下書きは返さない）';
const EMPTY_FOR_PROD = '制作担当には中身を返さない（行の無い一覧・開けない印）';
const EXPORT = '書き出しの見出しだけ（行は財務の権限で絞る）';

const PRODUCTION_ALLOWED = Object.freeze({
  'GET /api/health': '死活の確かめ（業務の行を含まない）',
  'GET /api/session': SESSION,
  'GET /api/session/orgs': SESSION,
  'GET /api/session/org-features': SESSION,
  'DELETE /api/session': SESSION,
  'GET /api/bootstrap': '画面の起動の材料（案件・作品は制作担当が持つものだけ、金額の欄を外す）',
  'GET /api/semantic-definitions': MASTER,
  'GET /api/workflow/capabilities': MASTER,
  'GET /api/recognition-bases': MASTER,
  'GET /api/distribution-master': MASTER,
  'GET /api/distribution-types': MASTER,
  'GET /api/settings/fiscal': MASTER,
  'GET /api/bulk/entities': MASTER,
  'GET /api/workbench/metadata': MASTER,
  'GET /api/languages': MASTER,
  'GET /api/sales-import/limits': MASTER,
  'GET /api/admin/tables': '表の名前と列の数だけ（役割で表を絞り、行の数は返さない）',
  'GET /api/er': '表の定義だけ（役割で表を絞る）',
  'GET /api/work-catalog': CATALOG,
  'GET /api/work-catalog/:workId/history': CATALOG,
  'GET /api/work-master/:workId': CATALOG,
  'GET /api/product-master/:productId': CATALOG,
  'GET /api/work-proposal-profiles/:workId{[0-9]+}': CATALOG,
  'GET /api/broadcast': '放送の枠（作品は編集できるものだけ。制作担当には作品を返さない）',
  'GET /api/broadcast/avails/export.csv': EXPORT,
  'GET /api/broadcast/avails/export.xlsx': EXPORT,
  'GET /api/workbench/drafts': OWN,
  'GET /api/workbench/recipes': OWN,
  'GET /api/workbench/change-sets': OWN,
  'GET /api/proposals': EMPTY_FOR_PROD,
  'GET /api/analytics/publicity': EMPTY_FOR_PROD,
  'GET /api/sales-sheet/access': EMPTY_FOR_PROD,
  'GET /api/work-queue': 'ホームの次に対応すること（制作担当の分だけ）',
  'GET /api/works/activity': '全案件の日々スケ・台本（経費は財務の権限がある案件だけ）',
  'GET /api/produce/projects': PROD,
  'GET /api/produce/projects/:projectId': PROD,
  'GET /api/produce/templates': PROD,
  'GET /api/preprod/works/:workId/plans': PROD,
  'GET /api/preprod/works/:workId/documents': PROD,
  'GET /api/permits': PROD,
  'GET /api/props': PROD,
  'GET /api/work-templates/folders': PROD,
  'GET /api/post/works/:workId/schedule': PROD,
  'GET /api/post/works': PROD,
  'GET /api/post/works/:workId': PROD,
  'GET /api/production/works/:workId/roles': '作品ごとの役目の表（制作の業務。人と役目だけで金額の欄を持たない）',
  'GET /api/production/works/:workId/script-agreements': '台本の確認版への合意（制作の業務。人と役目と日時だけで金額の欄を持たない。FR-PROD-SCHED-065）',
  'GET /api/production/:workId/location-scouts': PROD,
  'GET /api/production/cast': 'キャスト一覧（制作の業務。金額の欄を持たない。連絡先は管理者と、結んだ作品で制作部・助監督の役目を持つ人だけに出す。FR-PROD-CAST）',
  'GET /api/production/works/:workId/cast-ng-overlaps': 'キャストの NG 日と組んだ撮影日の重なり（制作の業務。止めずに示す。金額の欄を持たない。FR-PROD-CAST-014）',
  'GET /api/production/works/:workId/script-revisions': '台本の稿の一覧（番号・ラベル・受け取った日・シーン数。制作の業務で、金額の欄を持たない。FR-PROD-LPO-004）',
  'GET /api/production/works/:workId/advices': '進言の一覧は、予算書を読めない人にはいつ誰が出したかだけを返す（信号・差額・結果・工夫の案は返さない。金額の欄を持たない。FR-PROD-LPO-043）',
  'GET /api/production/:workId/location-layouts': PROD,
  'GET /api/production/:workId/road-use-requests': PROD,
  'GET /api/road-use-requests': PROD,
  'POST /api/production/:workId/road-use-phrases/:no/stop': '道路使用の申請書の定型文を止める（作品の制作を直せる人。定型文の文だけで金額を持たない。会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）',
  'GET /api/production/map-config': '地図の表示の設定（ブラウザの鍵の有無だけ）',
  'GET /api/products/moji.xlsx': '文字資料（作品をすべて閲覧できる商品の行だけ。定価は作品をすべて編集できるときだけ）',
});

const OUTSIDER_WRITES = Object.freeze({
  'DELETE /api/session': SESSION,
  'POST /api/revenue/activity-imports/sales-activities': '自分の組織（組織2）への取込。空の本文は0件で終わる',
  'POST /api/pl-bs/accounts/defaults': '自分の組織（組織2）に勘定科目の初期値を入れる',
});

// AI の経路で、許可の一覧の判定より前に断る書き込み（どちらも業務の処理に届かない）
const AI_REFUSED_BEFORE_ALLOWLIST = Object.freeze({
  'POST /api/local/login': 'Worker では 404 を返すだけ（手元の試作の受け口。認証の前に登録している）',
  'POST /api/source-documents/upload': '認証の前の共通の入口が、本文の形（application/octet-stream でない）で 415 にする',
});

const WRITE = (method) => method !== 'GET';
const key = (route) => `${route.method} ${route.path}`;
const samplePath = (path) => path.replace(/:[A-Za-z_]+(\{[^}]*\})?/g, '1');

async function markOrg1(db) {
  await db.run('UPDATE projects SET code=?, title=?, budget_yen=? WHERE org_id=1 AND id=1', [ORG1.project, ORG1.title, ORG1.budget]);
  await db.run('UPDATE works SET code=?, title=?, forecast_yen=? WHERE org_id=1 AND id=1', [ORG1.work, ORG1.title, ORG1.forecast]);
  await db.run('UPDATE partners SET code=? WHERE org_id=1 AND id=1', [ORG1.partner]);
  // 見本のパスは :grantId を 1 にする。付与が無いと終了は「役目が無い」で 403 になり、管理者判定を外しても結果が変わらない
  await db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(1,1,1,3,'director','grant',1)");
}

// 組織1の行の数（org_id を持つすべての表）
async function org1Counts(db) {
  const {tables} = await readTableSchema(db);
  const counts = {};
  for (const table of tables.filter((t) => t.columns.some((c) => c.name === 'org_id'))) {
    const row = await db.get(`SELECT COUNT(*) AS n FROM "${table.name.replaceAll('"', '""')}" WHERE org_id=1`);
    counts[table.name] = Number(row.n);
  }
  return counts;
}

// 受け口の一覧（同じ方法・同じパスの型は1回）。読み取りを先に、書き込みを後に叩く
function apiRoutes(app) {
  const seen = new Set();
  const routes = app.routes.filter((r) => r.path.startsWith('/api/') && r.method !== 'ALL')
    .filter((r) => { if (seen.has(key(r))) return false; seen.add(key(r)); return true; });
  return [...routes.filter((r) => !WRITE(r.method)), ...routes.filter((r) => WRITE(r.method))];
}

// 1つの立場で全部の受け口を叩き、受け口ごとの状態と応答の文を返す
async function sweep(db, identity) {
  const app = createApp({db, mode: 'worker', authenticate: async () => identity});
  const results = [];
  for (const route of apiRoutes(app)) {
    const init = WRITE(route.method) ? {method: route.method, headers: {'content-type': 'application/json'}, body: '{}'} : {method: route.method};
    const response = await app.request(samplePath(route.path), init);
    results.push({route: key(route), method: route.method, path: samplePath(route.path), status: response.status, text: await response.text()});
  }
  return results;
}

async function setup(t, email, marks) {
  const db = await openTestDb({t});
  await markOrg1(db);
  const identity = await identityForEmail(db, email, '', Date.now());
  assert.ok(identity, `${email} の所属が架空の DB に無い`);
  return {db, identity: {...identity, ...marks}};
}

const ok = (r) => r.status >= 200 && r.status < 300;
const containing = (results, needles) => results.filter((r) => needles.some((n) => r.text.includes(n))).map((r) => `${r.route} → ${r.status}`);

// 判定（立場ごと）。試験と、判定をわざと外したときの確かめの両方で使う
function outsiderProblems(results) {
  return {
    leaked: containing(results, [...ORG1_TEXT, ...ORG1_MONEY]),
    unlistedWrites: results.filter((r) => WRITE(r.method) && ok(r) && !OUTSIDER_WRITES[r.route]).map((r) => `${r.route} → ${r.status}`),
  };
}
function productionProblems(results) {
  const reached = new Set(results.filter(ok).map((r) => r.route));
  return {
    unlisted: results.filter((r) => ok(r) && !PRODUCTION_ALLOWED[r.route]).map((r) => `${r.route} → ${r.status}`),
    stale: Object.keys(PRODUCTION_ALLOWED).filter((route) => !reached.has(route)),
    money: containing(results, ORG1_MONEY),
  };
}
function aiProblems(results) {
  return {
    unlistedWrites: results.filter((r) => WRITE(r.method) && ok(r) && aiWriteRefusal(AI, r.method, r.path) !== null).map((r) => `${r.route} → ${r.status}`),
  };
}

test('組織1の管理者で叩くと、印を返す受け口が十分にあり、試験が空振りになっていない', async (t) => {
  const {db, identity} = await setup(t, 'admin@openingnight.invalid', PERSON);
  const results = await sweep(db, identity);
  assert.ok(results.length > 400, `受け口の一覧を読めていない（${results.length}件）`);
  const reached = results.filter((r) => !WRITE(r.method) && ok(r)).length;
  assert.ok(reached >= 120, `管理者でも 2xx が返る読み取りが ${reached} 件しかない（見本の id で届かなくなった）`);
  // 印が管理者には見える（印の書き換えが効いていて、別の立場で出ないことに意味がある）
  assert.ok(containing(results, ORG1_TEXT).length >= 10, '組織1の印が管理者の応答に出ていない');
  assert.ok(containing(results, ORG1_MONEY).length >= 1, '組織1の金額が管理者の応答に出ていない');
});

test('別の組織の管理者は、どの受け口からも組織1の行を受け取らず、組織1の行を増やしも消しもしない', async (t) => {
  const {db, identity} = await setup(t, 'outsider@other.invalid', PERSON);
  assert.equal(identity.org_id, 2);
  const before = await org1Counts(db);
  const problems = outsiderProblems(await sweep(db, identity));
  assert.deepEqual(problems.leaked, [], '組織1の印が出た受け口');
  assert.deepEqual(problems.unlistedWrites, [], '表（OUTSIDER_WRITES）に無いのに 2xx が返った書き込み');
  assert.deepEqual(await org1Counts(db), before, '組織1の表の行の数が変わった');
});

test('制作担当に 2xx を返す受け口は、理由を書いた表の分だけで、どの応答にも組織1の金額が出ない', async (t) => {
  const {db, identity} = await setup(t, 'production@openingnight.invalid', PERSON);
  assert.equal(identity.role, 'production');
  const results = await sweep(db, identity);
  const problems = productionProblems(results);
  assert.deepEqual(problems.unlisted, [], '表（PRODUCTION_ALLOWED）に無いのに 2xx が返った受け口。理由を確かめて表に足すか、権限を直す（直しは別の PR で代表に聞く）');
  assert.deepEqual(problems.stale, [], '表にあるのに 2xx が返らなくなった受け口（表から消す）');
  assert.deepEqual(problems.money, [], '組織1の金額が出た受け口');
  // 終了の受け口。見本の付与（id=1）があるので、管理者判定まで届く。判定を外すと 201 になり、上の表に無い 2xx でも落ちる
  const end = results.find((r) => r.route === 'POST /api/production/work-roles/:grantId/end');
  assert.equal(end?.status, 403, '終了の受け口は制作担当に 403');
  assert.match(end.text, /管理者だけ/, '管理者判定より先の「役目が無い」で止まっていない');
});

test('AI のサービストークンで 2xx が返る書き込みは、許可の一覧が通すものだけ', async (t) => {
  const {db, identity} = await setup(t, 'admin@openingnight.invalid', AI);
  const results = await sweep(db, identity);
  assert.deepEqual(aiProblems(results).unlistedWrites, [], '許可の一覧の外なのに 2xx が返った書き込み');
  // 一覧の外の書き込みは、本文の検査より先に 403 で断る（本文が空でも 400 にならない）
  const outside = results.filter((r) => WRITE(r.method) && aiWriteRefusal(AI, r.method, r.path) !== null);
  assert.ok(outside.length > 200, `一覧の外の書き込みが ${outside.length} 件しかない`);
  assert.deepEqual(outside.filter((r) => r.status !== 403 && !AI_REFUSED_BEFORE_ALLOWLIST[r.route]).map((r) => `${r.route} → ${r.status}`), [], '一覧の外なのに 403 でない書き込み');
});

test('判定をわざと外すと落ちる: 別の組織の利用者を組織1として通す・制作担当を管理者として通す・AI の印を外す', async (t) => {
  // 別の組織の利用者を、組織の確かめを外した形（identity の組織を組織1にする）で通すと、組織1の印が出る
  const outsider = await setup(t, 'outsider@other.invalid', PERSON);
  const crossed = outsiderProblems(await sweep(outsider.db, {...outsider.identity, org_id: 1}));
  assert.ok(crossed.leaked.length >= 10, `組織の確かめを外しても漏れを見つけられない（${crossed.leaked.length}件）`);
  // 制作担当を、役割の確かめを外した形（役割を admin にする）で通すと、表に無い 2xx と金額が出る
  const production = await setup(t, 'production@openingnight.invalid', PERSON);
  const widened = productionProblems(await sweep(production.db, {...production.identity, role: 'admin'}));
  assert.ok(widened.unlisted.length >= 50, `役割の確かめを外しても表に無い 2xx を見つけられない（${widened.unlisted.length}件）`);
  assert.ok(widened.money.length >= 1, '役割の確かめを外しても金額の漏れを見つけられない');
  // AI の印を外して（人として）通すと、本文の検査に届き、403 でない書き込みが出る
  const ai = await setup(t, 'admin@openingnight.invalid', PERSON);
  const results = await sweep(ai.db, ai.identity);
  const notRefused = results.filter((r) => WRITE(r.method) && aiWriteRefusal(AI, r.method, r.path) !== null && r.status !== 403);
  assert.ok(notRefused.length >= 100, `AI の印を外しても見つけられない（${notRefused.length}件）`);
});
