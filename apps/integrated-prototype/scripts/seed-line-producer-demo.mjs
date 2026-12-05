#!/usr/bin/env node
// ロケ香盤・予算の見通し・進言の架空データを、組織 DEMO-SALES の作品 DEMO-S60『星降る丘でもう一度（架空）』に入れる
// （会社ルートの plans/2026-12-04-line-producer-outlook.md。デモの組織で、稿の登録から見通し・進言の印刷までを画面で試せるようにする）。
// 人が画面でするのと同じ受け口を、同じ順に呼ぶ。作品の台本のシーン（節 showcase が入れたもの）から、稿を2つ作る。
//   1. 稿1「決定稿」: 台本のシーンをそのまま（POST /api/production/works/:workId/script-revisions）
//   2. 稿2「改稿（架空）」: 夜のシーンを3つ足し、2つを夜に変え、1つの場所を替え、1つを消し、1つの出演を足す
//   3. 前提: 予算書の最新の版で、基準稿を稿1・1日の撮影分を 600 分にする（POST …/outlook-settings）
//   4. 印: 撮影日数・出演・小道具・場面の数で動く予算書の行に印を付ける（POST …/outlook-marks）。数えられない行（基準稿に数が無い行）は作らない。その状態は verify の recipe が印の編集で作る
//   5. 進言を1通固定する（POST …/advices）。工夫の案は作品の中身に触れない案と触れる案をまぜる
// 台本・予算書・小道具は節 showcase（scripts/seed-showcase-demo.mjs）が入れる。作品 DEMO-S60 が無ければ何もしない（skipped）。
// 原本を書かないので、本番・staging のデモの組織へ入れる記録（seed-all-demo.mjs --record --only line-producer）にできる。
// 使い方: node scripts/seed-line-producer-demo.mjs --db <SQLiteのパス>
// ・--db の指定は必須。data/integrated.sqlite へは --allow-main-db を付けたときだけ書く。
// ・2回流しても増えない（作品に稿が1つでもあれば何もしない）。人物・場所・金額・日付はどれも架空。
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {SALES_DEMO} from './seed-sales-demo.mjs';
import {SHOWCASE_WORK_CODE} from './seed-showcase-demo.mjs';

export const LINE_PRODUCER_DEMO = Object.freeze({
  dayMinutes: 600,
  firstLabel: '決定稿',
  firstReceivedOn: '2026-11-20',
  secondLabel: '改稿（架空）',
  secondReceivedOn: '2026-12-02',
  newNightLocation: '見晴らしの丘・星降る夜',
  // 予算書の行の名前の前方一致 → [動かす量, 比べ方]。名前は節 showcase の予算書の行（BUDGET_LINES）。無い行は印を付けない
  marks: Object.freeze([
    ['撮影技師', 'shoot_days', 'ratio'], ['ドライバー（装飾車）', 'shoot_days', 'ratio'],
    ['食事（朝）', 'shoot_days', 'ratio'], ['食事（昼）', 'shoot_days', 'ratio'], ['食事（夜）', 'shoot_days', 'ratio'],
    ['高速代', 'shoot_days', 'ratio'], ['ガソリン代', 'shoot_days', 'ratio'], ['駐車場代', 'shoot_days', 'ratio'], ['臨時宿泊', 'shoot_days', 'ratio'],
    ['スタイリスト', 'cast_person_days', 'ratio'], ['メイク', 'cast_person_days', 'ratio'],
    ['小道具購入', 'props_count', 'ratio'], ['台本印刷費', 'scene_count', 'ratio'],
    ['レンタカー（劇用車', 'props_vehicle', 'ratio'],
  ]),
  ideas: Object.freeze([
    {text: '夜の新しい3シーンを、同じ丘のロケ地で1晩にまとめて撮る', touchesContent: false},
    {text: '夜に変えた2シーンを昼のままに戻す（夜間の照明と宿泊が減る）', touchesContent: true},
    {text: '消えたシーンの小道具の手配を止める', touchesContent: false},
  ]),
  body: '第2稿で夜のシーンが増え、撮影日数が基準稿より増える見込みです。撮影日数で動く行の増える分は、予備費の範囲に収まります。夜の3シーンは同じ丘でまとめて撮れば、撮影日はほとんど増やさずに済みます。2番目の案は作品の中身に触れるため、監督と脚本の判断をお願いします。',
});

const cast = (...names) => names.filter(Boolean);

// 台本のシーン（登場順）を、稿の JSON のシーンにする。出演は役の名前（production_characters.name）
async function readScenes(db, orgId, workId) {
  const rows = await db.all(
    `SELECT s.id, s.scene_no, s.day_night, s.location, s.synopsis, d.estimated_minutes, d.page_eighths
       FROM scenes s LEFT JOIN production_scene_details d ON d.org_id=s.org_id AND d.work_id=s.work_id AND d.scene_id=s.id
      WHERE s.org_id=? AND s.work_id=? ORDER BY s.id`, [orgId, workId]);
  const roles = await db.all(
    `SELECT a.scene_id, c.name FROM production_appearances a JOIN production_characters c ON c.org_id=a.org_id AND c.work_id=a.work_id AND c.key=a.character_key
      WHERE a.org_id=? AND a.work_id=? ORDER BY a.scene_id, a.character_key`, [orgId, workId]);
  return rows.map((row) => ({
    sceneNo: String(row.scene_no), dayNight: row.day_night ?? null, location: row.location ?? null, synopsis: row.synopsis ?? null,
    cast: roles.filter((r) => Number(r.scene_id) === Number(row.id)).map((r) => r.name),
    estimatedMinutes: row.estimated_minutes == null ? null : Number(row.estimated_minutes), pageEighths: row.page_eighths == null ? null : Number(row.page_eighths),
  }));
}

// 稿1から稿2を作る（決まった規則。台本の中身が変わっても、足す・変える・消す数は同じ）
export function reviseScenes(scenes) {
  const second = scenes.map((scene) => ({...scene, cast: [...scene.cast]}));
  const day = second.filter((s) => s.dayNight === 'D');
  // 昼の場面の2つを夜に変える
  for (const scene of day.slice(10, 12)) scene.dayNight = 'N';
  // 1つの場所を替える
  const moved = day[20];
  if (moved) moved.location = LINE_PRODUCER_DEMO.newNightLocation;
  // 1つの出演を足す（その場面にいない役を、ほかの場面から借りる）
  const donor = second.find((s) => s.cast.length > 0);
  const target = donor && second.find((s) => s !== donor && s.cast.length > 0 && donor.cast.some((r) => !s.cast.includes(r)));
  if (target) target.cast.push(donor.cast.find((r) => !target.cast.includes(r)));
  // 1つの場面を消す
  const removedIndex = second.findIndex((s, i) => i > 60 && s.dayNight === 'D');
  if (removedIndex >= 0) second.splice(removedIndex, 1);
  // 夜の場面を3つ足す（最後に）
  const base = scenes.filter((s) => s.cast.length > 0).slice(-3);
  const lastNo = Math.max(...scenes.map((s) => Number.parseInt(s.sceneNo, 10) || 0));
  base.forEach((scene, index) => second.push({
    sceneNo: String(lastNo + 1 + index), dayNight: 'N', location: LINE_PRODUCER_DEMO.newNightLocation, synopsis: `（架空の追加）星降る夜の丘のシーン${index + 1}`,
    cast: cast(...scene.cast.slice(0, 2)), estimatedMinutes: 30, pageEighths: 2,
  }));
  return second;
}

export async function seedLineProducerDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  const work = org ? await db.get('SELECT id FROM works WHERE org_id=? AND code=?', [org.id, SHOWCASE_WORK_CODE]) : null;
  if (!work) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} の作品 ${SHOWCASE_WORK_CODE} がありません（節 showcase を先に入れる）`};
  const orgId = Number(org.id);
  const workId = Number(work.id);
  if (await db.get('SELECT id FROM script_revisions WHERE org_id=? AND work_id=? LIMIT 1', [orgId, workId])) return {skipped: true, reason: 'この作品には、稿がもうあります'};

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
  if ((await call('GET', '/session')).user.orgId !== orgId) throw new Error(`架空の管理者が ${SALES_DEMO.orgCode} で入れていません`);

  const first = await readScenes(db, orgId, workId);
  if (first.length === 0) return {skipped: true, reason: '作品に台本のシーンがありません'};
  const second = reviseScenes(first);
  const base = `/production/works/${workId}`;
  await call('POST', `${base}/script-revisions`, {label: LINE_PRODUCER_DEMO.firstLabel, receivedOn: LINE_PRODUCER_DEMO.firstReceivedOn, note: '架空の決定稿（台本のシーンから作った）', scenes: first});
  const rev2 = await call('POST', `${base}/script-revisions`, {label: LINE_PRODUCER_DEMO.secondLabel, receivedOn: LINE_PRODUCER_DEMO.secondReceivedOn, note: '架空の改稿（夜を足した）', scenes: second});

  const setup = await call('GET', `${base}/outlook-setup`);
  const versionNo = setup.budgetVersion.versionNo;
  await call('POST', `${base}/outlook-settings`, {budgetVersionNo: versionNo, baseRevisionNo: 1, dayMinutes: LINE_PRODUCER_DEMO.dayMinutes});
  const marks = [];
  for (const [prefix, driver, basis] of LINE_PRODUCER_DEMO.marks) {
    for (const line of setup.lines.filter((l) => l.name.startsWith(prefix))) marks.push({categoryCode: line.categoryCode, lineNo: line.lineNo, driver, basis});
  }
  if (marks.length) await call('POST', `${base}/outlook-marks`, {budgetVersionNo: versionNo, marks});
  const advice = await call('POST', `${base}/advices`, {budgetVersionNo: versionNo, revisionNo: rev2.revisionNo, ideas: LINE_PRODUCER_DEMO.ideas, body: LINE_PRODUCER_DEMO.body});
  log(`  ロケ香盤: 稿 2（シーン ${first.length} → ${second.length}）・印 ${marks.length}行・進言 1通（信号 ${advice.signal}）`);
  return {orgId, workId, revisions: 2, marks: marks.length, signal: advice.signal};
}

function parseArgs(argv) {
  const out = {db: null, allowMain: false};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--db') out.db = argv[++i];
    else if (argv[i] === '--allow-main-db') out.allowMain = true;
    else throw new Error(`知らない引数です: ${argv[i]}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.db) throw new Error('--db <SQLiteのパス> を指定してください');
  const path = resolve(args.db);
  if (path === fileURLToPath(new URL('../data/integrated.sqlite', import.meta.url)) && !args.allowMain) throw new Error('data/integrated.sqlite へは --allow-main-db を付けたときだけ書きます');
  const db = new LocalDatabase(path);
  const result = await seedLineProducerDemo(db, {log: console.log});
  console.log(result.skipped ? `何もしませんでした: ${result.reason}` : `投入しました（稿 ${result.revisions}・印 ${result.marks}行・信号 ${result.signal}）`);
}
