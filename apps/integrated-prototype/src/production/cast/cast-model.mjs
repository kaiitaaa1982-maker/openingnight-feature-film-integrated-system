// キャスト一覧の決まり（純関数。表は読まない）。要件 docs/requirements/production/cast-list.md の
// FR-PROD-CAST-001〜009・029・039〜043（健康に関わる項目と NG 日は入れない。会社ルートの plans/2026-11-11-cast-list.md の PR-B）。
// 入力の読み取り、いまの結び付き（外しの無い結び付きの行）、連絡先を見て直せるか、応答の形を決める。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

// 連絡先・事務所・マネージャー・好きな食べ物・タバコを見て直せる役目（FR-PROD-CAST-029）
export const CONTACT_ROLE_CODES = Object.freeze(['production_dept', 'assistant_director']);
// 連絡先の側の項目。見られない人の応答からは外す（名前・読み・CM の競合案件・結んだ役は外さない）
export const CONTACT_FIELDS = Object.freeze(['phone', 'email', 'agencyPartnerId', 'agencyName', 'favoriteFood', 'smokes', 'canSmokeOnScreen', 'notes', 'managers']);

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

function text(raw, label, max, {required = false} = {}) {
  if (raw == null || String(raw).trim() === '') {
    if (required) throw new Error(`${label}を入れてください`);
    return null;
  }
  const value = String(raw).trim();
  if (value.length > max) throw new Error(`${label}は${max}文字までにしてください`);
  return value;
}

function email(raw, label) {
  const value = text(raw, label, 254);
  if (value !== null && !/^[^\s@]+@[^\s@]+$/.test(value)) throw new Error(`${label}の形を確かめてください`);
  return value;
}

function yesNo(raw, label) {
  if (raw == null || raw === '') return null;
  if (raw === true || raw === 1 || raw === '1') return 1;
  if (raw === false || raw === 0 || raw === '0') return 0;
  throw new Error(`${label}は「はい」「いいえ」「未確認」から選んでください`);
}

// 暦の日付（YYYY-MM-DD）。2月30日のような無い日も断る
function date(raw, label) {
  const value = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label}を YYYY-MM-DD で入れてください`);
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) throw new Error(`${label}が暦にありません`);
  return value;
}

function list(raw, label, max) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error(`${label}の形を確かめてください`);
  if (raw.length > max) throw new Error(`${label}は${max}件までにしてください`);
  return raw;
}

// 本文の知らない欄（docs/rules/architecture.md「受け口の本文の知らない欄」）。黙って捨てずに 400 で返す
const CAST_INPUT_FIELDS = Object.freeze(['name', 'nameKana', 'phone', 'email', 'agencyPartnerId', 'favoriteFood', 'smokes', 'canSmokeOnScreen', 'notes', 'managers', 'cmConflicts']);
const listUnknown = (raw, allowed, field) => (Array.isArray(raw) ? raw.flatMap((row) => unknownFieldErrors(row, allowed, {field})) : []);

// キャストを作る（mode create: 結ぶ役 link を受ける）・直す（mode update: 版の番号 version を受ける）本文の、知らない欄の誤り
export function castInputErrors(input, mode) {
  const extra = mode === 'update' ? ['version'] : ['link'];
  return [
    ...unknownFieldErrors(input, [...CAST_INPUT_FIELDS, ...extra]),
    ...listUnknown(input?.managers, ['name', 'phone', 'email'], 'managers'),
    ...listUnknown(input?.cmConflicts, ['industry', 'company', 'startsOn', 'endsOn', 'note'], 'cmConflicts'),
    ...(mode === 'update' ? [] : unknownFieldErrors(input?.link, ['workId', 'characterKey'], {field: 'link'})),
  ];
}

// 役にキャストを結ぶ本文 {castId, characterKey}・外す本文 {} の、知らない欄の誤り
export const linkInputErrors = (input) => unknownFieldErrors(input, ['castId', 'characterKey']);
export const unlinkInputErrors = (input) => unknownFieldErrors(input, []);

// キャストの入力 {name, nameKana?, phone?, email?, agencyPartnerId?, favoriteFood?, smokes?, canSmokeOnScreen?, notes?, managers?, cmConflicts?}
export function readCastInput(input) {
  const managers = list(input?.managers, 'マネージャー', 20).map((m, index) => ({
    sortNo: index + 1,
    name: text(m?.name, `マネージャー${index + 1}の名前`, 120, {required: true}),
    phone: text(m?.phone, `マネージャー${index + 1}の電話`, 40),
    email: email(m?.email, `マネージャー${index + 1}のメール`),
  }));
  const cmConflicts = list(input?.cmConflicts, 'CM の競合案件', 50).map((cm, index) => {
    const label = `CM の競合案件${index + 1}`;
    const startsOn = date(cm?.startsOn, `${label}の開始日`);
    const endsOn = date(cm?.endsOn, `${label}の終了日`);
    if (startsOn > endsOn) throw new Error(`${label}の終了日は開始日より後にしてください`);
    return {sortNo: index + 1, industry: text(cm?.industry, `${label}の業種`, 60, {required: true}),
      company: text(cm?.company, `${label}の社名`, 120, {required: true}), startsOn, endsOn, note: text(cm?.note, `${label}の備考`, 500)};
  });
  const agency = input?.agencyPartnerId == null || input.agencyPartnerId === '' ? null : positiveId(input.agencyPartnerId);
  if (input?.agencyPartnerId != null && input.agencyPartnerId !== '' && agency === null) throw new Error('事務所は取引先から選んでください');
  return {
    name: text(input?.name, '名前', 120, {required: true}),
    nameKana: text(input?.nameKana, '読み', 120),
    phone: text(input?.phone, '電話', 40),
    email: email(input?.email, 'メール'),
    agencyPartnerId: agency,
    favoriteFood: text(input?.favoriteFood, '好きな食べ物', 500),
    smokes: yesNo(input?.smokes, 'タバコを吸うか'),
    canSmokeOnScreen: yesNo(input?.canSmokeOnScreen, '劇中で吸えるか'),
    notes: text(input?.notes, '備考', 2000),
    managers,
    cmConflicts,
  };
}

// 直した項目の名前（監査の記録に残すのは名前だけ。値は残さない。FR-PROD-CAST-024）
export function changedFields(before, after) {
  const keys = ['name', 'nameKana', 'phone', 'email', 'agencyPartnerId', 'favoriteFood', 'smokes', 'canSmokeOnScreen', 'notes'];
  const changed = keys.filter((key) => (before?.[key] ?? null) !== (after?.[key] ?? null));
  const pack = (rows, fields) => JSON.stringify((rows || []).map((row) => fields.map((f) => row[f] ?? null)));
  if (pack(before?.managers, ['name', 'phone', 'email']) !== pack(after?.managers, ['name', 'phone', 'email'])) changed.push('managers');
  if (pack(before?.cmConflicts, ['industry', 'company', 'startsOn', 'endsOn', 'note']) !== pack(after?.cmConflicts, ['industry', 'company', 'startsOn', 'endsOn', 'note'])) changed.push('cmConflicts');
  return changed;
}

// いまの結び付き: 外しの行が指していない結び付きの行
export function activeLinks(rows) {
  const ended = new Set((rows || []).filter((row) => row.kind === 'unlink').map((row) => Number(row.ends_link_id)));
  return (rows || []).filter((row) => row.kind === 'link' && !ended.has(Number(row.id)))
    .map((row) => ({id: Number(row.id), workId: Number(row.work_id), characterKey: row.character_key, castId: Number(row.cast_id)}));
}

// 連絡先を見て直せるか（FR-PROD-CAST-029。計画の決めること #4・#5）: 管理者は見られる。
// ほかの人は、そのキャストを結んだ作品のどれかで制作部か助監督の役目を持つとき。どの作品にも結んでいないキャストは管理者だけ
export function canSeeContacts({role, castWorkIds, contactWorkIds}) {
  if (role === 'admin') return true;
  const mine = new Set(contactWorkIds || []);
  return (castWorkIds || []).some((workId) => mine.has(workId));
}

// キャストが見えるか: 管理者はすべて。ほかの人は、見てよい作品の役に結んだキャストだけ
export function canSeeCast({role, castWorkIds, visibleWorkIds}) {
  if (role === 'admin') return true;
  const visible = new Set(visibleWorkIds || []);
  return (castWorkIds || []).some((workId) => visible.has(workId));
}

// 応答の1件。連絡先を見られない人には、連絡先の側の項目を返さない（値を出さない。contactsHidden で示す）
export function castView(row, {managers = [], cmConflicts = [], roles = [], agencyName = null, showContacts}) {
  const view = {
    id: Number(row.id), name: row.name, nameKana: row.name_kana ?? null, version: Number(row.version),
    phone: row.phone ?? null, email: row.email ?? null, agencyPartnerId: row.agency_partner_id == null ? null : Number(row.agency_partner_id), agencyName,
    favoriteFood: row.favorite_food ?? null, smokes: row.smokes == null ? null : Number(row.smokes) === 1,
    canSmokeOnScreen: row.can_smoke_on_screen == null ? null : Number(row.can_smoke_on_screen) === 1, notes: row.notes ?? null,
    managers: managers.map((m) => ({name: m.name, phone: m.phone ?? null, email: m.email ?? null})),
    cmConflicts: cmConflicts.map((cm) => ({industry: cm.industry, company: cm.company, startsOn: cm.starts_on, endsOn: cm.ends_on, note: cm.note ?? null})),
    roles,
    contactsHidden: !showContacts,
    canEdit: Boolean(showContacts),
  };
  if (!showContacts) for (const field of CONTACT_FIELDS) delete view[field];
  return view;
}

// 役の行の俳優名（文字）を、結び付きから導いた表示に直す（FR-PROD-CAST-006・009）。
// 結んであればキャストの名前、結んでいない俳優名は「未照合」として示し、名前の一致から推測して結ばない
export function characterCast(character, linkByKey) {
  const link = linkByKey.get(character.key);
  if (link) return {castId: link.castId, castName: link.castName, castStatus: 'linked'};
  if (character.actor_name) return {castId: null, castName: null, castStatus: 'unmatched'};
  return {castId: null, castName: null, castStatus: 'none'};
}
