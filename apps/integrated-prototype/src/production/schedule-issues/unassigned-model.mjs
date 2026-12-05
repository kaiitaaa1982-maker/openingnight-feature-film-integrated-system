// 日程案の未割当を、撮影の重大な課題として並べる（純関数。表は読まない。FR-PROD-SCHED-025、D-031 の決定3）。
// 確定記録が指す日程案の控え（proposal_json）の unassigned に載ったシーンだけを課題にし、その理由を添える。
// 「まず登録」（日程はあとで決める。core #272）の控えは日程案ではないので課題にしない。撮影日に割り当てれば読み取りから外れる。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const REGISTER_ONLY_ALGORITHM = 'register-only-1';
// 未割当のシーンを撮影日へ足す受け口（POST /api/workflow/unassigned-scenes/assign）の本文で受け付ける欄（docs/rules/architecture.md「受け口の本文の知らない欄」）
export const ASSIGN_FIELDS = Object.freeze(['dayId', 'version', 'sceneIds']);

// 足す本文の知らない欄の誤り（無ければ空の配列）
export function assignInputErrors(input) {
  return unknownFieldErrors(input, ASSIGN_FIELDS);
}

const parse = (text) => { try { return JSON.parse(text || '{}'); } catch { return {}; } };

export function unassignedIssues(rows) {
  const out = [];
  for (const row of rows || []) {
    const proposal = parse(row.proposal_json);
    if (proposal.algorithmVersion === REGISTER_ONLY_ALGORITHM) continue;
    const hit = (Array.isArray(proposal.unassigned) ? proposal.unassigned : []).find((x) => x && String(x.sceneNo) === String(row.scene_no));
    if (!hit) continue;
    out.push({sceneId: Number(row.id), workId: Number(row.work_id), sceneNo: row.scene_no, location: row.location || null, reason: hit.reason || '理由の記録なし'});
  }
  return out;
}

// 香盤の行に付ける札（S# → 理由）
export function reasonsBySceneId(issues) {
  return new Map((issues || []).map((issue) => [issue.sceneId, issue.reason]));
}
