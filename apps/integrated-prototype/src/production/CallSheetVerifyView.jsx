// 日々スケの取り込みのあとの照合を、「何を何と照らし、どこがずれたか」が分かる形で出す（FR-PROD-SCHED-134）。
// 中身の決め方は純関数 call-sheet-verify-view.mjs。ずれた欄は JSON の値とシステムの値を並べ、その日の原本を開ける。
import React from 'react';
import {buildVerifyView} from './call-sheet-verify-view.mjs';

const STATE_LABEL = {ok: '確かめ済み', ng: 'ずれあり', unchecked: 'まだ'};

export default function CallSheetVerifyView({verify, sheets, documents, workId}) {
  const view = buildVerifyView(verify, {sheets, documents});
  return (
    <section className="cs-verify" aria-label="照合">
      <h4>{verify.lines[0]}</h4>
      <ol className="cs-verify-stages" aria-label="照らした段">
        {view.stages.map((stage) => (
          <li key={stage.no} className={stage.state === 'ng' ? 'is-ng' : ''}>
            {stage.step && <span className="cs-verify-step">{stage.step}{stage.state && <b className="cs-verify-tag">{STATE_LABEL[stage.state]}</b>}</span>}
            <strong>{stage.label}</strong>
          </li>
        ))}
      </ol>
      <table className="call-sheet-import-table cs-verify-groups" aria-label="欄ごとの照合">
        <thead><tr><th>まとまり</th><th>欄</th><th className="num">比べた</th><th className="num">一致</th><th className="num">ずれ</th></tr></thead>
        <tbody>
          {view.groups.flatMap((group) => group.rows.map((row, index) => (
            <tr key={`${group.area}.${row.field}`} className={row.problems ? 'is-ng' : ''}>
              <td>{index === 0 ? group.label : ''}</td><td>{row.label}</td>
              <td className="num">{row.checked}</td><td className="num">{row.matched}</td><td className="num">{row.problems}</td>
            </tr>
          )))}
        </tbody>
      </table>
      {view.rows.length > 0 && (
        <table className="call-sheet-import-table cs-verify-rows" aria-label="ずれた欄">
          <thead><tr><th>場所</th><th>欄</th><th>種類</th><th>JSON</th><th>システム</th><th>原本</th></tr></thead>
          <tbody>
            {view.rows.map((row, index) => (
              <tr key={`${row.where}-${row.label}-${index}`}>
                <td>{row.where}</td><td>{row.area}・{row.label}</td><td className="cs-verify-kind">{row.kind}</td>
                <td>{row.expected ?? '—'}</td><td>{row.actual ?? '—'}</td>
                <td>{row.document
                  ? <a href={`/api/preprod/works/${workId}/documents/${row.document.id}/content`} target="_blank" rel="noreferrer">開く</a>
                  : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
