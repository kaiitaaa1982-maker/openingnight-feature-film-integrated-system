// 文字資料（パッケージ商品の1品番×作品を1行にした115列）の列と行。純関数（表は読まない）。
// 列の並びと見出しは、販売の定型業務の型（文字資料の一元化の115列。brain D-040・D-016 の 2026-11-23 変更）に合わせる:
//   1〜10 文字資料のファイルの出どころ、11〜77 作品の67列、78〜80 品番・統一作品ID・商品ID、81〜109 商品の29列、110〜115 商品マスタとの照合の6列。
// 値の出どころ: 商品の仕様の版（product_master_profile_versions）、提案資料の作品情報（work_proposal_profiles）、
// 作品マスタ（catalog_profiles・catalog_credits・catalog_editions・catalog_edition_tags・catalog_product_editions）、作品の窓（work_release_windows）。
// 出どころの無い列（ファイルの出どころ・カラー・字幕/吹替・カナ・作品マスタに無いスタッフの役・キャッチ・特典・JASRAC など）は空にする（推測で埋めない）。
import {sameTerritory} from '../sales-ops/release-window-model.mjs';

export const MOJI_SHEET_NAME = '文字資料';
export const MOJI_CHANNEL = 'package';

const c = (key, label, type = 'text', extra = {}) => ({key, label, type, ...extra});
const blank = (prefix, labels) => labels.map((label, n) => c(`${prefix}${n + 1}`, label));

export const MOJI_COLUMNS = Object.freeze([
  // 1〜10 出どころ
  c('source_month', '年月'), c('source_created_on', '作成日'), c('release_on', 'リリース日'), c('title', '作品名'),
  c('sheet_title', '作品名（シート名）'), c('file_title', '作品名（ファイル名）'), c('file_name', 'ファイル名'),
  c('source_kind', 'ソース種別'), c('upper_subtitle', '上サブタイトル'), c('lower_subtitle', '下サブタイトル'),
  // 11〜77 作品
  c('work_title', '作品名'), c('label', 'レーベル'), c('genre', 'ジャンル'), c('title_en', '原題'), c('production_year', '製作年', 'int'),
  c('country', '製作国'), c('color', 'カラー'), c('theatrical_audio', '劇場版音声フォーマット'), c('language', '言語'), c('subtitle_dub', '字幕/吹替 区分'),
  c('rating', '審査区分'), c('dvd_warning', 'DVDワーニング有無'), c('aspect_ratio', '本編：画面サイズ'),
  c('release_sell', 'DVD発売月日・セル'), c('release_rental', 'DVD発売月日・レンタル'),
  c('cast_main', 'CAST（メイン）'), c('cast_meta', 'CAST_メタ登録用', 'text', {wrap: true}), c('staff_full', 'STAFF_全文', 'text', {wrap: true}),
  c('director', '監督'), c('director_kana', '監督カナ'), c('writer', '脚本'),
  c('music', '音楽'), c('theme_song', '主題歌'), c('action_director', 'アクション監督'), c('executive_producer', '製作総指揮'), c('producer', 'プロデューサー名'),
  c('cinematographer', '撮影監督'), c('editor', '編集'), c('art', '美術'), c('lighting', '照明'), c('sound', '音響'),
  ...blank('cast_name', ['CAST人名1', 'CAST人名2', 'CAST人名3', 'CAST人名4', 'CAST人名5']),
  ...blank('cast_kana', ['CAST人名カナ1', 'CAST人名カナ2', 'CAST人名カナ3', 'CAST人名カナ4', 'CAST人名カナ5']),
  c('catch_main', 'キャッチ_メイン'), c('catch_sub', 'キャッチ_サブ'), c('spine', '背表紙'), c('catch_back_main', 'キャッチ_表4メイン'), c('catch_back_sub', 'キャッチ_表4サブ'),
  c('intro_long', 'INTRODUCTION_500', 'text', {wrap: true, width: 60}), c('intro_short', 'INTRODUCTION_100', 'text', {wrap: true, width: 40}),
  c('story_long', 'STORY_500', 'text', {wrap: true, width: 60}), c('story_short', 'STORY_100', 'text', {wrap: true, width: 40}),
  c('theatrical_year', '劇場公開年'), c('theatrical_on', '劇場公開日'), c('main_theater', 'メイン館'), c('streaming_on', '配信開始日'), c('first_streamer', 'ファースト配信先'),
  c('announce_rental', '情報解禁日_レンタル'), c('announce_sell', '情報解禁日_セル'), c('announce_on', '情報解禁日'),
  c('publisher', '発売元'), c('distributor', '販売元'), c('copyright', 'C表記'), c('dvd_supervisor', 'DVDスーパーバイザー'), c('rights_society', '権利団体詳細'),
  c('dvd_warning_text', 'DVDワーニング文'), c('awards', '受賞歴コメント'), c('author', '文字資料作成者'), c('work_notes', '備考', 'text', {wrap: true}),
  // 78〜80 品番と ID
  c('product_number', '品番', 'code'), c('work_code', '統一作品ID', 'code'), c('sku', '商品ID', 'code'),
  // 81〜109 商品
  c('product_name', '商品名'), c('jan_code', 'JANコード', 'code'), c('price_ex_tax', '税抜定価', 'yen'), c('price_inc_tax', '税込定価', 'yen'), c('runtime', '収録時間'),
  c('media', 'メディア'), c('disc_layer', '1層・2層'), c('sales_class', '商品形態コード'), c('product_kana', '商品名カナ'),
  c('sound_format', 'サウンドフォーマット'), c('audio_format', '音声フォーマット'), c('video_format', '映像フォーマット'),
  c('bonus_content', '収録特典内容'), c('jasrac', 'JASRAC番号'), c('other_cautions', 'その他注意事項'),
  ...blank('bonus_video', ['特典映像内容1', '特典映像内容2', '特典映像内容3']),
  ...blank('bonus_intro', ['特典映像内容1イントロ', '特典映像内容2イントロ', '特典映像内容3イントロ']),
  c('bonus_length1', '特典映像尺1'), c('bonus_unit1', '尺単位1'), c('bonus_length2', '特典映像尺2'), c('bonus_unit2', '尺単位2'),
  c('bonus_length3', '特典映像尺3'), c('bonus_unit3', '尺単位3'),
  c('order_deadline', '発注締切日'), c('memo', 'メモ', 'text', {wrap: true}),
  // 110〜115 商品マスタとの照合
  c('master_distribution', 'products_流通'), c('master_series', 'products_シリーズ'), c('master_release_on', 'products_リリース日'),
  c('master_title', 'products_作品名'), c('master_publisher', 'products_発売元'), c('master_price', 'products_定価', 'yen'),
]);

// 商品形態コード（sales_class）→ セル・レンタル。旧の文字資料と同じ書き方（セル・SELL・01 / レンタル・RENTAL・02）を受ける
export function salesForm(salesClass) {
  const value = String(salesClass ?? '').trim().normalize('NFKC').toUpperCase();
  if (['セル', 'SELL', '01'].includes(value)) return 'sell';
  if (['レンタル', 'RENTAL', '02'].includes(value)) return 'rental';
  return null;
}

// 作品の窓のうち、種別の既定の地域のもの（同じ文字 → 名寄せで同じ地域 の順。番販作品一覧と同じ）
export function pickWindow(list = []) {
  return list.find((w) => w.territory === w.default_territory) || list.find((w) => sameTerritory(w.territory, w.default_territory)) || null;
}
const windowStart = (w) => {
  if (!w || w.status === 'withdrawn') return null;
  return w.date_precision === 'range' || w.date_precision === 'tbd' ? w.timing_raw || null : w.start_on || null;
};
const windowAnnounce = (w) => (w && w.status !== 'withdrawn' ? w.announce_on || null : null);
const join = (list) => (list.length ? list.join('、') : null);
const minutes = (seconds) => (Number.isInteger(seconds) && seconds > 0 ? `${Math.round(seconds / 60)}分` : null);
const ROLE_LABELS = {director: '監督', writer: '脚本', staff: 'スタッフ'};

// 1品番×1作品の行。
// input: {product: {sku,name}, work: {code,title}, master: 商品の仕様の最新の版|null, publisherName, distributorName, showMoney,
//   profile: 提案資料の作品情報, catalog: {profile, credits, editions, tags}, editionKey: 商品に結んだ映像版, windows: {種別キー: 既定の地域の窓}}
// 情報解禁日は、作品のどの種別の窓かを問わず、いちばん早い告知解禁日（_セル・_レンタルはパッケージの窓の告知解禁日）
export function mojiRow(input) {
  const out = Object.fromEntries(MOJI_COLUMNS.map((col) => [col.key, null]));
  const m = input.master || {};
  const p = input.profile || {};
  const catalog = input.catalog || {};
  const credits = catalog.credits || [];
  const names = (role) => credits.filter((x) => x.role === role).map((x) => x.name);
  const cast = names('cast');
  const editions = catalog.editions || [];
  const edition = editions.find((e) => e.edition_key === input.editionKey) || editions[0] || null;
  const tags = (kind) => (catalog.tags || []).filter((t) => t.kind === kind && (!edition || t.edition_key === edition.edition_key)).map((t) => t.value);
  const form = salesForm(m.sales_class);
  const windows = input.windows || {};
  const theatrical = windowStart(windows.theatrical);
  const announces = Object.values(windows).map(windowAnnounce).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')).sort();
  const money = (key) => (input.showMoney ? m[`${key}_yen`] ?? null : null);
  Object.assign(out, {
    release_on: m.release_on ?? null, title: input.work.title,
    work_title: input.work.title, label: m.label ?? null, genre: p.genre ?? null, title_en: p.title_en ?? null,
    production_year: catalog.profile?.production_year ?? null, country: join(tags('country')), language: join(tags('language')),
    rating: edition?.rating_code ?? null, aspect_ratio: edition?.aspect_ratio ?? null,
    release_sell: form === 'sell' ? m.release_on ?? null : null, release_rental: form === 'rental' ? m.release_on ?? null : null,
    cast_main: cast[0] ?? null, cast_meta: join(cast.slice(0, 5)),
    staff_full: join(credits.filter((x) => ROLE_LABELS[x.role]).map((x) => `${ROLE_LABELS[x.role]}：${x.name}`)),
    director: join(names('director')), writer: join(names('writer')),
    ...Object.fromEntries([0, 1, 2, 3, 4].map((n) => [`cast_name${n + 1}`, cast[n] ?? null])),
    intro_long: p.intro_long ?? null, intro_short: p.intro_short ?? null,
    story_long: catalog.profile?.synopsis_long ?? null, story_short: catalog.profile?.synopsis_short ?? null,
    theatrical_year: theatrical && /^\d{4}/.test(theatrical) ? theatrical.slice(0, 4) : null, theatrical_on: theatrical,
    announce_rental: windowAnnounce(windows.package_rental), announce_sell: windowAnnounce(windows.package_sell), announce_on: announces[0] ?? null,
    publisher: input.publisherName ?? null, distributor: input.distributorName ?? null, copyright: m.rights_holder ?? p.copyright_notice ?? null,
    product_number: m.product_number ?? null, work_code: input.work.code, sku: input.product.sku,
    product_name: input.product.name ?? null, jan_code: m.jan_code ?? null, price_ex_tax: money('price_ex_tax'), price_inc_tax: money('price_inc_tax'),
    runtime: Number.isInteger(m.runtime_minutes) ? `${m.runtime_minutes}分` : minutes(edition?.runtime_seconds),
    media: m.media ?? null, disc_layer: m.disc_layer ?? null, sales_class: m.sales_class ?? null, product_kana: p.title_kana ?? null,
    audio_format: m.audio ?? null, video_format: m.video_quality ?? null, memo: m.notes ?? null,
    master_distribution: m.sales_class ?? null, master_series: m.series ?? null, master_release_on: m.release_on ?? null,
    master_title: m.system_product_name ?? null, master_publisher: input.publisherName ?? null, master_price: money('price'),
  });
  return out;
}

// 絞り込み。product は品番か商品ID の完全一致、work は作品コードの完全一致、q は品番・商品ID・作品コード・作品名・商品名の部分一致（大小・全半角を問わない）
const fold = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase();
export function normalizeMojiFilters(query = {}) {
  const text = (value, max) => String(value ?? '').normalize('NFKC').trim().slice(0, max);
  return {product: text(query.product, 100), work: text(query.work, 100), q: text(query.q, 100)};
}
export function mojiRowMatches(row, filters) {
  if (filters.product && row.product_number !== filters.product && row.sku !== filters.product) return false;
  if (filters.work && row.work_code !== filters.work) return false;
  if (filters.q) {
    const hay = [row.product_number, row.sku, row.work_code, row.work_title, row.product_name].map(fold).join('\n');
    if (!hay.includes(fold(filters.q))) return false;
  }
  return true;
}

// 並び: リリース日の新しい順（空は最後）、同じ日は品番の順。旧の一元化と同じ。残りは商品ID・作品コードで決める
const releaseKey = (row) => (/^\d{4}-\d{2}-\d{2}$/.test(row.release_on ?? '') ? row.release_on : '');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export function sortMojiRows(rows) {
  return [...rows].sort((a, b) => cmp(releaseKey(b), releaseKey(a)) || cmp(a.product_number ?? '', b.product_number ?? '')
    || cmp(a.sku ?? '', b.sku ?? '') || cmp(a.work_code ?? '', b.work_code ?? ''));
}
