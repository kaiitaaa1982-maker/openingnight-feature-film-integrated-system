// 撮影日の切り替えの確かめ（案B。会社ルートの plans/2026-11-24-shooting-transitions.md の手順5）。
// 並びのシーンの行のあいだに切り替えの行を挟み、足りない間だけ赤くし、シーンごとの押しと撮了の見込みを出す。
// 計算は transition-view-model.mjs（純関数）。印（連続・準備）は制作情報の一部で、「制作情報を保存」で保存する。
// 見た目は core docs/design/integrated-system-visual.md、作り方は会社ルートのスキル ui-design-basics。
import React from 'react';
import './call-sheet-check.css';
import {transitionView} from './transition-view-model.mjs';

const verdictTag = (row) => {
  if (row.verdict === 'short') return <span className="csc-ng">{row.shortBy}分不足</span>;
  if (row.verdict === 'location_unknown') return <span className="csc-ng">場所未定</span>;
  if (row.verdict === 'max_push') return <span className="csc-tag">最大で押す</span>;
  if (row.verdict === 'unknown') return <span className="csc-tag">時刻未定</span>;
  return null;
};

export default function TransitionCheck({day, graph, readOnly = false, onMark}) {
  const view = transitionView(day, graph);
  if (view.error) return <div className="csc"><div className="csc-head"><h4>切り替え</h4></div><p className="csc-red" role="alert">{view.error}</p></div>;
  if (!view.rows.length) return null;
  return (
    <div className="csc">
      <div className="csc-head">
        <h4>切り替え</h4>
        {view.short > 0 ? <span className="csc-alert" role="status">! 要確認 {view.short}</span> : <span className="csc-tag" role="status">足りる</span>}
        <span className="csc-sub">撮了 最小 {view.wrapMin ?? '—'} ／ 最大 {view.wrapMax ?? '—'} ／ 予定 {view.planned ?? '—'}</span>
        {view.defaults && <span className="csc-tag" title="組織の決まりの版が無い種類は、手引きの値で見ています">既定の分</span>}
      </div>
      <table className="csc-table csc-transitions" aria-label="シーンと切り替え">
        <thead><tr><th>S#</th><th>時間</th><th>昼夜</th><th>場所</th><th>出演・準備</th><th>連続</th><th className="csc-num">押し</th></tr></thead>
        <tbody>{view.rows.map((row) => {
          if (row.type === 'meal') return <tr key={row.key} className="csc-gap"><td colSpan={7}>{row.text}</td></tr>;
          if (row.type === 'gap') {
            return (
              <tr key={row.key} className={`csc-gap${row.verdict === 'short' || row.verdict === 'location_unknown' ? ' csc-gap-ng' : ''}`}>
                <td colSpan={7}>空き {row.available ?? '—'} ／ 要る {row.need} {row.kinds} {verdictTag(row)}</td>
              </tr>
            );
          }
          return (
            <tr key={row.key}>
              <td>{row.sceneNo}</td><td>{row.time}</td><td>{row.dayNight}</td><td>{row.location}</td>
              <td>
                {row.cast.map((c) => (
                  <label key={c.key} className="csc-prep">
                    <input type="checkbox" checked={row.prepKeys.includes(c.key)} disabled={readOnly || row.first}
                      onChange={(event) => onMark(row.sceneId, {prep_keys: event.target.checked ? [...row.prepKeys, c.key] : row.prepKeys.filter((k) => k !== c.key)})}
                      aria-label={`S#${row.sceneNo} ${c.name}の準備が要る`} />
                    {c.name}
                  </label>
                ))}
              </td>
              <td>
                <input type="checkbox" checked={row.continuous} disabled={readOnly || row.first}
                  onChange={(event) => onMark(row.sceneId, {continuous: event.target.checked})} aria-label={`S#${row.sceneNo} 前のシーンから連続`} />
              </td>
              <td className="csc-num">{row.push ?? '—'}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}
