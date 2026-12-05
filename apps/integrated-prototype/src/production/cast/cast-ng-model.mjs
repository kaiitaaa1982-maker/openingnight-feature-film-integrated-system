// キャストの NG 日の決まり（純関数。表は読まない）。要件 docs/requirements/production/cast-list.md の
// FR-PROD-CAST-010・011・014・030・034〜036（会社ルートの plans/2026-11-11-cast-list.md の PR-C）。
// 受け取りの入力の読み取り、いまの NG 日（取り下げの無い行）、組んだ撮影日との重なりを決める。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const CHANNELS = Object.freeze({agency: '事務所', self: '本人', phone: '電話', email: 'メール', other: 'その他'});
export const TIME_BANDS = Object.freeze({all_day: '終日', morning: '午前', afternoon: '午後', evening: '夕方以降', range: '時刻の範囲'});
export const CERTAINTIES = Object.freeze({firm: '確定', tentative: '調整できるかもしれない'});
// 1回の受け取りの期間の長さ（日）と、1回に入れられる NG 日の数の上限
export const MAX_PERIOD_DAYS = 366;
export const MAX_DAYS_PER_RECEIPT = 366;

const listUnknown = (raw, allowed, field) => (Array.isArray(raw) ? raw.flatMap((row) => unknownFieldErrors(row, allowed, {field})) : []);

// 受け取りの本文 {periodFrom, periodTo, receivedOn, channel, note?, days} の、知らない欄の誤り
export function receiptInputErrors(input) {
  return [
    ...unknownFieldErrors(input, ['periodFrom', 'periodTo', 'receivedOn', 'channel', 'note', 'days']),
    ...listUnknown(input?.days, ['date', 'timeBand', 'timeFrom', 'timeTo', 'certainty'], 'days'),
  ];
}

// 取り下げの本文 {reason?} の、知らない欄の誤り
export const withdrawInputErrors = (input) => unknownFieldErrors(input, ['reason']);

function date(raw, label) {
  const value = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label}を YYYY-MM-DD で入れてください`);
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) throw new Error(`${label}が暦にありません`);
  return value;
}

function clock(raw, label) {
  const value = String(raw ?? '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error(`${label}を HH:MM で入れてください`);
  return value;
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

function text(raw, label, max) {
  if (raw == null || String(raw).trim() === '') return null;
  const value = String(raw).trim();
  if (value.length > max) throw new Error(`${label}は${max}文字までにしてください`);
  return value;
}

// 受け取りの入力 {periodFrom, periodTo, receivedOn, channel, note?, days: [{date, timeBand, timeFrom?, timeTo?, certainty}]}
// NG 日が0件の受け取り（期間の全部に出られる）も受ける
export function readReceiptInput(input) {
  const periodFrom = date(input?.periodFrom, '受け取った期間の始まり');
  const periodTo = date(input?.periodTo, '受け取った期間の終わり');
  if (periodFrom > periodTo) throw new Error('受け取った期間の終わりは始まりより後にしてください');
  if (daysBetween(periodFrom, periodTo) + 1 > MAX_PERIOD_DAYS) throw new Error(`受け取った期間は${MAX_PERIOD_DAYS}日までにしてください`);
  const receivedOn = date(input?.receivedOn, '受け取った日');
  if (!CHANNELS[input?.channel]) throw new Error('受け取った経路を選んでください');
  const raw = input?.days == null ? [] : input.days;
  if (!Array.isArray(raw)) throw new Error('NG 日の形を確かめてください');
  if (raw.length > MAX_DAYS_PER_RECEIPT) throw new Error(`NG 日は1回に${MAX_DAYS_PER_RECEIPT}件までにしてください`);
  const seen = new Set();
  const days = raw.map((d, index) => {
    const label = `NG 日${index + 1}`;
    const ngDate = date(d?.date, `${label}の日付`);
    if (ngDate < periodFrom || ngDate > periodTo) throw new Error(`${label}（${ngDate}）が受け取った期間の外です`);
    if (seen.has(ngDate)) throw new Error(`${ngDate} が2回入っています。1日1行にしてください`);
    seen.add(ngDate);
    if (!TIME_BANDS[d?.timeBand]) throw new Error(`${label}の時間帯を選んでください`);
    if (!CERTAINTIES[d?.certainty]) throw new Error(`${label}の確からしさを選んでください`);
    let timeFrom = null;
    let timeTo = null;
    if (d.timeBand === 'range') {
      timeFrom = clock(d.timeFrom, `${label}の始まりの時刻`);
      timeTo = clock(d.timeTo, `${label}の終わりの時刻`);
      if (timeFrom >= timeTo) throw new Error(`${label}の終わりの時刻は始まりより後にしてください`);
    }
    return {date: ngDate, timeBand: d.timeBand, timeFrom, timeTo, certainty: d.certainty};
  }).sort((a, b) => (a.date < b.date ? -1 : 1));
  return {periodFrom, periodTo, receivedOn, channel: input.channel, note: text(input?.note, '備考', 500), days};
}

export const readWithdrawInput = (input) => ({reason: text(input?.reason, '取り下げの理由', 500)});

// いまの NG 日: 取り下げの行が指していない追加の行
export function activeNgDays(rows) {
  const withdrawn = new Set((rows || []).filter((r) => r.kind === 'withdraw').map((r) => Number(r.withdraws_id)));
  return (rows || []).filter((r) => r.kind === 'add' && !withdrawn.has(Number(r.id))).map(dayView);
}

const dayView = (r) => ({id: Number(r.id), castId: Number(r.cast_id), receiptId: r.receipt_id == null ? null : Number(r.receipt_id), date: r.ng_date,
  timeBand: r.time_band, timeBandLabel: TIME_BANDS[r.time_band] ?? null, timeFrom: r.time_from ?? null, timeTo: r.time_to ?? null,
  certainty: r.certainty, certaintyLabel: CERTAINTIES[r.certainty] ?? null});

// 受け取りごとに、入れた NG 日と、取り下げたかを並べる（新しい受け取りから）
export function receiptsView(receiptRows, dayRows) {
  const withdrawals = new Map((dayRows || []).filter((r) => r.kind === 'withdraw').map((r) => [Number(r.withdraws_id), r]));
  return (receiptRows || []).map((r) => ({
    id: Number(r.id), castId: Number(r.cast_id), periodFrom: r.period_from, periodTo: r.period_to, receivedOn: r.received_on,
    channel: r.channel, channelLabel: CHANNELS[r.channel], note: r.note ?? null, enteredAt: r.entered_at,
    days: (dayRows || []).filter((d) => d.kind === 'add' && Number(d.receipt_id) === Number(r.id)).map((d) => {
      const w = withdrawals.get(Number(d.id));
      return {...dayView(d), withdrawn: Boolean(w), withdrawnAt: w ? w.entered_at : null, withdrawReason: w ? w.reason ?? null : null};
    }).sort((a, b) => (a.date < b.date ? -1 : 1)),
  })).sort((a, b) => b.id - a.id);
}

// 組んだ撮影日と、いまの NG 日の重なり（FR-PROD-CAST-014。止めずに示す）。
// 撮影日に割り当てたシーンに、そのキャストを結んだ役が出ていれば重なり。今日より前の NG 日は数えない（FR-PROD-CAST-034）
// links: [{workId, characterKey, castId}]、schedule: [{work_id, day_id, shoot_date, scene_id, scene_no, character_key}]
export function ngOverlaps({ngDays, links, schedule, castNames = new Map(), today}) {
  const byCast = new Map();
  for (const day of ngDays || []) {
    if (today && day.date < today) continue;
    byCast.set(day.castId, [...(byCast.get(day.castId) || []), day]);
  }
  const out = new Map();
  for (const link of links || []) {
    for (const ng of byCast.get(link.castId) || []) {
      for (const row of schedule || []) {
        if (Number(row.work_id) !== link.workId || row.shoot_date !== ng.date || row.character_key !== link.characterKey) continue;
        const key = `${ng.id}\u0001${row.day_id}\u0001${link.characterKey}`;
        const item = out.get(key) || {ngDayId: ng.id, castId: ng.castId, castName: castNames.get(ng.castId) ?? null, workId: link.workId,
          characterKey: link.characterKey, dayId: Number(row.day_id), date: ng.date, timeBand: ng.timeBand, timeBandLabel: ng.timeBandLabel,
          timeFrom: ng.timeFrom, timeTo: ng.timeTo, certainty: ng.certainty, certaintyLabel: ng.certaintyLabel, sceneNos: []};
        if (!item.sceneNos.includes(row.scene_no)) item.sceneNos.push(row.scene_no);
        out.set(key, item);
      }
    }
  }
  // 確定の NG を先に、日付の順
  return [...out.values()].sort((a, b) => (a.certainty === b.certainty ? 0 : a.certainty === 'firm' ? -1 : 1) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.dayId - b.dayId);
}
