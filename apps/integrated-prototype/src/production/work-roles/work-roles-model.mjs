// 作品ごとの役目の決まり（純関数。表は読まない）。要件 schedule-commit.md の FR-PROD-SCHED-062・063。
// 役目の語彙と表示名、席次、付与の入力の読み取り、いまの役目（終了の無い付与の行）を導く。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const ROLE_CODES = Object.freeze([
  ['director', '監督'], ['assistant_director', '助監督'], ['writer', '脚本家'], ['producer', 'プロデューサー'],
  ['line_producer', '制作プロデューサー'], ['production_dept', '制作部'], ['art', '美術'], ['costume', '衣装'],
  ['script_supervisor', 'スクリプター'], ['catering', '食事の担当'], ['health_viewer', '健康情報の閲覧'],
].map(([code, label]) => Object.freeze({code, label})));
export const ROLE_LABELS = Object.freeze(Object.fromEntries(ROLE_CODES.map((role) => [role.code, role.label])));
export const SEAT_LABELS = Object.freeze({chief: 'チーフ', second: 'セカンド', third: 'サード'});

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const reasonOf = (raw) => {
  if (raw == null || String(raw).trim() === '') return null;
  const text = String(raw).trim();
  if (text.length > 500) throw new Error('理由は500文字までにしてください');
  return text;
};

// 付与の入力 {userId, roleCode, seat?, reason?}
const rejectUnknown = (input, allowed) => {
  const unknown = unknownFieldErrors(input, allowed);
  if (unknown.length) throw new Error(`${unknown.map((e) => e.field).join('・')}: ${unknown[0].message}`);
};

export function normalizeGrantInput(input) {
  rejectUnknown(input, ['userId', 'roleCode', 'seat', 'reason']);
  const userId = positiveId(input?.userId);
  if (!userId) throw new Error('役目を付ける人を選んでください');
  const roleCode = input?.roleCode;
  if (!ROLE_LABELS[roleCode]) throw new Error('役目を語彙から選んでください');
  const seat = input?.seat == null || input.seat === '' ? null : input.seat;
  if (seat !== null && !SEAT_LABELS[seat]) throw new Error('助監督の席次はチーフ・セカンド・サードから選んでください');
  if (seat !== null && roleCode !== 'assistant_director') throw new Error('席次は助監督にだけ付けられます');
  return {userId, roleCode, seat, reason: reasonOf(input?.reason)};
}

export function normalizeEndInput(input) {
  rejectUnknown(input, ['reason']);
  return {reason: reasonOf(input?.reason)};
}

// いまの役目: 終了の行が指していない付与の行。役目の語彙の順、同じ役目の中は席次・付けた順
export function activeRoles(rows) {
  const ended = new Set((rows || []).filter((row) => row.kind === 'end').map((row) => Number(row.ends_grant_id)));
  const order = new Map(ROLE_CODES.map((role, index) => [role.code, index]));
  const seatOrder = {chief: 0, second: 1, third: 2};
  return (rows || []).filter((row) => row.kind === 'grant' && !ended.has(Number(row.id)))
    .map((row) => ({id: Number(row.id), userId: Number(row.user_id), userName: row.display_name || null, roleCode: row.role_code,
      roleLabel: ROLE_LABELS[row.role_code], seat: row.seat || null, seatLabel: row.seat ? SEAT_LABELS[row.seat] : null, reason: row.reason || null,
      grantedAt: row.granted_at}))
    .sort((a, b) => order.get(a.roleCode) - order.get(b.roleCode) || (seatOrder[a.seat] ?? 9) - (seatOrder[b.seat] ?? 9) || a.id - b.id);
}

// その人がその作品で、どれかの役目を持つか（キャストの連絡先・NG 日の権限が読む。FR-PROD-CAST-029・030）
export function holdsRole(active, userId, codes) {
  return (active || []).some((role) => role.userId === Number(userId) && codes.includes(role.roleCode));
}
