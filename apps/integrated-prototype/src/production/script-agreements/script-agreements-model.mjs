// 台本の確認版への合意の決まり（純関数。表は読まない）。要件 schedule-commit.md の FR-PROD-SCHED-065・066。
// 確認版ごとに、監督・助監督・脚本家の3つの役目それぞれで合意がそろったかと、役目を持つ人がいない（合意できない）役目を導く。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const AGREEMENT_ROLES = Object.freeze([
  Object.freeze({code: 'director', label: '監督'}),
  Object.freeze({code: 'assistant_director', label: '助監督'}),
  Object.freeze({code: 'writer', label: '脚本家'}),
]);
const LABEL = Object.fromEntries(AGREEMENT_ROLES.map((r) => [r.code, r.label]));

// 入力 {roleCode}。3つの役目のどれか。知らない欄は何も書かずに誤りにする
export function normalizeAgreementInput(input) {
  const unknown = unknownFieldErrors(input, ['roleCode']);
  if (unknown.length) throw new Error(`${unknown.map((e) => e.field).join('・')}: ${unknown[0].message}`);
  if (!LABEL[input?.roleCode]) throw new Error('合意する役目を、監督・助監督・脚本家から選んでください');
  return {roleCode: input.roleCode};
}

// 原本ごとの最新の確認版だけを残す（新しい確認版は前の版の合意を引き継がない。FR-PROD-SCHED-066）
export function latestReviews(reviews) {
  const latest = new Map();
  for (const r of reviews || []) {
    const prev = latest.get(Number(r.artifact_id));
    if (!prev || Number(r.id) > Number(prev.id)) latest.set(Number(r.artifact_id), r);
  }
  return [...latest.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

// 確認版1つの合意の状況。roles はいまの役目（work-roles-model の activeRoles の形）、agreements はその版の合意の行
export function agreementStatus({review, roles, agreements, userId}) {
  const rows = (agreements || []).filter((a) => Number(a.review_id) === Number(review.id));
  const byRole = AGREEMENT_ROLES.map(({code, label}) => {
    const holders = (roles || []).filter((r) => r.roleCode === code);
    const agreed = rows.filter((a) => a.role_code === code);
    return {
      roleCode: code, roleLabel: label,
      holders: holders.map((h) => ({userId: h.userId, userName: h.userName})),
      agreedBy: agreed.map((a) => ({userId: Number(a.user_id), userName: a.display_name ?? null, agreedAt: a.agreed_at})),
      agreed: agreed.length > 0,
      // 呼んだ人がこの役目を持っていて、まだ押していなければ押せる
      canAgree: holders.some((h) => h.userId === Number(userId)) && !agreed.some((a) => Number(a.user_id) === Number(userId)),
    };
  });
  const missingRoles = byRole.filter((r) => r.holders.length === 0).map((r) => r.roleLabel);
  const waitingRoles = byRole.filter((r) => !r.agreed).map((r) => r.roleLabel);
  return {
    reviewId: Number(review.id), artifactId: Number(review.artifact_id), fileName: review.file_name ?? null, versionNo: Number(review.version_no),
    reviewedAt: review.reviewed_at, roles: byRole, complete: waitingRoles.length === 0, waitingRoles, missingRoles,
  };
}
