// 登録したあとに残った印（補った値・読めない値）を、あとで確かめる決まり（純関数。表は読まない）。
// 値は変えず、いまの確認済みの版で「まだ確かめていない」印にだけ「確かめた」を足す。直したい値は制作の香盤で直す。
import {FIELD_KEYS, FIELD_LABELS, openMarks, setChecked, uncheckedMarks} from '../script-structuring/script-structuring-model.mjs';
import {uncheckedSummary} from './script-register-model.mjs';

const markKey = (sceneNo, field) => `${sceneNo}\u0000${field}`;

// 送られた「確かめた印」を読む。1〜500件、{sceneNo, field}。同じ印は1つにまとめる
export function readCheckedMarks(input) {
  if (!Array.isArray(input) || !input.length || input.length > 500) throw new Error('確かめた印を1〜500件送ってください');
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const sceneNo = typeof raw?.sceneNo === 'string' ? raw.sceneNo.trim() : '';
    const field = raw?.field;
    if (!sceneNo || !FIELD_KEYS.includes(field)) throw new Error('確かめた印は、シーン番号と項目（場所・昼夜など）で送ってください');
    const key = markKey(sceneNo, field);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({sceneNo, field});
  }
  return out;
}

// いまの版の scenes に、確かめた印を足した次の版を作る。いま開いている印でないもの（もう確かめた・印が無い・値を直した）は断る
export function applyCheckedMarks(scenes, extraction, checked) {
  const open = new Set(uncheckedMarks(extraction, scenes).map(({sceneNo, field}) => markKey(sceneNo, field)));
  const stray = checked.filter(({sceneNo, field}) => !open.has(markKey(sceneNo, field)));
  if (stray.length) {
    const head = stray.slice(0, 3).map(({sceneNo, field}) => `S#${sceneNo}の${FIELD_LABELS[field]}`).join('、');
    throw new Error(`確かめる印ではありません（もう確かめたか、印がありません）: ${head}${stray.length > 3 ? ` ほか${stray.length - 3}件` : ''}`);
  }
  const bySceneNo = new Map();
  for (const {sceneNo, field} of checked) bySceneNo.set(sceneNo, [...(bySceneNo.get(sceneNo) || []), field]);
  const next = scenes.map((scene) => (bySceneNo.get(scene.sceneNo) || []).reduce((card, field) => setChecked(card, field, true), scene));
  return {scenes: next, remaining: uncheckedMarks(extraction, next)};
}

// 保存できたときの文。残りがあれば数と場所を言う
export function marksMessage({checkedCount, remaining}) {
  const base = `印を${checkedCount}件確かめました`;
  return remaining.length ? `${base}。残りは${remaining.length}件です（${uncheckedSummary(remaining)}）` : `${base}。登録のときに残した印はすべて確かめました`;
}

// 登録済みの台本（readRegisteredScripts の行）から、残った印を1件ずつ並べる。香盤とホームが同じものを出す（FR-PROD-STRUCT-015）
export function remainingMarks(rows) {
  const out = [];
  for (const row of rows || []) {
    const extraction = JSON.parse(row.extraction_json || '{}');
    for (const mark of openMarks(JSON.parse(row.scenes_json || '[]'), extraction)) {
      out.push({artifactId: Number(row.id), workId: Number(row.work_id), fileName: row.file_name, sceneNo: mark.sceneNo, field: mark.key,
        label: FIELD_LABELS[mark.key], status: mark.status, reason: mark.reason});
    }
  }
  return out;
}

// 香盤の行に付ける札。S# ごとに残った印の項目名をまとめる（「場所・昼夜」）
export function marksBySceneNo(marks) {
  const out = new Map();
  for (const mark of marks || []) out.set(mark.sceneNo, [...(out.get(mark.sceneNo) || []), mark.label]);
  return new Map([...out].map(([sceneNo, labels]) => [sceneNo, labels.join('・')]));
}

// 台本ごとの件数（香盤の知らせで、原本ごとに開くボタンを出す）
export function marksByScript(marks) {
  const out = new Map();
  for (const mark of marks || []) {
    const row = out.get(mark.artifactId) || {artifactId: mark.artifactId, fileName: mark.fileName, count: 0};
    out.set(mark.artifactId, {...row, count: row.count + 1});
  }
  return [...out.values()];
}
