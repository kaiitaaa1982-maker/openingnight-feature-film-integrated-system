// 取り分の条件を入れる画面（RemainderTerms.jsx。案件の「お金」の下の「条件」）の純関数: 受け口の版 ⇄ 欄の文字、送る本文、外れた操作の知らせの置き場、
// いちばん上の欄の枠。形は承認されたモック plans/_mocks/2026-11-28-production-money-line/20-terms.html（会社ルート。代表 2026-11-29）。
// 言葉で説明しない（core の docs/design/ui-guidelines.md §10）: 語は値の名前と札だけ。決まり（割合の和・受け手の選び忘れ）の判定は
// remainder-terms-model の normalizeTermsInput を受け口と同じに呼び、ここに同じ判定を書かない。取り分の額（行き先の行ごとの円・残り・会社に残る額・負担）は
// お金の1枚の受け口と同じ remainder-amounts-model の remainderAmounts を欄のままの版で呼び（計画の手順8。FR-EXP-REMAIN-041）、ここで式を書かない
import {bpsToPercent, percentToBps} from '../../royalty/royalty-model.mjs';
import {formatNumberInput, isBlankInput, parseYen} from '../../ui/parse-input.mjs';
import {manYenText, sumShareYen} from '../project-money/money-remainder.mjs';
import {remainderAmounts, withholdingOf} from '../project-money/remainder-amounts-model.mjs';
import {draftTerms, normalizeTermsInput, ownShareOf, termsFillState} from './remainder-terms-model.mjs';

// 画面の語（1〜4字を目安。代表 2026-11-29 の呼び名の答え A「制作委託費」）
export const ROLE_LABELS = Object.freeze({production_company: '制作会社', production_producer: '制作プロデューサー', line_producer: 'ラインプロデューサー', producer: 'プロデューサー'});
export const ROLE_SHORT = Object.freeze({production_company: '制作会社', production_producer: '制作P', line_producer: 'ラインP', producer: 'P'});
export const KIND_LABELS = Object.freeze({company: '会社', person: '個人', pool: 'プール'});
export const HOLDING_LABELS = Object.freeze({keep_in_company: '会社に残す', carry_over: '繰り越す'});
export const DEFICIT_LABELS = Object.freeze({company_all: '制作会社が全部負う', same_ratio: '残金と同じ割合で分ける', client_contract: '発注元へ追加の契約を求める',
  per_recipient: '受け手ごとに割合を入れる'});
export const ACCOUNT_LABELS = Object.freeze({project_account: '案件の口座', company_account: '会社の口座'});
export const PLACEMENT_LABELS = Object.freeze({inside: '内', outside: '外'});
export const LEGAL_LABELS = Object.freeze({corporation: '法人', individual: '個人'});
// いちばん上の枠（モック 20 の10の枠）。key は termsFillState の欄と、画面の節の名前
export const BOX_LABELS = Object.freeze({document: '原本', parties: '受け手', rate: '委託費', placement: '内外', account: '口座', fees: 'フィー', destinations: '行き先',
  deficit: '赤字', check: '確かめ', version: '版'});
// 枠を押したときに移る節
export const BOX_CARD = Object.freeze({document: 'document', parties: 'parties', rate: 'rate', placement: 'rate', account: 'account', fees: 'fees',
  destinations: 'destinations', deficit: 'deficit', check: 'save', version: 'save'});

export const SELF_VALUE = 'self';
const partnerValue = (id) => `p:${id}`;
export const partyChoice = (party) => (party.side === 'self' ? SELF_VALUE : party.side === 'external' && party.partnerId ? partnerValue(party.partnerId) : '');

let nextKey = 0;
const key = (prefix) => `${prefix}${++nextKey}`;

export const emptyParty = () => ({key: key('p'), choice: '', role: '', legalForm: '', deficitShare: ''});
export const emptyFee = () => ({key: key('f'), party: '', yen: ''});
export const emptyDestination = (kind) => ({key: key('d'), kind, party: '', mode: 'pct', value: '', poolHolding: '', poolTarget: '', poolWorkId: ''});

// 欄の初めの値。いまの版があればその値（版を改める入力の元）。無ければ空（既定の値を持たない。FR-EXP-REMAIN-004）。
// 「契約書で確かめた」は前の版から引き継がない（行き先や額を直した版に、確かめた印を自動で付けない。要件の要確認2 の仮置き (d)）。
// 取引先の法人か個人かは欄を空にして、いまの取引先の型を見せる（版の値はその版を足した時点の型。前の時点の型を送り直して、いまの型を戻さない）
export function formFromTerms(current) {
  if (!current) {
    return {sourceDocumentId: '', contractChecked: false, feePlacement: '', receivingAccount: '', deficitBearing: '', parties: [], fees: [], destinations: []};
  }
  const parties = current.parties.map((p) => ({key: key('p'), choice: partyChoice(p), role: p.role ?? '', legalForm: '',
    deficitShare: p.deficitShareBps === null ? '' : bpsToPercent(p.deficitShareBps)}));
  const keyOfSeq = (seq) => (seq === null ? '' : parties[seq - 1]?.key ?? '');
  return {
    sourceDocumentId: current.sourceDocumentId === null ? '' : String(current.sourceDocumentId),
    contractChecked: false,
    feePlacement: current.feePlacement ?? '', receivingAccount: current.receivingAccount ?? '', deficitBearing: current.deficitBearing ?? '',
    parties,
    fees: current.fees.map((f) => ({key: key('f'), party: keyOfSeq(f.partySeq), yen: f.feeYen === null ? '' : formatNumberInput(f.feeYen)})),
    destinations: current.destinations.map((d) => ({key: key('d'), kind: d.kind, party: keyOfSeq(d.partySeq), mode: d.amountYen !== null ? 'yen' : 'pct',
      value: d.amountYen !== null ? formatNumberInput(d.amountYen) : d.shareBps === null ? '' : bpsToPercent(d.shareBps),
      poolHolding: d.poolHolding ?? '', poolTarget: d.poolTarget === 'undecided' ? 'undecided' : d.poolTarget === 'work' ? String(d.poolWorkId) : '', poolWorkId: ''})),
  };
}

const orNull = (text) => (isBlankInput(text) ? null : text);
const percentOrRaw = (text) => {
  if (isBlankInput(text)) return {ok: true, value: null};
  const bps = percentToBps(text);
  return bps === null ? {ok: false} : {ok: true, value: bps};
};

// 欄の文字を受け口の本文にする（POST …/remainder-terms/versions）。読めない欄（数でない額・割合）は送らずに parseErrors に出す（その欄の所に知らせる）。
// partners は取引先の一覧（いまの法人か個人か）。法人か個人かは、いまの型と違う値だけを送る（同じ値を二度入れない）
export function termsBody(form, {previousVersionNo = 0, partners = []} = {}) {
  const parseErrors = [];
  const legalOf = new Map(partners.map((p) => [p.id, p.legalForm]));
  const seqOf = new Map(form.parties.map((p, i) => [p.key, i + 1]));
  const parties = form.parties.map((p, i) => {
    const external = p.choice.startsWith('p:');
    const partnerId = external ? Number(p.choice.slice(2)) : null;
    const share = percentOrRaw(p.deficitShare);
    if (!share.ok) parseErrors.push({card: 'deficit', at: `parties.${i}.deficitShare`, message: '割合は「40」のように % の数で入れてください'});
    const row = {side: p.choice === SELF_VALUE ? 'self' : external ? 'external' : null, ...(external ? {partnerId} : {}), role: orNull(p.role)};
    if (external && p.legalForm && p.legalForm !== legalOf.get(partnerId)) row.legalForm = p.legalForm;
    if (form.deficitBearing === 'per_recipient' && share.ok && share.value !== null) row.deficitShareBps = share.value;
    return row;
  });
  const fees = form.fees.map((f, i) => {
    const yen = parseYen(f.yen, {allowNegative: false});
    if (!yen.ok) parseErrors.push({card: 'fees', at: `fees.${i}.yen`, message: yen.error});
    return {partySeq: seqOf.get(f.party) ?? null, feeYen: yen.ok ? yen.value : null};
  });
  const destinations = form.destinations.map((d, i) => {
    const row = {kind: d.kind};
    if (d.kind === 'person') row.partySeq = seqOf.get(d.party) ?? null;
    if (d.mode === 'yen') {
      const yen = parseYen(d.value, {allowNegative: false});
      if (!yen.ok) parseErrors.push({card: 'destinations', at: `destinations.${i}.value`, message: yen.error});
      else if (yen.value !== null) row.amountYen = yen.value;
    } else {
      const share = percentOrRaw(d.value);
      if (!share.ok) parseErrors.push({card: 'destinations', at: `destinations.${i}.value`, message: '割合は「60」のように % の数で入れてください（小数は2桁まで）'});
      else if (share.value !== null) row.shareBps = share.value;
    }
    if (d.kind === 'pool') {
      if (d.poolHolding) row.poolHolding = d.poolHolding;
      if (d.poolTarget === 'undecided') row.poolTarget = 'undecided';
      else if (d.poolTarget) { row.poolTarget = 'work'; row.poolWorkId = Number(d.poolTarget); }
    }
    return row;
  });
  const body = {previousVersionNo: Number(previousVersionNo ?? 0), sourceDocumentId: form.sourceDocumentId ? Number(form.sourceDocumentId) : null,
    contractChecked: Boolean(form.contractChecked), feePlacement: orNull(form.feePlacement), receivingAccount: orNull(form.receivingAccount),
    deficitBearing: orNull(form.deficitBearing), parties, fees, destinations};
  return {body, parseErrors};
}

// 外れた操作の知らせを、節ごとにまとめる（受け口と同じ normalizeTermsInput の外れの種類から。FR-EXP-REMAIN-042）。
// 返り値: {節: [{kind, text, fix（直し方の一手。無ければ null）, at（赤い枠にする欄。無ければ空）}]}
export function termsProblems(form, {previousVersionNo = 0, partners = []} = {}) {
  const {body, parseErrors} = termsBody(form, {previousVersionNo, partners});
  const checked = normalizeTermsInput(body);
  const out = {};
  const put = (card, item) => { (out[card] ??= []).push(item); };
  for (const e of parseErrors) put(e.card, {kind: 'parse', text: e.message, fix: null, at: [e.at]});
  for (const p of checked.problems) {
    if (p.kind === 'check_without_document') put('save', {kind: p.kind, text: '原本が未選択', fix: 'document', at: []});
    if (p.kind === 'party_partner_missing') put('parties', {kind: p.kind, text: '取引先が未選択', fix: null, at: [`parties.${p.index}.choice`]});
    if (p.kind === 'fee_party_missing') put('fees', {kind: p.kind, text: '受け手が未選択', fix: null, at: [`fees.${p.index}.party`]});
    if (p.kind === 'fee_party_duplicate') put('fees', {kind: p.kind, text: '同じ受け手が2行', fix: null, at: [`fees.${p.index}.party`]});
    if (p.kind === 'destination_party_missing') put('destinations', {kind: p.kind, text: '受け手が未選択', fix: null, at: [`destinations.${p.index}.party`]});
    if (p.kind === 'destination_value_missing') put('destinations', {kind: p.kind, text: '割合か額が未入力', fix: null, at: [`destinations.${p.index}.value`]});
    if (p.kind === 'destination_share_total') {
      const diff = 10000 - p.totalBps;
      put('destinations', {kind: p.kind, text: `和 ${bpsToPercent(p.totalBps)}%。${diff > 0 ? `${bpsToPercent(diff)}% が行き先なし` : `${bpsToPercent(-diff)}% 多い`}`,
        fix: diff > 0 ? 'share_rest_to_company' : 'share_over_from_company', at: form.destinations.map((d, i) => (d.mode === 'pct' ? `destinations.${i}.value` : null)).filter(Boolean)});
    }
    if (p.kind === 'deficit_share_total') put('deficit', {kind: p.kind, text: `和 ${bpsToPercent(p.totalBps)}%`, fix: null, at: []});
  }
  // 読めない値の欄は、値の未入力として重ねて知らせない
  const parsed = new Set(parseErrors.map((e) => e.at));
  for (const card of Object.keys(out)) {
    out[card] = out[card].filter((item) => item.kind === 'parse' || !item.at.length || !item.at.every((at) => parsed.has(at)));
    if (!out[card].length) delete out[card];
  }
  // 節に出す外れが無いのに通らない本文（画面の欄からは起きない形）は、受け口の文のまま節の外に出す
  const otherErrors = checked.ok || Object.keys(out).length ? [] : checked.errors.map((e) => e.message);
  return {cards: out, ok: checked.ok && parseErrors.length === 0, body, otherErrors};
}

// 「残りを会社へ」「多い分を会社から引く」（FR-EXP-REMAIN-024・042）。割合の行の和を 100% にそろえるよう、会社の割合の行を直す（会社の割合の行が無ければ足す）。
// 引けない（会社の割合が足りない）ときは form をそのまま返す。額は計算しない（割合の bp の整数だけ）
export function fixShareTotal(form) {
  const shares = form.destinations.map((d) => (d.mode === 'pct' ? percentToBps(d.value) ?? 0 : 0));
  const total = shares.reduce((a, b) => a + b, 0);
  const diff = 10000 - total;
  if (diff === 0) return form;
  const at = form.destinations.findIndex((d) => d.kind === 'company' && d.mode === 'pct');
  if (at < 0) {
    if (diff < 0) return form;
    return {...form, destinations: [{...emptyDestination('company'), value: bpsToPercent(diff)}, ...form.destinations]};
  }
  const next = shares[at] + diff;
  if (next < 1) return form;
  return {...form, destinations: form.destinations.map((d, i) => (i === at ? {...d, value: bpsToPercent(next)} : d))};
}

// 多い分を会社から引けるか（会社の割合の行が、多い分より大きい）
export function canTakeOverFromCompany(form) {
  const shares = form.destinations.map((d) => (d.mode === 'pct' ? percentToBps(d.value) ?? 0 : 0));
  const over = shares.reduce((a, b) => a + b, 0) - 10000;
  return over > 0 && form.destinations.some((d, i) => d.kind === 'company' && d.mode === 'pct' && shares[i] > over);
}

// 行き先の割合の和（欄のすぐ下に出す。読めない割合は数えない）。割合の行が無ければ null
export function shareTotalText(form) {
  const rows = form.destinations.filter((d) => d.mode === 'pct');
  if (!rows.length) return null;
  return `${bpsToPercent(rows.reduce((a, d) => a + (percentToBps(d.value) ?? 0), 0))}%`;
}

// フィーの計（欄のすぐ下に出す。読めない額と空の額は数えない）。行が無ければ null
export function feeTotalText(form) {
  if (!form.fees.length) return null;
  const values = form.fees.map((f) => parseYen(f.yen, {allowNegative: false})).filter((r) => r.ok && r.value !== null).map((r) => r.value);
  return manYenText(sumShareYen(values));
}

// いちばん上の枠（モック 20）。欄の文字から版の形を作り、termsFillState で数える（未入力の欄を残したまま版を足せる。数えるだけ）。
// 最後の枠「版」は、いまの欄が版として足してあるか（直していない）
export function goalBoxes(form, {partners = [], contract = null, saved = false} = {}) {
  const {body} = termsBody(form, {partners});
  const legalOf = new Map(partners.map((p) => [p.id, p.legalForm]));
  const draft = {
    sourceDocumentId: body.sourceDocumentId, contractChecked: body.contractChecked, feePlacement: body.feePlacement, receivingAccount: body.receivingAccount,
    deficitBearing: body.deficitBearing,
    parties: body.parties.map((p) => ({side: p.side, role: p.role, legalForm: p.side === 'external' ? p.legalForm ?? legalOf.get(p.partnerId) ?? 'unverified' : null,
      deficitShareBps: p.deficitShareBps ?? null})),
    fees: body.fees.map((f) => ({feeYen: f.feeYen})),
    destinations: body.destinations.map((d) => ({kind: d.kind, shareBps: d.shareBps ?? null, amountYen: d.amountYen ?? null, poolHolding: d.poolHolding ?? null,
      poolTarget: d.poolTarget ?? null})),
  };
  const fill = termsFillState(draft, {contract});
  const boxes = [...fill.boxes, {key: 'version', filled: saved}].map((b) => ({...b, label: BOX_LABELS[b.key], card: BOX_CARD[b.key]}));
  return {boxes, left: boxes.filter((b) => !b.filled).length};
}

// 欄の文字のままの版で決まる、予算の内にある自社の取り分（超過かの判定に使う。受け口と同じ ownShareOf。contract は契約の版の要約）
export function formOwnShare(form, {partners = [], contract = null} = {}) {
  const {value} = normalizeTermsInput(termsBody(form, {partners}).body);
  return ownShareOf({terms: draftTerms(value, {contract}), contract});
}

// 超過か判定できない理由の語（札「判定できない」と並べる）と、直し方の一手
const UNKNOWN_TEXT = Object.freeze({reading: '予算書が変わった', no_budget: '予算書なし', tax_unknown: '税抜が不明の実費', own_share: '自社の取り分 未入力'});
// 個人・プールを足す操作が外れたときの知らせ（FR-EXP-REMAIN-028・042）。judgement は remainder-terms-model の overageJudgement の値か、
// 受け口の 409 の details.overage。ownShare は欄の自社の取り分（own_share のとき、どの欄へ移るかを決める）。超過でも判定できないでもなければ null
export function overageNotice(judgement, kind, {ownShare = null} = {}) {
  if (!judgement || judgement.state === 'ok') return null;
  const what = `${KIND_LABELS[kind] ?? '個人・プール'}は足せません`;
  if (judgement.state === 'over') {
    return {kind: 'overage', tag: null, text: `${judgement.yen === null ? '超過' : `超過 ${manYenText(-judgement.yen)}`}。${what}`, fix: null, at: []};
  }
  const fix = judgement.reason === 'own_share'
    ? ((ownShare?.missing ?? []).every((m) => m === 'self_fee') ? 'go_fees' : 'go_rate')
    : judgement.reason === 'reading' ? 'reload' : 'open_money';
  return {kind: 'overage', tag: '判定できない', text: `${UNKNOWN_TEXT[judgement.reason] ?? ''}。${what}`, fix, at: []};
}

// 行き先の節の見出しの右（残金か超過）。欄のままの版の取り分の額（formAmounts）の見出しの残金（remainderView。式は remainder-amounts-model の中で
// お金の1枚と同じ remainderYen）を表示の形にするだけ。自社の取り分が決まらなければ引く前の額に札「取り分 未入力」を添える（0円として引かない）。
// 税抜が不明の実費があれば未確定、確定版が無ければ「下書きとの差」（残金と呼ばない）。予算書が無ければ null
export function remainderHeadText(amounts) {
  const view = amounts?.remainderView;
  if (!view || view.kind === 'none') return null;
  if (view.yen === null) return {text: '残金 未確定', red: false, tag: null};
  const draft = view.kind !== 'remainder';
  const over = !draft && view.yen < 0;
  return {text: `${draft ? '下書きとの差' : over ? '超過' : '残金'} ${manYenText(over ? -view.yen : view.yen)}`, red: over, tag: view.ownShareDeducted ? null : '取り分 未入力'};
}

// 欄の文字のままの版で出す取り分の額（お金の1枚の受け口と同じ remainderAmounts。FR-EXP-REMAIN-041）。money はお金の1枚の受け口の応答。
// 自社の取り分は欄のままの版から（formOwnShare と同じ ownShareOf）。お金の1枚が無ければ null
export function formAmounts(form, {money = null, partners = [], contract = null} = {}) {
  if (!money?.remainder) return null;
  const {value} = normalizeTermsInput(termsBody(form, {partners}).body);
  const terms = draftTerms(value, {contract});
  return remainderAmounts({remainder: money.remainder, ownShare: ownShareOf({terms, contract}), terms, contract,
    managementFeeYen: money.budget?.totals?.managementFeeYen ?? null});
}

// 行き先の行の円の額（割合の行のすぐ右。手順7 で外した額を、取り分の額から出す）。額を出せないとき・額の行は空
export function destinationYenText(amounts, index, form) {
  if (amounts?.state !== 'ready' || form.destinations[index]?.mode !== 'pct') return '';
  const yen = amounts.destinations[index]?.yen;
  return yen === null || yen === undefined ? '' : manYenText(yen);
}

// 行き先の欄の下に、割合の和と並べて出す値（残り・多い・会社に残る）。額を出せないあいだは出さない
export function amountsUnderTexts(amounts) {
  if (!amounts || amounts.state === 'unavailable') return {left: null, keep: null};
  // 会社に残る額。出せないとき（材料の食い違い）は「計算できない」を赤で（値は出さない）
  const keep = {text: amounts.keep.state === 'entered' ? manYenText(amounts.keep.yen) : amounts.keep.state === 'unavailable' ? '計算できない' : '未入力',
    minus: (amounts.keep.state === 'entered' && amounts.keep.yen < 0) || amounts.keep.state === 'unavailable'};
  if (amounts.state === 'over') return {left: null, keep};
  const left = amounts.leftYen < 0 ? {label: '多い', text: manYenText(-amounts.leftYen), stop: true} : {label: '残り', text: manYenText(amounts.leftYen), stop: false};
  return {left, keep};
}

// 超過のときの負担の額（赤字の節。選んだ形で出せるときだけ）。rows は {key, who, text}
export function deficitRowsText(amounts, form, partners = []) {
  if (amounts?.state !== 'over' || amounts.deficit?.state !== 'entered') return [];
  return amounts.deficit.rows.map((row) => {
    const party = row.partySeq ? form.parties[row.partySeq - 1] : null;
    const who = row.bearer === 'client' ? '発注元' : row.bearer === 'company' && !party ? '自社'
      : party ? partyLabel(party, partners) || '受け手' : row.destinationSeq ? KIND_LABELS[form.destinations[row.destinationSeq - 1]?.kind] ?? '' : '';
    return {key: row.key, who, text: manYenText(row.yen)};
  });
}

// 源泉の札（FR-EXP-REMAIN-037。個人の行き先と、外の受け取り手のフィー）。form の行から決める
export const destinationWithholding = (row) => withholdingOf({destinationKind: row.kind}) !== null;
export const feeWithholding = (fee, form) => {
  const party = form.parties.find((p) => p.key === fee.party);
  return withholdingOf({partySide: party?.choice?.startsWith('p:') ? 'external' : party?.choice === SELF_VALUE ? 'self' : null}) !== null;
};

// 制作委託費の節（契約の版の率と受託費を読むだけ。FR-EXP-REMAIN-006・043）
export function rateCard(contract) {
  if (!contract) return {rate: '', fee: '', tag: '', action: 'navigate', actionLabel: '率を入れる'};
  const unentered = contract.markupBps === null;
  return {rate: unentered ? '' : `${bpsToPercent(contract.markupBps)}%`, fee: unentered ? '' : contract.feeYen === 0 ? 'なし' : manYenText(contract.feeYen),
    tag: `契約の版${contract.versionNo}`, action: 'edit', actionLabel: unentered ? '率を入れる' : '率を直す'};
}

// 率を直した契約の版の本文（POST /api/planning/projects/:projectId/contract-versions）。総製作費・節目・契約書の参照は最新の版から写し、率だけを変える。
// 空の率は未入力（null）。読めない・幅の外の率は送らずに理由を返す（幅の判定は受け口と同じ 0〜100%）
export function rateVersionBody(contract, rateText) {
  if (isBlankInput(rateText)) return {ok: true, body: rateBody(contract, null)};
  const bps = percentToBps(rateText);
  if (bps === null || bps > 10000) return {ok: false, error: `${String(rateText).trim()} は入りません。0〜100%`};
  return {ok: true, body: rateBody(contract, bps)};
}
const rateBody = (contract, markupBps) => ({previousVersionNo: contract.versionNo, budgetYen: contract.budgetYen, markupBps,
  milestones: contract.milestones.map((m) => ({dueOn: m.dueOn, shareBps: m.shareBps})), contractReference: contract.contractReference ?? null});

// 受け手の行の名前（フィー・個人の行の選択肢）。自社は「自社」
export function partyLabel(party, partners) {
  const role = party.role ? `・${ROLE_SHORT[party.role]}` : '';
  if (party.choice === SELF_VALUE) return `自社${role}`;
  const partner = partners.find((p) => partnerValue(p.id) === party.choice);
  return partner ? `${partner.name}${role}` : '';
}
