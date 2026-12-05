// 案件の PL・BS の画面（ProjectPlBs.jsx。案件の「お金」の同じページの view=plbs）の純関数: 受け口の応答 → いちばん上の会社に残る額・PL の列と行
// （純額と、畳んだ総額）・BS の縦1列と説明のつかない差額の、表に出す語と額。要件は docs/requirements/expenses/project-plbs.md の FR-EXP-PLBS-002・006・016。
// 形は会社ルートの plans/_mocks/2026-11-28-production-money-line/ の 03-pl-bs.html の案A（純額を主に総額で確かめる・BS は縦1列）と 10-remainder.html の内訳。
// 額の無い行は状態の札（未接続・締め前・会社の口座・未入力・未確定・確定版なし・分けない・出せない）で出し、0円で埋めない。計算はしない（額は受け口の値を写す）
import {manYenText} from '../project-money/money-remainder.mjs';
import {dateJst} from '../../ui/format.mjs';

// セルの状態の語（額のあるセルは額）
export const CELL_TEXT = Object.freeze({no_budget: '予算書なし', draft_budget: '確定版なし', undetermined: '未確定', unentered: '未入力', over: '分けない',
  unconnected: '未接続', before_close: '締め前', incomplete: '記録の欠け', not_held: '会社の口座', unavailable: '出せない', not_recorded: '—'});
// 未接続のわけ（行のすぐ下に短く出す。何をつなげば埋まるか）
export const UNCONNECTED_TEXT = Object.freeze({account_unentered: '口座 未入力', account_not_linked: '口座の結びなし', receipts_not_linked: '入金の結びなし',
  advances_not_linked: '仮払の結びなし', payments_not_linked: '支払の記録なし', handed_not_linked: '渡したの記録なし'});
// 出せない行のわけ（つなぐ材料と締めの記録の額。FR-EXP-PLBS-009・019）
export const UNAVAILABLE_TEXT = Object.freeze({not_integer: '額が読めない', negative: '負の額', handed_over_decided: '渡した額が決めた額を超える',
  handed_without_decided: '決めた額が 0円', handed_reclose: '締め直しの差', handed_mismatch: '渡した経費が締めと違う', overflow: '桁が大きすぎる', mismatch: '純額と総額が合わない'});
// 差額を止めた理由（行の数でなく、BS 全体の基準が揃わないとき。FR-EXP-PLBS-014・020）
export const DIFFERENCE_REASON_TEXT = Object.freeze({not_reclosed: '決め直し前', incomplete_closing: '締めの記録の欠け'});
// 差額を止めている行の札の並び
const BLOCKER_ORDER = Object.freeze(['unconnected', 'before_close', 'incomplete', 'not_held', 'no_budget', 'draft_budget', 'undetermined', 'unentered', 'unavailable']);
// 制作委託費が予算書の合計の内か外か（条件の版の欄。未入力の列は札を出さない）
const PLACEMENT_TEXT = Object.freeze({inside: '予算書の内', outside: '予算書の外'});

const NET_LABELS = Object.freeze({commission: '制作委託費', selfFee: '自社のフィー', companyPart: '残金の会社分', keep: '会社に残る'});
const GROSS_LABELS = Object.freeze({received: '受け取る制作費', budget: '予算書', commissionOutside: '制作委託費（外）', actual: '実費', externalFee: 'うち外へのフィー',
  paidPerson: '個人の取り分', paidPool: 'プール', keepGross: '会社に残る', diff: '純額との差'});
const GROSS_OPS = Object.freeze({actual: '−', paidPerson: '−', paidPool: '−', keepGross: '＝'});
const BS_SECTION_LABELS = Object.freeze({asset: '資産', liability: '負債', equity: '純資産'});
const BS_LABELS = Object.freeze({cash: '案件の現預金', receivable: '未収の制作費', advance: '仮払', unpaidActual: '未払の実費', unpaidShares: '未払の取り分', keep: '会社に残る'});

// セル → 表の1マス（text・tone）。tone は minus（負の額）・stop（出せない・差額が0円でない）・state（額の無い札）・空
export function cellView(cell, {negate = false, stopIfNonZero = false} = {}) {
  if (!cell) return {text: '', tone: ''};
  if (cell.state === 'amount') {
    const yen = negate ? -cell.yen : cell.yen;
    return {text: manYenText(yen === 0 ? 0 : yen), tone: stopIfNonZero && cell.yen !== 0 ? 'stop' : !negate && cell.yen < 0 ? 'minus' : ''};
  }
  return {text: CELL_TEXT[cell.state] ?? cell.state, tone: cell.state === 'unavailable' ? 'stop' : 'state'};
}

const nowTags = (flags) => [...(flags?.prospective ? ['見込み'] : []), ...(flags?.unchecked ? ['未確認'] : [])];

// PL の列の見出し（締めは番号と日本時間の日付、いまの締めなら塗りの札。いまは見込み・未確認の札）
function columnHeads(data) {
  return data.columns.map((c) => (c.key === 'closing'
    ? {key: 'closing', label: `締め${c.closingNo}`, sub: dateJst(c.closedAt), fill: c.current, tags: []}
    : {key: 'now', label: 'いま', sub: '', fill: false, tags: nowTags(data.flags)}));
}

// 受け口の応答の全部を画面の形にする
export function plbsView(data) {
  const base = {heading: data.heading, title: data.project?.title ?? '', applicable: Boolean(data.applicable)};
  if (!data.applicable) return base;
  const heads = columnHeads(data);
  const keys = heads.map((h) => h.key);
  const overs = keys.map((key) => Boolean(data.pl.over?.[key]));
  const rowOf = (key) => data.pl.rows.find((row) => row.key === key);
  const cellsOf = (row, options) => keys.map((key) => ({key, ...cellView(row.cells[key], options)}));
  const placement = (key) => data.pl.placement[key] ?? null;

  const net = ['commission', 'selfFee', 'companyPart', 'keep'].map((key) => {
    const row = rowOf(key);
    const tags = key === 'commission' ? [...new Set(keys.map(placement).filter(Boolean).map((p) => PLACEMENT_TEXT[p]))] : [];
    if (key !== 'companyPart') return {key, op: key === 'commission' ? '' : key === 'keep' ? '＝' : '＋', eq: key === 'keep', sub: false, label: NET_LABELS[key], tags, cells: cellsOf(row)};
    // 超過（会社の負担）かどうかは列ごと（FR-EXP-PLBS-006・008）。どの列も超過なら「会社の負担」を引き、どの列も残金なら「残金の会社分」を足す。
    // 締めといまで違えば、見出しは両方の名前にし、超過の列の額に「負担」を添える（負の額を「＋」の行に黙って並べない）
    if (overs.every(Boolean)) return {key, op: '−', eq: false, sub: false, label: '会社の負担', tags, cells: cellsOf(row, {negate: true})};
    if (!overs.some(Boolean)) return {key, op: '＋', eq: false, sub: false, label: NET_LABELS.companyPart, tags, cells: cellsOf(row)};
    return {key, op: '', eq: false, sub: false, label: '残金の会社分／会社の負担', tags,
      cells: keys.map((column, i) => {
        if (!overs[i]) return {key: column, ...cellView(row.cells[column])};
        const cell = cellView(row.cells[column], {negate: true});
        return {key: column, text: row.cells[column].state === 'amount' ? `負担 ${cell.text}` : cell.text, tone: row.cells[column].state === 'amount' ? 'minus' : cell.tone};
      })};
  });
  const gross = data.pl.rows.filter((row) => row.part === 'gross').map((row) => ({key: row.key, op: GROSS_OPS[row.key] ?? '', eq: row.key === 'keepGross',
    sub: row.sub, label: GROSS_LABELS[row.key], tags: [], cells: cellsOf(row, {stopIfNonZero: row.key === 'diff'})}));

  const h = data.headline;
  const headCell = cellView(h.cell);
  const closingHead = heads.find((x) => x.key === 'closing');
  const headline = {label: '会社に残る', valueText: headCell.text, tone: headCell.tone,
    tags: h.column === 'closing' ? [{text: closingHead.label, fill: true}] : nowTags(data.flags).map((text) => ({text, fill: false})),
    closing: h.closing ? `締め${h.closing.closingNo} ${cellView(h.closing.cell).text}` : null};

  const bs = data.bs;
  const sections = bs.sections.map((s) => ({key: s.key, label: BS_SECTION_LABELS[s.key], rows: s.rows.map((row) => {
    const cell = cellView(row.cell);
    let note = row.cell.state === 'unconnected' ? UNCONNECTED_TEXT[row.cell.reasons[0]] ?? ''
      : row.cell.state === 'unavailable' ? row.cell.reasons.map((reason) => UNAVAILABLE_TEXT[reason]).filter(Boolean).join('・') : '';
    if (row.key === 'unpaidShares' && bs.decided) {
      const decided = `決めた ${cellView(bs.decided.cell).text}・締め${bs.decided.closingNo}`;
      note = note ? `${decided}・${note}` : decided;
    }
    // 口座が未入力なら、条件の画面で入れる一手（口座は条件の版の欄。FR-EXP-REMAIN-016）
    const action = row.key === 'cash' && row.cell.reasons[0] === 'account_unentered' ? {label: '条件で入れる', view: 'terms'} : null;
    return {key: row.key, label: BS_LABELS[row.key], text: cell.text, tone: cell.tone, note, action};
  })}));
  const d = bs.difference;
  const difference = d.state === 'blocked'
    ? {text: CELL_TEXT.unavailable, tone: 'state', tags: [...(d.reasons ?? []).map((reason) => DIFFERENCE_REASON_TEXT[reason] ?? reason),
      ...BLOCKER_ORDER.filter((s) => d.blockers[s]).map((s) => `${CELL_TEXT[s]} ${d.blockers[s]}`)]}
    : {...cellView(d, {stopIfNonZero: true}), tags: []};
  // 欠けた締めの記録（FR-EXP-PLBS-020）。止まっている印として見出しの下に出す（締め1 が最新に見えたまま黙らない）
  const alerts = (data.issues ?? []).filter((issue) => issue.kind === 'incomplete_closing').flatMap((issue) => issue.closingNos.map((no) => `締め${no} の記録が欠けています`));
  return {...base, heads, headline, alerts, net, gross, bs: {sections, difference: {label: '説明のつかない差額', ...difference}}};
}
