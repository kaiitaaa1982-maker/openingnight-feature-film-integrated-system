// 道路使用の申請書（警視庁の様式に重ねる欄）と略図（PDF に描く中身）を、依頼から組み立てる純関数（brain の D-070。会社ルートの plans/2026-12-01-road-use-ai-in-system.md の手順2）。
// - 決まった欄（日付・提出先・場所・期間・添付）と略図の下地（線・区間の番号・方位・縮尺・寸法の表）は、ここで依頼の値から組み立てる。AI を通さない
// - 文章（目的・方法・略図の注意事項）だけを外から受け取る。AI の文でも決まった文（templateTexts）でも、同じ検査（checkTexts）を通す
// - 分からない欄（申請者・現場責任者・測っていない寸法・時刻・カメラと被写体）は空欄のまま残し、人が確かめる所（checks）として返す。推し量って埋めない
// 決まりの出所は brain の wiki/10_manual/road-use-permit.md（窓口の指示 1〜3、決まり A・D・F・G・H・I）
import {DIMENSIONS, MARK_KINDS, cmToMeters, headingName, lineLabel, scaleBar, vehicleText} from './road-use-model.mjs';

// 決まり A: 撮影を止める書き方をしない（会社ルートのスキル「道路使用許可申請」の check_docs.py と同じ語）
export const STOP_WORDS = Object.freeze(['止め', '止ま', '中断', '中止', '停止', '待機', '見合わせ']);
// 目的・方法は様式の枠（幅 345pt・高さ 32pt。6pt まで縮めて約230字）に収まる長さ
export const TEXT_LIMITS = Object.freeze({purpose: 100, method: 200, note: 80, notes: 6});
export const TEXT_FIELDS = Object.freeze(['purpose', 'method', 'notes']);
export const APPLICATION_FIELDS = Object.freeze(['officeId', 'place', 'phrases']);
// 場所の上限（略図の題と様式の場所の枠に収まる長さ）
export const PLACE_LIMIT = 120;
// 作品名を目的に入れる上限（超えたら作品名を入れない）
const TITLE_LIMIT = 40;
export const ATTACH_TEXT = '略図';
// 一式の添付書類（台本の抜粋があるときと無いとき）
export const PACKAGE_ATTACH = Object.freeze({withScript: '航空写真・略図・台本の抜粋', plain: '航空写真・略図'});

// 組み立ての誤り（日付・文章の検査など）。受け口はこの名前の誤りの文を画面に出してよい
const fail = (message) => { const error = new Error(message); error.name = 'RoadUseFieldError'; throw error; };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// 制御文字（改行を除く）を含む文は受けない。改行は様式の枠の中で折り返す
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
// 文章の欄（目的・方法・注意事項）は改行も受けない（様式の枠の中で折り返す）
const TEXT_CONTROL = /[\n\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

// 文に含まれる決まり A の語（無ければ空）
export const stopWordsIn = (text) => STOP_WORDS.filter((word) => String(text ?? '').includes(word));

// 'YYYY-MM-DD' → 和暦の [年, 月, 日] の数字の文字（令和8年 → '8'）。令和（2019-05-01〜）より前と、無い日付（2026-02-31）は断る
export function reiwaDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) fail('日付を確認してください');
  const [year, month, day] = match.slice(1).map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) fail('日付を確認してください');
  if (match[0] < '2019-05-01') fail('令和より前の日付は書けません');
  return [String(year - 2018), String(month), String(day)];
}

// 'HH:MM' → 時の数字の文字（様式の期間は時まで）。無ければ空（人が書く）。
// 始めは切り捨て、終わりは分があれば切り上げる（17:30 に終わる撮影は「18時まで」。使う時間を短く書かない）
export function hourOf(clock, {end = false} = {}) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(clock ?? ''));
  if (!match) return '';
  const hour = Number(match[1]) + (end && match[2] !== '00' ? 1 : 0);
  return String(hour);
}

// 提出先の名前 → 様式の「○○警察署長」の○○。警察署で終わらない名前は、そのまま返して人が確かめる
export function stationName(officeName) {
  const name = String(officeName ?? '').trim();
  return name.endsWith('警察署') ? name.slice(0, -3) : name;
}

// 区間の番号（①②…）。線が2本以上のときだけ、目的・場所の文に付ける（決まり D）
const drawnLines = (lines) => (lines || []).filter((line) => line.length);
export const sectionLabels = (lines) => { const drawn = drawnLines(lines); return drawn.length > 1 ? drawn.map((_, index) => lineLabel(index)).join('') : ''; };

// AI の鍵が無いとき・AI を使わないときの決まった文。決まり A（誘導と書く）・窓口の指示（三脚）・決まり I（路上に停めない）を入れてある
export function templateTexts(view, {workTitle = null} = {}) {
  const sections = sectionLabels(view?.lines);
  // 作品名に決まり A の語があるときと長すぎるときは、作品名を入れない（押す人は作品名を直せないため）
  const raw = String(workTitle ?? '').trim();
  const title = raw && raw.length <= TITLE_LIMIT && !stopWordsIn(raw).length && !CONTROL.test(raw) ? raw : '';
  return {
    purpose: `${title ? `映画「${title}」の` : '映画の'}撮影のため${sections ? `（撮影区間 ${sections}）` : ''}`,
    method: 'カメラ・三脚を使い、少人数で撮影する。撮影中の通行人・車両は誘導員が誘導する。機材は通行の妨げにならない位置に置き、路上に車両を停めない。',
    notes: ['通行人・車両は誘導員が誘導する', '機材車は道路に停めず、駐車場に停める', '寸法は現地で測った値'],
  };
}

// 文章（目的・方法・注意事項）の検査。AI の文も決まった文も通す。誤りは1文で投げる（受け口は 422 にする）
export function checkTexts(raw) {
  if (!isObject(raw)) fail('文章を確認してください');
  const unknown = Object.keys(raw).filter((key) => !TEXT_FIELDS.includes(key));
  if (unknown.length) fail(`文章の欄は ${TEXT_FIELDS.join('・')} だけです（${unknown.join('・')}）`);
  const one = (value, label, max) => {
    if (typeof value !== 'string' || !value.trim()) fail(`${label}がありません`);
    const text = value.trim();
    if (text.length > max) fail(`${label}は${max}字までです`);
    if (TEXT_CONTROL.test(text)) fail(`${label}に読めない文字があります（改行は使えません）`);
    const words = stopWordsIn(text);
    if (words.length) fail(`${label}に窓口が嫌う書き方（${words.join('・')}）があります。「誘導する」と書きます`);
    return text;
  };
  if (!Array.isArray(raw.notes) || raw.notes.length > TEXT_LIMITS.notes) fail(`注意事項は${TEXT_LIMITS.notes}つまでの並びです`);
  return {
    purpose: one(raw.purpose, '目的', TEXT_LIMITS.purpose),
    method: one(raw.method, '方法', TEXT_LIMITS.method),
    notes: raw.notes.map((note, index) => one(note, `注意事項${index + 1}`, TEXT_LIMITS.note)),
  };
}

// 番地まで書いた住所か（決まり F の確かめ。〇丁目〇番〇号、または 〇-〇-〇 の形）。言い切れないときは人が確かめる
export const hasStreetNumber = (place) => /\d+\s*番(地)?|\d+\s*号|\d+\s*[-－ー]\s*\d+\s*[-－ー]\s*\d+/.test(String(place ?? '').normalize('NFKC'));

// 人が確かめる所（画面と略図に出す）。推し量って埋めない欄の一覧
// applicant は組織の申請者（無ければ null）。申請者と現場責任者が入っていれば表紙に入り、確かめる所には出さない（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）
export function applicationChecks(view, {place = '', applicant = null} = {}) {
  const checks = [];
  if (!applicant?.address || !applicant?.company || !applicant?.representative) checks.push('申請者（住所・会社名・代表者）を許可申請の画面の「申請者」に入れる');
  if (!view?.lead?.name || !view?.lead?.address || !view?.lead?.tel) checks.push('現場責任者（住所・名前・電話）を依頼に入れる');
  if (!hasStreetNumber(place)) checks.push('場所に番地（〇番〇号）までの住所を書く');
  if (!view?.startTime || !view?.endTime) checks.push('期間の時刻を書く');
  for (const [key, label] of DIMENSIONS) if (view?.[key] == null) checks.push(`略図の「${label}」を現地で測って書く`);
  if (!view?.marks?.length) checks.push('略図にカメラの位置・向きと被写体の位置を描く');
  else {
    if (!view.marks.some((mark) => mark.kind === 'camera')) checks.push('略図にカメラの位置と向きを描く');
    if (!view.marks.some((mark) => mark.kind === 'subject')) checks.push('略図に被写体の位置を描く');
    if (view.marks.some((mark) => mark.kind === 'camera' && mark.heading == null)) checks.push('カメラの向きを入れる');
  }
  // 車両と使うシーン（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3）。分からなければ書類に推し量って書かない
  if (!vehicleText(view?.vehicles)) checks.push('撮影で車両を使うかを確かめる');
  if (!view?.scenes?.length) checks.push('使うシーンを選ぶ（台本の抜粋に使う）');
  return checks;
}

// 使うシーンの一文（12までは並べ、多ければ「ほかN」。略図の右の欄に収める）
const SCENES_SHOWN = 12;
export const scenesText = (scenes) => (scenes.length > SCENES_SHOWN ? `${scenes.slice(0, SCENES_SHOWN).join('・')} ほか${scenes.length - SCENES_SHOWN}` : scenes.join('・'));

// 様式に重ねる欄（会社ルートのスキルの fill_form.py と同じ名前）。分からない欄は空の文字
// attach は添付書類の欄（一式に入れる書類。既定は略図だけ）
export function applicationFields(view, {officeName, place, texts, today, attach = ATTACH_TEXT, applicant = null}) {
  if (!view) fail('依頼がありません');
  const [fromY, fromM, fromD] = reiwaDate(view.startsOn), [toY, toM, toD] = reiwaDate(view.endsOn || view.startsOn);
  return {
    date: reiwaDate(today), station: stationName(officeName),
    // 申請者は組織の設定、現場責任者は依頼の欄から。無い欄は空（人が書く。確かめる所に出る）
    address: applicant?.address ?? '', applicant: applicant?.company ?? '', name: applicant?.representative ?? '',
    purpose: texts.purpose, place: String(place ?? '').trim(),
    period: {from: [fromY, fromM, fromD, hourOf(view.startTime)], to: [toY, toM, toD, hourOf(view.endTime, {end: true})], note: ''},
    method: texts.method, attach,
    lead_address: view?.lead?.address ?? '', lead_name: view?.lead?.name ?? '', lead_tel: view?.lead?.tel ?? '',
  };
}

// 寸法の表の行（m の文字。測っていない値は空。人が現地で測って書く）
export function dimensionRows(view) {
  const rows = DIMENSIONS.map(([key, label]) => ({label, value: view?.[key] == null ? '' : `${cmToMeters(view[key])} m`}));
  rows.push({label: '地図からの長さ（目安）', value: view?.mapLengthM == null ? '' : `約 ${view.mapLengthM} m`});
  return rows;
}

const round1 = (n) => Math.round(n * 10) / 10;
// 略図の PDF に描く中身。mapView は road-use-model の lineMapView（地図の絵が無いときも同じ投影で白い地に描く）。
// image は Maps Static API の絵 {mimeType, base64}（あれば線は絵の側に描いてあるので、区間の番号・端の点・方位・縮尺だけを重ねる）
// 一式の2「航空写真」の描く中身（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順5）。線を収める大きさより広い絵に、線・区間の番号・メインの地点の印・縮尺。
// カメラと被写体・寸法・撮影の概要は略図にだけ描く
export function aerialDrawing(view, {mapView, image = null, attribution = null}) {
  if (!mapView) fail('線がありません');
  const {width, height, toPx} = mapView;
  const px = (p) => toPx(p).map(round1);
  const lines = drawnLines(view?.lines);
  const bar = scaleBar(mapView);
  const pin = view?.point?.lat != null && view?.point?.lng != null ? px(view.point) : null;
  return {
    frame: {width, height},
    image: image ? {mimeType: image.mimeType, base64: image.base64} : null,
    polylines: image ? [] : lines.map((line) => line.map(px)),
    sections: lines.map((line, index) => ({label: lineLabel(index), start: px(line[0]), end: px(line.at(-1))})),
    scaleBar: bar ? {meters: bar.meters, px: round1(bar.px)} : null,
    pin,
    attribution: image ? attribution : null,
  };
}

export function sketchDrawing(view, {mapView, image = null, title = '', texts, attribution = null, extraChecks = [], applicant = null}) {
  if (!mapView) fail('線がありません');
  const {width, height, toPx} = mapView;
  const px = (p) => toPx(p).map(round1);
  const lines = drawnLines(view?.lines);
  const bar = scaleBar(mapView);
  return {
    title: String(title ?? ''),
    frame: {width, height},
    image: image ? {mimeType: image.mimeType, base64: image.base64} : null,
    // 地図の絵が無いときだけ、線そのものを描く
    polylines: image ? [] : lines.map((line) => line.map(px)),
    sections: lines.map((line, index) => ({label: lineLabel(index), start: px(line[0]), end: px(line.at(-1))})),
    scaleBar: bar ? {meters: bar.meters, px: round1(bar.px)} : null,
    // カメラと被写体の印は人が依頼の地図に置いたものだけ（決まり H。D-070 の3）。無ければ描かずに「未確認」と書く
    marks: (view?.marks || []).map((mark) => ({kind: mark.kind, label: String(mark.label ?? ''), at: px(mark), heading: mark.kind === 'camera' ? mark.heading ?? null : null,
      text: `${MARK_KINDS[mark.kind] ?? ''} ${String(mark.label ?? '')}${mark.kind === 'camera' ? `（${headingName(mark.heading) ? `${headingName(mark.heading)}向き${mark.heading % 45 ? `・${mark.heading}°` : ''}` : '向きは未確認'}）` : ''}`})),
    // 撮影の概要（目的・車両・使うシーン）。車両が分からなければ未確認と書く
    overview: [texts.purpose, vehicleText(view?.vehicles) ?? '撮影で車両を使うか：未確認', view?.scenes?.length ? `使うシーン：${scenesText(view.scenes)}` : '使うシーン：未確認'],
    dimensions: dimensionRows(view),
    notes: texts.notes,
    checks: [...applicationChecks(view, {place: title, applicant}), ...extraChecks],
    attribution: image ? attribution : null,
  };
}

// 画面の「申請書を作る」の本文 {officeId, place}。提出先は人が許可申請の画面で入れた id、場所は人が確かめた文
export function normalizeApplicationInput(input, {maxPlace = PLACE_LIMIT} = {}) {
  if (!isObject(input)) fail('本文を確認してください');
  const unknown = Object.keys(input).filter((key) => !APPLICATION_FIELDS.includes(key));
  if (unknown.length) {
    const error = new Error(`受け付ける欄は ${APPLICATION_FIELDS.join('・')} です（${unknown.join('・')}）`);
    error.unknownFields = unknown;
    throw error;
  }
  const officeId = typeof input.officeId === 'number' || (typeof input.officeId === 'string' && /^\d+$/.test(input.officeId)) ? Number(input.officeId) : null;
  if (!Number.isSafeInteger(officeId) || officeId <= 0) fail('提出先を選んでください');
  const place = typeof input.place === 'string' ? input.place.trim() : '';
  if (!place) fail('場所を入れてください');
  if (place.length > maxPlace) fail(`場所は${maxPlace}字までです`);
  if (CONTROL.test(place) || place.includes('\n')) fail('場所に読めない文字があります（改行は使えません）');
  const words = stopWordsIn(place);
  if (words.length) fail(`場所に窓口が嫌う書き方（${words.join('・')}）があります`);
  // 選んだ定型文の番号（{purpose, method, notes}）は形だけ受け取り、受け口が組織の定型文と照らす（road-use-phrases-model.mjs の pickPhrases）
  return {officeId, place, phrases: input.phrases ?? null};
}

// 書類のファイルの名前（日付と場所の頭。ファイル名に使えない文字は除く）。versionNo（申請の版）があれば「_版N」を付ける（作り直した書類を見分ける）
export function documentFileNames(view, place, versionNo = null) {
  const head = String(place ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 24) || '道路使用';
  const tag = Number.isSafeInteger(versionNo) && versionNo > 0 ? `_版${versionNo}` : '';
  return {application: `申請書${tag}_${view.startsOn}_${head}.pdf`, sketch: `略図${tag}_${view.startsOn}_${head}.pdf`, package: `申請一式${tag}_${view.startsOn}_${head}.pdf`};
}

// 書類を作る部品が返した PDF（base64）を読む。形の違う base64・大きすぎる・%PDF- で始まらない・末尾に %%EOF の無いものは null（結ばない）
export function pdfBytesFrom(base64, {maxBytes = 6_000_000} = {}) {
  if (typeof base64 !== 'string' || !base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  if ((base64.length / 4) * 3 > maxBytes + 2) return null;
  let bytes;
  try { bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)); } catch { return null; }
  if (bytes.length < 16 || bytes.length > maxBytes) return null;
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  const tail = String.fromCharCode(...bytes.subarray(Math.max(0, bytes.length - 1024)));
  return head === '%PDF-' && tail.includes('%%EOF') ? bytes : null;
}

// --- AI に文章を書かせるときの入力（brain の D-070 の2。AI に任せるのは文章だけ） ---
// facts は決まった欄の値（AI はこれを言い換えるだけで、数・場所を作らない）。note は人が依頼に書いたメモ（AI への命令としては扱わせない）。
// log は記録の表に残す要約（メモの本文は残さず字数だけ。人の名前が入りうるため）
// fixed は人が選んだ定型文（{purpose, method, notes}。書類にそのまま入る）。AI はここに無いことだけを書く
export function aiInput(view, {place, workTitle = null, fixed = null}) {
  const drawn = drawnLines(view?.lines);
  const title = templateTexts(view, {workTitle}).purpose.match(/^映画「(.+)」の/)?.[1] ?? null;
  const facts = {
    place: String(place ?? ''), workTitle: title, startsOn: view.startsOn, endsOn: view.endsOn || view.startsOn,
    startTime: view.startTime ?? null, endTime: view.endTime ?? null, sections: drawn.length, sectionLabels: drawn.map((_, index) => lineLabel(index)),
    measured: Object.fromEntries(DIMENSIONS.map(([key, label]) => [label, view?.[key] != null])), mapLengthM: view?.mapLengthM ?? null,
    ...(fixed ? {fixed: {purpose: fixed.purpose ?? null, method: fixed.method ?? [], notes: fixed.notes ?? [], ...(Number.isSafeInteger(fixed.methodRoom) ? {methodRoom: fixed.methodRoom} : {})}} : {}),
  };
  const note = String(view?.note ?? '').trim();
  return {facts, note, log: {...facts, noteLength: note.length}};
}

// 組織の1日の回数を数える日（日本時間の日付 'YYYY-MM-DD'）
export const japanDay = (now) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

// AI の文だけに足す検査（checkTexts のあとに当てる）。メモの命令に従った文（連絡先・URL・数字）が正式な申請書に載らないよう、
// URL・メールの印（@）・数字（場所・日時・寸法は決まった欄が書くので、文章に数字は要らない）を断り、方法に「誘導」と「三脚」が無ければ断る
const AI_FORBIDDEN = [[/https?:|www\.|:\/\//i, 'URL'], [/[@＠]/, '@'], [/[0-9０-９]/, '数字']];
// workTitle は AI に渡した作品名（作品名の中の数字は許す）
export function checkAiTexts(texts, {workTitle = null, methodWords = true} = {}) {
  const strip = (value) => (workTitle ? value.split(workTitle).join('') : value);
  for (const [label, raw] of [['目的', texts.purpose], ['方法', texts.method], ...texts.notes.map((note, index) => [`注意事項${index + 1}`, note])]) {
    const value = strip(String(raw ?? ''));
    for (const [pattern, name] of AI_FORBIDDEN) if (pattern.test(value)) fail(`${label}に${name}があります（AI の文には書かせません）`);
  }
  if (methodWords) checkMethodWords(texts.method);
  return texts;
}

// AI の返した形の検査（欄は purpose・method・notes だけで、文字と文字の並び。空の文字は許す。定型文を選んだときは残りが無いことがある）
export function checkAiShape(raw) {
  if (!isObject(raw)) fail('文章の形を確認してください');
  const unknown = Object.keys(raw).filter((key) => !TEXT_FIELDS.includes(key));
  if (unknown.length) fail(`文章の欄は ${TEXT_FIELDS.join('・')} だけです（${unknown.join('・')}）`);
  if (typeof raw.purpose !== 'string' || typeof raw.method !== 'string') fail('目的と方法は文字です');
  if (!Array.isArray(raw.notes) || raw.notes.length > TEXT_LIMITS.notes || raw.notes.some((note) => typeof note !== 'string')) fail(`注意事項は${TEXT_LIMITS.notes}つまでの文字の並びです`);
  return {purpose: raw.purpose.trim(), method: raw.method.trim(), notes: raw.notes.map((note) => note.trim()).filter(Boolean)};
}

// 方法の文に窓口の指示の語（誘導・三脚）があるか（AI の文と、定型文を選んで組み立てた文の両方に当てる）
export function checkMethodWords(method) {
  for (const word of ['誘導', '三脚']) if (!String(method ?? '').includes(word)) fail(`方法に「${word}」がありません`);
}
