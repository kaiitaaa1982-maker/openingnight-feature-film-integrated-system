// 報酬の画面（ページ ID `報酬`、`?p=compensation`。フォルダ F14 PL_BS。要件 FR-ACCT-COMP-009）。本人の報酬の行だけを扱う。
// 上の道具に「AI に入れさせる」の切り替え（本人の委任。FR-ACCT-COMP-012。AI が入れた行の札は「AI・未確認」）。
// 明細はいま効いている行だけを並べ、取消の行と取り消された行は「取消も表示」のときだけ出す。
// 共通の表（EditSheet）に、明細（直せる）と月別（読むだけ。種類×月・報酬計・利益額・利益額−報酬）。上に期間の報酬・利益額・利益額−報酬
// （負なら赤の面。赤はここだけ）。明細はセルを確定したらすぐ送る: 下書きは月・種類・額・根拠がそろったら足す、保存した行は取消と置き換え。
// 成功したら読み直し、失敗したら読み直して値を戻し、理由を表の上に1行で出す。戻すでは保存した行に何も送らない（記録は追記だけ）。
// 論理は compensation-sheet-model.mjs（試験 test/compensation-sheet-model.test.mjs）。見た目の決まり: core の docs/design/integrated-system-visual.md §1〜§5・§7
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {EditSheet} from '../../ui/EditSheet.jsx';
import {int as formatInt} from '../../ui/format.mjs';
import {detailColumns, draftRow, visibleDetailRows, failureText, headline, monthlySheet, planChange, reverseTargets} from './compensation-sheet-model.mjs';
import './compensation.css';

const URL = '/accounting/compensation';

export default function Compensation({request}) {
  const [data, setData] = useState(null), [error, setError] = useState(null);
  const [failure, setFailure] = useState(''), [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState([]), [shown, setShown] = useState(null);
  const [selected, setSelected] = useState([]);
  const [reversing, setReversing] = useState(null);
  const [epoch, setEpoch] = useState(0);
  const [showReversed, setShowReversed] = useState(false);
  const nextDraft = useRef(1);

  const load = useCallback(async () => {
    try {
      setData(await request(URL));
      setError(null);
    } catch (failed) {
      setError(failed);
    } finally {
      setShown(null);
    }
  }, [request]);
  useEffect(() => { load(); }, [load]);
  const onSelect = useCallback((info) => setSelected(info.sheet === 'detail' ? info.rowKeys ?? [] : []), []);

  if (error && !data) return <section className="cp"><Notice error={error} onRetry={load} retryLabel="読み直す" /></section>;
  if (!data) return <section className="cp"><p aria-busy="true">読込中…</p></section>;

  const top = headline(data);
  const visible = visibleDetailRows(data.rows, {showReversed});
  const rows = shown ?? [...visible.rows, ...drafts];
  const lastMonth = data.months.at(-1) ?? '';
  const year = Number(String(lastMonth).slice(0, 4)) || undefined;
  const toReverse = reverseTargets({saved: data.rows, rowKeys: selected});

  // AI への委任（FR-ACCT-COMP-012）。押すと反対の状態の行を足して読み直す
  function toggleDelegation() {
    const allowed = !data.delegation?.allowed;
    send(async () => { await request(`${URL}/delegation`, {method: 'POST', body: JSON.stringify({allowed})}); });
  }

  async function send(work, fallback = '') {
    setBusy(true);
    let message = fallback;
    try {
      await work();
    } catch (failed) {
      message = failureText(failed);
    }
    await load();
    setEpoch((n) => n + 1);
    setFailure(message);
    setBusy(false);
  }

  function onChange({sheet, edits, rows: after, action}) {
    if (sheet !== 'detail' || busy) return;
    const plan = planChange({edits, action, rows: after, saved: data.rows});
    setDrafts(plan.drafts);
    const fallback = plan.errors[0]?.message ?? '';
    if (!plan.posts.length && !plan.replaces.length) {
      if (fallback) {
        setFailure(fallback);
        setEpoch((n) => n + 1);
      }
      return;
    }
    setShown(after);
    send(async () => {
      for (const batch of plan.posts) {
        await request(URL, {method: 'POST', body: JSON.stringify({entries: batch.entries})});
        setDrafts((list) => list.filter((row) => !batch.keys.includes(row.id)));
      }
      for (const item of plan.replaces) await request(`${URL}/${item.rowId}/reverse`, {method: 'POST', body: JSON.stringify(item.body)});
    }, fallback);
  }

  function reverse(event) {
    event.preventDefault();
    const reason = String(reversing ?? '').trim();
    if (!reason || !toReverse.count) return;
    const targets = toReverse.rowIds;
    setReversing(null);
    send(async () => {
      for (const id of targets) await request(`${URL}/${id}/reverse`, {method: 'POST', body: JSON.stringify({reason})});
    });
  }

  const monthly = monthlySheet(data);
  const sheets = [
    {id: 'detail', label: '明細', editable: !busy, rows, columns: detailColumns({kinds: data.kindChoices, statuses: data.statuses, year}),
      newRow: () => draftRow(nextDraft.current++, {month: lastMonth})},
    {id: 'monthly', label: '月別', editable: false, rows: monthly.rows, columns: monthly.columns},
  ];
  return (
    <section className="cp" data-page="compensation" aria-busy={busy || undefined}>
      <div className="cp-head">
        <span className="cp-sum" data-compensation={top.compensation}>
          <span className="cp-k">報酬</span><b>{formatInt(top.compensation)}</b><span className="cp-u">円</span>
        </span>
        {top.profit !== null && (
          <span className="cp-sum" data-profit={top.profit}>
            <span className="cp-k">利益額</span><b>{formatInt(top.profit)}</b><span className="cp-u">円</span>
          </span>
        )}
        {top.margin !== null && (
          <span className={`cp-margin${top.deficit ? ' is-deficit' : ''}`} data-margin={top.margin}>
            {top.deficit ? '! 赤字' : '黒字'} {formatInt(top.margin)}<span className="cp-u">円</span>
          </span>
        )}
      </div>
      <div className="cp-tools">
        {reversing === null
          ? <button type="button" disabled={busy || !toReverse.count} onClick={() => setReversing('')}>取り消す</button>
          : (
            <form className="cp-reverse" onSubmit={reverse}>
              <span className="cp-n">{formatInt(toReverse.count)}行</span>
              <input value={reversing} onChange={(event) => setReversing(event.target.value)} aria-label="取消の理由" placeholder="理由" autoFocus />
              <button type="submit" className="cp-primary" disabled={busy || !reversing.trim() || !toReverse.count}>取り消す</button>
              <button type="button" onClick={() => setReversing(null)}>やめる</button>
            </form>
          )}
        {visible.hidden > 0 && (
          <button type="button" aria-pressed={showReversed} disabled={busy}
            onClick={() => { setShowReversed((on) => !on); setEpoch((n) => n + 1); }}>
            {showReversed ? '取消を隠す' : `取消も表示（${formatInt(visible.hidden)}行）`}
          </button>
        )}
        <button type="button" className={`cp-ai${data.delegation?.allowed ? ' is-on' : ''}`} aria-pressed={Boolean(data.delegation?.allowed)}
          disabled={busy} onClick={toggleDelegation}>AI に入れさせる：{data.delegation?.allowed ? 'オン' : 'オフ'}</button>
        {busy && <span className="cp-mute" role="status">送信中…</span>}
      </div>
      {failure && <p className="cp-fail" role="alert">{failure}</p>}
      {error && <Notice error={error} onRetry={load} retryLabel="読み直す" />}
      <div className="cp-sheet">
        <EditSheet label="報酬" sheets={sheets} onChange={onChange} onSelect={onSelect} historyEpoch={epoch} />
      </div>
      <ul className="cp-notes">{data.notes.map((note) => <li key={note.code}>{note.text}</li>)}</ul>
    </section>
  );
}
