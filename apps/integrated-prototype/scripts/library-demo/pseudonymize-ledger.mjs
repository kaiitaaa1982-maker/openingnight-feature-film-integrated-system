#!/usr/bin/env node
// 売上台帳（80列の定型の様式）の CSV を、デモの組織へ入れる架空の固定データに置き換える。
// 決まりは brain の D-016「2026-11-23 変更」:
// - 取引先・作品・商品・MG グループの名前と ID はすべて架空のものに置き換える
// - 金額は取引先ごとに 0.6〜1.4 の係数を掛けて整数円に丸める。税は税率から計算し直す
// - 日付・料率・件数・流通の構成は残す
// - 名前の入りうる列（劇場名・備考・請求書番号・伝票番号・ソースファイル など）は落とす
// - 元の値と置き換えの対応表はどこにも書き出さない（係数と対応はこの実行の中だけで持つ）
//
// 出力は <出力先>/library-demo-{partners,works,products,services}.csv と library-demo-sales.csv.gz（架空データの CSV は fixtures/ の直下に置く決まり）。
// 使い方:
//   node scripts/library-demo/pseudonymize-ledger.mjs --out fixtures \
//     --sales <台帳CSV>... [--order <並び順CSV>] [--names <名前を含むCSV>...]
// --names に渡した CSV の「名称」「取引先名」「サービス名」列と、台帳の ID 列の値が、
// 出力に1つも残っていないことを最後に確かめる（残っていれば終了コード2で、出力を消す）。
import {pathToFileURL} from 'node:url';
import {createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {randomInt} from 'node:crypto';
import {createGzip, gunzipSync} from 'node:zlib';
import {join, resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';

export const SALES_COLUMNS = ['row', 'accounting_month', 'sales_on', 'royalty_month', 'work', 'product', 'partner', 'distribution_code', 'mg_group',
  'amount_ex_tax', 'tax_bps', 'tax_amount', 'amount_inc_tax', 'royalty_amount_ex_tax', 'sales_count', 'view_count', 'admissions',
  'flat_amount_ex_tax', 'flat_start_on', 'flat_end_on', 'mg_amount_ex_tax', 'mg_start_on', 'mg_end_on', 'rate_bps'];

// ---- CSV ----
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  if (rows.length && rows[0].length) rows[0][0] = rows[0][0].replace(/^﻿/, '');
  return rows;
}
export function csvRecords(text) {
  const [head, ...body] = parseCsv(text);
  return body.filter((r) => r.length > 1 || r[0] !== '').map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const esc = (v) => (v === null || v === undefined ? '' : /[",\n\r]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
export const toCsv = (columns, rows) => [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n') + '\n';

// ---- 値の読み方 ----
const day = (v) => (/^\d{4}\/\d{2}\/\d{2}$/.test(v) ? v.replaceAll('/', '-') : '');
const month = (v) => (/^\d{4}\/\d{2}/.test(v) ? v.slice(0, 7).replace('/', '-') : '');
const yen = (v) => {
  if (v === '' || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
// 税率は 10・0.10・10%・0.1・8 のように揺れる。万分率（bps）へそろえる
export function taxBps(v) {
  const s = String(v ?? '').trim().replace('%', '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round((n < 1 ? n * 100 : n) * 100);
}
// 料率は 0.5・50・50% のように揺れる。万分率へそろえる（読めなければ空）
export function rateBps(v) {
  const s = String(v ?? '').trim().replace('%', '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round((n <= 1 ? n * 100 : n) * 100);
}
const count = (v) => {
  if (v === '' || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
// 係数を掛けて整数円にする（四捨五入。符号は残す）
export const scale = (amount, coef) => (amount === null ? null : Math.sign(amount) * Math.round(Math.abs(amount) * coef));

// ---- 架空の名前 ----
const HEAD = ['夜明け', '遠雷', '白い', '青の', '海辺', '路地裏', '真夜中', '風見', '迷子', '銀河', '最後の', '春雷', '冬の', '鏡の', '紙の', '月影', '砂丘', '灯台', '硝子', '霧の'];
const TAIL = ['航路', '約束', '手紙', '食卓', '標本', '行進', '残響', '週末', '花火', '帰り道', '密室', '記憶', '迷宮', '契約', '逃亡者', '遊園地', '天文台', '雨宿り', '晩餐', '時計'];
const SUFFIX = ['', ' 2', ' 完結編', ' 前編', ' 後編', ' 第三章', ' リターンズ', ' ZERO'];
export function workTitle(index) {
  const h = HEAD[index % HEAD.length], t = TAIL[Math.floor(index / HEAD.length) % TAIL.length];
  const s = SUFFIX[Math.floor(index / (HEAD.length * TAIL.length)) % SUFFIX.length];
  return `${h}${t}${s}（架空）`;
}
// 題名の語ごとの読みと英語（番販作品一覧のフリガナ・原題の列に使う）。HEAD・TAIL・SUFFIX と同じ並び
const HEAD_KANA = ['ヨアケ', 'エンライ', 'シロイ', 'アオノ', 'ウミベ', 'ロジウラ', 'マヨナカ', 'カザミ', 'マイゴ', 'ギンガ', 'サイゴノ', 'シュンライ', 'フユノ', 'カガミノ', 'カミノ', 'ツキカゲ', 'サキュウ', 'トウダイ', 'ガラス', 'キリノ'];
const TAIL_KANA = ['コウロ', 'ヤクソク', 'テガミ', 'ショクタク', 'ヒョウホン', 'コウシン', 'ザンキョウ', 'シュウマツ', 'ハナビ', 'カエリミチ', 'ミッシツ', 'キオク', 'メイキュウ', 'ケイヤク', 'トウボウシャ', 'ユウエンチ', 'テンモンダイ', 'アマヤドリ', 'バンサン', 'トケイ'];
const SUFFIX_KANA = ['', ' ツー', ' カンケツヘン', ' ゼンペン', ' コウヘン', ' ダイサンショウ', ' リターンズ', ' ゼロ'];
const HEAD_EN = ['Dawn', 'Distant Thunder', 'White', 'Blue', 'Seaside', 'Back Alley', 'Midnight', 'Weathervane', 'Lost', 'Galaxy', 'The Last', 'Spring Thunder', 'Winter', 'Mirror', 'Paper', 'Moonshadow', 'Dune', 'Lighthouse', 'Glass', 'Misty'];
const TAIL_EN = ['Voyage', 'Promise', 'Letter', 'Table', 'Specimen', 'March', 'Echo', 'Weekend', 'Fireworks', 'Way Home', 'Locked Room', 'Memory', 'Labyrinth', 'Contract', 'Fugitive', 'Amusement Park', 'Observatory', 'Shelter', 'Supper', 'Clock'];
const SUFFIX_EN = ['', ' 2', ' Final', ' Part 1', ' Part 2', ' Chapter 3', ' Returns', ' Zero'];
export function workTitleParts(index) {
  const h = index % HEAD.length, t = Math.floor(index / HEAD.length) % TAIL.length, x = Math.floor(index / (HEAD.length * TAIL.length)) % SUFFIX.length;
  return {head: HEAD[h], tail: TAIL[t], kana: `${HEAD_KANA[h]}${TAIL_KANA[t]}${SUFFIX_KANA[x]}`, english: `${HEAD_EN[h]} ${TAIL_EN[t]}${SUFFIX_EN[x]}`.trim()};
}
const PARTNER_HEAD = ['ステラ', 'ルミナ', 'オルカ', 'カナタ', 'ミライ', 'アオバ', 'ソラ', 'ハルカ', 'リンク', 'ノヴァ', 'トワ', 'ヒカリ', 'クレア', 'ユメ', 'サクラ', 'イロハ'];
const PARTNER_TAIL = {
  digital: ['ストリーム', 'ビデオ', 'チャンネル', 'プレイ', 'シネマ', 'テレビ'],
  broadcast: ['放送', 'テレビ', 'チャンネル', 'ネットワーク'],
  package: ['レンタル', 'メディア', 'ビデオ販売', 'ディスク'],
  theatrical: ['シアター', '映画館', '劇場', 'シネマズ'],
  other: ['商事', 'エンタテインメント', 'ライツ', 'プロダクション'],
};
export const familyOf = (code) => ({D: 'digital', V: 'digital', B: 'broadcast', R: 'package', S: 'package', H: 'theatrical'})[String(code || '')[0]] || 'other';
export const channelOf = (code) => ({digital: 'digital', broadcast: 'broadcast', package: 'package', theatrical: 'theatrical'})[familyOf(code)] || 'other';
export const kindOf = (family) => ({digital: 'platform', broadcast: 'platform', package: 'retailer', theatrical: 'cinema'})[family] || 'other';
export function partnerName(index, family) {
  const tails = PARTNER_TAIL[family] || PARTNER_TAIL.other;
  const h = PARTNER_HEAD[index % PARTNER_HEAD.length], t = tails[Math.floor(index / PARTNER_HEAD.length) % tails.length];
  const n = Math.floor(index / (PARTNER_HEAD.length * tails.length));
  return `${h}${t}${n ? ` ${n + 1}` : ''}（架空）`;
}
const SERVICE_TAIL = ['プラス', 'プレミアム', 'ストア', 'ライブラリ', 'ムービー', 'パス'];
export const serviceName = (index) => `${PARTNER_HEAD[(index * 7) % PARTNER_HEAD.length]}${SERVICE_TAIL[index % SERVICE_TAIL.length]}（架空）`;

// ---- 置き換え ----
export function pseudonymize(salesRecords, {orderRecords = [], coefOf = () => (60 + randomInt(81)) / 100} = {}) {
  const partnerKey = new Map(), workKey = new Map(), productKey = new Map(), mgKey = new Map(), coef = new Map();
  const partnerFamilies = new Map(), productWork = new Map(), productCodes = new Map();
  const keyFor = (map, value, prefix, width) => {
    if (!map.has(value)) map.set(value, `${prefix}${String(map.size + 1).padStart(width, '0')}`);
    return map.get(value);
  };
  const sales = [];
  let dropped = 0;
  for (const r of salesRecords) {
    const accounting = month(r['計上日（YYYY/MM/DD）']);
    const workId = r['統一作品ID'], partnerId = r['取引先ID'], code = r['流通ID'];
    const ex = yen(r['計上金額（税別）']);
    if (!accounting || !workId || !partnerId || !code || ex === null) { dropped += 1; continue; }
    const p = keyFor(partnerKey, partnerId, 'LP', 4);
    if (!coef.has(p)) coef.set(p, coefOf(p));
    const c = coef.get(p);
    const families = partnerFamilies.get(p) || new Map();
    families.set(familyOf(code), (families.get(familyOf(code)) || 0) + 1);
    partnerFamilies.set(p, families);
    const w = keyFor(workKey, workId, 'LW', 4);
    const prod = r['商品ID'] ? keyFor(productKey, r['商品ID'], 'LS', 5) : '';
    if (prod) {
      productWork.set(prod, w);
      const codes = productCodes.get(prod) || new Map();
      codes.set(code, (codes.get(code) || 0) + 1);
      productCodes.set(prod, codes);
    }
    const bps = taxBps(r['消費税率']);
    const exScaled = scale(ex, c);
    const tax = bps === null ? scale(yen(r['消費税額']) ?? 0, c) : Math.trunc((exScaled * bps) / 10000);
    sales.push({
      row: sales.length + 1, accounting_month: accounting, sales_on: day(r['販売日（YYYY/MM/DD）']), royalty_month: month(r['ロイヤリティ計上月（YYYY/MM）']),
      work: w, product: prod, partner: p, distribution_code: code, mg_group: r['MGグループID'] ? keyFor(mgKey, r['MGグループID'], 'LG', 4) : '',
      amount_ex_tax: exScaled, tax_bps: bps ?? '', tax_amount: tax, amount_inc_tax: exScaled + tax,
      royalty_amount_ex_tax: scale(yen(r['ロイヤリティ計上金額（税別）']), c) ?? '',
      sales_count: count(r['RS_劇場_セル_レンタル_EST_TVOD_販売件数']) ?? '', view_count: count(r['RS_SVOD_AVOD_海外_視聴回数の合計']) ?? '',
      admissions: count(r['動員数']) ?? '',
      flat_amount_ex_tax: scale(yen(r['FLAT_取引額（税別）']), c) ?? '', flat_start_on: day(r['FLAT_契約開始日']), flat_end_on: day(r['FLAT_契約終了日']),
      mg_amount_ex_tax: scale(yen(r['MG_最低保証取引額（税別）']), c) ?? '', mg_start_on: day(r['MG_契約開始日']), mg_end_on: day(r['MG_契約終了日']),
      rate_bps: rateBps(r['RS_劇場_セル_レンタル_EST_TVOD_取引先支払料率'] || r['RS_SVOD_AVOD_海外_取引先支払料率'] || r['FLAT_取引先支払料率'] || r['MG_取引先支払料率（あれば）']) ?? '',
    });
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
  const partners = [...partnerKey.values()].map((key, index) => {
    const family = top(partnerFamilies.get(key));
    return {key, name: partnerName(index, family), kind: kindOf(family), family};
  });
  const works = [...workKey.values()].map((key, index) => ({key, title: workTitle(index)}));
  const products = [...productKey.values()].map((key) => ({key, work: productWork.get(key), distribution_code: top(productCodes.get(key)), channel: channelOf(top(productCodes.get(key)))}));
  // 並び順の表（取引先×流通×サービス×販売方式×順位）。取引先は売上の置き換えと同じ鍵、サービス名は架空に置き換える
  const services = [];
  for (const o of orderRecords) {
    if (!partnerKey.has(o['取引先ID'])) continue;
    services.push({partner: partnerKey.get(o['取引先ID']), distribution_code: o['流通ID'], service: serviceName(services.length), sales_method: o['販売方式(参考)'], sort_order: Number(o['順位']) || services.length + 1});
  }
  const originals = new Set([...partnerKey.keys(), ...workKey.keys(), ...productKey.keys(), ...mgKey.keys()].filter((v) => String(v).length >= 4));
  return {sales, partners, works, products, services, dropped, originals};
}

// 出力のどこかに元の値（ID・名前）が残っていないか。セルの値と完全に一致するか、4文字以上の名前を含むかを見る
export function leaks(outputs, originals, names = []) {
  const found = [];
  const longNames = names.filter((n) => n && n.length >= 4);
  for (const [file, rows] of Object.entries(outputs)) {
    for (const row of rows) {
      for (const [col, value] of Object.entries(row)) {
        const v = String(value ?? '');
        if (v === '') continue;
        // ID は鍵の列（work・product・partner・mg_group・key）と文字の列で見る。金額・件数の列は数字が偶然一致しうるので見ない
        if (originals.has(v) && !/amount|count|bps|admissions|sort_order|^row$/.test(col)) found.push({file, col, kind: 'id'});
        for (const n of longNames) if (v.includes(n)) { found.push({file, col, kind: 'name'}); break; }
      }
    }
  }
  return found;
}

async function main() {
  const args = process.argv.slice(2);
  const list = (flag) => {
    const out = [];
    for (let i = 0; i < args.length; i += 1) if (args[i] === flag) for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j += 1) out.push(args[j]);
    return out;
  };
  const outDir = list('--out')[0];
  if (!outDir || !list('--sales').length) throw new Error('使い方: --out <出力先> --sales <台帳CSV>... [--order <CSV>] [--names <CSV>...]');
  const sales = list('--sales').flatMap((f) => csvRecords(readFileSync(f, 'utf8')));
  const order = list('--order').flatMap((f) => csvRecords(readFileSync(f, 'utf8')));
  const names = list('--names').flatMap((f) => csvRecords(readFileSync(f, 'utf8')).flatMap((r) => [r['名称'], r['取引先名'], r['取引先名(参考)'], r['サービス名'], r['サービス名(参考)'], r['作品名'], r['商品名'], r['タイトル']]))
    .concat(order.flatMap((r) => [r['取引先名(参考)'], r['サービス名(参考)']]));
  const result = pseudonymize(sales, {orderRecords: order});
  const outputs = {'library-demo-partners.csv': result.partners, 'library-demo-works.csv': result.works, 'library-demo-products.csv': result.products, 'library-demo-services.csv': result.services, 'sales.csv': result.sales};
  const found = leaks(outputs, result.originals, names);
  if (found.length) {
    console.error(`元の値が出力に残っています（${found.length}件。値は表示しない）:`, JSON.stringify(found.slice(0, 10)));
    process.exitCode = 2;
    return;
  }
  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], result.partners));
  writeFileSync(join(outDir, 'library-demo-works.csv'), toCsv(['key', 'title'], result.works));
  writeFileSync(join(outDir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], result.products));
  writeFileSync(join(outDir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], result.services));
  rmSync(join(outDir, 'library-demo-sales.csv.gz'), {force: true});
  await pipeline(Readable.from([toCsv(SALES_COLUMNS, result.sales)]), createGzip({level: 9}), createWriteStream(join(outDir, 'library-demo-sales.csv.gz')));
  console.log(JSON.stringify({sales: result.sales.length, dropped: result.dropped, partners: result.partners.length, works: result.works.length, products: result.products.length, services: result.services.length, leaks: 0}));
}

export const readSalesFixture = (path) => csvRecords(gunzipSync(readFileSync(path)).toString('utf8'));

// Windows のパス（C:\…）でも直接の実行を見分ける（seed-all-demo.mjs と同じ判定）
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
