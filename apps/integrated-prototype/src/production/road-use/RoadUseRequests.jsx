// 許可申請の画面の上に置く「道路使用の依頼」（申請する人が見る一覧。会社ルートの plans/2026-11-23-location-scout.md の手順6）。
// 依頼中・下書き済みの依頼を、見える作品の全部から1行1件で並べる。行を開くと線の図（地図の鍵があれば Google の地図の絵の上、無ければ白い地。LineFigure.jsx）と下書きの表（読むだけ）が出る。
// 線と寸法を直すのはロケハンの段「地点」の地点から（ここからは開くだけ）。下書きは Claude Code が入れる（裁定 S1）
import React, {useEffect, useMemo, useState} from 'react';
import {DraftSheet, span} from './RoadUse.jsx';
import LineFigure from './LineFigure.jsx';
import {editorFrom} from './road-use-model.mjs';
import {readMapsKey} from '../google-maps-loader.mjs';
import './road-use.css';

const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '—');

function Opened({request: row, mapsKey}) {
  const editor = useMemo(() => editorFrom(row), [row]);
  return (
    <div className="ru-stage">
      {row.lines.length > 0 && <LineFigure lines={row.lines} title={row.place || row.point?.name || ''} label={`${row.point?.name || '地点'}の線`} mapsKey={mapsKey} />}
      {row.pointMissing && <span className="ru-tag is-red">地点なし</span>}
      <DraftSheet view={row} editor={editor} location={row.location} point={row.point} />
      <div className="ru-tools"><a className="ru-link" href={`?${new URLSearchParams({p: 'location-scout', work: String(row.workId), step: 'points'})}`}>地点を開く</a></div>
    </div>
  );
}

export default function RoadUseRequests({request}) {
  const [data, setData] = useState(null), [open, setOpen] = useState(null), [mapsKey, setMapsKey] = useState(undefined);
  // 地図の鍵は開いたときだけ読む（鍵が無い・読めなければ白い地の線の図）。読み終わるまで線の図を出さない（白い地から地図へ切り替わってちらつかない）
  useEffect(() => {
    if (!open || mapsKey !== undefined) return undefined;
    let alive = true;
    readMapsKey(request).then((key) => { if (alive) setMapsKey(key || null); }, () => { if (alive) setMapsKey(null); });
    return () => { alive = false; };
  }, [open, mapsKey, request]);
  useEffect(() => {
    let alive = true;
    request('/road-use-requests').then((r) => { if (alive) setData(r); }, () => { if (alive) setData({requests: []}); });
    return () => { alive = false; };
  }, [request]);
  const rows = (data?.requests || []).filter((r) => r.state !== 'withdrawn');
  if (!rows.length) return null;
  return (
    <section className="ru ru-requests" aria-label="道路使用の依頼">
      <header className="ru-head"><h5>道路使用の依頼</h5><span className="ru-faint">{rows.length}件</span></header>
      <div className="ru-scroll">
        <table className="ru-list" aria-label="道路使用の依頼">
          <thead><tr><th scope="col" className="ru-no">番号</th><th scope="col">作品</th><th scope="col">地点</th><th scope="col">使う日</th><th scope="col">寸法</th><th scope="col">最終日</th><th scope="col">状態</th></tr></thead>
          <tbody>
            {rows.map((r, index) => (
              <React.Fragment key={r.key}>
                <tr className={open === r.key ? 'is-open' : ''}>
                  <th scope="row" className="ru-no"><button type="button" className="ru-open" aria-expanded={open === r.key} aria-label={`道路使用の依頼${index + 1}を開く`}
                    onClick={() => setOpen(open === r.key ? null : r.key)}>{index + 1}</button></th>
                  <td>{r.workTitle}</td>
                  <td>{r.point?.name || '—'}</td>
                  <td>{span(r.startsOn, r.endsOn)}</td>
                  <td>{r.unmeasured.length ? <span className="ru-tag is-red">未確認 {r.unmeasured.length}</span> : '測った'}</td>
                  <td>{r.applyBy ? md(r.applyBy) : '—'}</td>
                  <td><span className={`ru-tag${r.state === 'requested' ? ' is-on' : ''}`}>{r.stateLabel}</span></td>
                </tr>
                {open === r.key && <tr><td colSpan={7}>{mapsKey === undefined ? <span className="ru-faint" role="status">読み込み中…</span> : <Opened request={r} mapsKey={mapsKey} />}</td></tr>}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
