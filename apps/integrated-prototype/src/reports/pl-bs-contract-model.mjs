// 会社の PL・BS（pl-bs-model.mjs の buildPlBs）に入れる受託制作の締めた案件の段（会社ルートの plans/2026-11-28-production-money-line.md の手順11。
// 要件 docs/requirements/accounting/company-profit.md の FR-ACCT-PROFIT-014・015）と、受託制作の制作費の預り金（手順11b。FR-ACCT-PROFIT-024・025）の名前・注記と、画面へ返す形。
// 材料は会社の受託の段（src/expenses/project-plbs/contract-company-model.mjs の contractCompany の値）で、額は写すだけ。DB・時刻・環境変数を読まない
import {sumShareYen} from '../expenses/project-money/money-remainder.mjs';

// 行の名前（計上の PL は売上高の「受託制作」の行と3つの内訳の行、入金の PL は利益に入れない未確定の行）
export const CONTRACT_PRODUCTION_LABELS = Object.freeze({keep: '受託制作（締めた案件の会社に残る額）', commission: '制作委託費', selfFee: '自社のフィー',
  companyPart: '残金の会社分', cash: '受託制作（締めた案件の会社に残る額。入金ベースは未確定・利益に入れない）'});
export const CONTRACT_DETAIL_KEYS = Object.freeze(['commission', 'selfFee', 'companyPart']);
export const CONTRACT_SERIES_KEYS = Object.freeze(['commission', 'selfFee', 'companyPart', 'keep']);
export const CONTRACT_NOTES = Object.freeze({
  accrual: '売上高の「受託制作」は、締めた案件の会社に残る額（制作委託費＋自社のフィー＋残金の会社分）を、締めた月（日本時間）に入れています。締め直すと、その案件の額は新しい締めの月へ移ります（前の締めの月の額は変わります）。締める前の分は見込みとして利益に入れていません。',
  cash: '受託制作の締めた案件の会社に残る額は、入金ベースでは利益に入れず未確定の行に出しています（受託の入金と実費の支払を案件に結ぶ記録が無く、入金の月を決められないため）。',
});

// 受託制作の制作費の預り金（計画の手順11b。代表の答え 2026-12-03「売上から外し、預り金として BS に置く」。要件 FR-ACCT-PROFIT-024・025）。
// 型「受託制作」の案件の作品（works[].contract）への制作費の請求の売上明細と入金は売上に入れず、入金を会社 BS の負債「受託制作の預り金」に置き、
// 締めた月に会社に残る額（売上高の「受託制作」の行と同じ額）だけ減らす。実費・取り分の支払で減る分は、支払を案件に結ぶ記録が無いあいだ引かない（未接続）
export const CONTRACT_DEPOSIT_KEY = 'contract_deposit';
// 作品別 PL・作品別の残高の区分の名前（受託制作の案件の作品）
export const CONTRACT_WORK_KIND_LABEL = '受託制作の作品';
export const CONTRACT_DEPOSIT_LABELS = Object.freeze({
  deposit: '受託制作の預り金',
  depositNote: '受託制作の作品への請求の入金（税込）−締めて会社に残る額（売上へ振り替え）−取り分の渡す（個人へ払う取り分の経費。未払へ振り替え）。実費の支払では減らしていない（未接続）',
  unconnectedHint: '受託制作の預り金が実費の支払で減る分（実費の支払を案件に結ぶ記録が無い）',
  unreceived: '受託制作の制作費の請求で未入金のもの（参考）',
  unreceivedNote: '受託制作の案件の作品への請求（売上明細・税込）−入金。制作費は売上でないので売掛金に入れず、BSの合計に入れていません',
  expensesHint: '受託制作の作品の経費（会社のPLから外した税込の額。支払で預り金を減らしていない）',
});
const yenText = (yen) => `${yen.toLocaleString('ja-JP')}円`;

// 外した受託制作の売上明細・入金・経費の注記（計画の手順11b。代表 2026-12-03）。会社全体を見てよい人には件数と額（companyNotes）、
// 作品の範囲だけを見る人には件数と額の無い一文（notes）を出す。基準ごとの文の頭で、入金の画面から計上の注記を外す（pl-bs-cash-model.mjs）
const NOTE_HEADS = Object.freeze({
  accrual: Object.freeze(['受託制作の案件の作品の売上明細は、', '外した受託制作の売上明細は ', '受託制作の案件の作品の経費は、', '外した受託制作の経費は ']),
  cash: Object.freeze(['受託制作の案件の作品への入金は、', '外した受託制作の作品への入金は ', '受託制作の案件の作品の経費の出金は、', '外した受託制作の経費の出金は ']),
});
// 件数: 同じ記録（売上明細・入金・経費・出金）の行は1件、取消（負の額の出来事）は別の件。記録の鍵の無い行は1行ずつ数える
export function countRecords(rows) {
  const keys = new Set();
  rows.forEach((row, index) => keys.add(row.key === undefined || row.key === null ? `row:${index}` : `${row.key}:${row.amount < 0 ? 'reversal' : 'event'}`));
  return keys.size;
}
const sumYen = (rows, pick = (row) => row.amount) => sumShareYen(rows.map(pick));
// sales・expenses は期間に入る行（{key, amount, tax?}。unsettled は税抜にできない入金・出金で、額は税込）
export function contractExclusionNotes({cash, sales = [], salesUnsettled = [], expenses = [], expensesUnsettled = [], payouts = []}) {
  const notes = [];
  const companyNotes = [];
  // 入金ベースの件数と額: 税抜にした分（取消は分けて）と、税抜にできない分（請求額・税込額と違う額。税込）
  // 取消（負の額の出来事）は、税抜にした分・税抜にできない分のどちらも件数に混ぜず、別に出す
  const cashParts = (settled, unsettled, differs, noun) => {
    const split = (rows) => [rows.filter((row) => row.amount >= 0), rows.filter((row) => row.amount < 0)];
    const [plus, minus] = split(settled), [uPlus, uMinus] = split(unsettled);
    return [...(plus.length ? [`${countRecords(plus)}件（税抜 ${yenText(sumYen(plus))}）`] : []),
      ...(minus.length ? [`取消 ${countRecords(minus)}件（税抜 ${yenText(sumYen(minus))}）`] : []),
      ...(uPlus.length ? [`${differs} ${countRecords(uPlus)}件（税込 ${yenText(sumYen(uPlus))}）`] : []),
      ...(uMinus.length ? [`${differs}${noun}の取消 ${countRecords(uMinus)}件（税込 ${yenText(sumYen(uMinus))}）`] : [])].join('・');
  };
  if (sales.length || salesUnsettled.length) {
    if (!cash) {
      notes.push(`${NOTE_HEADS.accrual[0]}受け取る制作費（預り金）として売上に入れていません。売上に入るのは締めたときの会社に残る額（売上高の「受託制作」）だけです。`);
      companyNotes.push(`${NOTE_HEADS.accrual[1]}${countRecords(sales)}件（税抜 ${yenText(sumYen(sales))}）で、入金は会社BSの「${CONTRACT_DEPOSIT_LABELS.deposit}」に置いています。`);
    } else {
      notes.push(`${NOTE_HEADS.cash[0]}受け取る制作費（預り金）として入金ベースの売上に入れていません。`);
      companyNotes.push(`${NOTE_HEADS.cash[1]}${cashParts(sales, salesUnsettled, '請求額と違う額の', '入金')}で、会社BSの「${CONTRACT_DEPOSIT_LABELS.deposit}」に置いています。`);
    }
  }
  if (expenses.length || expensesUnsettled.length) {
    if (!cash) {
      notes.push(`${NOTE_HEADS.accrual[2]}会社のPLの費用に入れていません（会社に残る額が実費を引いた額のため）。`);
      companyNotes.push(`${NOTE_HEADS.accrual[3]}${countRecords(expenses)}件（税抜 ${yenText(sumYen(expenses))}・仕入税額 ${yenText(sumYen(expenses, (row) => row.tax))}）で、未払消費税等からも引いていません。支払で預り金は減らしていません（差額の手がかり）。`);
    } else {
      notes.push(`${NOTE_HEADS.cash[2]}会社のPLの費用に入れていません（会社に残る額が実費を引いた額のため）。`);
      companyNotes.push(`${NOTE_HEADS.cash[3]}${cashParts(expenses, expensesUnsettled, '税込額と違う額の', '出金')}です。支払で預り金は減らしていません。`);
    }
  }
  // 渡す（個人へ払う残金の取り分の経費。計画の手順12）。実費ではなく締めた残金からの支払で、会社のPLの費用に入れず、預り金から未払へ振り替える
  if (payouts.length) {
    companyNotes.push(cash
      ? `${PAYOUT_NOTE_HEADS.cash}${countRecords(payouts)}件（${yenText(sumYen(payouts))}）で、会社のPLの費用に入れていません（取り分は締めた残金から払う額のため）。`
      : `${PAYOUT_NOTE_HEADS.accrual}${countRecords(payouts)}件（税込 ${yenText(sumYen(payouts, (row) => row.inc))}）で、会社のPLの費用に入れず、会社BSの「${CONTRACT_DEPOSIT_LABELS.deposit}」から未払へ振り替えています。`);
  }
  return {notes, companyNotes};
}
// 渡すの注記の文の頭（基準ごと）
const PAYOUT_NOTE_HEADS = Object.freeze({accrual: '取り分の渡す（個人へ払う残金の取り分の経費）は ', cash: '取り分の渡す（個人へ払う残金の取り分の経費）の出金は '});
// 計上の基準だけの注記（入金の基準の画面に出さない）と、入金の基準の受託制作の注記
export const isAccrualOnlyContractNote = (note) => note === CONTRACT_NOTES.accrual || NOTE_HEADS.accrual.some((head) => note.startsWith(head))
  || note.startsWith(PAYOUT_NOTE_HEADS.accrual);
export const isCashContractNote = (note) => NOTE_HEADS.cash.some((head) => note.startsWith(head)) || note.startsWith(PAYOUT_NOTE_HEADS.cash);
// 預り金がマイナスのときの会社の注記（asOfLabel は「2026年12月」の形）。projects は振り替えた額（と取り分の渡す）が入金を上回る案件
// （{code, keepYen, payoutYen, receiptsYen, hasWorks}）
export function contractDepositNegativeNote(asOfLabel, yen, projects = []) {
  const head = `${asOfLabel}末の受託制作の預り金がマイナス（${yen.toLocaleString('ja-JP')}円）です。`;
  if (!projects.length) return `${head}期首残高を含めると、記録された入金より、締めて売上へ振り替えた額が多くなっています。`;
  const list = projects.map((p) => `${p.code} 振り替え ${yenText(p.keepYen)}${p.payoutYen ? `・渡す ${yenText(p.payoutYen)}` : ''}・入金 ${yenText(p.receiptsYen)}${p.hasWorks ? '' : '・作品なし'}`).join('／');
  return `${head}締めて売上へ振り替えた額が、同じ案件の作品への請求の入金を上回っています（${list}）。請求・入金がまだ記録されていないか、入金がほかの作品の請求に結ばれています。`;
}
// 期首の売掛金（受託制作の作品に付けた期首残高）を入金で回収した額の注記
export const contractOpeningCollectedNote = (yen) => `受託制作の作品への入金のうち ${yenText(yen)}は、作品に付けた期首の売掛金の回収として売掛金から引き、預り金に入れていません。`;
// 取り分の渡すの経費のうち、預り金の案件に結べなかったもの（案件の ID が読めない・受託制作の案件の集合に無い）の注記。預り金から引かないので BS の差額に残る
export const payoutUnplacedNote = (count, incYen) => `取り分の渡すの経費のうち ${count}件（税込 ${yenText(incYen)}）は、案件を受託制作の案件として読めず、「${CONTRACT_DEPOSIT_LABELS.deposit}」から引いていません（その分は差額に出ます）。`;
// 受託制作の案件の作品に製作委員会の契約があるときの注記（受託制作の作品として扱う）
export const contractCommitteeNote = (count) => `受託制作の案件の作品 ${count}件に製作委員会の契約がありますが、受託制作の作品として扱っています（委員会の取得額・出資金・委員会の預り金に入れていません。その作品の委員会への出資の払込と委員会からの受取は現預金に入れたままなので、差額に出ます）。`;

// 実績のある案件（最新の締めの額を読めた案件）。会社の受託の段が無ければ空
export const contractClosedProjects = (contract) => (contract?.projects ?? []).filter((p) => p.closing);
// 締めの額（{commissionYen, …}）から、行の series のキーの額へ
export const contractPartYen = (closing, key) => closing[`${key}Yen`];

// 締めた月が期間（from〜to）に入る実績の会社に残る額の和（照合の正解）
export function contractPeriodKeep(contract, {from, to}) {
  return sumShareYen(contract.actual.byMonth.filter((row) => row.month >= from && row.month <= to).map((row) => row.keepYen));
}

// 画面向けの形。期間計は締めた月が期間に入る実績の和、見込み・額を出せない案件は期間によらない（いまの材料の値）。inProfit は利益に入れたか（計上だけ）
export function contractProductionView(contract, {from, to, cash}) {
  const inPeriod = contract.actual.byMonth.filter((row) => row.month >= from && row.month <= to);
  const period = Object.fromEntries(CONTRACT_SERIES_KEYS.map((key) => [`${key}Yen`, sumShareYen(inPeriod.map((row) => row[`${key}Yen`]))]));
  return {...contract, inProfit: !cash, actual: {...contract.actual, period, periodProjectCount: inPeriod.reduce((n, row) => n + row.projectCount, 0)}};
}
