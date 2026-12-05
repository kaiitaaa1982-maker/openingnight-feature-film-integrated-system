// 稿・小道具・日々スケ・予算書の材料を読み、ロケ香盤と予算の見通しを組み立てる（受け口が呼ぶ順番だけを持つ。業務の判断は *-model.mjs）。
// 見通しは保存せず、読むたびに材料から計算し直す。進言を固定するときも、同じ関数で受け口が計算し直した結果を使う（送られた数は信じない）。
import {readBudgetLines} from '../../planning/budget/budget-store.mjs';
import {activeLinks} from '../cast/cast-model.mjs';
import {activeNgDays} from '../cast/cast-ng-model.mjs';
import {readCastRows, readLinkRows} from '../cast/cast-store.mjs';
import {readNgDayRows} from '../cast/cast-ng-store.mjs';
import {computeDrivers} from './drivers-model.mjs';
import {diffRevisions} from './revision-diff-model.mjs';
import {buildOutlook, driverChanges, driverEffects, effectiveMarks, effectiveSettings} from './outlook-model.mjs';
import {readAssignedDates, readCharacterRows, readMarkRows, readMatchRows, readPropRows, readRevisionRows, readRoleRows, readSceneRows, readSettingRows} from './line-producer-store.mjs';
import {scenesFromRows} from './revision-model.mjs';
import {estimateShootingDays} from './schedule-estimate-model.mjs';
import {buildSheet, linkProps} from './sheet-model.mjs';

// 作品の全稿を、番号の昇順で {id, revisionNo, label, receivedOn, scenes} にして返す
export async function loadRevisions(db, orgId, workId) {
  const [revisionRows, sceneRows, roleRows] = await Promise.all([readRevisionRows(db, orgId, workId), readSceneRows(db, orgId, workId), readRoleRows(db, orgId, workId)]);
  return revisionRows.map((row) => ({
    id: Number(row.id), revisionNo: Number(row.revision_no), label: row.label, receivedOn: row.received_on ?? null, createdAt: row.created_at,
    scenes: scenesFromRows(sceneRows.filter((s) => Number(s.revision_id) === Number(row.id)), roleRows.filter((r) => Number(r.revision_id) === Number(row.id))),
  }));
}

export const propsOf = async (db, orgId, workId) => (await readPropRows(db, orgId, workId)).map((r) => ({
  id: Number(r.id), name: r.name, kind: r.kind, state: r.state, quantity: r.quantity ?? null, sceneLabel: r.scene_label ?? null}));

// 稿1つの駆動量（小道具と、1日の撮影分から出す撮影日の案を含む）
export function driversFor(revision, props, dayMinutes) {
  const estimate = estimateShootingDays({scenes: revision.scenes, dayMinutes});
  return {estimate, drivers: computeDrivers({scenes: revision.scenes, props: linkProps(props, revision.scenes), estimate})};
}

const lineOf = (row) => ({categoryCode: row.category_code, lineNo: Number(row.line_no), name: row.name, unitPriceYen: row.unit_price_yen == null ? null : Number(row.unit_price_yen),
  qtyMilli: row.qty_milli == null ? null : Number(row.qty_milli), unit: row.unit ?? null, amountExTaxYen: Number(row.amount_ex_tax_yen)});

// ロケ香盤の1枚。dayMinutes は画面から渡す前提（未入力なら撮影日の案を出さない）
export async function buildRevisionSheet({db, orgId, workId, revision, dayMinutes, today}) {
  const [props, dateRows, characters, linkRows, castRows, ngRows] = await Promise.all([
    propsOf(db, orgId, workId), readAssignedDates(db, orgId, workId), readCharacterRows(db, orgId, workId), readLinkRows(db, orgId), readCastRows(db, orgId), readNgDayRows(db, orgId)]);
  const links = activeLinks(linkRows).filter((l) => l.workId === workId);
  const castNames = new Map(castRows.map((r) => [Number(r.id), r.name]));
  const keyOfRole = new Map(characters.map((c) => [c.name, c.key]));
  const castNameOf = (role) => { const key = keyOfRole.get(role); const link = links.find((l) => l.characterKey === key); return link ? castNames.get(link.castId) ?? null : null; };
  const estimate = estimateShootingDays({scenes: revision.scenes, dayMinutes});
  const sheet = buildSheet({
    scenes: revision.scenes, linked: linkProps(props, revision.scenes), estimate,
    dateRows: dateRows.map((r) => ({sceneNo: r.scene_no, dayId: Number(r.day_id), date: r.shoot_date})),
    castContext: {workId, characters, links, castNames, castNameOf, ngDays: activeNgDays(ngRows), today},
  });
  return {...sheet, estimate};
}

// 予算書の版1つと、稿1つ（と、設定の基準稿）から見通しを組み立てる。version は budget_versions の行
export async function buildBudgetOutlook({db, orgId, workId, version, revision, revisions}) {
  const [lineRows, markRows, settingRows, matchRows, props] = await Promise.all([
    readBudgetLines(db, orgId, Number(version.id)), readMarkRows(db, orgId, workId, Number(version.id)), readSettingRows(db, orgId, workId, Number(version.id)),
    readMatchRows(db, orgId, workId), propsOf(db, orgId, workId)]);
  const settings = effectiveSettings(settingRows);
  const baseRevision = settings.baseRevisionId == null ? null : revisions.find((r) => r.id === settings.baseRevisionId) ?? null;
  const now = driversFor(revision, props, settings.dayMinutes);
  const base = baseRevision ? driversFor(baseRevision, props, settings.dayMinutes) : null;
  const outlook = buildOutlook({
    lines: lineRows.map(lineOf), version: {managementFeeYen: Number(version.management_fee_yen), contingencyYen: Number(version.contingency_yen), taxRateBps: Number(version.tax_rate_bps)},
    marks: effectiveMarks(markRows), now: now.drivers, base: base ? base.drivers : null});
  // 基準稿が今の稿より前にあるときだけ、場面の差分と、駆動量ごとの効いた場面を返す
  const diff = baseRevision && baseRevision.revisionNo < revision.revisionNo ? diffRevisions({revisions, matches: matchRows, fromId: baseRevision.id, toId: revision.id}) : null;
  return {outlook, drivers: driverChanges(now.drivers, base ? base.drivers : null), estimate: now.estimate, baseRevision, dayMinutes: settings.dayMinutes, diff, effects: diff ? driverEffects(diff) : null,
    marks: markRows.length ? effectiveMarks(markRows) : new Map()};
}

