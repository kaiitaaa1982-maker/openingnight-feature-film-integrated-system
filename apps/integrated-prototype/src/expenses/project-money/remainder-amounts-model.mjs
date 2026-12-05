// 取り分の額（会社ルートの plans/2026-11-28-production-money-line.md の手順8）。残金を行き先の行へ分けた額・会社に残る額（純額と総額）・
// 超過のときの負担の額・制作委託費と予算書の制作管理費の差・源泉の札を、読むたびに材料から出す純関数（保存しない。FR-EXP-REMAIN-021）。
// 要件は docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-005・007・021〜027・029・037。
// DB・時刻・環境変数を読まない（docs/rules/architecture.md）。金額の式は money-remainder.mjs の関数を呼び、ここに割合や分け方の式を書かない。
// 額を出せないときは null と理由を返し、0円や決まった値で埋めない（FR-EXP-REMAIN-004・020・025）。材料が食い違って会社に残る額や負担を出せないときも
// 投げずに、その節だけを「出せない」（理由つき）にして、ほかの節は返す（issues に理由の語。受け口が値を出さずにログへ残す）
import {allocateRemainderYen, companyKeepYen, differenceYen, noExTaxUnknown, receivedProductionYen, remainderYen, splitOverYen, sumShareYen} from './money-remainder.mjs';
import {contractNewer} from '../remainder-terms/remainder-terms-model.mjs';

// 行き先の額の状態。ready は残金を分けた額がある、unavailable は分ける材料が揃わない（理由は missing）、over は超過（分けない）
export const AMOUNT_STATES = Object.freeze(['ready', 'unavailable', 'over']);
// 行き先の額を出さない理由（FR-EXP-REMAIN-025）。予算書が無い・確定版が無い（下書きとの差）・税抜が不明の実費の行がある（不明が確かに0行と読めないときを含む）・
// 予算の内にある自社の取り分が未入力（条件の版が無いを含む）・行き先の行が0行（行き先が未入力）・行き先の額の和が安全な整数を超えた
export const AMOUNT_MISSING = Object.freeze(['no_budget', 'draft_budget', 'tax_unknown', 'own_share', 'destinations', 'overflow']);
// 会社に残る額の状態。entered は額がある、unentered は人が入れる値が揃わない、unavailable は材料が食い違うか安全な整数を超えて出せない
export const KEEP_STATES = Object.freeze(['entered', 'unentered', 'unavailable']);
// 会社に残る額が出ない理由（FR-EXP-REMAIN-026）。制作委託費が未入力（契約の版が無い・揃わない・率か受託費が未入力）・行き先の和が残金と合わない・
// 行き先の種類が未入力の行がある・赤字の負担が未入力か読めない・自社のほかの人が負う分の受け取り方が決まっていない（要件の要確認7）・
// 純額と総額が合わない（材料の食い違い）・安全な整数を超えた
export const KEEP_MISSING = Object.freeze(['contract_version', 'contract_version_incomplete', 'contract_rate', 'allocation', 'destinations', 'deficit',
  'deficit_collection', 'mismatch', 'overflow']);
// 赤字の負担の状態（FR-EXP-REMAIN-027）。entered は負担の額がある、unentered は負担か受け手ごとの割合が未入力、
// unreadable は選んだ負担の形では額を読めない（「残金と同じ割合」で行き先に額の行かプールの行がある・割合が 0〜100% の整数でない・和が 100% でない。要確認7）
export const DEFICIT_STATES = Object.freeze(['entered', 'unentered', 'unreadable']);
// 受け口がログへ残す、材料の食い違いの語（値は残さない）
export const AMOUNT_ISSUES = Object.freeze(['keep_mismatch', 'keep_overflow', 'allocation_overflow', 'deficit_invalid']);
// 源泉と所得の区分（FR-EXP-REMAIN-037。会社に相談して確かめるまで「確定前」。D-025・D-037 決定1）
export const WITHHOLDING_PENDING = 'pending';
const DESTINATION_KINDS = Object.freeze(['company', 'person', 'pool']);
const BEARINGS = Object.freeze(['company_all', 'same_ratio', 'client_contract', 'per_recipient']);
const RANGE_ERROR = /安全な整数/;

// 個人へ払う行き先と、外へ払うプロデューサーフィーは源泉が確定前。会社の行・プールの行・自社が受け取るフィーには付けない
export const withholdingOf = ({destinationKind = null, partySide = null} = {}) =>
  (destinationKind === 'person' || (destinationKind === null && partySide === 'external') ? WITHHOLDING_PENDING : null);

const isYen = (value) => Number.isSafeInteger(value);

// 制作委託費（受託制作の契約の最新の版の受託費をそのまま読む。率を掛け直さない。FR-EXP-REMAIN-006・022）。
// contract は {versionNo, markupBps, feeYen, complete}。無い・揃わない・率か受託費が未入力なら未入力（0円で埋めない。ownShareOf と同じ見方）。率 0% は 0円（制作委託費なし）
export function commissionOf(contract) {
  if (!contract) return {state: 'unentered', yen: null, versionNo: null, missing: ['contract_version']};
  const versionNo = contract.versionNo ?? null;
  if (contract.complete === false) return {state: 'unentered', yen: null, versionNo, missing: ['contract_version_incomplete']};
  if (contract.markupBps === null || contract.markupBps === undefined || !isYen(contract.feeYen)) {
    return {state: 'unentered', yen: null, versionNo, missing: ['contract_rate']};
  }
  return {state: 'entered', yen: contract.feeYen, versionNo, missing: []};
}

const partyFields = (party) => (party ? {partySide: party.side ?? null, partnerId: party.partnerId ?? null, partnerName: party.partnerName ?? null,
  role: party.role ?? null, legalForm: party.legalForm ?? null} : {partySide: null, partnerId: null, partnerName: null, role: null, legalForm: null});
// 負担の割合（0〜10000 の整数の bp）の行がすべて揃い、和がちょうど 10000 か。揃わない（null がある・行が無い）は entered にしない
const sharesState = (bpsList) => {
  if (!bpsList.length || bpsList.some((bps) => bps === null || bps === undefined)) return 'unentered';
  if (bpsList.some((bps) => !Number.isInteger(bps) || bps < 0 || bps > 10000)) return 'unreadable';
  return bpsList.reduce((total, bps) => total + bps, 0) === 10000 ? 'ok' : 'unreadable';
};

// 超過のときの負担（FR-EXP-REMAIN-027。赤字の負担の4つ。代表の答え 2026-11-29）。額は選んだ形だけから出し、決まらないものは出さない（要確認7。代表が承認 2026-11-30）。
//   company_all（制作会社が全部負う）: 会社が超過の額を負う
//   same_ratio（残金と同じ割合で分ける）: 行き先の行がすべて会社か個人の割合の行のときだけ、その割合で最大剰余法。額の行かプールの行があれば読めない
//   client_contract（発注元へ追加の契約を求める）: 発注元へ求める額＝超過の額
//   per_recipient（受け取り手ごとに割合を入れる）: 受け取り手の全員に割合が入り和が 100% のときだけ、その割合で最大剰余法。欠けていれば未入力
// rows の bearer は company（自社）・party（受け取り手）・client（発注元）。読めない材料（選択肢に無い負担・範囲の外の割合）は投げずに unreadable
function deficitOf({bearing, overYen, terms}) {
  const base = {bearing, overYen};
  if (!bearing) return {...base, state: 'unentered', rows: [], missing: ['deficit_bearing']};
  if (!BEARINGS.includes(bearing)) return {...base, state: 'unreadable', rows: [], missing: ['deficit_bearing'], issue: 'deficit_invalid'};
  const partyOf = new Map((terms?.parties ?? []).map((p) => [p.seq, p]));
  if (bearing === 'company_all') return {...base, state: 'entered', missing: [], rows: [{key: 'company', bearer: 'company', yen: overYen}]};
  if (bearing === 'client_contract') return {...base, state: 'entered', missing: [], rows: [{key: 'client', bearer: 'client', yen: overYen}]};
  if (bearing === 'same_ratio') {
    const destinations = terms?.destinations ?? [];
    if (!destinations.length) return {...base, state: 'unentered', rows: [], missing: ['destinations']};
    const kindsOk = destinations.every((d) => d.kind === 'company' || d.kind === 'person');
    if (!kindsOk || sharesState(destinations.map((d) => d.shareBps)) !== 'ok') return {...base, state: 'unreadable', rows: [], missing: ['same_ratio_rows']};
    const split = new Map(splitOverYen(overYen, destinations.map((d) => ({seq: d.seq, bps: d.shareBps}))).map((s) => [s.seq, s.yen]));
    return {...base, state: 'entered', missing: [], rows: destinations.map((d) => ({key: `d${d.seq}`, bearer: d.kind === 'company' ? 'company' : 'party',
      destinationSeq: d.seq, partySeq: d.partySeq ?? null, shareBps: d.shareBps, ...partyFields(partyOf.get(d.partySeq)), yen: split.get(d.seq)}))};
  }
  // per_recipient
  const parties = terms?.parties ?? [];
  const shares = sharesState(parties.map((p) => p.deficitShareBps));
  if (shares === 'unentered') return {...base, state: 'unentered', rows: [], missing: ['deficit_shares']};
  if (shares !== 'ok') return {...base, state: 'unreadable', rows: [], missing: ['deficit_shares']};
  const split = new Map(splitOverYen(overYen, parties.map((p) => ({seq: p.seq, bps: p.deficitShareBps}))).map((s) => [s.seq, s.yen]));
  return {...base, state: 'entered', missing: [], rows: parties.map((p) => ({key: `p${p.seq}`, bearer: p.side === 'self' ? 'company' : 'party',
    partySeq: p.seq, shareBps: p.deficitShareBps, ...partyFields(p), yen: split.get(p.seq)}))};
}

const keepUnentered = (missing, state = 'unentered') => ({state, yen: null, grossYen: null, commissionYen: null, selfFeeYen: null, companyYen: null, paidOutYen: null,
  receivedYen: null, actualExTaxYen: null, missing});

// 純額と総額を出し、差0円を確かめる（FR-EXP-REMAIN-026。どの入力でも差0円が決まり）。合わない（材料の食い違い）・安全な整数を超えたときは、
// 片方を黙って出さず、会社に残る額だけを unavailable（理由つき）にする。issue は受け口がログへ残す語
function keepOf(input) {
  let result;
  try {
    result = companyKeepYen(input);
  } catch (error) {
    if (!RANGE_ERROR.test(error.message)) throw error;
    return {...keepUnentered(['overflow'], 'unavailable'), issue: 'keep_overflow'};
  }
  if (result.netYen !== result.grossYen) return {...keepUnentered(['mismatch'], 'unavailable'), issue: 'keep_mismatch'};
  // 受け取る制作費（総額の式の元。画面が総額の式を出すため）。この和だけが安全な整数を超える材料（総額は引いたあとで収まる）も、投げずに overflow
  let receivedYen;
  try {
    receivedYen = receivedProductionYen({budgetExTaxYen: input.budgetExTaxYen, commissionYen: input.commissionYen, commissionInside: input.commissionInside});
  } catch (error) {
    if (!RANGE_ERROR.test(error.message)) throw error;
    return {...keepUnentered(['overflow'], 'unavailable'), issue: 'keep_overflow'};
  }
  return {state: 'entered', yen: result.netYen, grossYen: result.grossYen, commissionYen: input.commissionYen, selfFeeYen: input.selfFeeYen,
    companyYen: input.companyYen, paidOutYen: input.paidOutYen, receivedYen, actualExTaxYen: input.actualExTaxYen, missing: []};
}

// 取り分の額の全部。
//   remainder: お金の1枚の残金の材料（buildProjectMoney の remainder。使うのは kind・budgetExTaxYen・actualExTaxYen・exTaxUnknownCount・prospective で、
//     どれも自社の取り分に依らない）。式は残金と同じ remainderYen（自社の取り分は ownShare から引く）
//   ownShare: 予算の内にある自社の取り分（remainder-terms-model の ownShareOf。条件の版を入れる画面は欄のままの版で作った値を渡す）
//   terms: 条件の版（termsVersionsFromRows の1つか、normalizeTermsInput の value に complete を足したもの。無ければ null。complete が false の版は使わない）
//   contract: 受託制作の契約の最新の版の要約（{versionNo, markupBps, feeYen, complete}。無ければ null）
//   managementFeeYen: 予算書の版の制作管理費（制作委託費が内のときの差の知らせ。FR-EXP-REMAIN-007。予算書が無ければ null）
// 返り値の destinations は条件の版の行き先の行の順（連番）に、額（yen。出せなければ null）を添えたもの。remainderView は画面の見出しの残金
// （自社の取り分を引けたら引いた額、引けなければ引く前の額。下書きは下書きとの差）で、残金の式はここでだけ呼ぶ
export function remainderAmounts({remainder, ownShare, terms = null, contract = null, managementFeeYen = null}) {
  if (!remainder || !ownShare) throw new Error('取り分の額には残金の材料と自社の取り分が要ります');
  const usable = terms && terms.complete !== false ? terms : null;
  const partyOf = new Map((usable?.parties ?? []).map((p) => [p.seq, p]));
  const sourceRows = usable?.destinations ?? [];
  const commission = commissionOf(contract);
  const placement = usable?.feePlacement ?? null;
  const inside = placement === 'inside';
  const issues = [];
  // 内のときは、予算書の制作管理費と制作委託費の差を知らせる（差0円なら null。どちらの額を採るかは要確認4 で、ここでは採らない）
  const diff = inside && commission.state === 'entered' && isYen(managementFeeYen) ? differenceYen(managementFeeYen, commission.yen) : null;
  // 契約の版が、条件の版を確かめた時点より新しいか（要確認5）。制作委託費から出した額（制作委託費・会社に残る額。内のときは自社の取り分を通して残金と行き先も）を未確認にする
  const contractStale = contractNewer({terms: usable, contract});
  const commissionView = {...commission, placement, managementFeeYen: inside ? managementFeeYen ?? null : null, managementFeeDiffYen: diff === 0 ? null : diff};
  const flags = {prospective: Boolean(remainder.prospective), unchecked: usable ? !usable.contractChecked || (inside && contractStale) : false, contractStale};
  const fees = (usable?.fees ?? []).map((f) => {
    const party = partyOf.get(f.partySeq);
    return {seq: f.seq, partySeq: f.partySeq ?? null, ...partyFields(party), feeYen: f.feeYen ?? null, withholding: withholdingOf({partySide: party?.side ?? null})};
  });
  const rowsWith = (yenOf) => sourceRows.map((d) => ({seq: d.seq, kind: d.kind ?? null, partySeq: d.partySeq ?? null, ...partyFields(partyOf.get(d.partySeq)),
    shareBps: d.shareBps ?? null, amountYen: d.amountYen ?? null, poolHolding: d.poolHolding ?? null, poolTarget: d.poolTarget ?? null,
    poolWorkId: d.poolWorkId ?? null, yen: yenOf(d), withholding: withholdingOf({destinationKind: d.kind ?? null})}));

  // 見出しの残金（予算書があり、税抜が不明の行が確かに0行のときだけ額。自社の取り分は決まったときだけ引く）
  const hasBudget = remainder.kind !== 'none' && isYen(remainder.budgetExTaxYen);
  const taxKnown = noExTaxUnknown(remainder.exTaxUnknownCount);
  const deducted = ownShare.state === 'entered';
  const remainderView = {kind: !hasBudget ? 'none' : remainder.kind === 'remainder' ? 'remainder' : 'draft_diff', ownShareDeducted: deducted,
    yen: hasBudget && taxKnown && isYen(remainder.actualExTaxYen)
      ? remainderYen({budgetExTaxYen: remainder.budgetExTaxYen, ownShareYen: deducted ? ownShare.yen : null, actualExTaxYen: remainder.actualExTaxYen}) : null};
  const common = {...flags, commission: commissionView, fees, remainderView};

  // 行き先の額を出すのは、予算書の確定版があり、税抜が不明の行が無く、自社の取り分が決まっているときだけ（FR-EXP-REMAIN-025）
  const missing = [];
  if (!hasBudget) missing.push('no_budget');
  else if (remainder.kind !== 'remainder') missing.push('draft_budget');
  if (!taxKnown) missing.push('tax_unknown');
  if (!deducted) missing.push('own_share');
  if (missing.length || remainderView.yen === null) {
    if (!missing.length) missing.push('tax_unknown');
    if (usable && !sourceRows.length) missing.push('destinations');
    return {state: 'unavailable', missing, baseYen: null, method: null, destinations: rowsWith(() => null), allocatedYen: null, leftYen: null,
      keep: keepUnentered(['allocation']), deficit: null, issues, ...common};
  }
  const baseYen = remainderView.yen;
  const selfFeeYen = ownShare.selfFeeYen;
  const keepInput = {budgetExTaxYen: remainder.budgetExTaxYen, actualExTaxYen: remainder.actualExTaxYen, commissionInside: inside, selfFeeYen};
  const withIssue = (keep) => {
    if (keep.issue) issues.push(keep.issue);
    const {issue, ...rest} = keep;
    return rest;
  };

  // 超過: 行き先の割合や額を超過に当てず、だれの取り分も出さない。負担は条件の版の赤字の負担から（FR-EXP-REMAIN-027）
  if (baseYen < 0) {
    const {issue: deficitIssue, ...deficit} = deficitOf({bearing: usable?.deficitBearing ?? null, overYen: -baseYen, terms: usable});
    if (deficitIssue) issues.push(deficitIssue);
    let keep;
    if (deficit.state !== 'entered') keep = keepUnentered(['deficit']);
    else if (commission.state !== 'entered') keep = keepUnentered(commission.missing);
    else if (deficit.rows.some((row) => row.bearer !== 'company' && row.yen !== 0)) keep = keepUnentered(['deficit_collection']);
    else keep = withIssue(keepOf({...keepInput, commissionYen: commission.yen, companyYen: -sumShareYen(deficit.rows.map((row) => row.yen)), paidOutYen: 0}));
    return {state: 'over', missing: [], baseYen, method: null, destinations: rowsWith(() => null), allocatedYen: null, leftYen: null, keep, deficit, issues, ...common};
  }
  if (!sourceRows.length) {
    return {state: 'unavailable', missing: ['destinations'], baseYen, method: null, destinations: [], allocatedYen: null, leftYen: null,
      keep: keepUnentered(['allocation']), deficit: null, issues, ...common};
  }

  // 残金を分ける（FR-EXP-REMAIN-023・024）。割合（1〜10000 の整数）か額（1円以上の整数）のどちらか一方だけが入った行を渡し、そうでない行は額を出さない
  const shareOk = (d) => Number.isInteger(d.shareBps) && d.shareBps >= 1 && d.shareBps <= 10000;
  const amountOk = (d) => isYen(d.amountYen) && d.amountYen >= 1;
  const one = (d) => shareOk(d) !== amountOk(d) && ((d.shareBps ?? null) === null || (d.amountYen ?? null) === null);
  let allocation;
  try {
    allocation = allocateRemainderYen(baseYen, sourceRows.map((d) => ({seq: d.seq, shareBps: one(d) && shareOk(d) ? d.shareBps : null,
      amountYen: one(d) && amountOk(d) ? d.amountYen : null})));
  } catch (error) {
    if (!RANGE_ERROR.test(error.message)) throw error;
    issues.push('allocation_overflow');
    return {state: 'unavailable', missing: ['overflow'], baseYen, method: null, destinations: rowsWith(() => null), allocatedYen: null, leftYen: null,
      keep: keepUnentered(['overflow'], 'unavailable'), deficit: null, issues, ...common};
  }
  const yenOf = new Map(allocation.amounts.map((a) => [a.seq, a.yen]));
  const destinations = rowsWith((d) => yenOf.get(d.seq) ?? null);
  const settled = allocation.leftYen === 0 && destinations.every((d) => d.yen !== null);
  let keep;
  if (!settled) keep = keepUnentered(['allocation']);
  else if (!destinations.every((d) => DESTINATION_KINDS.includes(d.kind))) keep = keepUnentered(['destinations']);
  else if (commission.state !== 'entered') keep = keepUnentered(commission.missing);
  else {
    const companyYen = sumShareYen(destinations.filter((d) => d.kind === 'company').map((d) => d.yen));
    const paidOutYen = sumShareYen(destinations.filter((d) => d.kind !== 'company').map((d) => d.yen));
    keep = withIssue(keepOf({...keepInput, commissionYen: commission.yen, companyYen, paidOutYen}));
  }
  return {state: 'ready', missing: [], baseYen, method: allocation.method, destinations, allocatedYen: allocation.allocatedYen, leftYen: allocation.leftYen,
    keep, deficit: null, issues, ...common};
}

// 鎖の「行き先」の段（FR-EXP-REMAIN-040）。行き先の額の和が残金と合っているか、超過で負担の額が出ているときは todo（決める前）、
// そうでなければ stop（止まっている）。決める（計画の手順9）が入るまで done にならない
export function allocationStepState(amounts) {
  if (!amounts) return 'not_built';
  if (amounts.state === 'ready' && amounts.leftYen === 0 && amounts.destinations.every((d) => d.yen !== null)) return 'todo';
  if (amounts.state === 'over' && amounts.deficit?.state === 'entered') return 'todo';
  return 'stop';
}

// 材料の食い違いで会社に残る額・負担・行き先の額を出せなかったときに、受け口がログへ残す1行（固定の名前の JSON。理由の語と組織・案件の ID だけで、
// 金額・割合・受け取り手の名前を残さない。docs/rules/logging.md）。食い違いが無ければ null
export function amountsIssueLine(amounts, {orgId, projectId}) {
  const reasons = [...new Set(amounts?.issues ?? [])].filter((reason) => AMOUNT_ISSUES.includes(reason));
  if (!reasons.length) return null;
  return JSON.stringify({event: 'remainder_amounts_unavailable', reasons, org_id: Number(orgId), project_id: Number(projectId)});
}
