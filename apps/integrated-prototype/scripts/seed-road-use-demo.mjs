#!/usr/bin/env node
// 道路使用（ロケハンの地点・線・依頼）の架空データを、組織 DEMO-SALES の作品 DEMO-W02「七月の標本室（架空）」に入れる
// （会社ルートの plans/2026-11-30-demo-real-parity.md の手順2。デモの組織で、依頼から申請の下書きまでを画面で試せるようにする）。
// 人が画面でするのと同じ受け口を、同じ順に呼ぶ。
//   1. 制作情報の保存（PUT /api/production/:workId）で、ロケ地「架空市立自然史博物館」に地点を2つ足す（座標つき）
//   2. 依頼を2件出す（POST /api/production/:workId/road-use-requests）
//      - 依頼A: 依頼中・寸法は未確認。画面の「申請の下書きを作る」をそのまま試せる
//      - 依頼B: 寸法を測った依頼を、提出先「架空中央警察署」で下書き済みにする（POST …/:key/draft。書類なし）
// ロケ地と提出先は撮影現場の記録（scripts/seed-genba-showcase-demo.mjs）と同じ名前のものを使い、無ければ足す。原本を書かないので、本番・staging のデモの組織へ入れる記録
// （seed-all-demo.mjs --record --only road-use）にできる。作品 DEMO-W02（売上の架空データが作る）が無ければ何もしない（skipped）。
// 使い方: node scripts/seed-road-use-demo.mjs --db <SQLiteのパス>
// ・--db の指定は必須。data/integrated.sqlite へは --allow-main-db を付けたときだけ書く。
// ・2回流しても増えない（地点は名前、依頼は地点ごとの件数で入れ済みかを見る）。
// ・座標・住所・日付はどれも架空。座標は地図の上で線が見えるように、住所とは関係のない海の上の点（東京湾の沖）にしている
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {currentProductionBody} from '../src/production/call-sheet-import.mjs';
import {placeText} from '../src/production/road-use/road-use-model.mjs';
import {SALES_DEMO} from './seed-sales-demo.mjs';
import {SHOWCASE_WORK_CODE} from './seed-genba-showcase-demo.mjs';

export const ROAD_USE_DEMO = Object.freeze({
  locationName: '架空市立自然史博物館',
  // 撮影現場の記録（demo-fixtures/genba-showcase/genba-showcase.json）と同じロケ地・提出先。無ければこの道具が足す（原本を書く撮影現場の記録を本番へ入れられないため）
  location: Object.freeze({key: 'museum', name: '架空市立自然史博物館', address: '架空県架空市森の台1-1', green_room: '2階 会議室', parking: '職員用駐車場 4台', note: null}),
  office: Object.freeze({name: '架空中央警察署', leadBusinessDays: 3, maxSpanDays: 7}),
  // 申請書の表紙の申請者（架空。組織に申請者が無いときだけ入れる。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）
  applicant: Object.freeze({address: '架空県架空市中央1-2-3', company: '架空映像株式会社', representative: '代表取締役 架空 太郎', tel: '03-0000-0000'}),
  lead: Object.freeze({name: '架空 次郎', address: '架空県架空市中央1-2-3', tel: '090-0000-0000'}),
  points: Object.freeze([
    Object.freeze({name: '正門前の歩道（架空）', lat: 35.5801, lng: 139.8601, note: '架空の地点。撮影の機材を置く'}),
    Object.freeze({name: '裏通りの角（架空）', lat: 35.5812, lng: 139.8622, note: '架空の地点。車両の待機'}),
  ]),
  requests: Object.freeze([
    // 依頼A: 依頼中のまま（画面で下書きを作る練習）
    Object.freeze({point: 0, withLead: true, body: {startsOn: '2027-01-14', startTime: '09:00', endTime: '12:00', note: '架空の依頼。カメラは歩道の端に置く',
      lines: [[{lat: 35.5801, lng: 139.8601}, {lat: 35.5806, lng: 139.8604}]],
      // カメラと被写体の印（決まり H）。略図に向きの矢印つきで描かれる
      marks: [{kind: 'camera', label: 'S1', lat: 35.58005, lng: 139.86005, heading: 45}, {kind: 'subject', label: 'S1', lat: 35.58035, lng: 139.86025}]}}),
    // 依頼B: 寸法を測って下書き済み
    Object.freeze({point: 1, drafted: true, body: {startsOn: '2027-01-15', startTime: '13:00', endTime: '16:00', note: '架空の依頼。車両1台の待機',
      lines: [[{lat: 35.5812, lng: 139.8622}, {lat: 35.5815, lng: 139.8628}], [{lat: 35.5815, lng: 139.8628}, {lat: 35.5819, lng: 139.8629}]],
      sidewalkWidthCm: 350, useWidthCm: 200, lengthCm: 4000}}),
  ]),
});

export async function seedRoadUseDemo(db, {log = () => {}} = {}) {
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  const work = org ? await db.get('SELECT id FROM works WHERE org_id=? AND code=?', [org.id, SHOWCASE_WORK_CODE]) : null;
  if (!work) return {skipped: true, reason: `組織 ${SALES_DEMO.orgCode} の作品 ${SHOWCASE_WORK_CODE} がありません（売上の架空データを先に入れる）`};
  const workId = Number(work.id);

  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload, headers = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json', ...headers}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`${method} ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 600)}`);
    return data;
  };
  if ((await call('GET', '/session')).user.orgId !== Number(org.id)) throw new Error(`架空の管理者が ${SALES_DEMO.orgCode} で入れていません`);

  // 1. ロケ地（撮影現場の記録が入れていれば、それを使う）と地点
  let production = await call('GET', `/production?workId=${workId}`);
  let addedLocation = 0;
  if (!(production.locations || []).some((l) => l.name === ROAD_USE_DEMO.locationName)) {
    const body = currentProductionBody(production);
    body.locations.push({...ROAD_USE_DEMO.location});
    await call('PUT', `/production/${workId}`, body, {'if-match': String(production.version)});
    production = await call('GET', `/production?workId=${workId}`);
    addedLocation = 1;
  }
  const location = production.locations.find((l) => l.name === ROAD_USE_DEMO.locationName);
  const have = new Set((location.points || []).map((p) => p.name));
  const missing = ROAD_USE_DEMO.points.filter((p) => !have.has(p.name));
  if (missing.length) {
    const body = currentProductionBody(production);
    body.locations = body.locations.map((l) => (l.key !== location.key ? l : {...l, points: [
      ...(location.points || []).map((p) => ({key: p.key, name: p.name, lat: p.lat ?? null, lng: p.lng ?? null, mapUrl: p.mapUrl ?? null, note: p.note ?? null})),
      ...missing.map((p) => ({name: p.name, lat: p.lat, lng: p.lng, note: p.note})),
    ]}));
    await call('PUT', `/production/${workId}`, body, {'if-match': String(production.version)});
    production = await call('GET', `/production?workId=${workId}`);
  }
  const savedPoints = production.locations.find((l) => l.key === location.key).points;
  const pointKeyOf = (index) => savedPoints.find((p) => p.name === ROAD_USE_DEMO.points[index].name).key;

  // 2. 依頼（地点ごとに1件。もうあれば飛ばす）
  const existing = (await call('GET', `/production/${workId}/road-use-requests?locationKey=${encodeURIComponent(location.key)}`)).requests;
  let created = 0, drafted = 0, addedOffice = 0;
  for (const spec of ROAD_USE_DEMO.requests) {
    const pointKey = pointKeyOf(spec.point);
    if (existing.some((r) => r.pointKey === pointKey)) continue;
    const {key, version} = await call('POST', `/production/${workId}/road-use-requests`, {locationKey: location.key, pointKey, ...spec.body, ...(spec.withLead ? {lead: ROAD_USE_DEMO.lead} : {})});
    created += 1;
    if (!spec.drafted) continue;
    let office = (await call('GET', '/permits')).offices.find((o) => o.name === ROAD_USE_DEMO.office.name);
    if (!office) { office = {id: (await call('POST', '/permit-offices', ROAD_USE_DEMO.office)).id}; addedOffice = 1; }
    await call('POST', `/production/${workId}/road-use-requests/${key}/draft`,
      {officeId: office.id, place: placeText({name: ROAD_USE_DEMO.points[spec.point].name}, location), startsOn: spec.body.startsOn, note: '架空の下書き（デモ）'}, {'if-match': String(version)});
    drafted += 1;
  }
  // 3. 申請者（組織に無いときだけ）
  let addedApplicant = 0;
  const {applicant} = await call('GET', '/permits');
  if (!applicant?.versionNo) { await call('POST', '/permit-applicant/versions', {...ROAD_USE_DEMO.applicant, baseVersionNo: 0}); addedApplicant = 1; }
  log(`道路使用: ロケ地 ${addedLocation}件・提出先 ${addedOffice}件・地点 ${missing.length}件・依頼 ${created}件（うち下書き済み ${drafted}件）・申請者 ${addedApplicant}件`);
  return {skipped: addedLocation + addedOffice + missing.length + created + addedApplicant === 0, applicant: addedApplicant, workId, location: addedLocation, office: addedOffice, points: missing.length, requests: created, drafted};
}

async function main(argv) {
  const at = argv.indexOf('--db');
  if (at < 0 || !argv[at + 1]) throw new Error('使い方: node scripts/seed-road-use-demo.mjs --db <SQLiteのパス> [--allow-main-db]');
  const path = resolve(argv[at + 1]);
  if (path === resolve(fileURLToPath(new URL('../data/integrated.sqlite', import.meta.url))) && !argv.includes('--allow-main-db')) {
    throw new Error('data/integrated.sqlite へは --allow-main-db を付けたときだけ書く');
  }
  const db = new LocalDatabase(path);
  try { console.log(JSON.stringify(await seedRoadUseDemo(db, {log: (line) => console.log(line)}))); } finally { db.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
