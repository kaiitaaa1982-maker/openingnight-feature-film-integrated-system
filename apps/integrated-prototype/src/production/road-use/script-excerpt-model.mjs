// 道路使用の申請の一式の4「台本の抜粋」で、使うシーンの頁を台本の原本から決める純関数（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順4・問い3）。
// - 頁は台本の取込の読み取り（extraction.scenes[].source.page。1から）と、登録した確認済みの版（reviewScenes）のシーン番号の結び付きから決める
// - シーンの頁は、その柱がある頁から、次の柱がある頁まで（次の柱が同じ頁なら1頁）。最後のシーンは柱の頁だけ（終わりの頁が分からない）
// - 同じシーン番号が複数の台本にあれば、新しく確定した台本を使う（その台本で頁が分からなければ古い台本の頁で補わない）。頁が分からないシーンは抜かずに返す（人が確かめる所に出す）
import {cardsFromReview} from '../script-structuring/script-structuring-model.mjs';

export const EXCERPT_LIMITS = Object.freeze({pages: 40, bytes: 4 * 1024 * 1024});

const pageOf = (scene) => (Number.isSafeInteger(scene?.source?.page) && scene.source.page > 0 ? scene.source.page : null);

// 1つの台本の中のシーン番号 → 頁の並び（頁が分からなければ null）
export function scenePages(extraction, reviewScenes) {
  const scenes = extraction?.scenes || [];
  const out = new Map();
  for (const card of cardsFromReview(reviewScenes, extraction)) {
    const index = card.extractionIndex;
    const sceneNo = String(card.sceneNo ?? '').trim();
    if (!sceneNo || out.has(sceneNo)) continue;
    const start = Number.isSafeInteger(index) ? pageOf(scenes[index]) : null;
    if (start == null) { out.set(sceneNo, null); continue; }
    const next = scenes.slice(index + 1).map(pageOf).find((page) => page != null);
    const end = next != null && next > start ? next : start;
    // 1つのシーンが上限の頁より長いのは読み取りの誤りとみて、頁が分からないシーンにする（大きな並びを作らない）
    out.set(sceneNo, end - start + 1 > EXCERPT_LIMITS.pages ? null : Array.from({length: end - start + 1}, (_, i) => start + i));
  }
  return out;
}

// scripts は作品の登録済みの台本 [{id, fileName, byteLength, extraction, reviewScenes}]（確定の古い順）。limits.bytes は台本の原本の合計の上限（受け口が地図の絵の大きさを引いて渡す）。sceneNos は依頼の使うシーン。
// → {parts: [{artifactId, fileName, pages, scenes}], unpaged: 頁が分からないシーン, tooLarge: 原本が大きすぎて抜かない台本 [{fileName, scenes}], tooMany: 頁が多すぎて抜かない}
export function excerptPlan(scripts, sceneNos, limits = EXCERPT_LIMITS) {
  const maps = [...(scripts || [])].reverse().map((script) => ({script, pages: scenePages(script.extraction, script.reviewScenes)}));
  const parts = new Map(), unpaged = [];
  for (const raw of sceneNos || []) {
    const sceneNo = String(raw ?? '').trim();
    const hit = maps.find((m) => m.pages.has(sceneNo));
    if (!hit?.pages.get(sceneNo)) { unpaged.push(sceneNo); continue; }
    const part = parts.get(hit.script.id) ?? {artifactId: hit.script.id, fileName: hit.script.fileName, byteLength: Number(hit.script.byteLength || 0), pages: [], scenes: []};
    for (const page of hit.pages.get(sceneNo)) if (!part.pages.includes(page)) part.pages.push(page);
    part.scenes.push(sceneNo);
    parts.set(hit.script.id, part);
  }
  let bytes = 0;
  const kept = [], tooLarge = [];
  for (const part of parts.values()) {
    if (bytes + part.byteLength > limits.bytes) { tooLarge.push({fileName: part.fileName, scenes: part.scenes}); continue; }
    bytes += part.byteLength;
    kept.push({artifactId: part.artifactId, fileName: part.fileName, pages: [...part.pages].sort((a, b) => a - b), scenes: part.scenes});
  }
  const tooMany = kept.reduce((n, part) => n + part.pages.length, 0) > limits.pages;
  return {parts: tooMany ? [] : kept, unpaged, tooLarge, tooMany};
}

// 人が確かめる所に足す文（頁が分からないシーン・原本が大きい・頁が多い・抜けなかった頁）。skipped は書類の部品が返す [{page} か {unreadable: true}]。
// paper は窓口へ出す紙（略図）に描く文で、台本のファイル名を書かない（ファイル名は画面の応答だけ）
export function excerptChecks(plan, skipped = [], {paper = false} = {}) {
  const checks = [];
  if (plan.unpaged.length) checks.push(`台本の抜粋に入っていないシーン（${plan.unpaged.join('・')}）。台本の頁を手で付ける`);
  for (const large of plan.tooLarge) checks.push(`台本の原本が大きいので抜粋を作っていない（${paper ? '' : `${large.fileName}。`}${large.scenes.join('・')}）。頁を手で付ける`);
  if (plan.tooMany) checks.push(`台本の抜粋が${EXCERPT_LIMITS.pages}頁を超えるので作っていない。使うシーンの頁を手で付ける`);
  if (skipped.some((s) => s?.unreadable)) checks.push('台本の原本を読めなかった（鍵が掛かっているか、PDF でない）。頁を手で付ける');
  const missing = skipped.filter((s) => Number.isSafeInteger(s?.page)).map((s) => s.page);
  if (missing.length) checks.push(`台本の原本に無い頁があった（${missing.join('・')}）。抜粋の頁を確かめる`);
  return checks;
}
