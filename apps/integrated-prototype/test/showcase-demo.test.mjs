// 進捗報告会のデモの作品（scripts/seed-showcase-demo.mjs）の試験。
// ・台本PDF2冊を実際の取込（ローカルの Python）で読み、元データの118シーンが S# の通し番号で1つの作品に登録されること
// ・撮影日は元データの5日で、どのシーンもそのシーンの場所を撮る日に入ること（場所ごとの振り分け）。撮影日に入らないシーンが無いこと
// ・出演（エキストラを含む）・小道具の件数が元データと同じこと。道路使用は2件で、1件は許可申請の準備の版まで進むこと
// ・予算書は2版で、版2（キャスト費入り）が確定版。俳優費の行は内訳（キャストリスト）の和で、版1には俳優費が無いこと
// ・実費は12行で、確認済み6行・未確認6行。お金の画面の受け口が予算書の確定版と実費を並べること
// ・2回目は何もしない。俳優名はすべて架空（「（架空）」か「エキストラ」）か未定
import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {seedShowcaseDemo, showcaseBudgetVersions} from '../scripts/seed-showcase-demo.mjs';
import {SALES_DEMO} from '../scripts/seed-sales-demo.mjs';

const source = JSON.parse(await readFile(new URL('../demo-fixtures/showcase/showcase-demo.json', import.meta.url), 'utf8'));
const python = process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

let db, summary, get;
before(async (t) => {
  db = await openTestDb({t});
  summary = await seedShowcaseDemo(db, {python});
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  get = async (path) => (await app.request(`/api${path}`, {headers: {cookie}})).json();
});

test('台本2冊から118シーンが柱の通し番号で登録され、5日の撮影日のどれかに必ず入る', async () => {
  const production = await get(`/production?workId=${summary.workId}`);
  assert.equal(production.scenes.length, source.scenes.length);
  assert.deepEqual(production.scenes.map((s) => s.scene_no).sort(), source.scenes.map((s) => String(s.no)).sort());
  assert.deepEqual(production.days.map((d) => d.shoot_date).sort(), source.schedule.days.map((d) => d.date));
  const assigned = production.days.flatMap((d) => d.assignments.map((a) => a.scene_id));
  assert.equal(new Set(assigned).size, source.scenes.length);
});

test('どのシーンも、そのシーンの場所を撮る撮影日に振り分けられる', async () => {
  const production = await get(`/production?workId=${summary.workId}`);
  const noOf = new Map(production.scenes.map((s) => [s.id, s.scene_no]));
  const locOf = new Map(source.scenes.map((s) => [String(s.no), s.loc]));
  for (const day of production.days) {
    const plan = source.schedule.days.find((d) => d.date === day.shoot_date);
    for (const a of day.assignments) assert.ok(plan.locations.includes(locOf.get(noOf.get(a.scene_id))), `${noOf.get(a.scene_id)} が ${day.shoot_date} に入った`);
  }
  const perDay = production.days.map((d) => d.assignments.length);
  const expected = source.schedule.days.map((plan) => source.scenes.filter((s) => plan.locations.includes(s.loc)).length);
  assert.deepEqual(perDay, expected);
});

test('出演（エキストラを含む）と小道具の件数は元データと同じで、俳優名は架空か未定だけ', async () => {
  assert.equal(summary.appearances, source.scenes.reduce((n, s) => n + s.cast.length + s.extras.length, 0));
  assert.equal(summary.props, source.props.length);
  assert.equal(summary.characters, source.characters.length);
  for (const c of source.characters) assert.ok(c.actor === null || /（架空）$|^エキストラ/.test(c.actor), c.actor);
});

test('道路使用は2件で、1件は許可申請の準備の版まで進む', async () => {
  assert.equal(summary.roadUseRequests, 2);
  assert.equal(summary.roadUseDrafted, 1);
  const {requests} = await get(`/production/${summary.workId}/road-use-requests?locationKey=L08`);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map((r) => r.state).sort(), ['drafted', 'requested']);
  assert.equal(requests.find((r) => r.state === 'drafted').application?.state, 'draft');
});

test('予算書は版1（キャスト費なし）と版2（キャスト費入り）で、版2が確定版。俳優費は内訳の和', async () => {
  const book = await get(`/planning/projects/${summary.projectId}/budget`);
  assert.equal(book.versions.length, 2);
  assert.equal(book.fixedVersionNo, 2);
  const [v1, v2] = showcaseBudgetVersions(summary.workId);
  assert.equal(v1.lines.filter((l) => l.categoryCode === 'B').length, 0);
  const cast = v2.lines.filter((l) => l.categoryCode === 'B');
  assert.deepEqual(cast.map((l) => l.name), ['メインキャスト', 'キャスト（メイン以外）', 'エキストラ']);
  for (const line of cast) assert.equal(line.amountExTaxYen, line.breakdown.items.reduce((n, i) => n + i.amountExTaxYen, 0));
  assert.equal(cast.reduce((n, l) => n + l.amountExTaxYen, 0), 3800000 + 270000 + 172000);
});

test('実費は12行で確認済み6行・未確認6行、お金の画面は確定版の予算書と実費を並べる', async () => {
  const lines = await get(`/expenses/works/${summary.workId}/actual-lines`);
  assert.equal(lines.lines.length, 12);
  assert.equal(lines.unconfirmedCount, 6);
  const money = await get(`/expenses/projects/${summary.projectId}/money`);
  assert.equal(money.ok, true);
  assert.equal(money.budget?.versionNo ?? money.budgetVersion?.versionNo, 2);
});

test('2回目は何もしない', async () => {
  const again = await seedShowcaseDemo(db, {python});
  assert.equal(again.skipped, true);
});

test('試算の xlsx が写しの版1になり、作品ごとの比較が試算の3シナリオと予算書の確定版（版2）で出る', async () => {
  assert.equal(summary.trialBookVersion, 1);
  const compared = await get(`/planning/projects/${summary.projectId}/trial-compare`);
  assert.equal(compared.status, 'ready');
  assert.deepEqual(compared.columns.map((c) => c.revenueYen), [14000000, 26000000, 45000000]);
  assert.equal(compared.budget.versionNo, 2);
  assert.equal(compared.budget.productionCostYen, 17362800);
});

test('2月の売上報告は取込の受け口の順で、縦型アプリの1通と配信各社の5つの書式の5通が登録され、正味の和が報告書と同じ。3月分は取り込まない', async () => {
  const {SHOWCASE_SALES, showcaseReportWorkbook} = await import('../scripts/seed-showcase-sales.mjs');
  const {SHOWCASE_FORMATS, showcaseFormatWorkbook} = await import('../scripts/seed-showcase-formats.mjs');
  assert.equal(summary.reportsImported, 1 + SHOWCASE_FORMATS.length);
  const rows = await db.all(`SELECT s.amount_ex_tax, r.report_key, s.accounting_month FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
    WHERE r.work_id=? AND r.status='active'`, [summary.workId]);
  const byKey = (key) => rows.filter((r) => r.report_key === key);
  const feb = showcaseReportWorkbook(SHOWCASE_SALES.reports[0]);
  assert.equal(byKey('DEMO-S60-APP-2027-02').length, SHOWCASE_SALES.reports[0].rows.length);
  assert.equal(byKey('DEMO-S60-APP-2027-02').reduce((n, r) => n + Number(r.amount_ex_tax), 0), feb.net);
  // 5つの書式: 合計の行を除いた明細の和が、報告書の正味（合計の行の額）と同じ。計上は対象月（2月）
  const expected = {U: [3, 313040], M: [5, 161280], H: [4, 158000], B: [4, 112770], T: [3, 42500]};
  for (const format of SHOWCASE_FORMATS) {
    const lines = byKey(`DEMO-S60-${format.key}-202702`);
    const book = showcaseFormatWorkbook(format, '2027-02');
    assert.deepEqual([lines.length, lines.reduce((n, r) => n + Number(r.amount_ex_tax), 0)], expected[format.key], format.key);
    assert.equal(book.net, expected[format.key][1], `${format.key} の報告書の正味`);
    assert.deepEqual([...new Set(lines.map((r) => r.accounting_month))], ['2027-02'], `${format.key} の計上月`);
  }
  assert.equal(rows.filter((r) => String(r.report_key).endsWith('202703') || String(r.report_key).endsWith('2027-03')).length, 0, '3月分は当日に取り込む');
});

test('FR-REV-INTAKE-092 FR-REV-INTAKE-095 3月の5つの書式は、ファイルだけで取引先・列対応が判定され、前回の列対応とファイル名の月のまま3月として確かめを通る', async () => {
  const {SHOWCASE_FORMATS, showcaseFormatWorkbook} = await import('../scripts/seed-showcase-formats.mjs');
  const {extractDocument} = await import('../src/local-extractor.mjs');
  const {defaultFields, buildDefinition, guessPeriod, periodFromFileName} = await import('../src/import/wizard-model.mjs');
  const app = createApp({db, mode: 'local', extractDocument: (input) => extractDocument({...input, pythonPath: python})});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body) => (await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: body ? JSON.stringify(body) : undefined})).json();
  const partners = new Map((await db.all('SELECT id, code FROM partners WHERE org_id=?', [summary.orgId])).map((p) => [p.code, {id: Number(p.id)}]));
  for (const format of SHOWCASE_FORMATS) {
    const book = showcaseFormatWorkbook(format, '2027-03');
    const base64 = book.bytes.toString('base64');
    const detected = await call('POST', '/sales-import/detect-format', {name: book.fileName, base64});
    assert.equal(detected.status, 'matched', `${format.key}: ${JSON.stringify(detected).slice(0, 300)}`);
    assert.equal(detected.best.partnerId, partners.get(format.code).id, format.key);
    assert.deepEqual([detected.best.sheetName, detected.best.headerRow], [book.sheet, book.headerRow], format.key);
    // 手順3と同じ: 前回の列対応＋見出し＋ファイル名の月で初期値を作り、手を入れずに版の定義になる
    const context = await call('GET', `/sales-import/context?workId=${summary.workId}&partnerId=${detected.best.partnerId}&kind=${detected.best.kind}`);
    const sheet = book.sheets.find((item) => item.name === book.sheet);
    const headers = sheet.rows[book.headerRow - 1].map(String);
    const sample = [sheet.rows[book.headerRow].map((cell) => (cell == null ? '' : String(cell)))];
    const product = await db.get("SELECT id FROM products WHERE org_id=? AND sku='DEMO-S60-VOD'", [summary.orgId]);
    const {fields} = defaultFields({headers, sampleRows: sample, previous: {definition: context.mapping.definition, versionNo: context.mapping.versionNo}, productIds: [Number(product.id)],
      period: guessPeriod(headers, sample) || periodFromFileName(book.fileName), assignMode: 'single_work'});
    assert.deepEqual([fields.period_from.value, fields.period_to.value], ['2027-03-01', '2027-03-31'], format.key);
    const built = buildDefinition(fields, {headers, partnerId: detected.best.partnerId, autoKey: `AUTO-${format.key}-202703`});
    assert.deepEqual(built.errors, [], format.key);
  }
});