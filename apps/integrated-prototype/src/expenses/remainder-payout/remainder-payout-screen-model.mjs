// お金の1枚の「渡す」のカード（ProjectMoney.jsx の HandRows）の純関数: 受け口の hand → カードの行・札・押す所、受け口の断るわけ → その場の知らせと一手。
// 要件 FR-EXP-REMAIN-036・037・040・042・044・049〜051。形は会社ルートの plans/_mocks/2026-11-28-production-money-line/10-remainder.html の「渡す」
// （見出しに 渡した行の数 / 全体、行ごとに受け取り手・額・押す所）。言葉で説明しない（core の docs/design/ui-guidelines.md §10）: 語は値の名前と札だけ。
// 決まり（前の締めの差・材料が変わった）は先回りして書かず、外れた操作のときにだけ知らせる。額は受け口の整数の円を表示の形にするだけで、計算し直さない
import {manYenText} from '../project-money/money-remainder.mjs';
import {ROLE_SHORT} from '../remainder-terms/remainder-terms-screen-model.mjs';

// 押す所の動詞（この画面で使う語。ほかの画面と同じ意味で使う）
export const HAND_VERBS = Object.freeze({hand: '渡す', cancel: '取り消す', expense: '経費へ', reopen: '決め直す', reload: '読み直す'});
// 源泉と所得の区分が確定前（会社に相談して確かめるまで。D-025・D-037 決定1）の札を付ける状態: 経費の側で源泉を確かめる前
const WITHHOLDING_PENDING = new Set(['todo', 'blocked', 'unready', 'withholding']);
const WITHHOLDING_TAG = '源泉 確定前';
const DIFF_TAG = Object.freeze({over_paid: '過払い', over_scheduled: '多い', short: '不足', even: '差'});

const who = (name, role) => [name ?? '取引先', role ? ROLE_SHORT[role] : null].filter(Boolean).join('・');
const md = (day) => (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : '');

// 行の状態の札（色だけで分けず、語で状態を出す）
function stateTag(line) {
  if (line.state === 'unready') return {text: '経費で整える'};
  if (line.state === 'scheduled') return {text: line.dueOn ? `出金予定 ${md(line.dueOn)}` : '出金予定'};
  if (line.state === 'partial') return {text: `一部 ${manYenText(line.handedYen)}`};
  if (line.state === 'paid') return {text: '渡した', fill: true};
  if (line.state === 'blocked') return {text: '前の締めの差', stop: true};
  if (line.state === 'mismatch') return {text: '額・支払先の不一致', stop: true};
  return null;
}

// 「渡す」のカード。締めの記録が無い案件・受託制作でない案件は null。canHand が false（読むだけの人）なら押す所を出さない
export function handCard(view) {
  const h = view.hand;
  if (!h || h.state !== 'open') return null;
  const canHand = Boolean(view.canHand);
  const poolWorks = view.poolWorks ?? [];
  const rows = h.lines.map((line) => {
    const tag = stateTag(line);
    const body = {closingNo: line.closingNo, lineSeq: line.lineSeq};
    const actions = !canHand ? [] : [
      ...(line.state === 'todo' || line.state === 'blocked' ? [{kind: 'hand', label: HAND_VERBS.hand, body, primary: true}] : []),
      ...(line.state === 'unready' || line.state === 'withholding' || line.state === 'mismatch' ? [{kind: 'expense', label: HAND_VERBS.expense}] : []),
      ...(line.cancellable ? [{kind: 'cancel', label: HAND_VERBS.cancel, body: {...body, payoutNo: line.payoutNo}}] : []),
    ];
    return {key: `h${line.lineSeq}`, kind: 'person', kindLabel: '個人', who: who(line.partnerName, line.role), valueText: manYenText(line.yen), state: line.state,
      tags: [...(WITHHOLDING_PENDING.has(line.state) ? [{text: WITHHOLDING_TAG}] : []), ...(tag ? [tag] : [])], actions};
  });
  const pool = h.pool.map((p) => ({key: `p${p.seq}`, kind: 'pool', kindLabel: 'プール',
    who: p.poolTarget === 'undecided' ? '未定' : poolWorks.find((w) => w.id === p.poolWorkId)?.title ?? '作品', valueText: manYenText(p.yen),
    tags: [{text: '渡し方 未決'}], actions: []}));
  // 前の締めで渡した・出金予定の分と、いまの締めの額の過不足（受け取り手ごと。黙って消さない。FR-EXP-REMAIN-050）
  const earlier = h.earlier.map((e) => {
    const parts = [`締め${e.closingNos.join('・')} 渡した ${manYenText(e.handedYen)}`, ...(e.pendingYen ? [`予定 ${manYenText(e.pendingYen)}`] : []),
      `いま ${manYenText(e.decidedYen)}`];
    const diffText = e.kind === 'even' ? '差 0円' : `${DIFF_TAG[e.kind]} ${manYenText(Math.abs(e.diffYen))}`;
    const actions = canHand ? e.payouts.filter((p) => p.cancellable).map((p) => ({kind: 'cancel', label: `締め${p.closingNo}を${HAND_VERBS.cancel}`,
      body: {closingNo: p.closingNo, lineSeq: p.lineSeq, payoutNo: p.payoutNo}})) : [];
    return {key: `e${e.partnerId ?? 'none'}`, kind: 'earlier', kindLabel: '前の締め', who: who(e.partnerName, null), parts,
      tags: [{text: diffText, stop: e.kind !== 'even'}], actions};
  });
  const {done, total} = h.progress;
  return {kind: 'hand', step: 'hand', title: '渡す', value: total ? `${done} / ${total}` : '', valueStop: h.step === 'stop',
    tags: h.complete ? [{text: '渡し終わった', fill: true}] : [], rows: [...rows, ...pool], earlier, complete: h.complete};
}

// 渡す・取消の受け口の断るわけ（details.problems）を、その場に出す語と直し方の一手にする（FR-EXP-REMAIN-042）
export function handProblemItems(problems = []) {
  return problems.map((p) => {
    if (p.kind === 'reclose') return {kind: p.kind, text: '締めたあとに材料が変わった', fix: 'reopen'};
    if (p.kind === 'earlier_payout') {
      return {kind: p.kind, text: `締め${(p.closingNos ?? []).join('・')}で渡した ${manYenText(p.handedYen)}${p.pendingYen ? `・予定 ${manYenText(p.pendingYen)}` : ''}。いま ${manYenText(p.decidedYen)}`,
        fix: null};
    }
    if (p.kind === 'no_closing') return {kind: p.kind, text: '行き先をまだ決めていない', fix: null};
    if (p.kind === 'paid') return {kind: p.kind, text: '出金がある', fix: 'expense'};
    if (p.kind === 'incomplete_closing') return {kind: p.kind, text: '締めの記録が欠けている', fix: null};
    return {kind: p.kind, text: '画面が古い', fix: 'reload'};
  });
}

// 一手の語（知らせの横のボタン）
export const fixLabel = (fix) => HAND_VERBS[fix] ?? null;
