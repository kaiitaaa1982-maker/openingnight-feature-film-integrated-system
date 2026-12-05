// お金の1枚の「決める」（締め）の画面の純関数（会社ルートの plans/2026-11-28-production-money-line.md の手順9。形は承認されたモック
// plans/_mocks/2026-11-28-production-money-line/10-remainder.html の行き先のカードと「決める」）。要件 FR-EXP-REMAIN-024・040〜042・044・046。
// 受け口の締められないわけ → その場所に出す短い語と直し方の一手、行き先のカードで直す欄 ⇄ 条件の版の本文（条件の画面と同じ remainder-terms-screen-model を使う）、
// 「残りを会社へ」「多い分を会社から引く」の直し方、「決める」で送る本文を持つ。言葉で説明しない（core の docs/design/ui-guidelines.md §10）:
// 決まりは先回りして書かず、押して外れたときにだけ出す。額は受け口と同じ純関数の値を表示の形にするだけで、式を書かない
import {bpsToPercent} from '../../royalty/royalty-model.mjs';
import {dateTimeJst} from '../../ui/format.mjs';
import {formatNumberInput} from '../../ui/parse-input.mjs';
import {manYenText, sumShareYen} from '../project-money/money-remainder.mjs';
import {emptyDestination, fixShareTotal, formFromTerms} from '../remainder-terms/remainder-terms-screen-model.mjs';

// 直し方の一手。left_to_company・over_from_company はカードの行を直す、check はカードで「契約書で確かめた」を付ける、confirm・tax は止まっている段のカードへ、
// budget は予算書へ、terms は条件の画面へ
export const CLOSE_FIXES = Object.freeze(['left_to_company', 'over_from_company', 'check', 'confirm', 'tax', 'budget', 'terms']);

// 受け口の締められないわけ（remainder-close-model の closeProblems の値）→ カードに出す知らせ [{kind, text, fix}]
export function closeProblemItems(problems = []) {
  return problems.filter((p) => p.kind !== 'not_contract').map((p) => {
    switch (p.kind) {
      case 'no_budget': return {kind: p.kind, text: '予算書なし', fix: 'budget'};
      case 'draft_budget': return {kind: p.kind, text: '予算書の確定版なし', fix: 'budget'};
      case 'unconfirmed': return {kind: p.kind, text: p.count === null ? '実費に未確認の行' : `実費に未確認が ${p.count}行`, fix: 'confirm'};
      case 'tax_unknown': return {kind: p.kind, text: p.count === null ? '税抜 不明の行' : `税抜 不明 ${p.count}行`, fix: 'tax'};
      case 'no_terms': return {kind: p.kind, text: '条件なし', fix: 'terms'};
      case 'own_share': return {kind: p.kind, text: '自社の取り分 未入力', fix: 'terms'};
      case 'unchecked': return {kind: p.kind, text: '条件が未確認', fix: 'check'};
      case 'contract_newer': return {kind: p.kind, text: `契約の版${p.contractVersionNo} を未確認`, fix: 'check'};
      case 'management_fee_diff': return {kind: p.kind, text: `制作管理費と委託費の差 ${manYenText(p.diffYen)}`, fix: 'budget'};
      case 'commission': return {kind: p.kind, text: '制作委託費 未入力', fix: 'terms'};
      case 'allocation': return p.leftYen > 0
        ? {kind: p.kind, text: `${manYenText(p.leftYen)} が行き先なし`, fix: 'left_to_company'}
        : p.leftYen < 0 ? {kind: p.kind, text: `${manYenText(-p.leftYen)} 多く割り振っています`, fix: 'over_from_company'}
          : {kind: p.kind, text: '行き先の額 未入力', fix: null};
      case 'no_destinations': return {kind: p.kind, text: '行き先 未入力', fix: 'left_to_company'};
      case 'legal_form': return {kind: p.kind, text: '個人の法人か個人か 未確認', fix: 'terms'};
      case 'pool': return {kind: p.kind, text: 'プールの持ち方 未入力', fix: 'terms'};
      case 'deficit': return {kind: p.kind, text: p.state === 'unreadable' ? '負担 判定できない' : '負担 未入力', fix: 'terms'};
      case 'deficit_collection': return {kind: p.kind, text: '個人・発注元の負担は未決', fix: 'terms'};
      case 'keep_unavailable': return {kind: p.kind, text: '会社に残る 計算できない', fix: null};
      case 'keep_unentered': return {kind: p.kind, text: '会社に残る 未入力', fix: 'terms'};
      case 'unchanged': return {kind: p.kind, text: `締め${p.closingNo} と同じ`, fix: null};
      case 'incomplete_closing': return {kind: p.kind, text: `締め${p.closingNos.join('・')} の行が欠けています`, fix: null};
      default: return {kind: p.kind, text: p.kind, fix: null};
    }
  });
}

// カードで直す欄の初めの値。いまの条件の版の欄（条件の画面と同じ formFromTerms）に、「契約書で確かめた」を、版が確かめてあって確かめたあとに
// 契約の版が足されていないときだけ引き継ぐ（inherited。行を直したら外す。直した版に確かめた印を自動で付けない。要件の要確認2 の (d)・要確認5）
export function closeFormFrom(termsData) {
  const form = formFromTerms(termsData?.current ?? null);
  const inherited = Boolean(termsData?.current?.contractChecked) && !termsData?.contractStale;
  return {form: {...form, contractChecked: inherited}, inherited};
}

// 「残りを会社へ」「多い分を会社から引く」（FR-EXP-REMAIN-024。人が押したときだけ寄せる）。行き先がすべて割合なら、会社の割合の行を和 100% にそろえる
// （条件の画面と同じ fixShareTotal）。額の行があれば、会社の行を額の行にして、いまの額に残り（負なら多い分）を足す。会社の行が無ければ、残りのときだけ
// 会社の額の行を足す。amounts は欄のままの版の取り分の額（remainderAmounts）。直せないとき（多い分が会社の行より大きいなど）は form をそのまま返す
export function fixLeftToCompany(form, amounts) {
  if (!form.destinations.length) return {...form, destinations: [companyRow(form, null)]};
  const left = amounts?.leftYen;
  if (!Number.isSafeInteger(left) || left === 0 || amounts?.state !== 'ready') return form;
  if (form.destinations.every((d) => d.mode === 'pct')) return fixShareTotal(form);
  const at = form.destinations.findIndex((d) => d.kind === 'company');
  if (at < 0) return left > 0 ? {...form, destinations: [companyRow(form, left), ...form.destinations]} : form;
  const current = amounts.destinations[at]?.yen;
  if (!Number.isSafeInteger(current)) return form;
  const next = sumShareYen([current, left]);
  if (next < 0) return form;
  if (next === 0) return {...form, destinations: form.destinations.filter((_, i) => i !== at)};
  return {...form, destinations: form.destinations.map((d, i) => (i === at ? {...d, mode: 'yen', value: formatNumberInput(next)} : d))};
}
// 会社の行（額が null なら 100% の割合の行、額があればその額の行）
const companyRow = (form, yen) => ({...emptyDestination('company'), mode: yen === null ? 'pct' : 'yen', value: yen === null ? bpsToPercent(10000) : formatNumberInput(yen)});

// 直し方の一手を押せるか（多い分は会社の行がその額より大きいときだけ引ける）
export function canFixLeft(form, amounts) {
  return fixLeftToCompany(form, amounts) !== form;
}

// 「決める」で送る本文（POST …/remainder-closings）。view はお金の1枚の受け口の応答（close.expect・close.latestNo）、amounts は画面に出している取り分の額
// （カードで直していれば欄のままの版で出した額）。terms はカードで直したときの条件の版の本文（無ければ省く）
export function closeRequestBody({view, amounts, terms = null}) {
  const expect = view.close.expect;
  return {previousClosingNo: view.close.latestNo, budgetVersionNo: expect.budgetVersionNo, termsVersionNo: expect.termsVersionNo,
    contractVersionNo: expect.contractVersionNo, remainderYen: amounts?.remainderView?.yen ?? null,
    companyKeepYen: amounts?.keep?.state === 'entered' ? amounts.keep.yen : null, ...(terms ? {terms} : {})};
}

// 畳んだ内訳の「締め」（FR-EXP-REMAIN-033）。新しい記録が上。行は 締めの番号と日時・残金（超過）・会社に残る額。記録が無ければ null。
// 日時は受け口の closedAt（UTC の 'YYYY-MM-DD HH:MM:SS'）を日本時間にする（日本時間の 0〜9時に締めると UTC と日付が変わる）
export function closingDetails(view) {
  const closings = view.close?.closings ?? [];
  if (!closings.length) return null;
  const rows = [...closings].reverse().map((c) => ({key: `c${c.closingNo}`, label: `締め${c.closingNo}`, at: dateTimeJst(c.closedAt),
    remainder: c.remainderYen < 0 ? `超過 ${manYenText(-c.remainderYen)}` : `残金 ${manYenText(c.remainderYen)}`, keep: manYenText(c.companyKeepYen),
    current: c.closingNo === view.close.latestNo && view.close.state === 'closed'}));
  return {total: `締め${view.close.latestNo}`, rows};
}

// 欄のままの版で出した取り分の額に、受け取り手の取引先の名前を添える（欄の版は名前を持たないので、帯とカードに「ラインP」だけが出ないように）。
// partners は条件の受け口の取引先の一覧。額には触れない
export function amountsWithNames(amounts, partners = []) {
  if (!amounts) return amounts;
  const nameOf = (id) => (id === null || id === undefined ? null : partners.find((p) => p.id === id)?.name ?? null);
  const named = (row) => ({...row, partnerName: row.partnerName ?? nameOf(row.partnerId)});
  return {...amounts, destinations: amounts.destinations.map(named), fees: (amounts.fees ?? []).map(named),
    deficit: amounts.deficit && {...amounts.deficit, rows: amounts.deficit.rows.map(named)}};
}
