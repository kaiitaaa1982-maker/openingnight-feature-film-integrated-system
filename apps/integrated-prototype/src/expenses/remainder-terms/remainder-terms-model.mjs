// 取り分の条件の版（会社ルートの plans/2026-11-28-production-money-line.md の手順7。代表の裁定 2026-11-28〈brain の D-064〉と承認されたモック 20-terms）の
// 入力の読み取り・いまの版の組み立て・読める人と書ける人・予算の内にある自社の取り分を決める純関数。表は移行 20261129T0803（remainder_terms_* と partner_legal_forms）。
// 要件は docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-001・003〜020・028・045。
// DB・時刻・環境変数を読まない（docs/rules/architecture.md）。金額は整数の円、割合は整数の bp。どの欄にも既定の値を持たず、未入力は null のまま返す
// （0円や決まった割合で埋めない。FR-EXP-REMAIN-004）。取り分の額（行き先ごとの額・会社に残る額）はここでは計算せず、
// src/expenses/project-money/remainder-amounts-model.mjs が出す（計画の手順8）
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {noExTaxUnknown, remainderYen, sumShareYen} from '../project-money/money-remainder.mjs';

// 1つの版の行の数の上限（移行 20261129T0803 の *_count の CHECK と同じ。D1 の1回の batch の文の数 500 に収まる）
export const MAX_TERMS_ROWS = 30;
// 額の上限（1兆円。移行の CHECK と同じ）
export const MAX_TERMS_YEN = 1_000_000_000_000;

// 欄の値（移行の CHECK と同じ）。画面の語は ui の側に持つ
export const FEE_PLACEMENTS = Object.freeze(['inside', 'outside']);
export const RECEIVING_ACCOUNTS = Object.freeze(['project_account', 'company_account']);
// 赤字の負担（代表の答え 2026-11-29。4つから選ぶ。FR-EXP-REMAIN-015）
export const DEFICIT_BEARINGS = Object.freeze(['company_all', 'same_ratio', 'client_contract', 'per_recipient']);
// 受け取り手の役（代表 2026-11-29 の勧めの承認。FR-EXP-REMAIN-013）
export const PARTY_ROLES = Object.freeze(['production_company', 'production_producer', 'line_producer', 'producer']);
export const PARTY_SIDES = Object.freeze(['self', 'external']);
// 取引先の法人か個人か（FR-EXP-REMAIN-014。行の無い取引先は unverified）
export const LEGAL_FORMS = Object.freeze(['corporation', 'individual', 'unverified']);
export const DESTINATION_KINDS = Object.freeze(['company', 'person', 'pool']);
export const POOL_HOLDINGS = Object.freeze(['keep_in_company', 'carry_over']);
export const POOL_TARGETS = Object.freeze(['work', 'undecided']);

// 受け付ける欄（docs/rules/architecture.md「受け口の本文の知らない欄」）
export const TERMS_FIELDS = Object.freeze(['previousVersionNo', 'sourceDocumentId', 'contractChecked', 'feePlacement', 'receivingAccount', 'deficitBearing',
  'parties', 'fees', 'destinations']);
export const PARTY_FIELDS = Object.freeze(['side', 'partnerId', 'role', 'legalForm', 'deficitShareBps']);
export const FEE_FIELDS = Object.freeze(['partySeq', 'feeYen']);
export const DESTINATION_FIELDS = Object.freeze(['kind', 'partySeq', 'shareBps', 'amountYen', 'poolHolding', 'poolTarget', 'poolWorkId']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

// 選ぶ欄（null か選択肢のどれか）。省くと null（未入力）
function choice(errors, field, value, allowed, label) {
  if (value === null || value === undefined) return null;
  if (!allowed.includes(value)) { errors.push({field, message: `${label}は選択肢から選んでください`, allowed: [...allowed]}); return null; }
  return value;
}

function optionalInt(errors, field, value, {min, max, message}) {
  if (value === null || value === undefined) return null;
  if (!isInt(value, min, max)) { errors.push({field, message}); return null; }
  return value;
}

// 条件の版の入力（画面・受け口が渡す JSON）を、store に渡す形にそろえる（FR-EXP-REMAIN-003〜016・018）。
// previousVersionNo は画面が見ていた最新の版の番号（無ければ 0）。足す版の番号はその次で、ほかの画面が先に足していれば DB が断る。
// partySeq はこの本文の parties の並び（1から）を指す。返り値: {ok, value, errors:[{field, message}], problems:[{kind, …}]}。
// problems は直し方の一手を出すための外れの種類（割合の和・受け手が未選択など。画面がその場所に出す）
export function normalizeTermsInput(raw) {
  const errors = [];
  const problems = [];
  const src = isObject(raw) ? raw : {};
  if (!isObject(raw)) errors.push({field: '', message: '条件の版の本文を JSON のオブジェクトで送ってください'});
  errors.push(...unknownFieldErrors(src, TERMS_FIELDS));
  const previousVersionNo = src.previousVersionNo ?? 0;
  if (!isInt(previousVersionNo, 0, Number.MAX_SAFE_INTEGER - 1)) errors.push({field: 'previousVersionNo', message: '見ていた版の番号を読めません'});
  const sourceDocumentId = optionalInt(errors, 'sourceDocumentId', src.sourceDocumentId, {min: 1, max: Number.MAX_SAFE_INTEGER, message: '原本は一覧から選んでください'});
  // 「契約書で確かめた」は省けば未確認（確かめたを既定にしない。FR-EXP-REMAIN-005）。原本を選ばずに確かめたは受けない（モック 20 の外れた操作）
  let contractChecked = false;
  if (src.contractChecked !== undefined && src.contractChecked !== null) {
    if (typeof src.contractChecked !== 'boolean') errors.push({field: 'contractChecked', message: '「契約書で確かめた」は true か false で送ってください'});
    else contractChecked = src.contractChecked;
  }
  if (contractChecked && sourceDocumentId === null) {
    errors.push({field: 'contractChecked', message: '原本が未選択です。原本を選んでから「契約書で確かめた」を付けてください'});
    problems.push({kind: 'check_without_document'});
  }
  const feePlacement = choice(errors, 'feePlacement', src.feePlacement, FEE_PLACEMENTS, '予算書の内か外か');
  const receivingAccount = choice(errors, 'receivingAccount', src.receivingAccount, RECEIVING_ACCOUNTS, '制作費を受け取る口座');
  const deficitBearing = choice(errors, 'deficitBearing', src.deficitBearing, DEFICIT_BEARINGS, '赤字の負担');

  const list = (name) => {
    const value = src[name];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) { errors.push({field: name, message: `${name} は配列で送ってください`}); return []; }
    if (value.length > MAX_TERMS_ROWS) { errors.push({field: name, message: `行は ${MAX_TERMS_ROWS} 行までです`}); return []; }
    return value;
  };

  // 受け取り手（FR-EXP-REMAIN-013・014）
  const parties = list('parties').map((item, index) => {
    const field = `parties.${index}`;
    const p = isObject(item) ? item : {};
    if (!isObject(item)) errors.push({field, message: '受け手の行をオブジェクトで送ってください'});
    errors.push(...unknownFieldErrors(p, PARTY_FIELDS, {field}));
    const side = choice(errors, `${field}.side`, p.side, PARTY_SIDES, '受け手の種類');
    if (side === null && !errors.some((e) => e.field === `${field}.side`)) {
      errors.push({field: `${field}.side`, message: '受け手が未選択です（自社か取引先を選びます）'});
      problems.push({kind: 'party_partner_missing', index});
    }
    let partnerId = null;
    if (side === 'external') {
      partnerId = optionalInt(errors, `${field}.partnerId`, p.partnerId, {min: 1, max: Number.MAX_SAFE_INTEGER, message: '取引先は一覧から選んでください'});
      if (partnerId === null && !errors.some((e) => e.field === `${field}.partnerId`)) {
        errors.push({field: `${field}.partnerId`, message: '取引先が未選択です'});
        problems.push({kind: 'party_partner_missing', index});
      }
    } else if (side === 'self' && p.partnerId !== undefined && p.partnerId !== null) {
      errors.push({field: `${field}.partnerId`, message: '自社の行は取引先を指しません'});
    }
    const role = choice(errors, `${field}.role`, p.role, PARTY_ROLES, '役');
    let legalForm = null;
    if (p.legalForm !== undefined && p.legalForm !== null) {
      if (side !== 'external') errors.push({field: `${field}.legalForm`, message: '法人か個人かは取引先の行にだけ入れます'});
      else legalForm = choice(errors, `${field}.legalForm`, p.legalForm, LEGAL_FORMS, '法人か個人か');
    }
    let deficitShareBps = optionalInt(errors, `${field}.deficitShareBps`, p.deficitShareBps,
      {min: 0, max: 10000, message: '負担の割合は 0〜10000 の整数の bp（0〜100%）で入れてください'});
    if (deficitShareBps !== null && deficitBearing !== 'per_recipient') {
      errors.push({field: `${field}.deficitShareBps`, message: '負担の割合は、赤字の負担が「受け手ごとに割合を入れる」のときだけ入れます'});
      deficitShareBps = null;
    }
    return {seq: index + 1, side, partnerId, role, legalForm, deficitShareBps};
  });
  const seen = new Set();
  const legalOf = new Map();
  parties.forEach((p, index) => {
    if (p.side !== 'external' || p.partnerId === null) return;
    const key = `${p.partnerId}\u0000${p.role ?? ''}`;
    if (seen.has(key)) errors.push({field: `parties.${index}`, message: '同じ取引先と役の受け手が2行あります'});
    seen.add(key);
    // 法人か個人かは取引先に1つ。同じ取引先の2行で違う型を送らない
    if (p.legalForm !== null && legalOf.has(p.partnerId) && legalOf.get(p.partnerId) !== p.legalForm) {
      errors.push({field: `parties.${index}.legalForm`, message: '同じ取引先の行に、違う法人か個人かが入っています'});
    }
    if (p.legalForm !== null && !legalOf.has(p.partnerId)) legalOf.set(p.partnerId, p.legalForm);
  });
  // 受け手ごとの負担の割合は、全部入っていれば和が 10000（100%）。途中まで入れた版は足せる（未入力の欄を残せる）
  if (deficitBearing === 'per_recipient') {
    const shares = parties.map((p) => p.deficitShareBps);
    const entered = shares.filter((v) => v !== null);
    const total = entered.reduce((a, b) => a + b, 0);
    if (total > 10000 || (entered.length && entered.length === shares.length && total !== 10000)) {
      errors.push({field: 'parties', message: `負担の割合の和を 100% にしてください（いまは ${total / 100}%）`});
      problems.push({kind: 'deficit_share_total', totalBps: total});
    }
  }
  const partyAt = (seq) => (Number.isSafeInteger(seq) && seq >= 1 && seq <= parties.length ? parties[seq - 1] : null);

  // プロデューサーフィー（FR-EXP-REMAIN-008・009）。受け手は自社でも取引先でもよい。額は未入力（null）を残せる
  const fees = list('fees').map((item, index) => {
    const field = `fees.${index}`;
    const f = isObject(item) ? item : {};
    if (!isObject(item)) errors.push({field, message: 'フィーの行をオブジェクトで送ってください'});
    errors.push(...unknownFieldErrors(f, FEE_FIELDS, {field}));
    const partySeq = f.partySeq ?? null;
    if (partySeq === null || !partyAt(partySeq)) {
      errors.push({field: `${field}.partySeq`, message: '受け手が未選択です'});
      problems.push({kind: 'fee_party_missing', index});
    }
    const feeYen = optionalInt(errors, `${field}.feeYen`, f.feeYen, {min: 1, max: MAX_TERMS_YEN, message: 'フィーは1円〜1兆円の整数の円（税抜）で入れてください'});
    return {seq: index + 1, partySeq: partyAt(partySeq) ? partySeq : null, feeYen};
  });
  // 1つの受け取り手に付けるフィーの行は1つ（同じ受け手の2行は、どちらが契約の額か決まらない。DB も一意で断る）
  const feeParties = new Set();
  fees.forEach((f, index) => {
    if (f.partySeq === null) return;
    if (feeParties.has(f.partySeq)) {
      errors.push({field: `fees.${index}.partySeq`, message: '同じ受け手のフィーの行が2行あります（1つの受け手に1行）'});
      problems.push({kind: 'fee_party_duplicate', index});
    }
    feeParties.add(f.partySeq);
  });

  // 残金の行き先（FR-EXP-REMAIN-010〜012）
  const destinations = list('destinations').map((item, index) => {
    const field = `destinations.${index}`;
    const d = isObject(item) ? item : {};
    if (!isObject(item)) errors.push({field, message: '行き先の行をオブジェクトで送ってください'});
    errors.push(...unknownFieldErrors(d, DESTINATION_FIELDS, {field}));
    const kind = choice(errors, `${field}.kind`, d.kind, DESTINATION_KINDS, '行き先の種類');
    if (kind === null && !errors.some((e) => e.field === `${field}.kind`)) errors.push({field: `${field}.kind`, message: '行き先の種類（会社・個人・プール）を送ってください'});
    let partySeq = null;
    if (kind === 'person') {
      const party = partyAt(d.partySeq ?? null);
      if (!party || party.side !== 'external') {
        errors.push({field: `${field}.partySeq`, message: '受け手が未選択です（個人の行は取引先の受け手を選びます）'});
        problems.push({kind: 'destination_party_missing', index});
      } else partySeq = d.partySeq;
    } else if (d.partySeq !== undefined && d.partySeq !== null) {
      errors.push({field: `${field}.partySeq`, message: '受け手を選べるのは個人の行だけです'});
    }
    const shareBps = optionalInt(errors, `${field}.shareBps`, d.shareBps, {min: 1, max: 10000, message: '割合は 0.01〜100% で入れてください'});
    const amountYen = optionalInt(errors, `${field}.amountYen`, d.amountYen, {min: 1, max: MAX_TERMS_YEN, message: '額は1円〜1兆円の整数の円で入れてください'});
    const valueErrors = errors.some((e) => e.field === `${field}.shareBps` || e.field === `${field}.amountYen`);
    if (!valueErrors && (shareBps === null) === (amountYen === null)) {
      errors.push({field: `${field}.shareBps`, message: shareBps === null ? '割合か額を入れてください' : '割合か額のどちらか一方だけを入れてください'});
      problems.push({kind: 'destination_value_missing', index});
    }
    let poolHolding = null;
    let poolTarget = null;
    let poolWorkId = null;
    if (kind === 'pool') {
      poolHolding = choice(errors, `${field}.poolHolding`, d.poolHolding, POOL_HOLDINGS, 'プールの持ち方');
      poolTarget = choice(errors, `${field}.poolTarget`, d.poolTarget, POOL_TARGETS, 'プールの送り先');
      poolWorkId = optionalInt(errors, `${field}.poolWorkId`, d.poolWorkId, {min: 1, max: Number.MAX_SAFE_INTEGER, message: '送り先の作品は一覧から選んでください'});
      if (poolTarget === 'work' && poolWorkId === null && !errors.some((e) => e.field === `${field}.poolWorkId`)) errors.push({field: `${field}.poolWorkId`, message: '送り先の作品を選んでください'});
      if (poolTarget !== 'work' && poolWorkId !== null) { errors.push({field: `${field}.poolWorkId`, message: '作品を選ぶのは送り先が「作品」のときだけです'}); poolWorkId = null; }
    } else {
      for (const name of ['poolHolding', 'poolTarget', 'poolWorkId']) {
        if (d[name] !== undefined && d[name] !== null) errors.push({field: `${field}.${name}`, message: 'プールの持ち方と送り先は、プールの行にだけ入れます'});
      }
    }
    return {seq: index + 1, kind, partySeq, shareBps, amountYen, poolHolding, poolTarget, poolWorkId};
  });
  // 割合の和（FR-EXP-REMAIN-011）。行き先がすべて割合の版はちょうど 10000、割合の和は 10000 を超えない（DB も同じ決まりで断る）
  const shareRows = destinations.filter((d) => d.shareBps !== null);
  const shareTotalBps = shareRows.reduce((a, d) => a + d.shareBps, 0);
  const allShares = destinations.length > 0 && destinations.every((d) => d.shareBps !== null);
  if (shareTotalBps > 10000 || (allShares && shareTotalBps !== 10000)) {
    errors.push({field: 'destinations', message: `行き先の割合の和を 100% にしてください（いまは ${shareTotalBps / 100}%）`});
    problems.push({kind: 'destination_share_total', totalBps: shareTotalBps});
  }

  const value = {previousVersionNo, sourceDocumentId, contractChecked, feePlacement, receivingAccount, deficitBearing, parties, fees, destinations};
  return {ok: errors.length === 0, value, errors, problems};
}

// 個人・プールの行き先が、前の版より増えるところ（FR-EXP-REMAIN-028）。受け取り手ごと（個人は取引先、プールは送り先〈作品・未定・未入力〉）に、
// 行の数・割合の和・額の和を前の版と比べ、前の版に無い受け取り手か、どれかが増えたものを返す（減らす・同じのままは返さない）。
// previous・next は {parties, destinations}（termsVersionsFromRows の版か、normalizeTermsInput の value。前の版が無ければ previous は null）。
// 返り値: [{destinationKind: 'person'|'pool', change: 'recipient'|'count'|'share'|'amount'}]
export function destinationIncreases({previous = null, next}) {
  const tally = (terms, kind) => {
    const partnerOfSeq = new Map((terms?.parties ?? []).map((p) => [p.seq, p.partnerId]));
    const rows = new Map();
    for (const d of terms?.destinations ?? []) {
      if (d.kind !== kind) continue;
      const key = kind === 'person' ? `partner:${partnerOfSeq.get(d.partySeq) ?? ''}` : `pool:${d.poolTarget ?? ''}:${d.poolWorkId ?? ''}`;
      const row = rows.get(key) ?? {count: 0, shareBps: 0, amounts: []};
      row.count += 1;
      row.shareBps += d.shareBps ?? 0;
      if (d.amountYen !== null && d.amountYen !== undefined) row.amounts.push(d.amountYen);
      rows.set(key, row);
    }
    return new Map([...rows].map(([key, row]) => [key, {count: row.count, shareBps: row.shareBps, amountYen: sumShareYen(row.amounts)}]));
  };
  const out = [];
  for (const kind of ['person', 'pool']) {
    const before = tally(previous, kind);
    for (const [key, row] of tally(next, kind)) {
      const was = before.get(key);
      const change = !was ? 'recipient' : row.count > was.count ? 'count' : row.shareBps > was.shareBps ? 'share' : row.amountYen > was.amountYen ? 'amount' : null;
      if (change) out.push({destinationKind: kind, change});
    }
  }
  return out;
}

// 超過か（FR-EXP-REMAIN-028）。remainder はお金の1枚の残金（buildProjectMoney の remainder。使うのは kind・budgetExTaxYen・actualExTaxYen・
// exTaxUnknownCount で、どれも自社の取り分に依らない）、ownShare は足そうとする版の自社の取り分（ownShareOf）。残金の式は money-remainder の remainderYen
// （お金の1枚と同じ式）。判定できないとき（読んでいる間に予算書の版が変わった・予算書が無い・税抜が不明の実費の行がある・自社の取り分が未入力）は
// state を unknown にして理由を返す（超過でないと決めつけない）。返り値: {state: 'ok'|'over'|'unknown', reason, yen}
export const OVERAGE_UNKNOWN_REASONS = Object.freeze(['reading', 'no_budget', 'tax_unknown', 'own_share']);
export function overageJudgement({remainder = null, ownShare = null} = {}) {
  const unknown = (reason) => ({state: 'unknown', reason, yen: null});
  if (!remainder) return unknown('reading');
  if (remainder.kind === 'none' || remainder.budgetExTaxYen === null || remainder.budgetExTaxYen === undefined) return unknown('no_budget');
  // 税抜が不明の行が確かに0行と読めないとき（欠けた値・NaN を含む）は判定できない側に倒す
  if (!noExTaxUnknown(remainder.exTaxUnknownCount)) return unknown('tax_unknown');
  if (ownShare?.state !== 'entered') return unknown('own_share');
  const yen = remainderYen({budgetExTaxYen: remainder.budgetExTaxYen, ownShareYen: ownShare.yen, actualExTaxYen: remainder.actualExTaxYen});
  return {state: yen < 0 ? 'over' : 'ok', reason: null, yen};
}

// 超過のあいだと、超過か判定できないあいだは、個人へ払う行とプールの行を増やす版を足せない（FR-EXP-REMAIN-028。仮決め。負担を入れていても足せない。
// 計画の決定ログ 2026-11-29）。増やすは destinationIncreases（新しい受け取り手・行の数・割合・額のどれかが前の版より多い）。ほかの欄だけを直す版と、
// 個人・プールを減らす版は足せる。judgement は overageJudgement の値
export function overageProblems({judgement, increases = []}) {
  if (!increases.length || judgement.state === 'ok') return [];
  return increases.map((i) => ({kind: 'overage_destination', destinationKind: i.destinationKind, change: i.change, state: judgement.state,
    ...(judgement.reason ? {reason: judgement.reason} : {})}));
}

// 読める人と書ける人（FR-EXP-REMAIN-017・038）。読めるのは案件の「お金」の1枚と同じ（管理者と、案件の財務の権限を持つ編集担当）。
// 書けるのは管理者の人のログイン（auth_kind が person）だけ。サービストークン（AI）の呼び出しは役割が管理者でも書けない
export function termsAccess({role, financeProject = false, authKind = null, via = null} = {}) {
  const person = authKind === 'person' && via !== 'service_token';
  if (role === 'admin') return {read: true, write: person};
  return {read: role === 'editor' && financeProject === true, write: false};
}

const num = (value) => (value === null || value === undefined ? null : Number(value));

// 欄のままの版（normalizeTermsInput の value）を、版の行と同じ形にする（足す前の版の自社の取り分・取り分の額・締めの判定に使う）。
// 確かめた契約の版の番号は、足すときに受け口が入れる値（その時点の契約の最新の版の番号。無ければ null）と同じにする（移行 20261130T2211）
export function draftTerms(value, {versionNo = null, contract = null} = {}) {
  return {...value, versionNo, complete: true, contractVersionNo: contract && Number.isSafeInteger(contract.versionNo) ? contract.versionNo : null};
}

// 契約の版が、条件の版を確かめた時点より新しいか（要件の要確認5。代表が承認 2026-11-30。計画の手順9）。条件の版は、版を足した時点の受託制作の契約の
// 最新の版の番号（contractVersionNo）を持ち、「契約書で確かめた」はその版の率と総製作費までと読む。いまの契約の最新の版の番号がそれより大きければ true
// （制作委託費から出した額を未確認にする）。番号を持たない版（移行 20261130T2211 より前の版・欠けた値）は、契約の版があれば true（未確認に倒す。古い版の行は
// 書き換えない）。条件の版か契約の版が無ければ false（制作委託費がそもそも出ない）
export function contractNewer({terms = null, contract = null} = {}) {
  if (!terms || !contract) return false;
  if (!Number.isSafeInteger(contract.versionNo) || !Number.isSafeInteger(terms.contractVersionNo)) return true;
  return contract.versionNo > terms.contractVersionNo;
}

// store の行から、案件の版の並びを組み立てる（版の番号の順。子の行は連番の順）。complete は子の行の数が版の数と合うか
// （アプリは版と子の行を1回の batch で書くので揃わない版はできないが、アプリを通さない書き込みで欠けた版が残りうる。欠けた版は complete を false のまま返し、
// 使う側〈ownShareOf〉は使わずに terms_incomplete を出す）。取引先の行の法人か個人かは、その版を足した時点の型（store が行の legal_form_seq の行を
// つないだ legal_form。無ければ unverified）で、いまの取引先の型では読まない（FR-EXP-REMAIN-014）。partnerNames は取引先の ID → 名前
export function termsVersionsFromRows({versions = [], parties = [], fees = [], destinations = []}, {partnerNames = new Map()} = {}) {
  return versions.map((v) => {
    const versionNo = Number(v.version_no);
    const own = (rows) => rows.filter((r) => Number(r.version_no) === versionNo).sort((a, b) => Number(a.seq) - Number(b.seq));
    const partyRows = own(parties).map((p) => {
      const partnerId = num(p.partner_id);
      return {seq: Number(p.seq), side: p.side, partnerId, partnerName: partnerId === null ? null : partnerNames.get(partnerId) ?? null, role: p.role ?? null,
        legalForm: p.side === 'external' ? p.legal_form ?? 'unverified' : null, deficitShareBps: num(p.deficit_share_bps)};
    });
    const feeRows = own(fees).map((f) => ({seq: Number(f.seq), partySeq: Number(f.party_seq), feeYen: num(f.fee_yen)}));
    const destinationRows = own(destinations).map((d) => ({seq: Number(d.seq), kind: d.kind, partySeq: num(d.party_seq), shareBps: num(d.share_bps),
      amountYen: num(d.amount_yen), poolHolding: d.pool_holding ?? null, poolTarget: d.pool_target ?? null, poolWorkId: num(d.pool_work_id)}));
    const complete = partyRows.length === Number(v.party_count) && feeRows.length === Number(v.fee_count) && destinationRows.length === Number(v.destination_count);
    return {versionNo, feePlacement: v.fee_placement ?? null, receivingAccount: v.receiving_account ?? null, deficitBearing: v.deficit_bearing ?? null,
      sourceDocumentId: num(v.source_document_id), contractChecked: v.contract_check === 'checked', contractVersionNo: num(v.contract_version_no), complete,
      createdBy: Number(v.created_by), createdAt: v.created_at, parties: partyRows, fees: feeRows, destinations: destinationRows};
  });
}

// 版の欄の埋まり具合（モック 20 のいちばん上の枠。画面の「あと N」）。決まりではなく、まだ値の無い欄を数えるだけ
// （未入力のまま版を足せる。FR-EXP-REMAIN-004）。terms は termsVersionsFromRows の1つ（無ければ null）、contract は契約の版（無ければ null）
export function termsFillState(terms, {contract = null} = {}) {
  const t = terms;
  const destinationsFilled = Boolean(t) && t.destinations.length > 0
    && t.destinations.every((d) => (d.kind !== 'pool' || (d.poolHolding !== null && d.poolTarget !== null)))
    && (t.destinations.some((d) => d.amountYen !== null) || t.destinations.reduce((a, d) => a + (d.shareBps ?? 0), 0) === 10000);
  const boxes = [
    {key: 'document', filled: Boolean(t?.sourceDocumentId)},
    {key: 'parties', filled: Boolean(t) && t.parties.length > 0 && t.parties.every((p) => p.role !== null && (p.side === 'self' || p.legalForm !== 'unverified'))},
    {key: 'rate', filled: contract !== null && contract.markupBps !== null},
    {key: 'placement', filled: Boolean(t?.feePlacement)},
    {key: 'account', filled: Boolean(t?.receivingAccount)},
    {key: 'fees', filled: Boolean(t) && t.fees.length > 0 && t.fees.every((f) => f.feeYen !== null)},
    {key: 'destinations', filled: destinationsFilled},
    {key: 'deficit', filled: Boolean(t?.deficitBearing) && (t.deficitBearing !== 'per_recipient' || t.parties.every((p) => p.deficitShareBps !== null))},
    {key: 'check', filled: Boolean(t?.contractChecked)},
  ];
  return {boxes, left: boxes.filter((b) => !b.filled).length};
}

// 予算の内にある自社の取り分（FR-EXP-REMAIN-019・020）。自社が受け取るプロデューサーフィーの計と、制作委託費が予算書の内のときの制作委託費の和。
// 内のときに両方を引くのは二重ではない: 制作委託費は予算書の制作管理費の行、自社のフィーは予算書の別の行にあり、どちらも実費の行に現れない（FR-EXP-REMAIN-019 の式。
// 受け入れシナリオ4）。外へ払うフィーは実費の行に入った額として数え、ここでは引かない。決まらないあいだ（条件の版が無い・揃わない・内か外かが未入力・
// 自社の受け手にフィーの行が無いか額が未入力・内なのに制作委託費〈契約の版の受託費〉が未入力か契約の版が揃わない）は state を unentered にして額を null にする
// （0円で埋めず、残金から引かない）。terms は termsVersionsFromRows の1つ（無ければ null）。contract は最新の契約の版（{versionNo, markupBps, feeYen, complete}。
// 無ければ null。complete を持たない値は揃った版と読む）。
// unchecked は「契約書で確かめた」の印が無い版か、制作委託費が内で、確かめたあとに契約の版が足された版（未確認の札を付ける。FR-EXP-REMAIN-005。
// 要確認5: 内の制作委託費は取り分の項なので、契約の版が新しければ〈contractNewer〉取り分ごと未確認）
export function ownShareOf({terms = null, contract = null} = {}) {
  const base = {termsVersionNo: terms?.versionNo ?? null,
    unchecked: terms ? !terms.contractChecked || (terms.feePlacement === 'inside' && contractNewer({terms, contract})) : false, feePlacement: terms?.feePlacement ?? null};
  if (!terms) return {...base, state: 'unentered', yen: null, missing: ['terms'], selfFeeYen: null, contractFeeYen: null};
  if (!terms.complete) return {...base, state: 'unentered', yen: null, missing: ['terms_incomplete'], selfFeeYen: null, contractFeeYen: null};
  const missing = [];
  const selfParties = terms.parties.filter((p) => p.side === 'self');
  const selfSeqs = new Set(selfParties.map((p) => p.seq));
  const selfFees = terms.fees.filter((f) => selfSeqs.has(f.partySeq));
  // 自社の受け手のうち、フィーの行が無いものも未入力（0円の行として数えない）
  const feeOf = new Set(selfFees.map((f) => f.partySeq));
  if (selfFees.some((f) => f.feeYen === null) || selfParties.some((p) => !feeOf.has(p.seq))) missing.push('self_fee');
  if (terms.feePlacement === null) missing.push('fee_placement');
  let contractFeeYen = null;
  if (terms.feePlacement === 'inside') {
    if (!contract) missing.push('contract_version');
    else if (contract.complete === false) missing.push('contract_version_incomplete');
    // 率が無いか、受託費が整数の円と読めなければ（欠けた値・NaN を含む）未入力（remainder-amounts-model の commissionOf と同じ見方。
    // 受託費の無い版を 0円や率から掛け直した額で埋めない）
    else if (contract.markupBps === null || contract.markupBps === undefined || !Number.isSafeInteger(contract.feeYen)) missing.push('contract_rate');
    else contractFeeYen = contract.feeYen;
  }
  const selfFeeYen = missing.includes('self_fee') ? null : sumShareYen(selfFees.map((f) => f.feeYen));
  if (missing.length) return {...base, state: 'unentered', yen: null, missing, selfFeeYen, contractFeeYen};
  const yen = sumShareYen([selfFeeYen, terms.feePlacement === 'inside' ? contractFeeYen : 0]);
  return {...base, state: 'entered', yen, missing: [], selfFeeYen, contractFeeYen: terms.feePlacement === 'inside' ? contractFeeYen : null};
}
