// 予算書の読み取りの定義の版の予行と一覧を組み立てる純関数（要件 FR-PLAN-BUDGET-044〜050。会社ルートの plans/2026-11-12-ingest-definitions.md の手順5）。
// 予行: 見本の原本を案の版で読んだ結果（readBudgetFile の戻り値）を、明細の数・総合計・読めない件数・判定と行ごとの区分にまとめ、
// 同じ定義の使用中の版で同じ見本を読んだ結果と比べる（区分が変わる行）。読んだ結果の指紋の元の文字もここで作る（ハッシュは受け口が取る）。
// AI（サービストークン）への応答は件数・総合計の一致不一致・指紋だけにし、行の文字（費目名・摘要）と金額を返さない（論点3）。
import {budgetVerdict, checkParsedBudget, DEFAULT_TAX_RATE_BPS, versionInputFromParsed} from './budget-model.mjs';

// 読めない件数に数える検査（区分の無い行・A〜K に当たらない区分・値の無い数式・円未満の端数）
export const UNREAD_CHECK_KEYS = Object.freeze(['uncategorized', 'unknown_category', 'without_value', 'fractional_yen']);
// 行の区分の値: A〜K・制作管理費・予備費のコードか、読めない（区分の決まらない明細）
export const UNREAD = 'unread';
const FINGERPRINT_FORMAT = 1;

export function unreadCountOfChecks(checks = []) {
  return checks.filter((check) => UNREAD_CHECK_KEYS.includes(check.key)).reduce((sum, check) => sum + (Number.isSafeInteger(check.count) ? check.count : 0), 0);
}

// セルの位置（"B31"）を行の番号と列で並べる鍵
const cellOrder = (cell) => {
  const m = /^([A-Z]+)(\d+)$/.exec(String(cell ?? ''));
  return m ? [Number(m[2]), m[1].length, m[1]] : [Number.MAX_SAFE_INTEGER, 0, String(cell ?? '')];
};
const byCell = (a, b) => {
  const [ra, la, ca] = cellOrder(a.cell);
  const [rb, lb, cb] = cellOrder(b.cell);
  return ra - rb || la - lb || (ca < cb ? -1 : ca > cb ? 1 : 0);
};

// 読み取りの結果（readBudgetFile の戻り値）を予行の形にまとめる。読めなかった見本（形違い）は readable: false。
// 行は見本のシートとセルで見分ける（sheet・cell）
export function readOutcome(parsed) {
  if (!parsed?.ok) return {readable: false, reason: parsed?.reason ?? 'unreadable', lineCount: 0, unreadCount: 0, totalExTaxYen: null, totalMatches: null,
    verdict: null, failed: 0, rows: []};
  const {checks, totals} = checkParsedBudget(parsed, {taxRateBps: DEFAULT_TAX_RATE_BPS});
  const verdict = budgetVerdict(checks);
  const total = checks.find((check) => check.key === 'total');
  const sheet = parsed.sheet ?? null;
  const rows = [
    ...parsed.lines.map((line) => ({sheet, cell: line.cell, name: line.name, category: line.categoryCode, amountExTaxYen: line.amountExTaxYen})),
    ...parsed.uncategorized.map((line) => ({sheet, cell: line.cell, name: line.name, category: UNREAD, amountExTaxYen: line.amountExTaxYen ?? null})),
  ].sort(byCell);
  return {readable: true, reason: null, lineCount: parsed.lines.length, unreadCount: unreadCountOfChecks(checks), totalExTaxYen: totals.totalExTaxYen,
    totalMatches: total ? total.ok : null, verdict: verdict.kind, failed: verdict.failed,
    failedKeys: verdict.failedKeys, rows};
}

// 読んだ結果の指紋の元の文字。同じ見本を同じ定義で読めば同じ文字になる（明細・原本の合計と検査・読めない行の中身〔シート・セル・名前・額〕・
// A〜K に当たらない区分の小計。読めなければ読めない理由だけ）
export function outcomeFingerprintText(parsed) {
  if (!parsed?.ok) return JSON.stringify({format: FINGERPRINT_FORMAT, unreadable: parsed?.reason ?? 'unreadable'});
  const {checks} = checkParsedBudget(parsed, {taxRateBps: DEFAULT_TAX_RATE_BPS});
  return JSON.stringify({format: FINGERPRINT_FORMAT, sheet: parsed.sheet ?? null, input: versionInputFromParsed(parsed, {reason: ''}), checks,
    unread: parsed.uncategorized.map((line) => [line.cell, line.name ?? null, line.amountExTaxYen ?? null]),
    unknownSubtotals: parsed.unknownSubtotals.map((row) => [row.cell, row.label ?? null])});
}

const rowKey = (row) => `${row.sheet ?? ''}!${row.cell}`;
const byRow = (a, b) => (String(a.sheet ?? '') < String(b.sheet ?? '') ? -1 : String(a.sheet ?? '') > String(b.sheet ?? '') ? 1 : byCell(a, b));

// 案の版の結果と、比べる使用中の版の結果（無ければ null）を並べる。変わる行は、区分（または読めない）か金額が違う行（シートとセルで対応づける）。
// 比べる版が無いとき・比べる版がこの見本を読めないときは比べず、案の版で読めない行だけを出す（人が確かめる所）
export function comparePreview(candidate, baseline = null) {
  const comparable = Boolean(baseline?.readable && candidate.readable);
  const changedRows = [];
  let categoryChanged = 0;
  let amountChanged = 0;
  if (comparable) {
    const before = new Map(baseline.rows.map((row) => [rowKey(row), row]));
    const after = new Map(candidate.rows.map((row) => [rowKey(row), row]));
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const b = before.get(key);
      const a = after.get(key);
      const categoryDiffers = (b?.category ?? null) !== (a?.category ?? null);
      const amountDiffers = Boolean(a && b) && (a.amountExTaxYen ?? null) !== (b.amountExTaxYen ?? null);
      if (!categoryDiffers && !amountDiffers) continue;
      if (categoryDiffers) categoryChanged += 1;
      if (amountDiffers) amountChanged += 1;
      const row = a ?? b;
      changedRows.push({sheet: row.sheet ?? null, cell: row.cell, name: row.name, before: b?.category ?? null, after: a?.category ?? null,
        beforeAmountExTaxYen: b ? b.amountExTaxYen ?? null : null, amountExTaxYen: a ? a.amountExTaxYen ?? null : null});
    }
  } else {
    for (const row of candidate.rows) {
      if (row.category === UNREAD) changedRows.push({sheet: row.sheet ?? null, cell: row.cell, name: row.name, before: null, after: UNREAD, beforeAmountExTaxYen: null,
        amountExTaxYen: row.amountExTaxYen});
    }
  }
  changedRows.sort(byRow);
  const totalChanged = comparable && candidate.totalExTaxYen !== baseline.totalExTaxYen;
  const lineCountChanged = comparable && candidate.lineCount !== baseline.lineCount;
  const baselineUnreadable = Boolean(baseline && !baseline.readable);
  return {
    candidate: pick(candidate), baseline: baseline ? pick(baseline) : null, categoryChanged, amountChanged, totalChanged, lineCountChanged, baselineUnreadable,
    changedRows, alert: previewAlert(candidate, {categoryChanged, amountChanged, totalChanged, lineCountChanged, baselineUnreadable}),
  };
}
const pick = (outcome) => ({readable: outcome.readable, reason: outcome.reason, lineCount: outcome.lineCount, unreadCount: outcome.unreadCount,
  totalExTaxYen: outcome.totalExTaxYen, totalMatches: outcome.totalMatches, verdict: outcome.verdict, failed: outcome.failed});

// 承認の画面の上に出す「いま確かめること」を1つだけ選ぶ。順は 見本を読めない > 読めない行 > 例外 > 使用中の版はこの見本を読めない >
// 区分が変わる行 > 金額が変わる行 > 総合計が変わる > 明細の数が変わる。無ければ null
export function previewAlert(candidate, {categoryChanged = 0, amountChanged = 0, totalChanged = false, lineCountChanged = false, baselineUnreadable = false} = {}) {
  if (!candidate.readable) return {kind: 'unreadable', count: null};
  if (candidate.unreadCount > 0) return {kind: 'unread', count: candidate.unreadCount};
  if (candidate.failed > 0) return {kind: 'exceptions', count: candidate.failed};
  if (baselineUnreadable) return {kind: 'baseline_unreadable', count: null};
  if (categoryChanged > 0) return {kind: 'category_changed', count: categoryChanged};
  if (amountChanged > 0) return {kind: 'amount_changed', count: amountChanged};
  if (totalChanged) return {kind: 'total_changed', count: null};
  if (lineCountChanged) return {kind: 'line_count_changed', count: null};
  return null;
}

const countsOnly = (o) => (o ? {readable: o.readable, reason: o.reason, lineCount: o.lineCount, unreadCount: o.unreadCount, totalMatches: o.totalMatches,
  verdict: o.verdict, failed: o.failed} : null);

// 予行の記録に残す件数と判定（金額と行の文字は残さない）
export function previewSummaryRecord(compared) {
  return {candidate: countsOnly(compared.candidate), baseline: countsOnly(compared.baseline), categoryChanged: compared.categoryChanged,
    amountChanged: compared.amountChanged, totalChanged: compared.totalChanged, lineCountChanged: compared.lineCountChanged,
    baselineUnreadable: compared.baselineUnreadable, alert: compared.alert?.kind ?? null};
}

// 人のログイン以外（AI のサービストークン・印の無い要求）に返す形: 件数・総合計の一致不一致・判定・指紋だけ。
// 行の文字・金額・見本の原本（ID と名前）・予行や版を作った人の名前は返さない
export function previewForServiceToken(view) {
  const {changedRows, sample, createdByName, ...rest} = view;
  return {...rest, candidate: countsOnly(view.candidate), baseline: countsOnly(view.baseline), rowsHidden: true};
}

// 承認の前に確かめること: 見た予行の回を必ず受け取り、最後の予行があり、見本を読め、見た回が最後の回であり、
// 予行で比べた版がいまの使用中の版と同じこと（使用中の版の無かった予行は、いまも無いときだけ）。誤りは {status, message}
export function approvalProblem({latestPreview, seenRunNo, currentBaselineId = null}) {
  if (!Number.isSafeInteger(seenRunNo) || seenRunNo <= 0) return {status: 400, message: '見た予行の回（previewRunNo）を付けてください'};
  if (!latestPreview) return {status: 409, message: '予行の無い版は承認できません。見本の予算書で予行してください'};
  if (seenRunNo !== latestPreview.runNo) return {status: 409, message: 'ほかの画面で予行が新しくなりました。読み直してください'};
  if (!latestPreview.summary?.candidate?.readable) return {status: 409, message: '見本を読めない版は承認できません'};
  if ((latestPreview.baselineReadVersionId ?? null) !== (currentBaselineId ?? null)) {
    return {status: 409, message: '予行のあとに使用中の版が変わりました。予行し直してください'};
  }
  return null;
}

// 版の状態: 使用中（承認した最新の版）・承認済み（古い承認の版）・差し戻し・判定待ち
export function readVersionState({latestAction, inUse}) {
  if (inUse) return 'in_use';
  if (latestAction === 'approve') return 'approved';
  if (latestAction === 'reject') return 'rejected';
  return 'pending';
}

// 定義の一覧の行。versions は [{profileId, profileName, profileSource, versionNo, latestAction, previewCount}]（作った順）、
// books は [{profileId, checks (JSON を読んだ配列), createdAt}]（その定義の版で読んだ予算書の版ごとの最新の検査）
export function readDefinitionRows({versions = [], books = []}) {
  const profiles = new Map();
  for (const row of versions) {
    if (!profiles.has(row.profileId)) profiles.set(row.profileId, {id: row.profileId, name: row.profileName, source: row.profileSource, versions: []});
    profiles.get(row.profileId).versions.push(row);
  }
  return [...profiles.values()].sort((a, b) => a.id - b.id).map((profile) => {
    const approved = profile.versions.filter((v) => v.latestAction === 'approve');
    const inUseNo = approved.length ? Math.max(...approved.map((v) => v.versionNo)) : null;
    // 案: 判定の無い版のうち番号の最も大きいもの（予行があれば「承認待ち」、無ければ「下書き」）
    const drafts = profile.versions.filter((v) => v.latestAction == null);
    const draft = drafts.length ? drafts.reduce((a, b) => (b.versionNo > a.versionNo ? b : a)) : null;
    const own = books.filter((book) => book.profileId === profile.id);
    return {id: profile.id, name: profile.name, source: profile.source, inUseVersionNo: inUseNo,
      draft: draft ? {versionNo: draft.versionNo, state: draft.previewCount > 0 ? 'awaiting' : 'draft'} : null,
      latestVersionNo: Math.max(...profile.versions.map((v) => v.versionNo)),
      bookCount: own.length, unreadCount: own.length ? own.reduce((sum, book) => sum + unreadCountOfChecks(book.checks), 0) : null,
      lastReadAt: own.length ? own.map((book) => book.createdAt).sort().at(-1) : null};
  });
}
