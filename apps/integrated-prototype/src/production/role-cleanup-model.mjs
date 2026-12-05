// 香盤の役の整理（FR-PROD-SCHED-129〜132）。役を「出演ごと削除」する・別の役へ「まとめる」を、画面で編集中の制作情報（graph）に当てる純関数。
// - 当てた結果は、いつもの保存（PUT /api/production/:workId。版の一致で古い版からの上書きは断られる）で人が保存する。
//   AI のトークンは行を減らす保存ができない（FR-CORE-DATA-067）ので、AI は整理の案（role-cleanup/1 の JSON）を作るだけで、当てて保存するのは人
// - 案の形: {language: 'role-cleanup/1', workId, actions: [{kind: 'delete', key} | {kind: 'merge', key, into}], note?}
//   delete: 役と、その役の出演・入り時間・衣装（ルックと着用）・切り替えの準備の印を消す
//   merge: 役の出演・入り時間・衣装・準備の印を into の役へ移してから、役を消す。移した先にすでにあるもの（同じシーンの出演・同じ撮影日の入り）は
//   移した先を残し、重ねない。衣装のルックは移す（ルックの識別子は作品の中で一意なので、役だけを付け替える）
// - 案の中で、同じ役を2回扱う・消す役をまとめる先にする・まとめる先が無い・自分へまとめる、は誤りにする（順番で結果が変わらないように）

export const ROLE_CLEANUP_LANGUAGE = 'role-cleanup/1';
export const ROLE_CLEANUP_MAX_ACTIONS = 500;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// 案（JSON の文字か、読んだ値）を読む。誤りは理由の文の配列で返す（投げない）
export function parseRoleCleanup(input, {characters = [], workId = null} = {}) {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      return {problems: ['JSON として読めません'], actions: []};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {problems: ['整理の案の形ではありません'], actions: []};
  const problems = [];
  if (value.language !== ROLE_CLEANUP_LANGUAGE) problems.push(`language は ${ROLE_CLEANUP_LANGUAGE} にしてください`);
  if (workId != null && value.workId != null && Number(value.workId) !== Number(workId)) problems.push(`別の作品（${value.workId}）の案です`);
  const raw = Array.isArray(value.actions) ? value.actions : null;
  if (!raw || raw.length === 0) problems.push('actions に1件以上の整理を書いてください');
  else if (raw.length > ROLE_CLEANUP_MAX_ACTIONS) problems.push(`actions は ${ROLE_CLEANUP_MAX_ACTIONS} 件までです`);
  const known = new Map(characters.map((c) => [c.key, c]));
  const actions = [];
  const seen = new Set();
  (raw || []).slice(0, ROLE_CLEANUP_MAX_ACTIONS).forEach((item, index) => {
    const at = `${index + 1}件目`;
    const kind = item && typeof item === 'object' ? item.kind : null;
    const key = text(item?.key);
    if (kind !== 'delete' && kind !== 'merge') { problems.push(`${at}: kind は delete か merge にしてください`); return; }
    if (!key) { problems.push(`${at}: key（役の識別子）がありません`); return; }
    if (!known.has(key)) { problems.push(`${at}: 役 ${key} はこの作品にありません`); return; }
    if (seen.has(key)) { problems.push(`${at}: 役 ${key} を2回扱っています`); return; }
    seen.add(key);
    if (kind === 'merge') {
      const into = text(item.into);
      if (!into) { problems.push(`${at}: into（まとめる先の役）がありません`); return; }
      if (into === key) { problems.push(`${at}: 役 ${key} を自分へはまとめられません`); return; }
      if (!known.has(into)) { problems.push(`${at}: まとめる先の役 ${into} はこの作品にありません`); return; }
      actions.push({kind, key, into});
    } else actions.push({kind, key});
  });
  // 消す・まとめる役を、まとめる先にはできない（先に消えるので、順番で結果が変わる）
  const leaving = new Set(actions.map((a) => a.key));
  for (const action of actions) {
    if (action.kind === 'merge' && leaving.has(action.into)) problems.push(`まとめる先の役 ${action.into} も整理の対象になっています`);
  }
  return {problems, actions: problems.length ? [] : actions, note: text(value.note) || null};
}

// 当てると何が動くかを、役ごとに数える（画面の確かめの表）
export function previewRoleCleanup(graph, actions) {
  const nameOf = new Map((graph.characters || []).map((c) => [c.key, c.name]));
  return actions.map((action) => {
    const appearances = (graph.appearances || []).filter((a) => a.character_key === action.key);
    const calls = (graph.calls || []).filter((c) => c.character_key === action.key);
    const looks = (graph.looks || []).filter((l) => l.character_key === action.key);
    const prepMarks = (graph.transitionMarks || []).filter((m) => (m.prep_keys || []).includes(action.key));
    let alreadyThere = 0;
    if (action.kind === 'merge') {
      const target = new Set((graph.appearances || []).filter((a) => a.character_key === action.into).map((a) => a.scene_id));
      alreadyThere = appearances.filter((a) => target.has(a.scene_id)).length;
    }
    return {...action, name: nameOf.get(action.key) ?? action.key, intoName: action.into ? nameOf.get(action.into) ?? action.into : null,
      appearances: appearances.length, alreadyThere, calls: calls.length, looks: looks.length, prepMarks: prepMarks.length};
  });
}

// graph（GET /api/production の写しを編集中のもの）に整理を当てた新しい graph を返す。元の graph は変えない
export function applyRoleCleanup(graph, actions) {
  const into = new Map(actions.filter((a) => a.kind === 'merge').map((a) => [a.key, a.into]));
  const gone = new Set(actions.map((a) => a.key));
  const target = (key) => (into.has(key) ? into.get(key) : gone.has(key) ? null : key);

  const appearances = [];
  const haveAppearance = new Set();
  // 先に残る役の出演を入れてから、移す出演を足す（移した先にすでにあるものを残す）
  const ordered = [...(graph.appearances || [])].sort((a, b) => Number(gone.has(a.character_key)) - Number(gone.has(b.character_key)));
  for (const row of ordered) {
    const key = target(row.character_key);
    if (!key) continue;
    const id = `${row.scene_id}\u0000${key}`;
    if (haveAppearance.has(id)) continue;
    haveAppearance.add(id);
    appearances.push({...row, character_key: key});
  }

  const calls = [];
  const haveCall = new Set();
  for (const row of [...(graph.calls || [])].sort((a, b) => Number(gone.has(a.character_key)) - Number(gone.has(b.character_key)))) {
    const key = target(row.character_key);
    if (!key) continue;
    const id = `${row.day_id}\u0000${key}`;
    if (haveCall.has(id)) continue;
    haveCall.add(id);
    calls.push({...row, character_key: key});
  }

  const looks = [];
  for (const row of graph.looks || []) {
    const key = target(row.character_key);
    if (key) looks.push({...row, character_key: key});
  }
  const keptLooks = new Map(looks.map((l) => [l.key, l.character_key]));
  const appearing = new Set(appearances.map((a) => `${a.scene_id}\u0000${a.character_key}`));
  const sceneLooks = (graph.sceneLooks || []).filter((row) => keptLooks.has(row.look_key) && appearing.has(`${row.scene_id}\u0000${keptLooks.get(row.look_key)}`));

  const transitionMarks = (graph.transitionMarks || []).map((mark) => {
    const keys = [];
    for (const key of mark.prep_keys || []) {
      const next = target(key);
      if (next && !keys.includes(next)) keys.push(next);
    }
    return {...mark, prep_keys: keys};
  }).filter((mark) => mark.continuous || mark.prep_keys.length);

  return {...graph, characters: (graph.characters || []).filter((c) => !gone.has(c.key)), appearances, calls, looks, sceneLooks, transitionMarks};
}
