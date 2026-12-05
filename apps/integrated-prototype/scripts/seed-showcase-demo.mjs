#!/usr/bin/env node
// 進捗報告会のデモの作品『星降る丘でもう一度（架空）』（作品 DEMO-S60・案件 DEMO-PS）を、組織 DEMO-SALES に入れる。
// 形だけを実務の縦型ショートドラマ（全60話・約120シーン・撮影5日）にそろえ、題名・人物・俳優・場所・金額はすべて架空
// （会社ルートの plans/2026-11-30-progress-demo-1203.md）。人が画面でするのと同じ受け口を、同じ順に呼ぶ。
//   1. 台本PDF（全60話。決定稿と改訂稿の2冊）の取込 → 読み取りの確認（昼夜・予定分・台詞の無い出演者とエキストラを人が足した形）→ 確認済みの版
//   2. 候補日と、場所ごとの空き日から規則どおりの日程案 → 確定（場所ごとに撮影日へ振り分かる。決定稿で1〜3日目、改訂稿で4〜5日目）
//   3. 制作情報（役・俳優・エキストラ・ロケ地・予定分・出演・入り時間・日々スケの移動と食事）と、撮影日ごとの並びと時刻
//   4. 小道具（シーンごと。POST /api/props/import）
//   5. 道路使用（4日目の近所の道に地点2つ・依頼2件。1件は提出先を選んで申請の下書きまで）
//   6. 予算書（版1 予算案・キャスト費なし → 版2 キャスト費を入れた版。版2を確定）
//   7. 実費（撮影前に払った分。確認済みと未確認をまぜる）
// 元データ: demo-fixtures/showcase/showcase-demo.json と台本PDF（demo-fixtures/showcase/generate_showcase.py が作る）。
// 使い方: node scripts/seed-showcase-demo.mjs --db <SQLiteのパス>
// ・--db の指定は必須。data/integrated.sqlite へは --allow-main-db を付けたときだけ書く。
// ・2回流しても増えない（作品 DEMO-S60 があれば何もしない）。組織 DEMO-SALES が無ければ作る。
// ・台本PDFの読み取りにローカルの Python（ON_PYTHON、無ければ python / python3）を使う。
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {extractDocument} from '../src/local-extractor.mjs';
import {currentProductionBody} from '../src/production/call-sheet-import.mjs';
import {placeText} from '../src/production/road-use/road-use-model.mjs';
import {SALES_DEMO, createOrganization} from './seed-sales-demo.mjs';
import {seedShowcaseFormats} from './seed-showcase-formats.mjs';
import {SHOWCASE_SALES, importReportWorkbook, prepareReportMapping, showcaseReportWorkbook, showcaseTrialWorkbook} from './seed-showcase-sales.mjs';

const SOURCE = new URL('../demo-fixtures/showcase/showcase-demo.json', import.meta.url);
const SCRIPTS = new URL('../public/demo-fixtures/scripts/', import.meta.url);

export async function loadShowcaseSource() {
  return JSON.parse(await readFile(SOURCE, 'utf8'));
}

export const SHOWCASE_WORK_CODE = 'DEMO-S60';
export const roleKey = (character) => `role:${character.short}`;

// 予算書の行（税抜の円）。[区分, 費目, 単価, 数量, 単位, メモ]。区分は A〜K（予算書の大分類）
const BUDGET_LINES = [
  ['A', '台本印刷費（決定稿）', 1200, 100, '冊'], ['A', '演出部行動費', 30000, 1, '式'],
  ['C', 'プロデューサー', 500000, 1, '式'], ['C', 'ラインプロデューサー', 700000, 1, '式'], ['C', 'プロデューサー行動費', 50000, 1, '式'],
  ['D', '助監督（チーフ）', 700000, 1, '式'], ['D', '制作進行', 180000, 1, '式'], ['D', '進行管理（精算・請求）', 200000, 1, '式'],
  ['D', '撮影技師（撮影・照明・録音の機材と人を含む）', 2000000, 1, '式'], ['D', 'ドライバー（装飾車）', 22000, 9, '人日'],
  ['E', 'ロケハン レンタカー', 30000, 1, '式'], ['E', 'ロケハン ガソリン・駐車・高速', 60000, 1, '式'], ['E', 'ロケハン 打ち合わせ', 10000, 1, '式'],
  ['E', 'メインロケハン レンタカー', 20000, 3, '日'], ['E', 'メインロケハン ガソリン・駐車', 8000, 3, '日'], ['E', '衣裳合わせ 車両・交通', 18000, 2, '日'],
  ['E', '衣裳合わせ 雑費', 30000, 1, '式'], ['E', 'リハーサル スタジオ', 80000, 1, '日'], ['E', '準備の諸雑費', 30000, 1, '式'],
  ['F', '制作の機材（トランシーバー）', 18000, 1, '式'],
  ['G', '装飾全般', 800000, 1, '式'], ['G', '小道具購入', 50000, 1, '式'], ['G', 'スタイリスト', 400000, 1, '式'], ['G', '衣裳助手', 20000, 2, '人日'],
  ['G', 'メイク', 300000, 1, '式'],
  ['H', '食事（朝）約30名×5日', 500, 150, '食'], ['H', '食事（昼）約30名×5日', 900, 150, '食'], ['H', '食事（夜）約30名×5日', 900, 150, '食'],
  ['H', '臨時宿泊（キャスト）', 12000, 7, '泊'], ['H', '高速代 7台×5日', 3000, 35, '台日'], ['H', 'ガソリン代 7台×5日', 5000, 35, '台日'],
  ['H', '駐車場代 7台×5日', 3000, 35, '台日'], ['H', 'レンタカー（制作車）', 74500, 1, '式'], ['H', 'レンタカー（本隊車）', 74500, 1, '式'],
  ['H', 'レンタカー（劇用車 白いワゴン）', 100000, 1, '式'], ['H', '佐倉家（ハウススタジオ）', 200000, 2, '日'], ['H', '佐倉家 延長料', 20000, 4, '時間'],
  ['H', '架空中央署のセット・レンタカー会社', 30000, 9, '時間'], ['H', '架空の森公園 キャンプ場', 15600, 7, '時間'], ['H', '架空山林 観察小屋', 100000, 1, '日'],
  ['H', '陽太の部屋（古民家）', 100000, 1, '日'], ['H', '見晴らしの丘 撮影料', 10000, 5, '時間'], ['H', '道路使用（近所の道）', 2300, 2, '件'],
  ['H', 'ロケ雑費', 50000, 1, '式'], ['H', '灯油・発電機の燃料', 50000, 1, '式'],
  ['I', '選曲', 250000, 1, '式'], ['I', '効果', 250000, 1, '式'], ['I', '音打ち', 30000, 1, '式'],
  ['J', '編集技師（ラッシュ）', 20000, 2, '日'], ['J', 'オフライン編集室', 50000, 1, '式'], ['J', 'カラコレ', 200000, 1, '日'], ['J', '本編集', 200000, 1, '日'],
  ['J', 'MA', 200000, 1, '日'], ['J', '編集雑費', 60000, 1, '式'],
  ['K', 'VFX・AI', 1000000, 1, '式'], ['K', '保険（スタッフ）', 150000, 1, '式'], ['K', '保険（撮影受託物）', 100000, 1, '式'],
  ['K', '保険適用外の費用（医療費など）', 50000, 1, '式'], ['K', '支払い手数料', 50000, 1, '式'],
];

// キャスト費（予算書の版2で足す。B 俳優費。内訳はキャストリスト）。[役の short, 名目, 単価, 数量]
const CAST_FEES = {
  main: [['遥', '佐倉遥（主演）', 1200000, 1], ['誠', '佐倉誠', 600000, 1], ['ひ', '佐倉ひかり', 400000, 1], ['陽', '森川陽太', 500000, 1],
    ['鳴', '鳴海警部補', 700000, 1], ['柴', '柴田巡査長', 400000, 1]],
  support: [['担', '担当者（レンタカー会社）', 60000, 1], ['解', '解体業者', 50000, 1], ['会A', '野鳥の会の会員A', 40000, 1],
    ['会B', '野鳥の会の会員B（俳優は未定）', 40000, 1], ['少', '陽太（少年）', 80000, 1]],
  extras: [['捜査員', '捜査員たち（6名×1日）', 10000, 6], ['キャンプ客', 'キャンプ客（8名×1日）', 8000, 8], ['近所の人', '近所の人（3名×2日）', 8000, 6]],
};

// 撮影の前に払った実費（税込・税抜・税額。税抜が分からない行は null）。confirmed: false は未確認のまま残す
const ACTUAL_LINES = [
  {spentOn: '2026-11-20', categoryCode: 'E', payeeName: '架空レンタリース', description: 'ロケハン レンタカー', incTaxYen: 33000, exTaxYen: 30000, taxYen: 3000, confirmed: true},
  {spentOn: '2026-11-20', categoryCode: 'E', payeeName: '架空石油', description: 'ロケハン ガソリン', incTaxYen: 12980, exTaxYen: 11800, taxYen: 1180, confirmed: true},
  {spentOn: '2026-11-20', categoryCode: 'E', payeeName: '架空パーキング', description: 'ロケハン 駐車場', incTaxYen: 2400, exTaxYen: null, taxYen: null, confirmed: false},
  {spentOn: '2026-11-24', categoryCode: 'E', payeeName: '架空レンタリース', description: 'メインロケハン レンタカー（3日）', incTaxYen: 66000, exTaxYen: 60000, taxYen: 6000, confirmed: true},
  {spentOn: '2026-11-25', categoryCode: 'E', payeeName: '架空手芸店', description: '衣裳合わせ 雑費', incTaxYen: 8800, exTaxYen: 8000, taxYen: 800, confirmed: false},
  {spentOn: '2026-11-26', categoryCode: 'E', payeeName: '架空スタジオ', description: 'リハーサル スタジオ', incTaxYen: 88000, exTaxYen: 80000, taxYen: 8000, confirmed: true},
  {spentOn: '2026-11-27', categoryCode: 'G', payeeName: '架空通販', description: '小道具 焚き火台', incTaxYen: 2820, exTaxYen: 2564, taxYen: 256, confirmed: false},
  {spentOn: '2026-11-27', categoryCode: 'G', payeeName: '架空通販', description: '小道具 火起こし器', incTaxYen: 2009, exTaxYen: 1827, taxYen: 182, confirmed: false},
  {spentOn: '2026-11-28', categoryCode: 'F', payeeName: '架空無線レンタル', description: 'トランシーバー', incTaxYen: 19800, exTaxYen: 18000, taxYen: 1800, confirmed: true},
  {spentOn: '2026-11-29', categoryCode: 'G', payeeName: '架空装飾', description: '装飾 前払い（半金）', incTaxYen: 440000, exTaxYen: 400000, taxYen: 40000, confirmed: true},
  {spentOn: '2026-11-30', categoryCode: 'H', payeeName: '架空ハウススタジオ', description: '佐倉家 ハウススタジオ 手付', incTaxYen: 220000, exTaxYen: 200000, taxYen: 20000, confirmed: false},
  {spentOn: '2026-11-30', categoryCode: 'H', payeeName: '架空市役所', description: '見晴らしの丘 行政財産使用料', incTaxYen: 10000, exTaxYen: null, taxYen: null, confirmed: false},
];

// 道路使用（4日目の近所の道。座標は架空の点〈東京湾の沖〉）
const ROAD_USE = {
  office: {name: '架空桜台警察署', leadBusinessDays: 3, maxSpanDays: 7},
  points: [
    {name: '佐倉家の前の歩道（架空）', lat: 35.5701, lng: 139.8501, note: '架空の地点。カメラと照明を歩道の端に置く'},
    {name: '角の交差点（架空）', lat: 35.5709, lng: 139.8516, note: '架空の地点。三人で歩くカットの終わり'},
  ],
  requests: [
    {point: 0, drafted: true, body: {startsOn: '2026-12-16', startTime: '16:00', endTime: '21:00', note: '架空の依頼。夜のシーン（回想）を含む',
      lines: [[{lat: 35.5701, lng: 139.8501}, {lat: 35.5705, lng: 139.8507}]], sidewalkWidthCm: 300, useWidthCm: 150, lengthCm: 3000}},
    {point: 1, body: {startsOn: '2026-12-16', startTime: '16:00', endTime: '18:00', note: '架空の依頼。三人で歩くカット',
      lines: [[{lat: 35.5705, lng: 139.8507}, {lat: 35.5709, lng: 139.8516}]]}},
  ],
};

const at = (date, minutes) => {
  const day = Math.floor(minutes / 1440), rest = minutes % 1440;
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + day);
  return `${d.toISOString().slice(0, 10)}T${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
};
const toMinutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const DN_ORDER = {D: 0, DN: 1, N: 2};

const budgetLine = ([categoryCode, name, unitPriceYen, qty, unit], workId) =>
  ({categoryCode, name, unitPriceYen, qtyMilli: qty * 1000, unit, amountExTaxYen: unitPriceYen * qty, workId});

export function showcaseBudgetVersions(workId) {
  const base = BUDGET_LINES.map((line) => budgetLine(line, workId));
  const castLine = (name, items, sheet) => ({categoryCode: 'B', name, unit: '式', workId,
    amountExTaxYen: items.reduce((sum, [, , price, qty]) => sum + price * qty, 0),
    breakdown: {sheet, items: items.map(([ref, label, unitPriceYen, qty]) => ({label, castingRef: ref, unitPriceYen, qtyMilli: qty * 1000, amountExTaxYen: unitPriceYen * qty}))}});
  const cast = [castLine('メインキャスト', CAST_FEES.main, 'メインキャスト'), castLine('キャスト（メイン以外）', CAST_FEES.support, 'キャスト'),
    castLine('エキストラ', CAST_FEES.extras, 'エキストラ'), {categoryCode: 'H', name: '食事（エキストラ）', unitPriceYen: 900, qtyMilli: 20000, unit: '食', amountExTaxYen: 18000, workId}];
  const common = {title: '星降る丘でもう一度（架空） 予算書', managementFeeYen: 1250000, contingencyYen: 300000};
  return [
    {...common, reason: '予算案（キャスト費はまだ入れていない）', lines: base},
    {...common, reason: 'キャスト費（メイン6役・メイン以外5役・エキストラ）とエキストラの食事を入れた', lines: [...cast, ...base]},
  ];
}

export async function seedShowcaseDemo(db, {python = process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), log = () => {}, beforeFormats = async () => {}} = {}) {
  const source = await loadShowcaseSource();
  const {series, schedule} = source;
  const found = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  if (found && await db.get('SELECT 1 FROM works WHERE org_id=? AND code=?', [found.id, series.workCode])) return {skipped: true, orgId: found.id};
  const orgId = found ? found.id : await createOrganization(db);

  const app = createApp({db, mode: 'local', extractDocument: (input) => extractDocument({...input, pythonPath: python, timeoutMs: 120_000})});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload, headers = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json', ...headers}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`${method} ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 600)}`);
    return data;
  };
  const post = (path, payload) => call('POST', path, payload);
  const get = (path) => call('GET', path);
  if ((await get('/session')).user.orgId !== orgId) throw new Error('架空の管理者が DEMO-SALES で入れていません');

  // 案件と作品（1案件1作品。予算書・お金の画面が作品1本の数字になる）
  const projectId = (await post('/projects', {code: series.projectCode, title: series.projectTitle, status: 'active', budget_yen: 15000000})).id;
  const workId = (await post('/works', {project_id: projectId, code: series.workCode, title: series.workTitle, format: 'series'})).id;
  const characterByKey = new Map(source.characters.map((c) => [c.key, c]));
  const shortOf = (key) => characterByKey.get(key).short;

  // 1〜2. 台本の取込・確認・日程案・確定。確定は1冊に1回で、1回の書き込みを D1 の上限（480文）に収めるため、
  // 決定稿で撮影1〜3日目のシーンを、改訂稿（同じ本文）で4〜5日目のシーンを確定する（4〜5日目は新しい撮影日として足される）
  const expected = new Map(source.scenes.map((scene) => [`S${scene.no}`, scene]));
  const keyOfLocation = new Map();
  for (const part of source.scripts) {
    const bytes = await readFile(new URL(part.file, SCRIPTS));
    const uploaded = await post('/workflow/artifacts/extract', {kind: 'script', workId, name: part.file, base64: bytes.toString('base64'), mediaType: 'application/pdf'});
    const extracted = uploaded.extraction.scenes || [];
    const missing = [...expected.keys()].filter((no) => !extracted.some((scene) => scene.sceneNo === no));
    if (missing.length) throw new Error(`${part.file} から読み取れなかったシーンがあります: ${missing.join('、')}`);
    const days = part.days.map((index) => schedule.days[index]);
    const inPart = (spec) => days.some((day) => day.locations.includes(spec.loc));
    // 人が確かめて直す: 昼夜・予定分、台詞の無い出演者とエキストラを足す（場所・頁・内容は読み取りのまま）。この冊で確定しないシーンは外す
    const scenes = extracted.map((scene, index) => ({scene, index})).filter(({scene}) => expected.has(scene.sceneNo) && inPart(expected.get(scene.sceneNo))).map(({scene, index}) => {
      const spec = expected.get(scene.sceneNo);
      const checked = Object.entries(scene.fields || {}).filter(([, field]) => field?.status === 'inferred' || field?.status === 'missing').map(([key]) => key);
      // 番号は柱の通し番号のまま（読み取りが話数の無い台本に付ける頭の S を外す。画面は「S#10」と出す）
      return {sceneNo: String(spec.no), location: scene.location, dayNight: spec.dn, synopsis: scene.synopsis,
        cast: [...spec.cast, ...spec.extras].map(shortOf), estimatedMinutes: spec.min, pageEighths: scene.pageEighths, extractionIndex: index, checked};
    });
    const review = await call('PUT', `/workflow/scripts/${uploaded.artifactId}/review`, {scenes});
    for (const scene of scenes) {
      const key = expected.get(`S${scene.sceneNo}`).loc;
      if (keyOfLocation.has(scene.location) && keyOfLocation.get(scene.location) !== key) throw new Error(`柱「${scene.location}」が2つのロケ地に当たります`);
      keyOfLocation.set(scene.location, key);
    }
    const dates = days.map((day) => day.date);
    const availability = {
      cast: Object.fromEntries([...new Set(scenes.flatMap((scene) => scene.cast))].map((name) => [name, dates])),
      locations: Object.fromEntries([...new Set(scenes.map((scene) => scene.location))].map((name) =>
        [name, days.filter((day) => day.locations.includes(keyOfLocation.get(name))).map((day) => day.date)])),
    };
    const preview = await post(`/workflow/scripts/${uploaded.artifactId}/schedule-preview`, {reviewId: review.reviewId, unit: series.unit,
      dates: days.map((day) => ({date: day.date, budgetMinutes: day.budget})), availability});
    if (!preview.proposal.commitAllowed) throw new Error(`${part.kind}の日程案に競合があります: ${JSON.stringify(preview.proposal.conflicts)}`);
    if (preview.proposal.unassigned?.length) throw new Error(`${part.kind}の日程案に撮影日へ入らないシーンがあります: ${preview.proposal.unassigned.map((x) => x.sceneNo).join('、')}`);
    const commit = await post(`/workflow/scripts/${uploaded.artifactId}/commit`, {token: preview.token, confirmed: true});
    log(`台本（${part.kind}）: ${commit.sceneCount}シーン・撮影日${commit.dayCount}日`);
  }

  // 3a. 撮影日ごとの並び（場所の順・昼→夕→夜・話数の順）と予定の時刻
  let production = await get(`/production?workId=${workId}`);
  const specOfId = new Map(production.scenes.map((scene) => [scene.id, expected.get(`S${scene.scene_no}`)]));
  const dayByDate = new Map(production.days.map((day) => [day.shoot_date, day]));
  const timeline = new Map();
  for (const [dayIndex, plan] of schedule.days.entries()) {
    const day = dayByDate.get(plan.date);
    if (!day) throw new Error(`${plan.date} の撮影日ができていません`);
    const ordered = day.assignments.map((a) => ({id: a.scene_id, spec: specOfId.get(a.scene_id)}))
      .sort((a, b) => plan.locations.indexOf(a.spec.loc) - plan.locations.indexOf(b.spec.loc) || DN_ORDER[a.spec.dn] - DN_ORDER[b.spec.dn] || a.spec.no - b.spec.no);
    let clock = toMinutes(plan.call) + 60;
    const rows = [];
    ordered.forEach((item, index) => {
      if (index > 0 && ordered[index - 1].spec.loc !== item.spec.loc) clock += 30;
      if (index === Math.ceil(ordered.length / 2)) clock += 45;
      rows.push({sceneId: item.id, loc: item.spec.loc, start: clock, end: clock + item.spec.min});
      clock += item.spec.min + 5;
    });
    timeline.set(day.id, rows);
    const names = plan.locations.map((key) => source.locations.find((l) => l.key === key).name.replace(/（.*$/, ''));
    await call('PATCH', `/field/days/${day.id}`, {shootDate: plan.date, unit: series.unit, label: `${dayIndex + 1}日目 ${[...new Set(names)].join('・')}`,
      notes: `入り ${plan.call}・撤収予定 ${plan.wrap}`,
      assignments: rows.map((row, index) => ({sceneId: row.sceneId, sequenceOrder: index + 1, plannedStart: at(plan.date, row.start), plannedEnd: at(plan.date, row.end),
        actualStart: null, actualEnd: null, outcome: 'planned', notes: null}))}, {'if-match': String(day.version)});
  }

  // 3b. 制作情報（役・俳優・エキストラ・ロケ地・予定分・出演・入り時間・移動と食事）
  production = await get(`/production?workId=${workId}`);
  const idOf = new Map(production.scenes.map((scene) => [scene.scene_no, scene.id]));
  const detailOf = new Map((production.sceneDetails || []).map((detail) => [detail.scene_id, detail]));
  const characters = source.characters.map((c) => ({key: roleKey(c), name: c.name, short_name: c.short, actor_name: c.actor, note: c.note || (c.extra ? 'エキストラ' : null)}));
  const locations = source.locations.map((l) => ({key: l.key, name: l.name, address: l.address || null, floor: null, green_room: l.green_room || null,
    parking: null, facilities: null, contact: null, note: l.note || null}));
  const sceneDetails = [], appearances = [];
  for (const scene of source.scenes) {
    const id = idOf.get(String(scene.no));
    const props = scene.props.length ? `小道具: ${scene.props.join('、')}` : null;
    sceneDetails.push({scene_id: id, page_eighths: detailOf.get(id)?.page_eighths ?? null, estimated_minutes: scene.min, location_key: scene.loc,
      note: [`${scene.episode}話`, props].filter(Boolean).join('・')});
    for (const key of [...scene.cast, ...scene.extras]) appearances.push({scene_id: id, character_key: roleKey(characterByKey.get(key))});
  }
  const daySlots = [], calls = [];
  const locationName = new Map(source.locations.map((l) => [l.key, l.name]));
  const castOf = new Map(source.scenes.map((scene) => [idOf.get(String(scene.no)), [...scene.cast, ...scene.extras]]));
  for (const plan of schedule.days) {
    const day = dayByDate.get(plan.date);
    const rows = timeline.get(day.id);
    const meal = Math.ceil(rows.length / 2);
    rows.forEach((row, index) => {
      if (index > 0 && rows[index - 1].loc !== row.loc) daySlots.push({day_id: day.id, key: `move-${index}`, after_scene_order: index, kind: 'move',
        label: `移動：${locationName.get(rows[index - 1].loc)} → ${locationName.get(row.loc)}`, planned_start: at(plan.date, rows[index - 1].end + 5), planned_end: at(plan.date, rows[index - 1].end + 35)});
      if (index === meal) daySlots.push({day_id: day.id, key: 'meal', after_scene_order: index, kind: 'meal', label: '昼食（45分）',
        planned_start: at(plan.date, row.start - 45), planned_end: at(plan.date, row.start)});
    });
    daySlots.push({day_id: day.id, key: 'wrap', after_scene_order: rows.length, kind: 'wrap', label: `撤収（予定 ${plan.wrap}）`,
      planned_start: at(plan.date, rows.at(-1).end + 5), planned_end: at(plan.date, rows.at(-1).end + 65)});
    const first = new Map();
    for (const row of rows) for (const key of castOf.get(row.sceneId) || []) if (!first.has(key)) first.set(key, row.start);
    for (const [key, start] of first) {
      const extra = characterByKey.get(key).extra;
      const callAt = Math.max(toMinutes(plan.call), start - (extra ? 30 : 90));
      calls.push({day_id: day.id, character_key: roleKey(characterByKey.get(key)), call_time: at(plan.date, callAt), ready_time: at(plan.date, Math.min(start - 10, callAt + 60)),
        note: extra ? '衣装は自前（指定あり）' : null});
    }
  }
  await call('PUT', `/production/${workId}`, {characters, locations, sceneDetails, appearances, looks: [], sceneLooks: [], daySlots, calls}, {'if-match': String(production.version)});

  // 4. 小道具
  await post('/props/import', {workId, items: source.props});

  // 5. 道路使用（近所の道の地点と依頼。1件は申請の下書きまで）
  production = await get(`/production?workId=${workId}`);
  const road = production.locations.find((l) => l.key === 'L08');
  const body = currentProductionBody(production);
  body.locations = body.locations.map((l) => (l.key !== road.key ? l : {...l, points: ROAD_USE.points.map((p) => ({name: p.name, lat: p.lat, lng: p.lng, note: p.note}))}));
  await call('PUT', `/production/${workId}`, body, {'if-match': String(production.version)});
  production = await get(`/production?workId=${workId}`);
  const savedPoints = production.locations.find((l) => l.key === road.key).points;
  let office = (await get('/permits')).offices.find((o) => o.name === ROAD_USE.office.name);
  if (!office) office = {id: (await post('/permit-offices', ROAD_USE.office)).id};
  let drafted = 0;
  for (const spec of ROAD_USE.requests) {
    const point = savedPoints.find((p) => p.name === ROAD_USE.points[spec.point].name);
    const {key, version} = await post(`/production/${workId}/road-use-requests`, {locationKey: road.key, pointKey: point.key, ...spec.body});
    if (!spec.drafted) continue;
    await call('POST', `/production/${workId}/road-use-requests/${key}/draft`,
      {officeId: office.id, place: placeText({name: point.name}, road), startsOn: spec.body.startsOn, note: '架空の下書き（デモ）'}, {'if-match': String(version)});
    drafted += 1;
  }

  // 6. 予算書（版1 予算案 → 版2 キャスト費を入れた版 → 版2を確定）
  for (const version of showcaseBudgetVersions(workId)) await post(`/planning/projects/${projectId}/budget/versions`, version);
  await post(`/planning/projects/${projectId}/budget/fixes`, {action: 'fix', versionNo: 2, reason: 'キャスト費を入れた版で確定（架空）'});

  // 7. 実費（撮影前に払った分）
  const added = await post(`/expenses/works/${workId}/actual-lines`, {lines: ACTUAL_LINES.map(({confirmed, ...line}) => ({...line, entryMethod: 'human'}))});
  const confirmIds = added.lineIds.filter((id, index) => ACTUAL_LINES[index].confirmed);
  if (confirmIds.length) await post(`/expenses/works/${workId}/actual-lines/checks`, {lineIds: confirmIds});

  // 8. 試算 → 営業資料 → 売上報告書の取込（売上の集計の元）。部品は scripts/seed-showcase-sales.mjs
  const trialBytes = showcaseTrialWorkbook();
  const trial = await post(`/planning/kikaku/${projectId}/documents`, {kind: 'trial', fileName: SHOWCASE_SALES.trial.fileName, base64: trialBytes.toString('base64'),
    note: '架空の売上試算（4シートの型）'});
  if (trial.trialBook?.added !== true) throw new Error(`試算の写しが入りません: ${JSON.stringify(trial.trialBook)}`);
  const partnerOf = new Map();
  for (const p of SHOWCASE_SALES.partners) partnerOf.set(p.key, {id: (await post('/partners', {code: p.code, name: p.name, kind: p.kind, region: '全国'})).id, name: p.name});
  const productOf = new Map();
  for (const p of SHOWCASE_SALES.products) {
    const id = (await post('/products', {sku: p.sku, name: p.name, channel: p.channel})).id;
    await post('/product-works', {productId: id, allocations: [{workId, allocationBps: 10000}]});
    productOf.set(p.key, id);
  }
  if (!(await get('/release-window-types')).types.length) await post('/release-window-types/adopt', {reason: '架空データ（デモ）の組織で初期の種別を採用（seed-showcase-demo）'});
  const types = new Map((await get('/release-window-types')).types.map((type) => [type.type_key, type]));
  for (const w of SHOWCASE_SALES.windows) {
    await post('/release-windows', {workId, typeId: types.get(w.typeKey).id, baseVersion: 0, start: w.start, end: w.end, announce: '', status: w.status, fields: w.fields,
      sourceReference: '架空の営業資料（デモ）', reason: w.reason});
  }
  await post(`/work-proposal-profiles/${workId}`, {baseRevision: 0, title_kana: 'ホシフルオカデモウイチド', title_en: 'Under the Falling Stars, Once More', genre: 'ヒューマンドラマ',
    copyright_notice: '©2027 架空データ映像（架空）', caution: '縦型（9:16）。1話1〜2分・全60話。',
    intro_short: '六年前の流星群の夜に消えた娘を、母と刑事と近所の青年がそれぞれの「約束」から探す（架空のイントロダクション）。',
    intro_long: '『星降る丘でもう一度』は、六年前に消えた娘を探し続ける家族と、古い台帳から手がかりをたどる刑事たち、そして娘との約束を守ってきた青年の物語。全60話の縦型ショートドラマ（架空のイントロダクション）。',
    info_url: 'https://example.invalid/demo/DEMO-S60', image_url: '', image_key: 'demo/key-visual/DEMO-S60.jpg', image_file_name: 'DEMO-S60_key-visual.jpg', source_reference: '架空の営業資料（デモ・seed-showcase-demo）'});
  // 作品カタログ（あらすじ・キャッチコピー・クレジット・本編の仕様）。営業資料の作品概要の下書きに使われる
  await post(`/work-catalog/${workId}`, {baseRevision: 0, synopsis_short: SHOWCASE_SALES.material.synopsis, synopsis_long: SHOWCASE_SALES.material.synopsis + SHOWCASE_SALES.material.pitch,
    catch_short: '六年前の約束を、もう一度。（架空）', catch_long: '流星群の夜に消えた娘と、約束を守り続けた青年。全60話の縦型ショートドラマ（架空のキャッチコピー）',
    production_year: 2026, creation_year: 2026, source_reference: '架空の作品資料（デモ・seed-showcase-demo）',
    credits: [{role: 'director', name: series.director, detail: null}, {role: 'writer', name: series.writer, detail: null},
      ...source.characters.filter((c) => c.tier === 'main').map((c, i) => ({role: 'cast', name: c.actor, detail: i === 0 ? '主演' : c.name}))],
    editions: [{edition_key: 'main', name: '本編（全60話）', runtime_seconds: 60 * 90, aspect_ratio: '9:16', rating_authority: null, rating_code: null,
      country: ['日本'], language: ['日本語'], music_society: []}], bindings: []});
  const o = SHOWCASE_SALES.opportunity;
  const opportunityId = (await post('/opportunities', {project_id: projectId, work_id: workId, partner_id: partnerOf.get(o.partner).id, name: o.name, stage: o.stage,
    expected_yen: o.expected, close_date: o.close})).id;
  for (const a of SHOWCASE_SALES.activities) await post('/sales-activities', {workId, opportunityId, occurredOn: a.on, activityType: a.type, summary: a.summary});
  await post('/sales-materials', {workId, opportunityId, productId: productOf.get('APP'), ...SHOWCASE_SALES.material});
  let reportsImported = 0, mappingVersionId = null;
  for (const report of SHOWCASE_SALES.reports) {
    const workbook = showcaseReportWorkbook(report);
    mappingVersionId ??= await prepareReportMapping(call, workbook, partnerOf.get('APP'), productOf.get('APP'));
    if (!report.seeded) continue;  // 3月分は当日に画面で取り込む（public には置かず、代表へ渡す）
    reportsImported += (await importReportWorkbook(call, workbook, partnerOf.get('APP'), mappingVersionId, workId)).length;
  }
  // 配信各社の5つの書式（架空）の2月分。3月分は当日に画面で取り込み、書式の自動判定を見せる（部品は scripts/seed-showcase-formats.mjs）
  await beforeFormats();  // staging の差分の SQL（showcase-staging-sql.mjs --part formats）が、ここから後に足した行だけを写す
  const formats = await seedShowcaseFormats(call, workId);
  reportsImported += formats.reports;
  log(`試算1冊（写しの版 ${trial.trialBook.versionNo}）・取引先 ${partnerOf.size + formats.partners}・商品 ${productOf.size}・窓 ${SHOWCASE_SALES.windows.length}・営業資料1・売上報告 ${reportsImported}通`);

  const count = async (sql) => Number((await db.get(sql, [orgId, workId])).n);
  const summary = {
    skipped: false, orgId, projectId, workId,
    scenes: await count('SELECT COUNT(*) n FROM scenes WHERE org_id=? AND work_id=?'),
    shootingDays: await count('SELECT COUNT(*) n FROM shooting_days WHERE org_id=? AND work_id=?'),
    characters: await count('SELECT COUNT(*) n FROM production_characters WHERE org_id=? AND work_id=?'),
    locations: await count('SELECT COUNT(*) n FROM production_locations WHERE org_id=? AND work_id=?'),
    appearances: await count('SELECT COUNT(*) n FROM production_appearances WHERE org_id=? AND work_id=?'),
    props: await count('SELECT COUNT(*) n FROM prop_items WHERE org_id=? AND work_id=?'),
    roadUseRequests: await count('SELECT COUNT(*) n FROM production_road_use_requests WHERE org_id=? AND work_id=?'),
    roadUseDrafted: drafted,
    budgetVersions: Number((await db.get('SELECT COUNT(*) n FROM budget_versions WHERE org_id=? AND project_id=?', [orgId, projectId])).n),
    actualLines: added.lineIds.length, actualConfirmed: confirmIds.length,
    trialBookVersion: trial.trialBook.versionNo, reportsImported,
  };
  log(`作品 ${series.workCode}: シーン ${summary.scenes}・撮影日 ${summary.shootingDays}・役 ${summary.characters}・ロケ地 ${summary.locations}・小道具 ${summary.props}・道路使用 ${summary.roadUseRequests}件（下書き ${drafted}）・予算書 ${summary.budgetVersions}版・実費 ${summary.actualLines}行`);
  return summary;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const option = (name) => {
    const index = process.argv.indexOf(name);
    return index > 0 ? process.argv[index + 1] : null;
  };
  const target = option('--db');
  if (!target) {
    console.error('投入先のDBを --db で指定してください（例: --db C:/temp/demo-sales.sqlite）。既定のローカルDBへは書きません。');
    process.exit(2);
  }
  const mainDb = fileURLToPath(new URL('../data/integrated.sqlite', import.meta.url));
  if (resolve(target).toLowerCase() === resolve(mainDb).toLowerCase() && !process.argv.includes('--allow-main-db')) {
    console.error('data/integrated.sqlite への投入は --allow-main-db を付けたときだけ行います。');
    process.exit(2);
  }
  const db = new LocalDatabase(resolve(target));
  try {
    const started = Date.now();
    const result = await seedShowcaseDemo(db, {log: (message) => console.log(`  ${message}`)});
    if (result.skipped) console.log('デモの作品（DEMO-S60）は投入済みです（何もしませんでした）');
    else console.log(`投入しました（${((Date.now() - started) / 1000).toFixed(1)}秒）: ${JSON.stringify(result)}`);
  } finally {
    db.close();
  }
}
