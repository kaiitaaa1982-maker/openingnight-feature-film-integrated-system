// 稿どうしの差分と、S# の結び（純関数。表は読まない）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-020〜022。
// 同じ場面かどうかは「系譜」で決める: 最初の稿の場面はそれぞれ新しい系譜。次の稿の場面は、人が前の稿の S# に結んでいればその場面の系譜を受け継ぎ
// （結びの無い場面は S# が同じ前の稿の場面の系譜を受け継ぎ）、人が「新しい場面」と決めた場面は新しい系譜になる。結びは追記だけで、同じ場面への最新の行が有効。

// 場面の比べる欄（応答の field 名 → 表示名）
export const DIFF_FIELDS = Object.freeze({location: '場所', dayNight: '昼夜', cast: '出演', pageEighths: '頁', estimatedMinutes: '尺', synopsis: 'あらすじ'});

// 結びの行（id の大きい行が新しい）から、稿×S# ごとの有効な結びを選ぶ
export function effectiveMatches(rows) {
  const out = new Map();
  for (const row of [...(rows || [])].sort((a, b) => Number(a.id) - Number(b.id))) {
    out.set(`${Number(row.revision_id ?? row.revisionId)}\u0001${row.scene_no ?? row.sceneNo}`, {
      kind: row.kind, prevRevisionId: row.prev_revision_id ?? row.prevRevisionId ?? null, prevSceneNo: row.prev_scene_no ?? row.prevSceneNo ?? null});
  }
  return out;
}

// revisions: 稿の番号の昇順 [{id, revisionNo, scenes: [{sceneNo, ord, ...}]}]。返す: 稿の id → (S# → 系譜) と、重なって結ばれた場面
export function lineageMap(revisions, matches) {
  const effective = matches instanceof Map ? matches : effectiveMatches(matches);
  const byRevision = new Map();
  const conflicts = [];
  let previous = null;
  for (const revision of revisions) {
    const lineages = new Map();
    const fresh = (scene) => `r${revision.revisionNo}:${scene.sceneNo}`;
    if (!previous) {
      for (const scene of revision.scenes) lineages.set(scene.sceneNo, fresh(scene));
    } else {
      const prevLineage = byRevision.get(previous.id);
      const prevScenes = new Set(previous.scenes.map((s) => s.sceneNo));
      const claimed = new Set();
      const pending = [];
      // 人が結んだ場面を先に決める。同じ前の場面を2つの場面が結んでいたら、登場順の先の場面だけが受け継ぐ
      for (const scene of revision.scenes) {
        const match = effective.get(`${revision.id}\u0001${scene.sceneNo}`);
        if (match?.kind === 'new') { lineages.set(scene.sceneNo, fresh(scene)); continue; }
        if (match?.kind === 'same' && match.prevRevisionId === previous.id && prevScenes.has(match.prevSceneNo)) {
          if (claimed.has(match.prevSceneNo)) { conflicts.push({revisionId: revision.id, sceneNo: scene.sceneNo, prevSceneNo: match.prevSceneNo}); lineages.set(scene.sceneNo, fresh(scene)); continue; }
          claimed.add(match.prevSceneNo);
          lineages.set(scene.sceneNo, prevLineage.get(match.prevSceneNo));
          continue;
        }
        pending.push(scene);
      }
      // 結びの無い場面は、S# が同じで、まだ結ばれていない前の場面を受け継ぐ
      for (const scene of pending) {
        if (prevScenes.has(scene.sceneNo) && !claimed.has(scene.sceneNo)) { claimed.add(scene.sceneNo); lineages.set(scene.sceneNo, prevLineage.get(scene.sceneNo)); }
        else lineages.set(scene.sceneNo, fresh(scene));
      }
    }
    byRevision.set(revision.id, lineages);
    previous = revision;
  }
  return {byRevision, conflicts};
}

// 結びを1つ足したとき、ほかの場面が受け継いでいた前の場面を奪われて新しい場面に変わる（または結びが重なる）なら、その S# を返す。
// 受け口は、空でなければ断る（先にそちらの場面を結び直すか新しい場面と決めてから、結ぶ）。revisions は結ぶ稿までを渡す
export function matchDisplaces({revisions, matches, next}) {
  const target = revisions.at(-1);
  const inherited = (map, sceneNo) => !String(map.get(sceneNo)).startsWith(`r${target.revisionNo}:`);
  const before = lineageMap(revisions, matches);
  const after = lineageMap(revisions, [...matches, next]);
  const displaced = target.scenes.filter((scene) => scene.sceneNo !== next.scene_no
    && inherited(before.byRevision.get(target.id), scene.sceneNo) && !inherited(after.byRevision.get(target.id), scene.sceneNo)).map((scene) => scene.sceneNo);
  const conflicts = after.conflicts.length > before.conflicts.length ? after.conflicts.map((c) => c.sceneNo).filter((no) => !before.conflicts.some((x) => x.sceneNo === no)) : [];
  return [...new Set([...displaced, ...conflicts])];
}

const same = (a, b) => (a ?? null) === (b ?? null);

// 2つの場面の違う欄（出演は役の増減の名前も返す）
function changesBetween(before, after) {
  const changes = [];
  for (const field of ['location', 'dayNight', 'pageEighths', 'estimatedMinutes', 'synopsis']) {
    if (!same(before[field], after[field])) changes.push({field, label: DIFF_FIELDS[field], from: before[field] ?? null, to: after[field] ?? null});
  }
  const added = after.cast.filter((name) => !before.cast.includes(name));
  const removed = before.cast.filter((name) => !after.cast.includes(name));
  if (added.length || removed.length) changes.push({field: 'cast', label: DIFF_FIELDS.cast, from: before.cast, to: after.cast, castAdded: added, castRemoved: removed});
  return changes;
}

// from と to は稿の id（from が前）。revisions は稿の番号の昇順で、to までを渡す（間の稿の結びも辿る）
export function diffRevisions({revisions, matches, fromId, toId}) {
  const upto = [];
  for (const revision of revisions) { upto.push(revision); if (revision.id === toId) break; }
  const fromRev = upto.find((r) => r.id === fromId);
  const toRev = upto.find((r) => r.id === toId);
  if (!fromRev || !toRev || fromRev.revisionNo >= toRev.revisionNo) throw new Error('比べる稿は、前の稿と後の稿の順で指定してください');
  const effective = effectiveMatches(matches);
  const {byRevision, conflicts} = lineageMap(upto, effective);
  const fromLineage = byRevision.get(fromRev.id);
  const toLineage = byRevision.get(toRev.id);
  const fromByLineage = new Map(fromRev.scenes.map((s) => [fromLineage.get(s.sceneNo), s]));
  const toByLineage = new Map(toRev.scenes.map((s) => [toLineage.get(s.sceneNo), s]));
  const adjacent = upto[upto.indexOf(toRev) - 1]?.id === fromRev.id;
  const added = [];
  const changed = [];
  let unchanged = 0;
  for (const scene of toRev.scenes) {
    const before = fromByLineage.get(toLineage.get(scene.sceneNo));
    if (!before) { added.push({sceneNo: scene.sceneNo, dayNight: scene.dayNight, location: scene.location, estimatedMinutes: scene.estimatedMinutes, cast: scene.cast}); continue; }
    const changes = changesBetween(before, scene);
    const renumbered = before.sceneNo !== scene.sceneNo;
    // S# が同じ（人の結びが無い）のに場所もあらすじも違う場面は、別の場面かもしれない
    const matched = adjacent && effective.has(`${toRev.id}\u0001${scene.sceneNo}`);
    const suspected = !renumbered && !matched && before.location != null && scene.location != null && before.location !== scene.location
      && before.synopsis != null && scene.synopsis != null && before.synopsis !== scene.synopsis;
    if (!changes.length && !renumbered) { unchanged += 1; continue; }
    changed.push({sceneNo: scene.sceneNo, fromSceneNo: before.sceneNo, renumbered, suspected, changes});
  }
  const removed = fromRev.scenes.filter((s) => !toByLineage.has(fromLineage.get(s.sceneNo)))
    .map((s) => ({sceneNo: s.sceneNo, dayNight: s.dayNight, location: s.location, estimatedMinutes: s.estimatedMinutes, cast: s.cast}));
  // 結びの候補: 別の場面の疑いの場面と、足された場面（今の稿の側）／消えた場面（前の稿の側）
  const suspectedNos = changed.filter((c) => c.suspected).map((c) => c.sceneNo);
  return {
    fromRevisionId: fromRev.id, toRevisionId: toRev.id, adjacent,
    added, removed, changed, unchanged, conflicts: conflicts.filter((c) => upto.some((r) => r.id === c.revisionId)),
    candidates: {to: [...suspectedNos, ...added.map((s) => s.sceneNo)], from: [...suspectedNos, ...removed.map((s) => s.sceneNo)]},
  };
}
