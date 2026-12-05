// 進言の A4 縦の印刷用の書式の中身（純関数。画面の部品がこの構造を描き、ブラウザの印刷で紙か PDF にする）。FR-PROD-LPO-044。
// 1枚目: 結論（信号と差額）・ラインプロデューサーの文・工夫の案・前提の注記。2枚目: 差額の大きい行と量（数字の根拠）。
// 数を出せなかった行は金額を出さず、件数と予算額だけを注記に書く（合って見える数字を作らない）。サーバーでの PDF 生成・送信はしない。
import {SIGNALS} from './outlook-model.mjs';

export const PAPER_TITLE = '予算の見通しと進言';

const yen = (value) => (value == null ? '—' : `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('ja-JP')}円`);
const signedYen = (value) => (value == null ? '—' : value === 0 ? '±0円' : `${value > 0 ? '+' : '−'}${Math.abs(value).toLocaleString('ja-JP')}円`);

// advice: adviceView（showResult: true）の結果
export function printDocument(advice) {
  const r = advice.result;
  if (!r) throw new Error('進言の結果が無いため、印刷用の書式を作れません');
  const notes = [];
  if (r.incomplete) notes.push(`数を出せなかった行が${r.totals.unknownRows}行あります（予算額の合計 ${yen(r.totals.unknownBudgetYen)}）。この行は差額に入れていません。`);
  const partialRows = (r.markedRows || []).filter((row) => row.partial);
  if (partialRows.length) notes.push(`${partialRows.length}行は、${[...new Set(partialRows.flatMap((row) => row.partial))].join('／')}。数は出していますが、総額の差は実際とずれている可能性があります（今の稿の欠けは差を小さく、基準稿の欠けは大きく見せます）。`);
  if (r.signal === 'unknown') notes.push('印のある行の見込みを1つも出せなかったため、収まるかどうかは言えません。');
  if (r.dayMinutes == null) notes.push('1日の撮影分が未入力のため、撮影日数・出演のべ日数に関わる行は数えていません。');
  if (r.baseRevision == null) notes.push('基準稿が未指定のため、基準稿との比で動かす行は数えていません。');
  return {
    title: PAPER_TITLE,
    workTitle: r.work.title,
    meta: [
      ['今の稿', `${r.revision.label}（第${r.revision.revisionNo}稿）`],
      ['基準稿', r.baseRevision ? `${r.baseRevision.label}（第${r.baseRevision.revisionNo}稿）` : '未指定'],
      ['予算書', `第${r.budgetVersion.versionNo}版${r.budgetVersion.title ? `（${r.budgetVersion.title}）` : ''}`],
      ['1日の撮影分', r.dayMinutes == null ? '未入力' : `${r.dayMinutes}分`],
    ],
    headline: {
      signal: r.signal, signalLabel: SIGNALS[r.signal], incomplete: r.incomplete,
      deltaText: r.signal === 'unknown' ? '—' : signedYen(r.totals.deltaYen),
      contingencyText: yen(r.totals.contingencyYen),
      contingencyLeftText: r.totals.contingencyLeftYen == null ? '—' : yen(r.totals.contingencyLeftYen),
    },
    body: advice.body,
    ideas: advice.ideas.map((idea, index) => ({no: index + 1, text: idea.text, touchesContent: idea.touchesContent, touchesLabel: idea.touchesContent ? '作品の中身に触れる' : '作品の中身に触れない'})),
    notes,
    topRows: r.topRows.map((row) => ({category: row.categoryCode, name: row.name, driverLabel: row.driverLabel, quantity: `${row.baseQty ?? '—'}→${row.nowQty ?? '—'}${row.unit ?? ''}`, deltaText: signedYen(row.deltaYen)})),
    drivers: r.drivers.map((d) => ({label: d.label, baseText: d.baseQty == null ? '—' : `${d.baseQty}${d.unit}`, nowText: d.nowQty == null ? '—' : `${d.nowQty}${d.unit}`,
      deltaText: d.deltaQty == null ? '—' : d.deltaQty === 0 ? '±0' : `${d.deltaQty > 0 ? '+' : '−'}${Math.abs(d.deltaQty)}`})),
    fixedOn: String(advice.createdAt ?? '').slice(0, 10),
    authorName: advice.authorName,
  };
}
