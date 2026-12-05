// 香盤の役の整理（FR-PROD-SCHED-129〜132）。制作 › 香盤の「役・キャスト」で使う2つの部品。
// - RoleCleanupPlan: AI が作った整理の案（role-cleanup/1 の JSON）を貼って読み、役ごとの数を見てから「案を当てる」
// - RoleCardActions: 役のカードの「まとめる」（まとめる先を選ぶ）。役のカードの「役を削除」は出演ごと消す（制作の画面が同じ整理を当てる）
// どちらも編集中の制作情報に当てるだけで、反映は「制作情報を保存」（未保存の件数に数え、「変更を取り消す」で戻せる）。
// AI のトークンは行を減らす保存ができない（FR-CORE-DATA-067）ので、AI は案を作り、当てて保存するのは人。
import React, {useState} from 'react';
import {parseRoleCleanup, previewRoleCleanup} from './role-cleanup-model.mjs';

const countText = (row) => [
  row.appearances && `出演 ${row.appearances}`,
  row.alreadyThere && `うち重なり ${row.alreadyThere}`,
  row.calls && `入り時間 ${row.calls}`,
  row.looks && `衣装 ${row.looks}`,
  row.prepMarks && `準備の印 ${row.prepMarks}`,
].filter(Boolean).join('・') || 'なし';

export function RoleCleanupPlan({graph, workId, disabled, onApply}) {
  const [text, setText] = useState('');
  const [read, setRead] = useState(null);
  function readPlan(event) {
    event.preventDefault();
    const result = parseRoleCleanup(text, {characters: graph.characters, workId});
    setRead(result.problems.length ? {problems: result.problems} : {actions: result.actions, rows: previewRoleCleanup(graph, result.actions), note: result.note});
  }
  function apply() {
    onApply(read.actions);
    setRead(null);
    setText('');
  }
  const merges = read?.rows?.filter((row) => row.kind === 'merge').length || 0;
  const deletes = read?.rows?.filter((row) => row.kind === 'delete').length || 0;
  return (
    <details className="production-role-plan">
      <summary>AI の整理の案を読む</summary>
      <form onSubmit={readPlan}>
        <label className="wide">整理の案（AI が作った JSON を貼る）
          <textarea rows={4} value={text} onChange={(event) => { setText(event.target.value); setRead(null); }} disabled={disabled} />
        </label>
        <button type="submit" className="secondary" disabled={disabled || !text.trim()}>案を読む</button>
      </form>
      {read?.problems && (
        <div className="production-role-plan-problems" role="alert">
          <p>案を当てられません。直してから読み直してください。</p>
          <ul>{read.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
        </div>
      )}
      {read?.rows && (
        <div className="production-role-plan-preview">
          <p>まとめる {merges} 役・削除 {deletes} 役{read.note ? `（${read.note}）` : ''}。当てたあと「制作情報を保存」で反映します。</p>
          <div className="production-table-wrap">
            <table className="production-matrix">
              <thead><tr><th scope="col">役</th><th scope="col">整理</th><th scope="col">動くもの</th></tr></thead>
              <tbody>
                {read.rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.name}</th>
                    <td>{row.kind === 'merge' ? `「${row.intoName}」へまとめる` : '削除（出演・入り時間・衣装ごと）'}</td>
                    <td>{countText(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={apply} disabled={disabled}>案を当てる</button>
        </div>
      )}
    </details>
  );
}

export function RoleCardActions({character, characters, disabled, onApply}) {
  const [into, setInto] = useState('');
  const others = characters.filter((c) => c.key !== character.key);
  return (
    <div className="production-role-actions">
      <label>まとめる先
        <select value={into} onChange={(event) => setInto(event.target.value)} disabled={disabled}>
          <option value="">選ぶ</option>
          {others.map((c) => <option key={c.key} value={c.key}>{c.name}{c.short_name ? `（${c.short_name}）` : ''}</option>)}
        </select>
      </label>
      <button type="button" className="secondary" disabled={disabled || !into} onClick={() => { onApply([{kind: 'merge', key: character.key, into}]); setInto(''); }}>まとめる</button>
    </div>
  );
}
