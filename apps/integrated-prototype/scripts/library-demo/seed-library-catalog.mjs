#!/usr/bin/env node
// DEMO-LIBRARY の作品に、番販作品一覧の中身（販売種別ごとの窓・作品情報・あらすじの長短・クレジット・時間とレーティング）を入れる。
// 番販作品一覧の行の原本は残っていないので（brain D-016「2026-11-23 変更」）、値は架空で作る。
// 窓の解禁日は、固定データの売上（fixtures/library-demo-sales.csv.gz）でその流通の売上が初めて立った月から決める:
//   解禁日＝その月の1日、告知解禁日＝その1か月前、配信期限＝解禁から5年後の前日（放送は3年後の前日）。
//   先行の窓は、作品の番号が3の倍数で通常の窓があるものにだけ、通常の1か月前を解禁日にして置く（独占）。
// 窓の種別の採用は実際の API で行う。作品ごとの窓・作品情報・作品マスタは、作品数が多く1件ずつの API では遅すぎるので
// （受け口は呼ぶたびに全作品の権限を計算する）、受け口と同じ入力の検査（normalizeWindowInput・normalizeProfileInput）を通してから db.batch で入れる。
// 2回流しても増えない（LW0001 の作品情報があれば止まる）。
//
// 使い方: node scripts/library-demo/seed-library-catalog.mjs --db data/library-demo.sqlite（先に seed-library-demo.mjs を流す）
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {LocalDatabase} from '../../src/db.mjs';
import {createApp} from '../../src/app.mjs';
import {LIBRARY_DEMO, loadFixture, FIXTURE_DIR} from './seed-library-demo.mjs';
import {workTitleParts} from './pseudonymize-ledger.mjs';
import {normalizeWindowInput} from '../../src/sales-ops/release-window-model.mjs';
import {normalizeProfileInput} from '../../src/sales-ops/release-proposal-routes.mjs';

// 販売種別 → 売上の流通ID（その流通の最初の売上の月を解禁にする）
export const WINDOW_SOURCES = Object.freeze({
  theatrical: ['H001', 'H002'], package_sell: ['S001', 'S003', 'S004', 'S006'], package_rental: ['R001', 'R002', 'R003', 'R004'],
  est_regular: ['D003'], tvod_regular: ['D004'], svod_regular: ['D005'], avod: ['D006'], business_vod: ['V001', 'V002'], broadcast: ['B001', 'B002'],
});
const EARLY_OF = Object.freeze({est_regular: 'est_early', tvod_regular: 'tvod_early'});
const POINT = new Set(['theatrical', 'package_sell', 'package_rental']);
export const PRICES = Object.freeze({est_early: 3000, est_regular: 2500, tvod_early: 500, tvod_regular: 400});
export const VIEWING_HOURS = Object.freeze({tvod_early: 48, tvod_regular: 48});
export const GENRES = Object.freeze(['ドラマ', 'サスペンス', 'ホラー', 'コメディ', 'アクション', 'ドキュメンタリー', 'アニメ', '任侠', '恋愛']);
const RATINGS = Object.freeze({ホラー: 'R15+', 任侠: 'PG12', サスペンス: 'PG12'});
const SURNAMES = ['青木', '石田', '上野', '江口', '大塚', '加藤', '北村', '久保', '小林', '斎藤', '島田', '杉山', '田村', '中川', '西田', '野村', '浜田', '平野', '松本', '森'];
const GIVEN = ['葵', '蓮', '陽菜', '湊', '結衣', '大和', '凛', '颯', '美月', '樹', '彩', '悠真', '花', '律', '紬', '晴'];

const pad = (n) => String(n).padStart(2, '0');
export function addMonths(ym, n) {
  const index = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}
const dayBefore = (iso) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) - 1)).toISOString().slice(0, 10);
const personName = (n) => `${SURNAMES[n % SURNAMES.length]} ${GIVEN[Math.floor(n / SURNAMES.length) % GIVEN.length]}（架空）`;

// 作品ごとの窓の計画（純関数。試験はこの計画から期待値を作らず、売上の最初の月から書き下した決まりで照合する）
export function catalogPlan(fixture) {
  const first = new Map();
  for (const s of fixture.sales) {
    const key = `${s.work}|${s.distribution_code}`;
    if (!first.has(key) || s.accounting_month < first.get(key)) first.set(key, s.accounting_month);
  }
  return fixture.works.map((w) => {
    const index = Number(w.key.slice(2)) - 1;
    const windows = [];
    for (const [typeKey, codes] of Object.entries(WINDOW_SOURCES)) {
      const months = codes.map((c) => first.get(`${w.key}|${c}`)).filter(Boolean).sort();
      if (!months.length) continue;
      const add = (key, month, exclusivity) => {
        const start = `${month}-01`;
        const window = {typeKey: key, start};
        if (!POINT.has(key)) {
          window.end = dayBefore(`${addMonths(month, key === 'broadcast' ? 36 : 60)}-01`);
          window.announce = `${addMonths(month, -1)}-01`;
        }
        const fields = {};
        if (PRICES[key]) fields.price_ex_tax = PRICES[key];
        if (VIEWING_HOURS[key]) fields.viewing_hours = VIEWING_HOURS[key];
        if (exclusivity) fields.exclusivity = exclusivity;
        if (Object.keys(fields).length) window.fields = fields;
        windows.push(window);
      };
      if (EARLY_OF[typeKey] && index % 3 === 0) add(EARLY_OF[typeKey], addMonths(months[0], -1), 'exclusive');
      add(typeKey, months[0], EARLY_OF[typeKey] ? 'nonexclusive' : null);
    }
    const firstYear = Math.min(...[...first.entries()].filter(([k]) => k.startsWith(`${w.key}|`)).map(([, m]) => Number(m.slice(0, 4))));
    const genre = GENRES[index % GENRES.length];
    const parts = workTitleParts(index);
    const title = w.title.replace('（架空）', '');
    const year = Number.isFinite(firstYear) ? firstYear - 1 : null;
    return {
      work: w.key, title, windows,
      profile: {
        title_kana: parts.kana, title_en: parts.english, genre,
        copyright_notice: `©${year ?? 2024}「${title}」製作委員会（架空）`,
        intro_short: `${genre}の架空の作品「${title}」。${parts.head}を舞台に、${parts.tail}をめぐる人々を描く。`,
        intro_long: introLong(title, genre, parts),
        source_reference: '架空データ（ライブラリ販売のデモ）',
      },
      catalog: {
        synopsis_short: `${parts.tail}を探す主人公が、${parts.head}で思いがけない人と出会う。`,
        synopsis_long: storyLong(title, parts, index),
        production_year: year, runtime_seconds: (80 + (index % 51)) * 60, rating_code: RATINGS[genre] || 'G',
        credits: [{role: 'director', name: personName(index * 3)}, ...[1, 2, 3, 4, 5].slice(0, 2 + (index % 4)).map((n) => ({role: 'cast', name: personName(index * 3 + n * 7)}))],
      },
    };
  });
}
function introLong(title, genre, parts) {
  const lines = [
    `「${title}」は、${parts.head}と${parts.tail}をめぐる${genre}の架空の作品です。`,
    `主人公は、小さな町で暮らす平凡な人物。ある朝届いた一通の知らせをきっかけに、長く閉ざしていた記憶の扉を開くことになります。`,
    `出会いと別れを重ねながら、主人公は自分が本当に守りたかったものに気づいていきます。`,
    `季節の移ろいを映す映像と、登場人物たちの静かなやりとりが、観る人それぞれの思い出を呼び起こします。`,
    `この文章はデモのための架空の紹介文で、実在の作品・人物・団体とは関係ありません。`,
  ];
  return lines.join('');
}
function storyLong(title, parts, index) {
  return [
    `${parts.head}の町に住む主人公は、${parts.tail}にまつわる古い約束を思い出す。`,
    `${index % 2 ? '幼なじみ' : '見知らぬ旅人'}との再会をきっかけに、主人公は町の外へ踏み出す決意をする。`,
    `道中で出会う人々はそれぞれに秘密を抱えており、主人公は彼らの物語に少しずつ巻き込まれていく。`,
    `やがて明らかになる真実は、主人公がずっと目をそらしてきた自分自身の過去だった。`,
    `「${title}」は、失われた時間を取り戻そうとする人々の、ささやかで確かな再生の物語である（架空）。`,
  ].join('');
}

export async function seedLibraryCatalog(db, {fixture = loadFixture(), log = () => {}} = {}) {
  const org = await db.get("SELECT id,kind FROM organizations WHERE code=?", [LIBRARY_DEMO.orgCode]);
  if (!org) throw new Error(`${LIBRARY_DEMO.orgCode} がありません。先に seed-library-demo.mjs を流してください`);
  if (org.kind !== 'demo') throw Object.assign(new Error(`${LIBRARY_DEMO.orgCode} は本番（kind=${org.kind}）です。何も書いていません`), {code: 'real_org_refused'});
  const orgId = org.id;
  if (await db.get("SELECT 1 FROM work_proposal_profiles p JOIN works w ON w.org_id=p.org_id AND w.id=p.work_id WHERE p.org_id=? AND w.code='LW0001'", [orgId])) return {skipped: true, orgId};
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`${method} ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 400)}`);
    return data;
  };
  let types = (await call('GET', '/release-window-types')).types || [];
  if (!types.length) {
    await call('POST', '/release-window-types/adopt', {reason: '番販作品一覧の販売種別（seed-library-catalog）'});
    types = (await call('GET', '/release-window-types')).types;
  }
  const typeOf = new Map(types.map((t) => [t.type_key, t]));
  const userId = (await call('GET', '/session')).user.id;
  const workId = new Map((await db.all('SELECT id,code FROM works WHERE org_id=?', [orgId])).map((w) => [w.code, w.id]));
  const reason = '売上の最初の月から決めた架空の窓（seed-library-catalog）', source = '架空データ（ライブラリ販売のデモ）';
  let windows = 0, statements = [];
  const flush = async () => { if (statements.length) await db.batch(statements); statements = []; };
  const plan = catalogPlan(fixture);
  for (const [n, item] of plan.entries()) {
    const id = workId.get(item.work);
    for (const w of item.windows) {
      const type = typeOf.get(w.typeKey);
      const normalized = normalizeWindowInput({start: w.start, end: w.end, announce: w.announce, status: 'confirmed', fields: w.fields || {}}, type);
      if (normalized.errors.length) throw new Error(`${item.work} ${w.typeKey}: ${normalized.errors.join(' ／ ')}`);
      const v = normalized.value, key = [orgId, id, type.id, type.default_territory];
      const ref = '(SELECT id FROM work_release_windows WHERE org_id=? AND work_id=? AND type_id=? AND territory=?)';
      statements.push({sql: 'INSERT INTO work_release_windows(org_id,work_id,type_id,territory,created_by) VALUES(?,?,?,?,?)', params: [...key, userId]});
      statements.push({sql: `INSERT INTO work_release_window_versions(org_id,window_id,version_no,type_version_no,start_on,end_on,announce_on,date_precision,timing_raw,status,availability_version_id,source_kind,source_reference,reason,created_by)
        VALUES(?,${ref},1,?,?,?,?,?,?,?,NULL,'manual',?,?,?)`, params: [orgId, ...key, type.version_no, v.start_on, v.end_on, v.announce_on, v.date_precision, v.timing_raw, v.status, source, reason, userId]});
      for (const [fieldKey, field] of Object.entries(v.fields)) {
        statements.push({sql: `INSERT INTO work_release_window_field_values(org_id,window_id,version_no,field_key,value_text,value_number) VALUES(?,${ref},1,?,?,?)`, params: [orgId, ...key, fieldKey, field.t, field.n]});
      }
      windows += 1;
    }
    const profile = normalizeProfileInput(item.profile);
    if (profile.error) throw new Error(`${item.work}: ${profile.error}`);
    const p = profile.value;
    statements.push({sql: `INSERT INTO work_proposal_profiles(org_id,work_id,revision,title_kana,title_en,genre,copyright_notice,caution,intro_short,intro_long,info_url,image_url,image_key,image_file_name,source_reference,created_by)
      VALUES(?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?)`, params: [orgId, id, p.title_kana, p.title_en, p.genre, p.copyright_notice, p.caution, p.intro_short, p.intro_long, p.info_url, p.image_url, p.image_key, p.image_file_name, p.source_reference, userId]});
    const c = item.catalog, key = [orgId, id, 1];
    statements.push({sql: 'INSERT INTO catalog_profiles(org_id,work_id,revision,synopsis_long,synopsis_short,catch_long,catch_short,production_year,creation_year,source_reference,created_by) VALUES(?,?,?,?,?,NULL,NULL,?,NULL,?,?)',
      params: [...key, c.synopsis_long, c.synopsis_short, c.production_year, source, userId]});
    c.credits.forEach((x, position) => statements.push({sql: 'INSERT INTO catalog_credits VALUES(?,?,?,?,?,?,?)', params: [...key, position, x.role, x.name, null]}));
    statements.push({sql: 'INSERT INTO catalog_editions VALUES(?,?,?,?,?,?,?,?,?)', params: [...key, 'main', '本編', c.runtime_seconds, null, '映倫', c.rating_code]});
    for (const [kind, value] of [['country', '日本'], ['language', '日本語']]) statements.push({sql: 'INSERT INTO catalog_edition_tags VALUES(?,?,?,?,?,?)', params: [...key, 'main', kind, value]});
    if (statements.length >= 400) await flush();
    if ((n + 1) % 500 === 0) log(`作品 ${n + 1}/${plan.length}`);
  }
  await flush();
  return {orgId, works: plan.length, windows};
}

async function main() {
  const args = process.argv.slice(2);
  const path = args[args.indexOf('--db') + 1];
  if (!args.includes('--db') || !path) throw new Error('--db <SQLite> が必要です');
  const db = new LocalDatabase(resolve(path));
  const started = Date.now();
  const result = await seedLibraryCatalog(db, {fixture: loadFixture(FIXTURE_DIR), log: (m) => console.log(`  ${m}`)});
  console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}));
}

// Windows のパス（C:\…）でも直接の実行を見分ける（seed-all-demo.mjs と同じ判定）
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
