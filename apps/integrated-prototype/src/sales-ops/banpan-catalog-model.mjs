// 番販作品一覧（88列）の列と行。純関数（表は読まない）。
// 列の並びと見出しは、販売の定型業務の型（作品一覧の88列。brain D-040・D-016 の 2026-11-23 変更）に合わせる。
// 値の出どころ: 販売種別ごとの窓（release-window-model の版）、提案資料の作品情報（work_proposal_profiles）、
// 作品マスタ（catalog_profiles・catalog_credits・catalog_editions・catalog_edition_tags）、作品の商品（products）。
// 出どころの無い列（配信種別・海外販売権の詳細・権利期限・配信権・画質・吹替・各ロイヤリティーの現状 など）は空にする（推測で埋めない）。
import {CHOICE_DOMAINS} from './release-window-model.mjs';

export const BANPAN_SHEET_NAME = '番販作品一覧';

// 窓の部品: start 解禁日（1日の種別は公開日・発売日）・end 期限・announce 告知解禁日・price 価格・hours 視聴時間・excl 独占種別
const w = (typeKey, part, label) => ({key: `${typeKey}:${part}`, label, typeKey, part, type: part === 'price' ? 'yen' : part === 'hours' ? 'int' : 'text'});
const a = (key, label, type = 'text', extra = {}) => ({key, label, type, ...extra});

export const BANPAN_COLUMNS = Object.freeze([
  a('product_number', '品番', 'code'), a('title', 'タイトル'), a('title_kana', 'フリガナ'), a('caution', '注意事項', 'text', {wrap: true}), a('genre', 'ジャンル'),
  a('distribution_kind', '配信種別'), a('title_en', '原題（英題）'), a('production_year', '製作', 'int'),
  w('theatrical', 'start', '劇場公開日'), w('package_sell', 'start', 'DVD発売日'), a('overseas_rights', '海外販売権'),
  w('pvod_early', 'start', 'PVOD先行 解禁日'), w('pvod_early', 'end', 'PVOD先行 配信期限'), w('pvod_early', 'price', 'PVOD先行 販売予定価格(税抜)'),
  w('pvod_early', 'hours', 'PVOD先行 視聴権利時間'), w('pvod_early', 'announce', 'PVOD先行 告知解禁日'), w('pvod_early', 'excl', 'PVOD先行 種別'),
  w('pvod_second', 'start', 'PVOD② 解禁日'), w('pvod_second', 'end', 'PVOD② 配信期限'), w('pvod_second', 'price', 'PVOD② 販売予定価格(税抜)'),
  w('pvod_second', 'hours', 'PVOD② 視聴権利時間'), w('pvod_second', 'announce', 'PVOD② 告知解禁日'), w('pvod_second', 'excl', 'PVOD② 種別'),
  w('est_early', 'start', 'EST先行 解禁日'), w('est_early', 'end', 'EST先行 配信期限'), w('est_early', 'price', 'EST先行 販売予定価格(税抜)'),
  w('est_early', 'announce', 'EST先行 告知解禁日'), w('est_early', 'excl', 'EST先行 独占種別'),
  w('est_regular', 'start', 'EST通常 解禁日'), w('est_regular', 'end', 'EST通常 配信期限'), w('est_regular', 'price', 'EST通常 販売予定価格(税抜)'),
  w('est_regular', 'announce', 'EST通常 告知解禁日'),
  w('broadcast', 'start', '放送解禁日'), w('broadcast', 'end', '放送期限'), w('broadcast', 'announce', '放送告知解禁日'),
  w('tvod_early', 'start', 'T-VOD先行 解禁日'), w('tvod_early', 'end', 'T-VOD先行 配信期限'), w('tvod_early', 'price', 'TVOD先行 販売予定価格(税抜)'),
  w('tvod_early', 'hours', 'T-VOD 先行視聴権利時間'), w('tvod_early', 'announce', 'T-VOD先行 告知解禁日'), w('tvod_early', 'excl', 'T-VOD先行 種別'),
  w('tvod_regular', 'start', 'T-VOD通常 解禁日'), w('tvod_regular', 'end', 'T-VOD通常 配信期限'), w('tvod_regular', 'price', 'T-VOD通常 販売予定価格(税抜)'),
  w('tvod_regular', 'hours', 'T-VOD通常 視聴権利時間'), w('tvod_regular', 'announce', 'T-VOD通常 告知解禁日'),
  w('svod_early', 'start', 'S-VOD先行 解禁日'), w('svod_early', 'end', 'S-VOD先行 配信期限'), w('svod_early', 'announce', 'S-VOD先行 告知解禁日'), w('svod_early', 'excl', 'S-VOD先行 種別'),
  w('svod_regular', 'start', 'S-VOD通常 解禁日'), w('svod_regular', 'end', 'S-VOD通常 配信期限'), w('svod_regular', 'announce', 'S-VOD通常 告知解禁日'), w('svod_regular', 'excl', 'S-VOD通常 独占種別'),
  w('avod', 'start', 'A-VOD解禁日'), w('avod', 'end', 'A-VOD配信期限'), w('business_vod', 'start', '業務用VOD解禁日'), w('business_vod', 'end', '業務用VOD配信期限'),
  a('rights_end', '権利期限'), a('distribution_rights', '配信権'),
  a('cast_main', 'CAST（メイン）'), a('cast_meta', 'CAST（メタ登録用）\n※最大5名', 'text', {wrap: true}), a('director', '監督'), a('staff', 'STAFF', 'text', {wrap: true}),
  a('runtime', '時間'), a('video_quality', '画質/字幕・吹替'),
  a('intro_long', 'INTRODUCTION\n（500文字程度）', 'text', {wrap: true, width: 60}), a('intro_short', 'INTRODUCTION\n（100文字以内）', 'text', {wrap: true, width: 40}),
  a('story_long', 'STORY\n(500文字程度)', 'text', {wrap: true, width: 60}), a('story_short', 'STORY\n(100文字程度)', 'text', {wrap: true, width: 40}),
  a('copyright', 'コピーライト'), a('rating', 'レーティング'), a('music_society', '音楽著作権団体/登録先'), a('info_url', '作品情報URL'),
  a('dubbing', '吹替有無'), a('country', '製作国'), a('remarks', '備考', 'text', {wrap: true}), a('primary_use', '１次利用'), a('secondary_use', '2次利用'),
  a('royalty_notes', '著作権ロイヤリティー備考', 'text', {wrap: true}),
  a('royalty_director', '監督著作権ロイヤリティーに関しての現状'), a('royalty_writer', '脚本著作権ロイヤリティーに関しての現状'),
  a('royalty_original', '原作権ロイヤリティーに関しての現状'), a('royalty_music', '音楽著作権ロイヤリティーに関しての現状'),
  a('royalty_producer', 'プロデューサーロイヤリティーに関しての現状'), a('other1', 'その他①'), a('other2', 'その他②'), a('updated_on', '更新日'),
]);

const windowValue = (version, part) => {
  if (!version || version.status === 'withdrawn') return null;
  if (part === 'start') return version.date_precision === 'range' || version.date_precision === 'tbd' ? version.timing_raw || null : version.start_on || null;
  if (part === 'end') return version.end_on || null;
  if (part === 'announce') return version.announce_on || null;
  if (part === 'price') return version.fields?.price_ex_tax?.n ?? null;
  if (part === 'hours') return version.fields?.viewing_hours?.n ?? null;
  if (part === 'excl') {
    const code = version.fields?.exclusivity?.t;
    return code ? CHOICE_DOMAINS.exclusivity[code] || code : null;
  }
  return null;
};
const minutes = (seconds) => (Number.isInteger(seconds) && seconds > 0 ? `${Math.round(seconds / 60)}分` : null);
const join = (list) => (list.length ? list.join('、') : null);

// 1作品の行。input: {work: {code,title}, windows: {type_key: version}, profile, catalog: {profile, credits, editions, tags}, products: [{sku}], updatedOn}
export function banpanRow(input) {
  const out = Object.fromEntries(BANPAN_COLUMNS.map((c) => [c.key, null]));
  for (const c of BANPAN_COLUMNS) if (c.typeKey) out[c.key] = windowValue(input.windows?.[c.typeKey], c.part);
  const p = input.profile || {};
  const credits = input.catalog?.credits || [];
  const cast = credits.filter((x) => x.role === 'cast').map((x) => x.name);
  const edition = (input.catalog?.editions || [])[0] || null;
  const tags = (kind) => (input.catalog?.tags || []).filter((t) => t.kind === kind && (!edition || t.edition_key === edition.edition_key)).map((t) => t.value);
  Object.assign(out, {
    product_number: [...(input.products || [])].map((x) => x.sku).sort()[0] ?? null,
    title: input.work.title, title_kana: p.title_kana ?? null, caution: p.caution ?? null, genre: p.genre ?? null, title_en: p.title_en ?? null,
    production_year: input.catalog?.profile?.production_year ?? null,
    overseas_rights: input.windows?.overseas && input.windows.overseas.status !== 'withdrawn' ? '有' : null,
    cast_main: cast[0] ?? null, cast_meta: join(cast.slice(0, 5)), director: join(credits.filter((x) => x.role === 'director').map((x) => x.name)),
    staff: join(credits.filter((x) => x.role === 'staff' || x.role === 'writer').map((x) => x.name)),
    runtime: minutes(edition?.runtime_seconds), intro_long: p.intro_long ?? null, intro_short: p.intro_short ?? null,
    story_long: input.catalog?.profile?.synopsis_long ?? null, story_short: input.catalog?.profile?.synopsis_short ?? null,
    copyright: p.copyright_notice ?? null, rating: edition?.rating_code ?? null, music_society: join(tags('music_society')), info_url: p.info_url ?? null,
    country: join(tags('country')), updated_on: input.updatedOn ?? null,
  });
  return out;
}
