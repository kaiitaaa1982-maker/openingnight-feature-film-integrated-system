// 案件の PL・BS の画面（案件の「お金」の同じページの `view=plbs`。会社ルートの plans/2026-11-28-production-money-line.md の手順10。要件
// docs/requirements/expenses/project-plbs.md の FR-EXP-PLBS-016・017）。形は承認されたモック（plans/_mocks/2026-11-28-production-money-line/ の 03-pl-bs.html の
// 案A と 10-remainder.html）: いちばん上に会社に残る額、その下に PL（純額を主に、総額は「総額で確かめる」に畳む）と BS（縦1列と説明のつかない差額）。
// 額の無い行は状態の札で出す（0円で埋めない）。読むだけで、書き込みは無い。論理は純関数 project-plbs-screen-model.mjs（試験 test/project-plbs-screen-model.test.mjs）。
// 見た目の決まり: core の docs/design/integrated-system-visual.md・ui-guidelines.md §10
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {plbsView} from './project-plbs-screen-model.mjs';
import './project-plbs.css';

const Tags = ({tags}) => tags.map((tag) => <span key={tag.text ?? tag} className={`ppb-tag${tag.fill ? ' is-fill' : ''}`}>{tag.text ?? tag}</span>);
const Cell = ({cell}) => <td className={cell.tone ? `is-${cell.tone}` : ''}>{cell.tone === 'state' ? <span className="ppb-st">{cell.text}</span> : cell.text}</td>;

// PL の表（純額か総額）。列の見出しは締め・いま
function PlTable({label, heads, rows}) {
  return (
    <div className="ppb-scroll">
      <table className="ppb-calc" aria-label={label}>
        <thead><tr><td className="ppb-op" /><th scope="col" className="ppb-lh"><span className="ppb-vh">項目</span></th>
          {/* 列の札の高さをそろえる: どの列も 札 → 日付の行（無ければ空けておく）→ 見込みなどの札 の順に上から置く */}
          {heads.map((h) => <th key={h.key} scope="col"><span className={`ppb-ch${h.fill ? ' is-fill' : ''}`}>{h.label}</span><span className="ppb-at">{h.sub || '\u00a0'}</span>
            {h.tags.length > 0 && <span className="ppb-ct"><Tags tags={h.tags} /></span>}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={row.eq ? 'is-eq' : row.sub ? 'is-sub' : ''} data-row={row.key}>
              <td className="ppb-op">{row.op}</td>
              <th scope="row">{row.label}{row.tags.length > 0 && <> <Tags tags={row.tags} /></>}</th>
              {row.cells.map((cell) => <Cell key={cell.key} cell={cell} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProjectPlBs({request, projectId, onOpenMoney, onOpenTerms}) {
  const [data, setData] = useState(null), [error, setError] = useState(null);
  const load = useCallback(async () => {
    try {
      setData(await request(`/expenses/projects/${projectId}/plbs`));
      setError(null);
    } catch (failed) {
      setError(failed);
    }
  }, [request, projectId]);
  useEffect(() => { load(); }, [load]);
  if (error && !data) return <Notice error={error} onRetry={load} retryLabel="読み直す" />;
  if (!data) return <p aria-busy="true">読込中…</p>;
  const view = plbsView(data);

  return (
    <div className="ppb" data-page="project-plbs" data-ready={`${projectId}:${data.columns.map((c) => c.key === 'closing' ? `c${c.closingNo}` : 'now').join('-')}`}>
      <header className="ppb-head">
        <span className="ppb-t">{view.title}</span>
        <nav className="ppb-crumb" aria-label="現在地"><button type="button" className="ppb-link" onClick={onOpenMoney}>お金</button> › PL・BS</nav>
      </header>
      <p className="ppb-kaikei">{view.heading}</p>
      {view.alerts?.map((text) => <p key={text} className="ppb-alert">{text}</p>)}

      {!view.applicable ? (
        <section className="ppb-card ppb-empty" aria-label="PL・BS">
          <p>受託制作の案件だけ</p>
          <button type="button" className="ppb-btn" onClick={onOpenMoney}>お金へ</button>
        </section>
      ) : (
        <div className="ppb-app">
          <section className={`ppb-goal${view.headline.tone ? ` is-${view.headline.tone}` : ''}`} aria-labelledby="ppb-goal-k">
            <div className="ppb-k" id="ppb-goal-k"><b>{view.headline.label}</b><Tags tags={view.headline.tags} /></div>
            <div className="ppb-big">{view.headline.valueText}</div>
            {view.headline.closing && <p className="ppb-sub">{view.headline.closing}</p>}
          </section>

          <section className="ppb-card" aria-labelledby="ppb-pl-h">
            <h2 id="ppb-pl-h">PL<span className="ppb-tag">試算</span></h2>
            <PlTable label="PL" heads={view.heads} rows={view.net} />
            <details className="ppb-gross">
              <summary>総額で確かめる</summary>
              <PlTable label="PL の総額" heads={view.heads} rows={view.gross} />
            </details>
          </section>

          <section className="ppb-card" aria-labelledby="ppb-bs-h">
            <h2 id="ppb-bs-h">BS<span className="ppb-tag">試算</span></h2>
            <table className="ppb-calc ppb-bs" aria-label="BS">
              {view.bs.sections.map((section) => (
                <tbody key={section.key} data-section={section.key}>
                  <tr className="ppb-sec"><th scope="rowgroup" colSpan={2}>{section.label}</th></tr>
                  {section.rows.map((row) => (
                    <tr key={row.key} data-row={row.key}>
                      <th scope="row">{row.label}{row.note && <span className="ppb-note">{row.note}</span>}
                        {row.action && <button type="button" className="ppb-btn is-small" onClick={() => onOpenTerms?.()}>{row.action.label}</button>}</th>
                      <Cell cell={row} />
                    </tr>
                  ))}
                </tbody>
              ))}
              <tbody>
                <tr className="is-eq" data-row="difference">
                  <th scope="row">{view.bs.difference.label}{view.bs.difference.tags.length > 0 && <span className="ppb-note"><Tags tags={view.bs.difference.tags} /></span>}</th>
                  <Cell cell={view.bs.difference} />
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
