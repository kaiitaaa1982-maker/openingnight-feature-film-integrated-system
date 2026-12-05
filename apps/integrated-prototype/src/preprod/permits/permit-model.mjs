// 撮影の許可申請の計算と判定（純関数。移行 0060。決まりの正本は brain の wiki/10_manual/road-use-permit.md）。
// - 受け取りまでの日数「中N日」: 申請の翌日から N 日の窓口の開く日をはさみ、その次の窓口の開く日から受け取れる
// - 申請の最終日: 使う日の前の窓口の開く日に受け取れるように、そこから逆算する
// - 窓口の開く日: 土日と、引数で渡す休みの日（'YYYY-MM-DD' の並び）を除く。祝日の表はまだ無いので、渡さなければ土日だけを除く
// 「今日」は引数で受け取る。DB・時刻・環境変数を読まない。
import {revisionBlocker} from '../../source-documents/source-revision-model.mjs';

export const PERMIT_KINDS = Object.freeze({road: '道路', park: '公園', facility: '施設'});
export const PERMIT_STATES = Object.freeze({draft: '準備', submitted: '提出', permitted: '許可', returned: '差戻', withdrawn: '取下', done: '済み'});
export const PERMIT_DOCUMENT_ROLES = Object.freeze({application: '申請書', sketch: '略図', map: '地図', permit: '許可証', notice: '通知書', other: 'その他'});

const DAY_MS = 86400000;
const DATE = /^\d{4}-\d\d-\d\d$/;

// 'YYYY-MM-DD' を UTC の日の番号にする。形や暦が外れていれば null
export function dayNumber(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms).toISOString().slice(0, 10);
  return back === value ? ms / DAY_MS : null;
}
const fromDayNumber = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

export function isOpenDay(value, holidays = []) {
  const n = dayNumber(value);
  if (n == null) return false;
  const weekday = new Date(n * DAY_MS).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidays.includes(value);
}

// 窓口の開く日を step（+1 か -1）の向きに count 日進める。起点そのものは数えない
export function shiftOpenDays(value, count, step, holidays = []) {
  let n = dayNumber(value);
  if (n == null || !Number.isSafeInteger(count) || count < 0) return null;
  let left = count;
  while (left > 0) { n += step; if (isOpenDay(fromDayNumber(n), holidays)) left -= 1; }
  return fromDayNumber(n);
}

// 使う日（期間の始め）と中N日から、受け取りの最終日と申請の最終日を出す。N が未確定（null）なら両方 null
export function applyDeadline({useOn, leadBusinessDays, holidays = []}) {
  if (dayNumber(useOn) == null) throw new Error('使う日を確認してください');
  if (leadBusinessDays == null) return {pickupBy: null, applyBy: null};
  if (!Number.isSafeInteger(leadBusinessDays) || leadBusinessDays < 0) throw new Error('受け取りまでの日数を確認してください');
  const pickupBy = shiftOpenDays(useOn, 1, -1, holidays);
  const applyBy = shiftOpenDays(pickupBy, leadBusinessDays + 1, -1, holidays);
  return {pickupBy, applyBy};
}

// 申請した日から、受け取れる最初の日（受け取り予定日の既定）
export function pickupFrom({appliedOn, leadBusinessDays, holidays = []}) {
  if (dayNumber(appliedOn) == null || leadBusinessDays == null) return null;
  return shiftOpenDays(appliedOn, leadBusinessDays + 1, 1, holidays);
}

// 使う期間の日数（始めと終わりを含む）
export function spanDays(startsOn, endsOn) {
  const a = dayNumber(startsOn), b = dayNumber(endsOn);
  if (a == null || b == null || b < a) return null;
  return b - a + 1;
}

// 期間でまとめて申請できる上限の検査。上限が未確定（null）なら通す
export function checkSpan({startsOn, endsOn, maxSpanDays}) {
  const days = spanDays(startsOn, endsOn);
  if (days == null) return {ok: false, days: null, max: maxSpanDays ?? null, reason: 'range'};
  if (maxSpanDays == null || days <= maxSpanDays) return {ok: true, days, max: maxSpanDays ?? null};
  return {ok: false, days, max: maxSpanDays, reason: 'over'};
}

// 1行の印。差戻と、申請の最終日を過ぎた未提出（準備のまま）が赤（見た目の決まり §2）
export function rowAlert({state, applyBy}, today) {
  if (state === 'returned') return 'returned';
  if (state === 'draft' && applyBy && today && today > applyBy) return 'late';
  return null;
}

// 申請ごとの最新の版だけを残す
export function latestVersions(rows) {
  const map = new Map();
  for (const row of rows) { const prev = map.get(row.application_id); if (!prev || row.version_no > prev.version_no) map.set(row.application_id, row); }
  return map;
}

// 提出先ごとの最新の設定
export function latestOfficeSettings(rows) {
  const map = new Map();
  for (const row of rows) { const prev = map.get(row.office_id); if (!prev || row.version_no > prev.version_no) map.set(row.office_id, row); }
  return map;
}

// 一覧の1行を組み立てる。application は申請、version は最新の版、office は提出先と最新の設定
export function permitRow({application, version, office, work, documentCount = 0}, {today, holidays = []} = {}) {
  const lead = office?.lead_business_days ?? null;
  const {pickupBy, applyBy} = applyDeadline({useOn: version.starts_on, leadBusinessDays: lead, holidays});
  const span = checkSpan({startsOn: version.starts_on, endsOn: version.ends_on, maxSpanDays: office?.max_span_days ?? null});
  return {
    id: application.id, workId: application.work_id, workTitle: work?.title ?? null, kind: application.kind,
    versionNo: version.version_no, officeId: version.office_id, officeName: office?.name ?? null,
    leadBusinessDays: lead, maxSpanDays: office?.max_span_days ?? null,
    place: version.place, startsOn: version.starts_on, endsOn: version.ends_on, spanDays: span.days, spanOver: span.reason === 'over',
    appliedOn: version.applied_on, pickupOn: version.pickup_on, receivedOn: version.received_on,
    state: version.state, feeYen: version.fee_yen ?? null, note: version.note ?? null,
    documentCount, pickupBy, applyBy, alert: rowAlert({state: version.state, applyBy}, today),
  };
}

// 一覧の絞り込み（作品・種類・提出先・状態。null は絞らない）
export function filterRows(rows, {workId = null, kind = null, officeId = null, state = null} = {}) {
  return rows.filter((r) => (workId == null || r.workId === workId) && (kind == null || r.kind === kind)
    && (officeId == null || r.officeId === officeId) && (state == null || r.state === state));
}

// 詳細の「原本」の表の行（GET /api/permits/:id の documents）を、見る画面の並び（結び付けた順）にする。札は書類の種類。
// 作品の保管庫に置いた原本（受け口の印 in_vault か、placedIds）は、保管庫の受け口から読む（作品への権限で読める。制作担当と1作品だけのデモも開ける）。
// 保管庫に無い原本は、原本の置き場の受け口のまま（管理者・編集者だけ。ほかの役には 403 の理由が出る）
export function permitViewerItems(documents, {workId = null, placedIds = null} = {}) {
  const work = Number(workId);
  const placed = new Set([...(placedIds || [])].map(Number));
  return (documents || []).map((d) => {
    const id = Number(d.document_id);
    const inVault = d.in_vault === true || Number(d.in_vault) === 1 || placed.has(id);
    // external（置き場の原本か）と latestId（新しい版があれば最新の版の id。FR-CORE-DATA-071）は、直した版を置けるかと「新しい版があります」に使う
    const item = {id, fileName: d.file_name, byteLength: d.byte_length, mediaType: d.media_type ?? null, tag: PERMIT_DOCUMENT_ROLES[d.role] || null,
      external: d.storage === 'external', hasNewer: Boolean(d.has_newer) || d.latest_id != null, latestId: d.latest_id == null ? null : Number(d.latest_id)};
    if (!Number.isSafeInteger(work) || work <= 0 || !inVault) return item;
    const path = `/preprod/works/${work}/documents/${id}/content`;
    return {...item, contentPath: path, downloadHref: `/api${path}`};
  });
}

// 見る画面で、この書類に直した版を置けない理由（置けるなら null）。保管庫の受け口で読む書類は置かない（置き場の原本として開いてから置く）
export function permitRevisionBlocker(item, {canRevise = false} = {}) {
  if (item?.contentPath) return '作品の保管庫から開いた原本です。直した版は原本の置き場で開いて置いてください';
  return revisionBlocker({canRevise, superseded: Boolean(item?.hasNewer), external: Boolean(item?.external)});
}

// 作り直した申請書・略図（道路使用の「申請書を作る」が版ごとに足す）のうち、同じ書類の種類でいちばん新しく結んだもの以外の結び付きの id。
// 画面は「前の版」と出し、窓口へ古い書類を出さないようにする（結び付きは追加だけの表なので消さない）
export function supersededDocumentIds(documents) {
  const newest = new Map();
  for (const d of documents || []) if (d.role === 'application' || d.role === 'sketch') newest.set(d.role, Math.max(newest.get(d.role) ?? -Infinity, Number(d.id)));
  return new Set((documents || []).filter((d) => newest.has(d.role) && Number(d.id) !== newest.get(d.role)).map((d) => Number(d.id)));
}

// 許可申請の申請者（移行 20261204T0100。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。道路使用許可申請書の表紙の「住所・申請者・氏名」に入れる。
// 本文 {address, company, representative, tel, baseVersionNo} → {row, baseVersionNo}。空の欄は null（推し量って埋めない）。誤りは1文で投げる
export const APPLICANT_FIELDS = Object.freeze(['address', 'company', 'representative', 'tel', 'baseVersionNo']);
// 字数は申請書の表紙の枠（幅200pt・高さ16pt）に収まる長さ（全角で住所は60字まで収まるのを確かめた）
export const APPLICANT_LIMITS = Object.freeze({address: 60, company: 40, representative: 40, tel: 20});
const APPLICANT_LABELS = Object.freeze({address: '住所', company: '会社名', representative: '代表者', tel: '電話'});
const APPLICANT_CONTROL = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/;
export function normalizeApplicant(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw Error('申請者を確認してください');
  const unknown = Object.keys(input).filter((key) => !APPLICANT_FIELDS.includes(key));
  if (unknown.length) { const error = Error(`受け付ける欄は ${APPLICANT_FIELDS.join('・')} です（${unknown.join('・')}）`); error.unknownFields = unknown; throw error; }
  const row = {};
  for (const [key, max] of Object.entries(APPLICANT_LIMITS)) {
    const value = input[key];
    if (value != null && typeof value !== 'string') throw Error(`申請者の${APPLICANT_LABELS[key]}を確認してください`);
    const text = (value || '').trim();
    if (text.length > max) throw Error(`申請者の${APPLICANT_LABELS[key]}は${max}字までです`);
    if (APPLICANT_CONTROL.test(text)) throw Error(`申請者の${APPLICANT_LABELS[key]}に読めない文字があります（改行は使えません）`);
    row[key] = text || null;
  }
  if (row.tel && !/^[0-9０-９+()（）\-－ー‐ ]+$/.test(row.tel)) throw Error('申請者の電話は数字と - だけで入れてください');
  if (!Object.values(row).some(Boolean)) throw Error('申請者を入れてください');
  const base = input.baseVersionNo ?? 0;
  if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0) throw Error('読んだ版を確認してください');
  return {row, baseVersionNo: base};
}
// 申請者の版の行 → 画面と書類の形（無ければ空の形。版0）
export const applicantView = (row) => ({versionNo: Number(row?.version_no ?? 0), address: row?.address ?? null, company: row?.company ?? null,
  representative: row?.representative ?? null, tel: row?.tel ?? null});
// 表紙の申請者の欄が埋まっているか（住所・会社名・代表者がそろう）
export const applicantMissing = (applicant) => !applicant?.address || !applicant?.company || !applicant?.representative;
